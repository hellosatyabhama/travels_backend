import { maskIdentifier, SENSITIVE_FIELDS } from '../../../infrastructure/sensitive/sensitive-fields';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { maskEmail, maskMobile } from '../../auth/identifiers/identifier.util';
import { returnedRows } from '../../auth/crypto/db-rows';
import { paginate } from '../../../common/utils/pagination.util';
import { FleetAuditService } from '../fleet-audit.service';
import { mapFleetDbError } from '../fleet-db-errors';
import type { CreatePartnerDto, PartnerDetailDto, PartnerListDto, PartnerListItemDto, PartnerQueryDto, PartnerStatusResultDto, UpdatePartnerDto } from '../dto/partner.dto';
import { ACTION_AUDIT, PARTNER_RULES, allowedActions, nextState, type PartnerAction, type PartnerState } from './partner-transitions';

const SORT: Record<NonNullable<PartnerQueryDto['sortBy']>, string> = {
  createdAt: 'p.created_at', legalName: 'p.legal_name', approvalStatus: 'p.approval_status', operationalStatus: 'p.operational_status',
};
const COLS = `p.id, p.partner_type, p.legal_name, p.trade_name, p.gstin, p.pan_last4, (p.pan_encrypted IS NOT NULL) AS pan_present, p.contact_name, p.contact_email, p.contact_phone,
              p.approval_status, p.operational_status, p.self_service_enabled, p.approved_by, p.approved_at, p.created_at, p.updated_at`;
const iso = (d: Date | string | null): string | null => (d ? new Date(d).toISOString() : null);
/** Escapes LIKE metacharacters so user input is only ever matched literally. */
const like = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
// PAN is masked from its stored tail: the ciphertext is never selected into an API path and plaintext is never read.
const maskPan = (r: { pan_last4: string | null; pan_present: boolean }): string | null => maskIdentifier(SENSITIVE_FIELDS['fleet_partner.pan'], { last4: r.pan_last4, present: !!r.pan_present });
const PARTNER = 'fleet_partner';

/**
 * Administration of fleet partners (platform staff only; partner self-service is not part of this release).
 *
 * Security properties:
 *  - every query excludes soft-deleted rows and never selects anything beyond the partner's own columns
 *  - lists mask contact data; the detail view returns it in full and writes a `fleet.partner.viewed` audit row
 *  - PAN is never returned in full and is never accepted (see CreatePartnerDto); contact data, tax identifiers and
 *    names never enter audit values or event payloads (field names and states only)
 *  - writes lock the partner row (`FOR UPDATE`) and run in one transaction with their audit row and outbox event
 */
@Injectable()
export class AdminPartnersService {
  private readonly maxPage: number;
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, config: ConfigService) {
    this.maxPage = Math.min(100, Math.max(1, Number(config.get('ADMIN_LIST_MAX_PAGE_SIZE', 100)) || 100));
  }

  async list(q: PartnerQueryDto): Promise<PartnerListDto> {
    if (q.createdFrom && q.createdTo && new Date(q.createdFrom) > new Date(q.createdTo)) throw new BadRequestException('createdFrom must not be after createdTo');
    const limit = Math.min(q.limit, this.maxPage);
    const where: string[] = ['p.deleted_at IS NULL'];
    const vals: unknown[] = [];
    const bind = (v: unknown) => { vals.push(v); return `$${vals.length}`; };
    if (q.q) {
      const lit = bind(`%${like(q.q)}%`);
      const gstin = bind(`${like(q.q.toUpperCase())}%`);
      where.push(`(p.legal_name ILIKE ${lit} OR p.trade_name ILIKE ${lit} OR p.contact_name ILIKE ${lit} OR p.gstin LIKE ${gstin})`);
    }
    if (q.partnerType) where.push(`p.partner_type = ${bind(q.partnerType)}`);
    if (q.approvalStatus) where.push(`p.approval_status = ${bind(q.approvalStatus)}`);
    if (q.operationalStatus) where.push(`p.operational_status = ${bind(q.operationalStatus)}`);
    if (q.createdFrom) where.push(`p.created_at >= ${bind(q.createdFrom)}`);
    if (q.createdTo) where.push(`p.created_at <= ${bind(q.createdTo)}`);
    const from = `FROM fleet_partners p WHERE ${where.join(' AND ')}`;
    const dir = q.sortOrder === 'asc' ? 'ASC' : 'DESC';
    const total = Number((await this.ds.query(`SELECT count(*) AS n ${from}`, vals))[0].n);
    // Deterministic order: the chosen column, then the unique partner id as tie-breaker.
    const rows = await this.ds.query(
      `SELECT ${COLS} ${from} ORDER BY ${SORT[q.sortBy ?? 'createdAt']} ${dir}, p.id ASC LIMIT ${bind(limit)} OFFSET ${bind((q.page - 1) * limit)}`, vals);
    return paginate(rows.map((r: any) => this.item(r)), total, q.page, limit) as PartnerListDto;
  }

  async get(actor: AuthPrincipal, id: string, ctx: ClientContext): Promise<PartnerDetailDto> {
    const r = (await this.ds.query(`SELECT ${COLS} FROM fleet_partners p WHERE p.id = $1 AND p.deleted_at IS NULL`, [id]))[0];
    if (!r) throw new NotFoundException({ message: 'Fleet partner not found', code: 'PARTNER_NOT_FOUND' });
    await this.ds.transaction((m) => this.audit.record(m, { action: 'fleet.partner.viewed', actorUserId: actor.userId, entityType: PARTNER, entityId: id, ctx }));
    return this.detail(r);
  }

  async create(actor: AuthPrincipal, dto: CreatePartnerDto, ctx: ClientContext): Promise<PartnerDetailDto> {
    try {
      return await this.ds.transaction(async (m) => {
        const r = (await m.query(
          `INSERT INTO fleet_partners (partner_type, legal_name, trade_name, gstin, contact_name, contact_email, contact_phone)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           RETURNING id, partner_type, legal_name, trade_name, gstin, pan_last4, (pan_encrypted IS NOT NULL) AS pan_present, contact_name, contact_email, contact_phone, approval_status, operational_status,
                     self_service_enabled, approved_by, approved_at, created_at, updated_at`,
          [dto.partnerType, dto.legalName, dto.tradeName ?? null, dto.gstin ?? null, dto.contactName, dto.contactEmail ?? null, dto.contactPhone],
        ))[0];
        await this.audit.record(m, {
          action: 'fleet.partner.created', actorUserId: actor.userId, entityType: PARTNER, entityId: r.id, ctx,
          after: { partnerType: r.partner_type, approvalStatus: r.approval_status, operationalStatus: r.operational_status },
        });
        await this.audit.publish(m, 'fleet.partner.created', PARTNER, r.id, { partnerId: r.id, partnerType: r.partner_type, approvalStatus: r.approval_status, operationalStatus: r.operational_status });
        return this.detail(r);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  async update(actor: AuthPrincipal, id: string, dto: UpdatePartnerDto, ctx: ClientContext): Promise<PartnerDetailDto> {
    const columns: Record<keyof UpdatePartnerDto, string> = {
      legalName: 'legal_name', tradeName: 'trade_name', gstin: 'gstin', contactName: 'contact_name', contactEmail: 'contact_email', contactPhone: 'contact_phone',
    };
    const wanted = (Object.keys(columns) as (keyof UpdatePartnerDto)[]).filter((k) => dto[k] !== undefined);
    if (!wanted.length) throw new BadRequestException({ message: 'No editable field was supplied', code: 'NO_CHANGES' });
    try {
      return await this.ds.transaction(async (m) => {
        const cur = (await m.query(`SELECT ${COLS} FROM fleet_partners p WHERE p.id = $1 AND p.deleted_at IS NULL FOR UPDATE`, [id]))[0];
        if (!cur) throw new NotFoundException({ message: 'Fleet partner not found', code: 'PARTNER_NOT_FOUND' });
        const changed = wanted.filter((k) => (dto[k] ?? null) !== (cur[columns[k]] ?? null));
        if (!changed.length) return this.detail(cur); // idempotent: nothing differs, no audit noise
        const sets = changed.map((k, i) => `${columns[k]} = $${i + 2}`).join(', ');
        const r = returnedRows<any>(await m.query(
          `UPDATE fleet_partners SET ${sets} WHERE id = $1 RETURNING id, partner_type, legal_name, trade_name, gstin, pan_last4, (pan_encrypted IS NOT NULL) AS pan_present, contact_name, contact_email, contact_phone,
             approval_status, operational_status, self_service_enabled, approved_by, approved_at, created_at, updated_at`,
          [id, ...changed.map((k) => dto[k] ?? null)],
        ))[0];
        // Field NAMES only: the values (names, phone numbers, e-mail addresses, GSTIN) stay out of audit rows and events.
        await this.audit.record(m, { action: 'fleet.partner.updated', actorUserId: actor.userId, entityType: PARTNER, entityId: id, ctx, after: { fields: changed.join(',') } });
        await this.audit.publish(m, 'fleet.partner.updated', PARTNER, id, { partnerId: id, fields: changed });
        return this.detail(r);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  /** Approval and operational status changes (see partner-transitions.ts for the table). */
  async act(actor: AuthPrincipal, id: string, action: PartnerAction, reason: string | undefined, ctx: ClientContext): Promise<PartnerStatusResultDto> {
    const rule = PARTNER_RULES[action];
    if (!rule) throw new NotFoundException();
    if (rule.reasonRequired && !reason) throw new BadRequestException({ message: `A reason is required to ${action} a partner`, code: 'REASON_REQUIRED' });
    return this.ds.transaction(async (m) => {
      const cur = (await m.query(`SELECT id, approval_status, operational_status FROM fleet_partners WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]))[0];
      if (!cur) throw new NotFoundException({ message: 'Fleet partner not found', code: 'PARTNER_NOT_FOUND' });
      const from: PartnerState = { approval: cur.approval_status, operational: cur.operational_status };
      const to = nextState(action, from);
      if (!to) {
        const allowed = allowedActions(from);
        // The global exception filter keeps only code and message, so the allowed actions are part of the message.
        throw new ConflictException({
          message: `A partner that is ${from.approval} / ${from.operational} cannot be ${ACTION_AUDIT[action]}. ${allowed.length ? `Allowed actions: ${allowed.join(', ')}.` : 'No further actions are possible.'}`,
          code: 'PARTNER_INVALID_TRANSITION',
        });
      }
      const approving = action === 'approve';
      await m.query(
        `UPDATE fleet_partners SET approval_status = $2, operational_status = $3,
                approved_by = CASE WHEN $4 THEN $5::uuid ELSE approved_by END,
                approved_at = CASE WHEN $4 THEN now() ELSE approved_at END
          WHERE id = $1`,
        [id, to.approval, to.operational, approving, actor.userId],
      );
      await this.audit.record(m, {
        action: `fleet.partner.${ACTION_AUDIT[action]}`, actorUserId: actor.userId, entityType: PARTNER, entityId: id, reason: reason ?? null, ctx,
        before: { approvalStatus: from.approval, operationalStatus: from.operational },
        after: { approvalStatus: to.approval, operationalStatus: to.operational },
      });
      await this.audit.publish(m, 'fleet.partner.status_changed', PARTNER, id, {
        partnerId: id, action, approvalFrom: from.approval, approvalTo: to.approval, operationalFrom: from.operational, operationalTo: to.operational,
      });
      return { id, approvalStatus: to.approval, operationalStatus: to.operational, allowedActions: allowedActions(to) };
    });
  }

  // ───────── mapping ─────────
  private item(r: any): PartnerListItemDto {
    return {
      id: r.id, partnerType: r.partner_type, legalName: r.legal_name, tradeName: r.trade_name, gstin: r.gstin, contactName: r.contact_name,
      contactEmail: r.contact_email ? maskEmail(r.contact_email) : null, contactPhone: maskMobile(r.contact_phone),
      approvalStatus: r.approval_status, operationalStatus: r.operational_status, panMasked: maskPan(r), createdAt: iso(r.created_at)!,
    };
  }

  private detail(r: any): PartnerDetailDto {
    return {
      id: r.id, partnerType: r.partner_type, legalName: r.legal_name, tradeName: r.trade_name, gstin: r.gstin, contactName: r.contact_name,
      contactEmail: r.contact_email, contactPhone: r.contact_phone, approvalStatus: r.approval_status, operationalStatus: r.operational_status,
      panMasked: maskPan(r), approvedBy: r.approved_by, approvedAt: iso(r.approved_at), selfServiceEnabled: r.self_service_enabled,
      allowedActions: allowedActions({ approval: r.approval_status, operational: r.operational_status }),
      createdAt: iso(r.created_at)!, updatedAt: iso(r.updated_at)!,
    };
  }
}
