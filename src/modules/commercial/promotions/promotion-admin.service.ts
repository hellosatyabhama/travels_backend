import { ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { mapFleetDbError } from '../../fleet/fleet-db-errors';
import { badRequest, iso, like, minor, minorOrNull, notFound, unprocessable } from '../common';
import { binder, pageLimit, pageOf } from '../query';
import type { CreatePromotionDto, PromotionQuery, PromotionRuleDto, UpdatePromotionDto } from './promotion.dto';

const COLS = `t.id, t.code, t.name, t.description, t.discount_type, t.discount_bps, t.discount_amount_minor, t.max_discount_minor, t.min_booking_amount_minor, t.valid_from, t.valid_until,
  t.total_redemption_limit, t.per_user_limit, t.status`;

export interface PromotionContext { userId: string; serviceAreaId: string; vehicleCategoryId: string; serviceTypeId: string; routeId: string | null; at: Date }
export interface ValidPromotion { id: string; code: string; discountType: 'percent' | 'flat'; discountBps: number | null; discountAmountMinor: bigint | null; maxDiscountMinor: bigint | null; minBookingAmountMinor: bigint }

/**
 * Promotion configuration and QUOTE-TIME validation. A quotation never reserves or consumes a redemption: the limits are only read here,
 * and Phase 13 must re-validate and then record the redemption inside the booking transaction.
 * Non-applicable codes (unknown, draft, paused, expired, out of scope) all answer with the same code so codes cannot be probed.
 */
@Injectable()
export class PromotionAdminService {
  private readonly maxPage: number;
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, config: ConfigService) {
    this.maxPage = Math.min(100, Math.max(1, Number(config.get('ADMIN_LIST_MAX_PAGE_SIZE', 100)) || 100));
  }
  private async write<T>(fn: (m: EntityManager) => Promise<T>): Promise<T> {
    try { return await this.ds.transaction(fn); } catch (e) { return mapFleetDbError(e); }
  }
  private rec(m: EntityManager, p: AuthPrincipal, ctx: ClientContext, action: string, id: string, before?: Record<string, unknown>, after?: Record<string, unknown>, reason?: string) {
    return this.audit.record(m, { action: `commercial.${action}`, actorUserId: p.userId, entityType: 'promotion', entityId: id, before, after, reason: reason ?? null, ctx });
  }
  private dto = (r: any, rules: PromotionRuleDto[]) => ({
    id: r.id, code: r.code, name: r.name, description: r.description ?? null, discountType: r.discount_type, discountBps: r.discount_bps ?? null, discountAmountMinor: minorOrNull(r.discount_amount_minor),
    maxDiscountMinor: minorOrNull(r.max_discount_minor), minBookingAmountMinor: minor(r.min_booking_amount_minor), validFrom: iso(r.valid_from)!, validUntil: iso(r.valid_until)!,
    totalRedemptionLimit: r.total_redemption_limit ?? null, perUserLimit: r.per_user_limit ?? null, status: r.status, rules,
  });
  private async rulesOf(db: DataSource | EntityManager, id: string): Promise<PromotionRuleDto[]> {
    return (await db.query(`SELECT service_area_id, vehicle_category_id, service_type_id, route_id FROM promotion_rules WHERE promotion_id = $1 ORDER BY id`, [id]))
      .map((x: any) => ({ ...(x.service_area_id && { serviceAreaId: x.service_area_id }), ...(x.vehicle_category_id && { vehicleCategoryId: x.vehicle_category_id }), ...(x.service_type_id && { serviceTypeId: x.service_type_id }), ...(x.route_id && { routeId: x.route_id }) }));
  }
  private async load(db: DataSource | EntityManager, id: string) {
    const r = (await db.query(`SELECT ${COLS} FROM promotions t WHERE t.id = $1 AND t.deleted_at IS NULL`, [id]))[0];
    if (!r) throw notFound('Promotion', 'PROMOTION_NOT_FOUND');
    return this.dto(r, await this.rulesOf(db, id));
  }
  get(id: string) { return this.load(this.ds, id); }

  async list(q: PromotionQuery) {
    const vals: unknown[] = []; const b = binder(vals); const where = ['t.deleted_at IS NULL'];
    if (q.q) where.push(`(t.name ILIKE ${b(`%${like(q.q)}%`)} OR t.code ILIKE $${vals.length})`);
    if (q.status) where.push(`t.status = ${b(q.status)}`);
    return pageOf(this.ds, { select: COLS, from: 'promotions t', where, vals, orderBy: `t.valid_from DESC, t.code ${(q.sortOrder ?? 'asc').toUpperCase()}`, page: q.page, limit: pageLimit(q.limit, this.maxPage) }, (r) => this.dto(r, []));
  }

  private checkValues(d: { discountType: string; discountBps?: number | null; discountAmountMinor?: number | null; maxDiscountMinor?: number | null; validFrom: Date; validUntil: Date }) {
    if (d.discountType === 'percent' && (d.discountBps == null || d.discountAmountMinor != null)) throw unprocessable('PROMOTION_INVALID', 'a percent promotion takes discountBps only');
    if (d.discountType === 'flat' && (d.discountAmountMinor == null || d.discountAmountMinor <= 0 || d.discountBps != null)) throw unprocessable('PROMOTION_INVALID', 'a flat promotion takes a positive discountAmountMinor only');
    if (d.discountType === 'flat' && d.maxDiscountMinor != null) throw unprocessable('PROMOTION_INVALID', 'maxDiscountMinor applies to percent promotions only');
    if (d.validUntil <= d.validFrom) throw unprocessable('INVALID_EFFECTIVE_PERIOD', 'validUntil must be after validFrom');
  }
  private async writeRules(m: EntityManager, id: string, rules: PromotionRuleDto[]) {
    await m.query(`DELETE FROM promotion_rules WHERE promotion_id = $1`, [id]);
    for (const r of rules) {
      const set = [r.serviceAreaId, r.vehicleCategoryId, r.serviceTypeId, r.routeId].filter(Boolean);
      if (set.length !== 1) throw unprocessable('PROMOTION_RULE_INVALID', 'each rule names exactly one of serviceAreaId, vehicleCategoryId, serviceTypeId, routeId');
      const tbl = r.serviceAreaId ? ['service_areas', r.serviceAreaId] : r.vehicleCategoryId ? ['vehicle_categories', r.vehicleCategoryId] : r.serviceTypeId ? ['service_types', r.serviceTypeId] : ['routes', r.routeId];
      if (!(await m.query(`SELECT 1 FROM ${tbl[0]} WHERE id = $1`, [tbl[1]])).length) throw notFound('Rule target', 'PROMOTION_RULE_TARGET_NOT_FOUND');
      await m.query(`INSERT INTO promotion_rules (promotion_id, service_area_id, vehicle_category_id, service_type_id, route_id) VALUES ($1,$2,$3,$4,$5)`,
        [id, r.serviceAreaId ?? null, r.vehicleCategoryId ?? null, r.serviceTypeId ?? null, r.routeId ?? null]);
    }
  }

  create(p: AuthPrincipal, dto: CreatePromotionDto, ctx: ClientContext) {
    const from = new Date(dto.validFrom); const until = new Date(dto.validUntil);
    this.checkValues({ ...dto, validFrom: from, validUntil: until });
    return this.write(async (m) => {
      const r = (await m.query(
        `INSERT INTO promotions (code, name, description, discount_type, discount_bps, discount_amount_minor, max_discount_minor, min_booking_amount_minor, valid_from, valid_until, total_redemption_limit, per_user_limit, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'draft') RETURNING id`,
        [dto.code, dto.name, dto.description ?? null, dto.discountType, dto.discountBps ?? null, dto.discountAmountMinor ?? null, dto.maxDiscountMinor ?? null, dto.minBookingAmountMinor ?? 0, from, until, dto.totalRedemptionLimit ?? null, dto.perUserLimit ?? null]))[0];
      if (dto.rules?.length) await this.writeRules(m, r.id, dto.rules);
      await this.rec(m, p, ctx, 'promotion.created', r.id, undefined, { status: 'draft', discountType: dto.discountType, rules: dto.rules?.length ?? 0 });
      return this.load(m, r.id);
    });
  }
  update(p: AuthPrincipal, id: string, dto: UpdatePromotionDto, ctx: ClientContext) {
    return this.write(async (m) => {
      const cur = (await m.query(`SELECT status, discount_type, discount_bps, discount_amount_minor, max_discount_minor, valid_from, valid_until FROM promotions WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound('Promotion', 'PROMOTION_NOT_FOUND');
      if (cur.status === 'expired') throw new ConflictException({ message: 'PROMOTION_EXPIRED: an expired promotion cannot change', code: 'PROMOTION_EXPIRED' });
      const draftOnly = ['discountBps', 'discountAmountMinor', 'maxDiscountMinor', 'minBookingAmountMinor', 'validFrom', 'totalRedemptionLimit', 'perUserLimit', 'rules'] as const;
      if (cur.status !== 'draft' && draftOnly.some((k) => (dto as any)[k] !== undefined))
        throw new ConflictException({ message: 'PROMOTION_NOT_DRAFT: discount values, scope, limits and the start date change on a draft promotion only', code: 'PROMOTION_NOT_DRAFT' });
      const sets: string[] = []; const vals: unknown[] = [id]; const fields: string[] = [];
      const set = (c: string, v: unknown, n: string) => { vals.push(v); sets.push(`${c} = $${vals.length}`); fields.push(n); };
      for (const [k, c] of [['name', 'name'], ['description', 'description'], ['discountBps', 'discount_bps'], ['discountAmountMinor', 'discount_amount_minor'], ['maxDiscountMinor', 'max_discount_minor'],
        ['minBookingAmountMinor', 'min_booking_amount_minor'], ['totalRedemptionLimit', 'total_redemption_limit'], ['perUserLimit', 'per_user_limit']] as const)
        if ((dto as any)[k] !== undefined) set(c, (dto as any)[k], k);
      const from = dto.validFrom ? new Date(dto.validFrom) : cur.valid_from; const until = dto.validUntil ? new Date(dto.validUntil) : cur.valid_until;
      if (dto.validFrom) set('valid_from', from, 'validFrom');
      if (dto.validUntil) set('valid_until', until, 'validUntil');
      this.checkValues({
        discountType: cur.discount_type, discountBps: dto.discountBps ?? cur.discount_bps, discountAmountMinor: dto.discountAmountMinor ?? (cur.discount_amount_minor == null ? null : Number(cur.discount_amount_minor)),
        maxDiscountMinor: dto.maxDiscountMinor ?? (cur.max_discount_minor == null ? null : Number(cur.max_discount_minor)), validFrom: from, validUntil: until });
      if (dto.rules) { await this.writeRules(m, id, dto.rules); fields.push('rules'); }
      if (!sets.length && !dto.rules) throw badRequest('NO_CHANGES', 'no editable field was supplied');
      if (sets.length) await m.query(`UPDATE promotions SET ${sets.join(', ')} WHERE id = $1`, vals);
      await this.rec(m, p, ctx, 'promotion.updated', id, undefined, { fields });
      return this.load(m, id);
    });
  }
  setStatus(p: AuthPrincipal, id: string, to: 'active' | 'paused' | 'expired', reason: string | undefined, ctx: ClientContext) {
    const allowed: Record<string, string[]> = { active: ['draft', 'paused'], paused: ['active'], expired: ['draft', 'active', 'paused'] };
    return this.write(async (m) => {
      const cur = (await m.query(`SELECT status, valid_until FROM promotions WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound('Promotion', 'PROMOTION_NOT_FOUND');
      if (!allowed[to].includes(cur.status)) throw new ConflictException({ message: `INVALID_STATUS_TRANSITION: cannot move a ${cur.status} promotion to ${to}`, code: 'INVALID_STATUS_TRANSITION' });
      if (to === 'active' && new Date(cur.valid_until) <= new Date()) throw unprocessable('PROMOTION_PERIOD_ELAPSED', 'the validity period has already ended');
      await m.query(`UPDATE promotions SET status = $2 WHERE id = $1`, [id, to]);
      await this.rec(m, p, ctx, `promotion.${to === 'active' ? 'activated' : to}`, id, { status: cur.status }, { status: to }, reason);
      await this.audit.publish(m, 'commercial.promotion.status_changed', 'promotion', id, { status: to });
      return this.load(m, id);
    });
  }

  /**
   * Quote-time check inside the caller's transaction. With `lock` (quotation creation, a write transaction) the promotion row is taken FOR SHARE so a
   * concurrent pause or retirement either waits or is seen. Search and estimates run in a READ ONLY snapshot, where a row lock is not allowed: they read only.
   */
  async validateForQuote(m: EntityManager, code: string, c: PromotionContext, lock = false): Promise<ValidPromotion> {
    const generic = () => unprocessable('PROMOTION_NOT_APPLICABLE', 'this promotion code cannot be applied to this journey');
    const r = (await m.query(`SELECT ${COLS} FROM promotions t WHERE t.code = $1 AND t.deleted_at IS NULL${lock ? ' FOR SHARE' : ''}`, [code.trim().toUpperCase()]))[0];
    if (!r || r.status !== 'active' || new Date(r.valid_from) > c.at || new Date(r.valid_until) <= c.at) throw generic();
    const rules: any[] = await m.query(`SELECT service_area_id, vehicle_category_id, service_type_id, route_id FROM promotion_rules WHERE promotion_id = $1`, [r.id]);
    const dims: Array<[string, string | null]> = [['service_area_id', c.serviceAreaId], ['vehicle_category_id', c.vehicleCategoryId], ['service_type_id', c.serviceTypeId], ['route_id', c.routeId]];
    for (const [col, value] of dims) {
      const scoped = rules.filter((x) => x[col]);
      if (scoped.length && !scoped.some((x) => x[col] === value)) throw generic();
    }
    if (r.total_redemption_limit != null) {
      const n = Number((await m.query(`SELECT count(*) AS n FROM promotion_redemptions WHERE promotion_id = $1 AND status IN ('reserved','redeemed')`, [r.id]))[0].n);
      if (n >= r.total_redemption_limit) throw generic();
    }
    if (r.per_user_limit != null) {
      const n = Number((await m.query(`SELECT count(*) AS n FROM promotion_redemptions WHERE promotion_id = $1 AND user_id = $2 AND status IN ('reserved','redeemed')`, [r.id, c.userId]))[0].n);
      if (n >= r.per_user_limit) throw generic();
    }
    return {
      id: r.id, code: r.code, discountType: r.discount_type, discountBps: r.discount_bps ?? null, discountAmountMinor: r.discount_amount_minor == null ? null : BigInt(r.discount_amount_minor),
      maxDiscountMinor: r.max_discount_minor == null ? null : BigInt(r.max_discount_minor), minBookingAmountMinor: BigInt(r.min_booking_amount_minor),
    };
  }
}
