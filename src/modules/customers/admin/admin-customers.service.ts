import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { looksLikeEmail, maskEmail, maskMobile, normalizeEmail, normalizeMobile } from '../../auth/identifiers/identifier.util';
import { paginate } from '../../../common/utils/pagination.util';
import { CustomerAuditService } from '../customer-audit.service';
import type { AdminCustomerDetailDto, AdminCustomerListDto, AdminCustomerListItemDto, AdminCustomerQueryDto } from '../dto/customer.dto';

const SORT: Record<NonNullable<AdminCustomerQueryDto['sortBy']>, string> = {
  createdAt: 'cp.created_at', displayName: 'u.display_name', status: 'u.status', lastLoginAt: 'u.last_login_at',
};
const iso = (d: Date | string | null): string | null => (d ? new Date(d).toISOString() : null);
/** Escapes LIKE metacharacters so user input is only ever matched literally. */
const like = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Staff view of customers. Lists are masked and bounded; the detail view reveals contact data to holders of
 * customers:read and writes an audit row (PII access is itself an auditable event). No credential, MFA, token or role
 * data is selected anywhere in this class.
 */
@Injectable()
export class AdminCustomersService {
  private readonly maxPage: number;
  constructor(private readonly ds: DataSource, private readonly audit: CustomerAuditService, config: ConfigService) {
    this.maxPage = Math.min(100, Math.max(1, Number(config.get('ADMIN_LIST_MAX_PAGE_SIZE', 100)) || 100));
  }

  async list(q: AdminCustomerQueryDto): Promise<AdminCustomerListDto> {
    if (q.createdFrom && q.createdTo && new Date(q.createdFrom) > new Date(q.createdTo)) throw new BadRequestException('createdFrom must not be after createdTo');
    const limit = Math.min(q.limit, this.maxPage);
    const where: string[] = [`u.account_type = 'customer'`, 'cp.deleted_at IS NULL', 'u.deleted_at IS NULL'];
    const vals: unknown[] = [];
    const bind = (v: unknown) => { vals.push(v); return `$${vals.length}`; };
    if (q.q) {
      if (looksLikeEmail(q.q)) where.push(`u.email LIKE ${bind(`${like(normalizeEmail(q.q) ?? q.q.toLowerCase())}%`)}`);
      else if (/^\+?[0-9][0-9\s().-]{6,}$/.test(q.q)) { const mob = normalizeMobile(q.q); where.push(mob ? `u.mobile_e164 = ${bind(mob)}` : 'FALSE'); }
      else where.push(`u.display_name ILIKE ${bind(`%${like(q.q)}%`)}`);
    }
    if (q.status) where.push(`u.status = ${bind(q.status)}`);
    if (q.emailVerified !== undefined) where.push(q.emailVerified ? 'u.email_verified_at IS NOT NULL' : 'u.email_verified_at IS NULL');
    if (q.mobileVerified !== undefined) where.push(q.mobileVerified ? 'u.mobile_verified_at IS NOT NULL' : 'u.mobile_verified_at IS NULL');
    if (q.createdFrom) where.push(`cp.created_at >= ${bind(q.createdFrom)}`);
    if (q.createdTo) where.push(`cp.created_at <= ${bind(q.createdTo)}`);
    const from = `FROM customer_profiles cp JOIN users u ON u.id = cp.user_id WHERE ${where.join(' AND ')}`;
    const dir = q.sortOrder === 'asc' ? 'ASC' : 'DESC';
    const sort = SORT[q.sortBy ?? 'createdAt'];
    const total = Number((await this.ds.query(`SELECT count(*) AS n ${from}`, vals))[0].n);
    // Deterministic order: the chosen column (nulls last), then the unique customer id as the tie-breaker.
    const rows = await this.ds.query(
      `SELECT cp.id, cp.profile_status, cp.created_at, u.display_name, u.email, u.email_verified_at, u.mobile_e164, u.mobile_verified_at, u.status, u.last_login_at
       ${from} ORDER BY ${sort} ${dir} NULLS LAST, cp.id ASC LIMIT ${bind(limit)} OFFSET ${bind((q.page - 1) * limit)}`, vals);
    return paginate(rows.map((r: any) => this.item(r, true)), total, q.page, limit) as AdminCustomerListDto;
  }

  private item(r: any, mask: boolean): AdminCustomerListItemDto {
    return {
      customerId: r.id, displayName: r.display_name,
      email: r.email ? (mask ? maskEmail(r.email) : r.email) : null,
      mobile: r.mobile_e164 ? (mask ? maskMobile(r.mobile_e164) : r.mobile_e164) : null,
      emailVerified: !!r.email_verified_at, mobileVerified: !!r.mobile_verified_at, accountStatus: r.status, profileStatus: r.profile_status,
      lastLoginAt: iso(r.last_login_at), createdAt: iso(r.created_at)!,
    };
  }

  async get(actor: AuthPrincipal, customerId: string, ctx: ClientContext): Promise<AdminCustomerDetailDto> {
    const r = (await this.ds.query(
      `SELECT cp.id, cp.user_id, cp.profile_status, cp.created_at, cp.marketing_opt_in, cp.profile_photo_file_id, cp.deletion_requested_at,
              u.display_name, u.email, u.email_verified_at, u.mobile_e164, u.mobile_verified_at, u.status, u.last_login_at,
              (SELECT count(*) FROM customer_addresses a WHERE a.customer_id = cp.id AND a.deleted_at IS NULL) AS address_count
         FROM customer_profiles cp JOIN users u ON u.id = cp.user_id
        WHERE cp.id = $1 AND u.account_type = 'customer' AND cp.deleted_at IS NULL AND u.deleted_at IS NULL`, [customerId]))[0];
    if (!r) throw new NotFoundException('Customer not found');
    const history = await this.ds.query(`SELECT from_status, to_status, reason, changed_by, occurred_at FROM customer_status_history WHERE customer_id = $1 ORDER BY occurred_at DESC LIMIT 20`, [customerId]);
    await this.ds.transaction((m) => this.audit.record(m, { action: 'customer.viewed', actorUserId: actor.userId, actorRoles: [], customerId, ctx }));
    return {
      ...this.item(r, false), userId: r.user_id, marketingOptIn: r.marketing_opt_in, hasProfilePicture: !!r.profile_photo_file_id,
      savedAddressCount: Number(r.address_count), deletionRequested: !!r.deletion_requested_at,
      statusHistory: history.map((h: any) => ({ from: h.from_status, to: h.to_status, reason: h.reason, changedBy: h.changed_by, occurredAt: iso(h.occurred_at)! })),
    };
  }
}
