import { createHash } from 'node:crypto';
import { ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { mapFleetDbError } from '../../fleet/fleet-db-errors';
import { badRequest, day, iso, like, minor, minorOrNull, notFound, unprocessable } from '../common';
import { binder, pageLimit, pageOf } from '../query';
import type { CreateTariffPlanDto, CreateTariffVersionDto, CreateTaxRateDto, TariffPlanQuery, TaxRateQuery, UpdateTariffPlanDto, UpdateTariffVersionDto } from './tariff.dto';

const dirOf = (o?: string) => ((o ?? 'asc') === 'desc' ? 'DESC' : 'ASC');
const VERSION_COLS = `v.id, v.tariff_plan_id, v.version_number, v.status, v.effective_from, v.effective_until, v.currency, v.base_fare_minor, v.per_km_minor, v.per_hour_minor,
  v.minimum_billing_minor, v.included_km, v.included_hours, v.min_km_per_day, v.extra_km_minor, v.extra_hour_minor, v.driver_allowance_per_day_minor,
  to_char(v.night_window_start, 'HH24:MI') AS night_window_start, to_char(v.night_window_end, 'HH24:MI') AS night_window_end, v.night_charge_minor, v.waiting_free_minutes,
  v.waiting_per_minute_minor, v.toll_handling, v.parking_handling, v.distance_basis, v.platform_fee_minor, v.published_at, v.content_sha256`;
/** DTO field -> column. The same list drives create, update and the publication hash, so they cannot drift apart. */
const VERSION_FIELDS: Array<[string, string, 'int' | 'text']> = [
  ['baseFareMinor', 'base_fare_minor', 'int'], ['perKmMinor', 'per_km_minor', 'int'], ['perHourMinor', 'per_hour_minor', 'int'], ['minimumBillingMinor', 'minimum_billing_minor', 'int'],
  ['includedKm', 'included_km', 'int'], ['includedHours', 'included_hours', 'int'], ['minKmPerDay', 'min_km_per_day', 'int'], ['extraKmMinor', 'extra_km_minor', 'int'],
  ['extraHourMinor', 'extra_hour_minor', 'int'], ['driverAllowancePerDayMinor', 'driver_allowance_per_day_minor', 'int'], ['nightWindowStart', 'night_window_start', 'text'],
  ['nightWindowEnd', 'night_window_end', 'text'], ['nightChargeMinor', 'night_charge_minor', 'int'], ['waitingFreeMinutes', 'waiting_free_minutes', 'int'],
  ['waitingPerMinuteMinor', 'waiting_per_minute_minor', 'int'], ['tollHandling', 'toll_handling', 'text'], ['parkingHandling', 'parking_handling', 'text'],
  ['distanceBasis', 'distance_basis', 'text'], ['platformFeeMinor', 'platform_fee_minor', 'int'],
];

/**
 * Tariff configuration: plans (the applicability envelope), versions (the priced content) and tax rates.
 *
 *  - a plan is draft -> active -> archived; an ACTIVE plan needs at least one published version; two active plans cannot share an envelope
 *  - a version is draft -> published -> retired. Publishing freezes it (database trigger) and stores a SHA-256 over the priced content,
 *    so a quotation can prove which numbers it used. A published version never changes; a new one is created instead
 *  - retiring a version stops NEW quotations from using it; quotations already issued stay valid until they expire
 *  - lock order: plan, then version
 *  - nothing here invents a value: every amount is supplied by an administrator, and a version that prices nothing cannot be published
 */
@Injectable()
export class TariffAdminService {
  private readonly maxPage: number;
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, config: ConfigService) {
    this.maxPage = Math.min(100, Math.max(1, Number(config.get('ADMIN_LIST_MAX_PAGE_SIZE', 100)) || 100));
  }
  private async write<T>(fn: (m: EntityManager) => Promise<T>): Promise<T> {
    try { return await this.ds.transaction(fn); } catch (e) { return mapFleetDbError(e); }
  }
  private rec(m: EntityManager, p: AuthPrincipal, ctx: ClientContext, action: string, entityType: string, id: string, before?: Record<string, unknown>, after?: Record<string, unknown>, reason?: string) {
    return this.audit.record(m, { action: `commercial.${action}`, actorUserId: p.userId, entityType, entityId: id, before, after, reason: reason ?? null, ctx });
  }

  /* ============================================================ plans */
  private PLAN = `t.id, t.code, t.name, t.service_type_id, t.service_area_id, t.vehicle_category_id, t.route_id, t.package_id, t.status, t.priority,
    (SELECT count(*)::int FROM tariff_versions v WHERE v.tariff_plan_id = t.id AND v.status = 'published') AS published_versions`;
  private planDto = (r: any) => ({
    id: r.id, code: r.code, name: r.name, serviceTypeId: r.service_type_id, serviceAreaId: r.service_area_id ?? null, vehicleCategoryId: r.vehicle_category_id ?? null,
    routeId: r.route_id ?? null, packageId: r.package_id ?? null, status: r.status, priority: Number(r.priority), publishedVersions: r.published_versions,
  });
  listPlans(q: TariffPlanQuery) {
    const vals: unknown[] = []; const b = binder(vals); const where = ['t.deleted_at IS NULL'];
    if (q.q) where.push(`(t.name ILIKE ${b(`%${like(q.q)}%`)} OR t.code ILIKE $${vals.length})`);
    for (const [k, c] of [['status', 'status'], ['serviceTypeId', 'service_type_id'], ['serviceAreaId', 'service_area_id'], ['vehicleCategoryId', 'vehicle_category_id'], ['routeId', 'route_id'], ['packageId', 'package_id']] as const)
      if ((q as any)[k]) where.push(`t.${c} = ${b((q as any)[k])}`);
    return pageOf(this.ds, { select: this.PLAN, from: 'tariff_plans t', where, vals, orderBy: `t.code ${dirOf(q.sortOrder)}`, page: q.page, limit: pageLimit(q.limit, this.maxPage) }, this.planDto);
  }
  async getPlan(id: string) {
    const r = (await this.ds.query(`SELECT ${this.PLAN} FROM tariff_plans t WHERE t.id = $1 AND t.deleted_at IS NULL`, [id]))[0];
    if (!r) throw notFound('Tariff plan', 'TARIFF_PLAN_NOT_FOUND');
    return this.planDto(r);
  }
  createPlan(p: AuthPrincipal, dto: CreateTariffPlanDto, ctx: ClientContext) {
    return this.write(async (m) => {
      const st = (await m.query(`SELECT billing_basis FROM service_types WHERE id = $1`, [dto.serviceTypeId]))[0];
      if (!st) throw notFound('Service type', 'SERVICE_TYPE_NOT_FOUND');
      if (dto.serviceAreaId && !(await m.query(`SELECT 1 FROM service_areas WHERE id = $1 AND deleted_at IS NULL`, [dto.serviceAreaId])).length) throw notFound('Service area', 'SERVICE_AREA_NOT_FOUND');
      if (dto.vehicleCategoryId && !(await m.query(`SELECT 1 FROM vehicle_categories WHERE id = $1 AND deleted_at IS NULL`, [dto.vehicleCategoryId])).length) throw notFound('Vehicle category', 'CATEGORY_NOT_FOUND');
      if (dto.routeId) {
        const rt = (await m.query(`SELECT service_type_id FROM routes WHERE id = $1 AND deleted_at IS NULL`, [dto.routeId]))[0];
        if (!rt) throw notFound('Route', 'ROUTE_NOT_FOUND');
        if (rt.service_type_id && rt.service_type_id !== dto.serviceTypeId) throw unprocessable('TARIFF_SCOPE_MISMATCH', 'the route belongs to another service type');
      }
      const byPackage = ['hourly', 'package'].includes(st.billing_basis);
      if (dto.packageId) {
        const pk = (await m.query(`SELECT service_type_id FROM travel_packages WHERE id = $1 AND deleted_at IS NULL`, [dto.packageId]))[0];
        if (!pk) throw notFound('Travel package', 'PACKAGE_NOT_FOUND');
        if (pk.service_type_id !== dto.serviceTypeId) throw unprocessable('TARIFF_SCOPE_MISMATCH', 'the package belongs to another service type');
      }
      if (byPackage && !dto.packageId) throw unprocessable('TARIFF_PACKAGE_REQUIRED', 'an hourly or package service type needs a tariff plan bound to one package');
      if (!byPackage && dto.packageId) throw unprocessable('TARIFF_SCOPE_MISMATCH', 'a distance-billed service type has no packages');
      const r = (await m.query(
        `INSERT INTO tariff_plans (code, name, service_type_id, service_area_id, vehicle_category_id, route_id, package_id, status, priority)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'draft',$8) RETURNING id`,
        [dto.code, dto.name, dto.serviceTypeId, dto.serviceAreaId ?? null, dto.vehicleCategoryId ?? null, dto.routeId ?? null, dto.packageId ?? null, dto.priority ?? 0]))[0];
      await this.rec(m, p, ctx, 'tariff_plan.created', 'tariff_plan', r.id, undefined, { status: 'draft' });
      return this.planDto((await m.query(`SELECT ${this.PLAN} FROM tariff_plans t WHERE t.id = $1`, [r.id]))[0]);
    });
  }
  updatePlan(p: AuthPrincipal, id: string, dto: UpdateTariffPlanDto, ctx: ClientContext) {
    return this.write(async (m) => {
      const cur = (await m.query(`SELECT status FROM tariff_plans WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound('Tariff plan', 'TARIFF_PLAN_NOT_FOUND');
      if (cur.status === 'archived') throw new ConflictException({ message: 'TARIFF_PLAN_ARCHIVED: an archived plan cannot change', code: 'TARIFF_PLAN_ARCHIVED' });
      if (dto.priority !== undefined && cur.status !== 'draft') throw new ConflictException({ message: 'TARIFF_PLAN_NOT_DRAFT: priority changes precedence and is editable on a draft plan only', code: 'TARIFF_PLAN_NOT_DRAFT' });
      const sets: string[] = []; const vals: unknown[] = [id]; const fields: string[] = [];
      if (dto.name !== undefined) { vals.push(dto.name); sets.push(`name = $${vals.length}`); fields.push('name'); }
      if (dto.priority !== undefined) { vals.push(dto.priority); sets.push(`priority = $${vals.length}`); fields.push('priority'); }
      if (!sets.length) throw badRequest('NO_CHANGES', 'no editable field was supplied');
      await m.query(`UPDATE tariff_plans SET ${sets.join(', ')} WHERE id = $1`, vals);
      await this.rec(m, p, ctx, 'tariff_plan.updated', 'tariff_plan', id, undefined, { fields });
      return this.planDto((await m.query(`SELECT ${this.PLAN} FROM tariff_plans t WHERE t.id = $1`, [id]))[0]);
    });
  }
  setPlanStatus(p: AuthPrincipal, id: string, to: 'active' | 'archived', reason: string | undefined, ctx: ClientContext) {
    return this.write(async (m) => {
      const cur = (await m.query(`SELECT status FROM tariff_plans WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound('Tariff plan', 'TARIFF_PLAN_NOT_FOUND');
      const ok = (to === 'active' && cur.status === 'draft') || (to === 'archived' && cur.status !== 'archived');
      if (!ok) throw new ConflictException({ message: `INVALID_STATUS_TRANSITION: cannot move a ${cur.status} plan to ${to}`, code: 'INVALID_STATUS_TRANSITION' });
      if (to === 'active' && !(await m.query(`SELECT 1 FROM tariff_versions WHERE tariff_plan_id = $1 AND status = 'published' LIMIT 1`, [id])).length)
        throw unprocessable('TARIFF_NO_PUBLISHED_VERSION', 'publish at least one version before activating the plan');
      await m.query(`UPDATE tariff_plans SET status = $2 WHERE id = $1`, [id, to]);
      await this.rec(m, p, ctx, `tariff_plan.${to === 'active' ? 'activated' : 'archived'}`, 'tariff_plan', id, { status: cur.status }, { status: to }, reason);
      await this.audit.publish(m, 'commercial.tariff_plan.status_changed', 'tariff_plan', id, { status: to });
      return this.planDto((await m.query(`SELECT ${this.PLAN} FROM tariff_plans t WHERE t.id = $1`, [id]))[0]);
    });
  }

  /* ============================================================ versions */
  private verDto = (r: any) => ({
    id: r.id, tariffPlanId: r.tariff_plan_id, versionNumber: r.version_number, status: r.status, effectiveFrom: iso(r.effective_from)!, effectiveUntil: iso(r.effective_until), currency: r.currency,
    baseFareMinor: minor(r.base_fare_minor), perKmMinor: minor(r.per_km_minor), perHourMinor: minor(r.per_hour_minor), minimumBillingMinor: minor(r.minimum_billing_minor),
    includedKm: r.included_km ?? null, includedHours: r.included_hours ?? null, minKmPerDay: r.min_km_per_day ?? null, extraKmMinor: minor(r.extra_km_minor), extraHourMinor: minor(r.extra_hour_minor),
    driverAllowancePerDayMinor: minor(r.driver_allowance_per_day_minor), nightWindowStart: r.night_window_start ?? null, nightWindowEnd: r.night_window_end ?? null,
    nightChargeMinor: minor(r.night_charge_minor), waitingFreeMinutes: r.waiting_free_minutes, waitingPerMinuteMinor: minor(r.waiting_per_minute_minor),
    tollHandling: r.toll_handling, parkingHandling: r.parking_handling, distanceBasis: r.distance_basis, platformFeeMinor: minor(r.platform_fee_minor),
    publishedAt: iso(r.published_at), contentHash: r.content_sha256 ?? null,
  });
  async listVersions(planId: string) {
    await this.getPlan(planId);
    return (await this.ds.query(`SELECT ${VERSION_COLS} FROM tariff_versions v WHERE v.tariff_plan_id = $1 ORDER BY v.version_number DESC`, [planId])).map(this.verDto);
  }
  async getVersion(id: string) {
    const r = (await this.ds.query(`SELECT ${VERSION_COLS} FROM tariff_versions v WHERE v.id = $1`, [id]))[0];
    if (!r) throw notFound('Tariff version', 'TARIFF_VERSION_NOT_FOUND');
    return this.verDto(r);
  }
  private period(from: string | undefined, until: string | null | undefined, cur?: { from: Date; until: Date | null }) {
    const f = from ? new Date(from) : cur!.from;
    const u = until === undefined ? cur?.until ?? null : until === null ? null : new Date(until);
    if (u && u <= f) throw unprocessable('INVALID_EFFECTIVE_PERIOD', 'effectiveUntil must be after effectiveFrom');
    return { f, u };
  }
  private checkWindow(w: { nightWindowStart?: string | null; nightWindowEnd?: string | null }) {
    if ((w.nightWindowStart == null) !== (w.nightWindowEnd == null)) throw unprocessable('INVALID_NIGHT_WINDOW', 'set both nightWindowStart and nightWindowEnd, or neither');
  }
  createVersion(p: AuthPrincipal, planId: string, dto: CreateTariffVersionDto, ctx: ClientContext) {
    this.checkWindow(dto);
    return this.write(async (m) => {
      const plan = (await m.query(`SELECT status FROM tariff_plans WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [planId]))[0];
      if (!plan) throw notFound('Tariff plan', 'TARIFF_PLAN_NOT_FOUND');
      if (plan.status === 'archived') throw new ConflictException({ message: 'TARIFF_PLAN_ARCHIVED: an archived plan takes no new version', code: 'TARIFF_PLAN_ARCHIVED' });
      const { f, u } = this.period(dto.effectiveFrom, dto.effectiveUntil);
      const next = (await m.query(`SELECT COALESCE(MAX(version_number), 0) + 1 AS n FROM tariff_versions WHERE tariff_plan_id = $1`, [planId]))[0].n;
      const cols = ['tariff_plan_id', 'version_number', 'status', 'effective_from', 'effective_until']; const vals: unknown[] = [planId, next, 'draft', f, u];
      for (const [k, c] of VERSION_FIELDS) if ((dto as any)[k] !== undefined) { cols.push(c); vals.push((dto as any)[k]); }
      const r = (await m.query(`INSERT INTO tariff_versions (${cols.join(', ')}) VALUES (${vals.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, vals))[0];
      await this.rec(m, p, ctx, 'tariff_version.created', 'tariff_version', r.id, undefined, { versionNumber: Number(next), status: 'draft' });
      return this.verDto((await m.query(`SELECT ${VERSION_COLS} FROM tariff_versions v WHERE v.id = $1`, [r.id]))[0]);
    });
  }
  updateVersion(p: AuthPrincipal, id: string, dto: UpdateTariffVersionDto, ctx: ClientContext) {
    return this.write(async (m) => {
      const head = (await m.query(`SELECT tariff_plan_id FROM tariff_versions WHERE id = $1`, [id]))[0];
      if (!head) throw notFound('Tariff version', 'TARIFF_VERSION_NOT_FOUND');
      await m.query(`SELECT 1 FROM tariff_plans WHERE id = $1 FOR UPDATE`, [head.tariff_plan_id]); // plan first, then version
      const cur = (await m.query(`SELECT status, effective_from, effective_until, night_window_start, night_window_end FROM tariff_versions WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (cur.status !== 'draft') throw new ConflictException({ message: 'TARIFF_VERSION_IMMUTABLE: only a draft version can be edited; create a new version instead', code: 'TARIFF_VERSION_IMMUTABLE' });
      this.checkWindow({ nightWindowStart: dto.nightWindowStart !== undefined ? dto.nightWindowStart : cur.night_window_start, nightWindowEnd: dto.nightWindowEnd !== undefined ? dto.nightWindowEnd : cur.night_window_end });
      const sets: string[] = []; const vals: unknown[] = [id]; const fields: string[] = [];
      for (const [k, c] of VERSION_FIELDS) if ((dto as any)[k] !== undefined) { vals.push((dto as any)[k]); sets.push(`${c} = $${vals.length}`); fields.push(k); }
      if (dto.effectiveFrom !== undefined || dto.effectiveUntil !== undefined) {
        const { f, u } = this.period(dto.effectiveFrom, dto.effectiveUntil, { from: cur.effective_from, until: cur.effective_until });
        vals.push(f, u); sets.push(`effective_from = $${vals.length - 1}`, `effective_until = $${vals.length}`); fields.push('effectivePeriod');
      }
      if (!sets.length) throw badRequest('NO_CHANGES', 'no editable field was supplied');
      await m.query(`UPDATE tariff_versions SET ${sets.join(', ')} WHERE id = $1`, vals);
      await this.rec(m, p, ctx, 'tariff_version.updated', 'tariff_version', id, undefined, { fields });
      return this.verDto((await m.query(`SELECT ${VERSION_COLS} FROM tariff_versions v WHERE v.id = $1`, [id]))[0]);
    });
  }
  publishVersion(p: AuthPrincipal, id: string, reason: string | undefined, ctx: ClientContext) {
    return this.write(async (m) => {
      const head = (await m.query(`SELECT tariff_plan_id FROM tariff_versions WHERE id = $1`, [id]))[0];
      if (!head) throw notFound('Tariff version', 'TARIFF_VERSION_NOT_FOUND');
      const plan = (await m.query(
        `SELECT pl.status, pl.package_id, st.billing_basis FROM tariff_plans pl JOIN service_types st ON st.id = pl.service_type_id WHERE pl.id = $1 FOR UPDATE OF pl`, [head.tariff_plan_id]))[0];
      const v = (await m.query(`SELECT ${VERSION_COLS}, v.night_window_start AS nws FROM tariff_versions v WHERE v.id = $1 FOR UPDATE OF v`, [id]))[0];
      if (v.status !== 'draft') throw new ConflictException({ message: `INVALID_STATUS_TRANSITION: a ${v.status} version cannot be published`, code: 'INVALID_STATUS_TRANSITION' });
      if (plan.status === 'archived') throw new ConflictException({ message: 'TARIFF_PLAN_ARCHIVED: an archived plan cannot publish', code: 'TARIFF_PLAN_ARCHIVED' });
      const problems: string[] = [];
      if (v.toll_handling === 'estimated' || v.parking_handling === 'estimated') problems.push("toll and parking cannot be 'estimated' (no estimate source exists): use included or payable_at_actual");
      if (v.distance_basis !== 'pickup_to_drop') problems.push('only the pickup_to_drop distance basis is supported');
      if ((v.night_window_start == null) !== (v.night_window_end == null)) problems.push('the night window needs both a start and an end');
      if (minor(v.night_charge_minor) > 0 && v.night_window_start == null) problems.push('a night charge needs a night window');
      const byPackage = ['hourly', 'package'].includes(plan.billing_basis);
      if (byPackage) {
        if (!plan.package_id) problems.push('this service type is priced per package: the plan needs a package');
        if (minor(v.per_hour_minor) <= 0 && minor(v.base_fare_minor) <= 0) problems.push('set a base fare or an hourly rate');
      } else if (minor(v.per_km_minor) <= 0 && minor(v.base_fare_minor) <= 0) problems.push('set a base fare or a per-km rate');
      if (problems.length) throw unprocessable('TARIFF_INCOMPLETE', problems.join('; '));
      const content = VERSION_FIELDS.map(([k]) => [k, (this.verDto(v) as any)[k]]);
      const sha = createHash('sha256').update(JSON.stringify({ plan: head.tariff_plan_id, version: v.version_number, from: iso(v.effective_from), until: iso(v.effective_until), content })).digest('hex');
      await m.query(`UPDATE tariff_versions SET status = 'published', published_at = now(), published_by = $2, content_sha256 = $3 WHERE id = $1`, [id, p.userId, sha]);
      await this.rec(m, p, ctx, 'tariff_version.published', 'tariff_version', id, { status: 'draft' }, { status: 'published', versionNumber: v.version_number }, reason);
      await this.audit.publish(m, 'commercial.tariff_version.published', 'tariff_version', id, { tariffPlanId: head.tariff_plan_id, versionNumber: v.version_number });
      return this.verDto((await m.query(`SELECT ${VERSION_COLS} FROM tariff_versions v WHERE v.id = $1`, [id]))[0]);
    });
  }
  retireVersion(p: AuthPrincipal, id: string, reason: string | undefined, ctx: ClientContext) {
    return this.write(async (m) => {
      const head = (await m.query(`SELECT tariff_plan_id FROM tariff_versions WHERE id = $1`, [id]))[0];
      if (!head) throw notFound('Tariff version', 'TARIFF_VERSION_NOT_FOUND');
      await m.query(`SELECT 1 FROM tariff_plans WHERE id = $1 FOR UPDATE`, [head.tariff_plan_id]);
      const v = (await m.query(`SELECT status, version_number FROM tariff_versions WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (v.status !== 'published') throw new ConflictException({ message: `INVALID_STATUS_TRANSITION: a ${v.status} version cannot be retired`, code: 'INVALID_STATUS_TRANSITION' });
      await m.query(
        `UPDATE tariff_versions SET status = 'retired',
            effective_until = CASE WHEN effective_from < now() AND (effective_until IS NULL OR effective_until > now()) THEN now() ELSE effective_until END WHERE id = $1`, [id]);
      await this.rec(m, p, ctx, 'tariff_version.retired', 'tariff_version', id, { status: 'published' }, { status: 'retired' }, reason);
      await this.audit.publish(m, 'commercial.tariff_version.retired', 'tariff_version', id, { tariffPlanId: head.tariff_plan_id, versionNumber: v.version_number });
      return this.verDto((await m.query(`SELECT ${VERSION_COLS} FROM tariff_versions v WHERE v.id = $1`, [id]))[0]);
    });
  }

  /* ============================================================ tax rates */
  private TX = 't.id, t.code, t.name, t.tax_type, t.rate_bps, t.hsn_sac_code, t.status, t.effective_from::text AS effective_from, t.effective_until::text AS effective_until';
  private txDto = (r: any) => ({ id: r.id, code: r.code, name: r.name, taxType: r.tax_type, rateBps: r.rate_bps, hsnSacCode: r.hsn_sac_code ?? null, status: r.status, effectiveFrom: day(r.effective_from)!, effectiveUntil: day(r.effective_until) });
  listTaxRates(q: TaxRateQuery) {
    const vals: unknown[] = []; const b = binder(vals); const where: string[] = [];
    if (q.q) where.push(`(t.name ILIKE ${b(`%${like(q.q)}%`)} OR t.code ILIKE $${vals.length})`);
    if (q.status) where.push(`t.status = ${b(q.status)}`);
    return pageOf(this.ds, { select: this.TX, from: 'tax_rates t', where, vals, orderBy: `t.code ${dirOf(q.sortOrder)}, t.effective_from DESC`, page: q.page, limit: pageLimit(q.limit, this.maxPage) }, this.txDto);
  }
  createTaxRate(p: AuthPrincipal, dto: CreateTaxRateDto, ctx: ClientContext) {
    if (dto.effectiveUntil && dto.effectiveUntil <= dto.effectiveFrom) throw unprocessable('INVALID_EFFECTIVE_PERIOD', 'effectiveUntil must be after effectiveFrom');
    return this.write(async (m) => {
      const r = (await m.query(
        `INSERT INTO tax_rates (code, name, tax_type, rate_bps, hsn_sac_code, effective_from, effective_until, status) VALUES ($1,$2,$3,$4,$5,$6,$7,'draft') RETURNING id`,
        [dto.code, dto.name, dto.taxType, dto.rateBps, dto.hsnSacCode ?? null, dto.effectiveFrom, dto.effectiveUntil ?? null]))[0];
      await this.rec(m, p, ctx, 'tax_rate.created', 'tax_rate', r.id, undefined, { status: 'draft', rateBps: dto.rateBps });
      return this.txDto((await m.query(`SELECT ${this.TX} FROM tax_rates t WHERE t.id = $1`, [r.id]))[0]);
    });
  }
  setTaxRateStatus(p: AuthPrincipal, id: string, to: 'active' | 'retired', reason: string | undefined, ctx: ClientContext) {
    return this.write(async (m) => {
      const cur = (await m.query(`SELECT status FROM tax_rates WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound('Tax rate', 'TAX_RATE_NOT_FOUND');
      const ok = (to === 'active' && cur.status === 'draft') || (to === 'retired' && cur.status === 'active');
      if (!ok) throw new ConflictException({ message: `INVALID_STATUS_TRANSITION: cannot move a ${cur.status} tax rate to ${to}`, code: 'INVALID_STATUS_TRANSITION' });
      await m.query(`UPDATE tax_rates SET status = $2 WHERE id = $1`, [id, to]);
      await this.rec(m, p, ctx, `tax_rate.${to === 'active' ? 'activated' : 'retired'}`, 'tax_rate', id, { status: cur.status }, { status: to }, reason);
      await this.audit.publish(m, 'commercial.tax_rate.status_changed', 'tax_rate', id, { status: to });
      return this.txDto((await m.query(`SELECT ${this.TX} FROM tax_rates t WHERE t.id = $1`, [id]))[0]);
    });
  }
}
void minorOrNull;
