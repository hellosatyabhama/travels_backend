import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { returnedRows } from '../../auth/crypto/db-rows';
import { paginate } from '../../../common/utils/pagination.util';
import { FleetAuditService } from '../fleet-audit.service';
import { mapFleetDbError } from '../fleet-db-errors';
import type { CategoryDetailDto, CategoryListDto, CategoryListItemDto, CategoryQueryDto, CategoryStatusResultDto, CreateCategoryDto, UpdateCategoryDto } from '../dto/category.dto';
import { CLASSES_REQUIRING_COMPLIANCE_VERIFICATION, MVP_MIN_PASSENGERS, allowedCategoryActions, defaultOperatingEligibility, capacityRangeProblem, completenessProblems, nextCategoryStatus, type CategoryAction, type CategoryStatus } from './category-rules';

const ENTITY = 'vehicle_category';
const COLS = `c.id, c.code, c.name, c.vehicle_class, c.status, c.operating_eligibility, c.min_passenger_capacity, c.passenger_capacity, c.large_luggage_capacity,
              c.small_luggage_capacity, c.ac_available, c.rank_order, c.display_order, c.description, c.created_at, c.updated_at`;
const RETURNING = `id, code, name, vehicle_class, status, operating_eligibility, min_passenger_capacity, passenger_capacity, large_luggage_capacity, small_luggage_capacity,
                   ac_available, rank_order, display_order, description, created_at, updated_at`;
const SORT: Record<NonNullable<CategoryQueryDto['sortBy']>, string> = {
  displayOrder: 'c.display_order', name: 'c.name', code: 'c.code', passengerCapacity: 'c.passenger_capacity', rankOrder: 'c.rank_order', status: 'c.status', createdAt: 'c.created_at',
};
/** Editable column per DTO field (code and status are intentionally absent). */
const FIELD: Record<Exclude<keyof UpdateCategoryDto, 'features'>, string> = {
  name: 'name', vehicleClass: 'vehicle_class', passengerCapacity: 'passenger_capacity', minPassengerCapacity: 'min_passenger_capacity',
  largeLuggageCapacity: 'large_luggage_capacity', smallLuggageCapacity: 'small_luggage_capacity', acAvailable: 'ac_available',
  rankOrder: 'rank_order', displayOrder: 'display_order', description: 'description',
};
const iso = (d: Date | string) => new Date(d).toISOString();
const like = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const notFound = () => new NotFoundException({ message: 'Vehicle category not found', code: 'CATEGORY_NOT_FOUND' });

/**
 * Administration of vehicle categories (platform staff only). Categories are classification data: they carry NO pricing.
 *
 *  - every write locks the category row (`FOR UPDATE`) and runs in one transaction with its audit row and outbox event;
 *    vehicle registration takes the same row `FOR SHARE` (see category-rules.ts), so the two cannot interleave
 *  - nothing is ever deleted; `inactive` withholds a category from NEW use while history stays readable
 *  - a capacity change that would leave an existing vehicle outside the new range is refused (409); vehicles are never changed
 *  - the code is immutable (pricing, search and bookings reference it)
 *  - audit values and events contain field names and numbers only; category text never enters them
 */
@Injectable()
export class AdminVehicleCategoriesService {
  private readonly maxPage: number;
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, config: ConfigService) {
    this.maxPage = Math.min(100, Math.max(1, Number(config.get('ADMIN_LIST_MAX_PAGE_SIZE', 100)) || 100));
  }

  async list(q: CategoryQueryDto): Promise<CategoryListDto> {
    if (q.minSeats && q.maxSeats && q.minSeats > q.maxSeats) throw new BadRequestException({ message: 'minSeats must not exceed maxSeats', code: 'INVALID_FILTER' });
    const limit = Math.min(q.limit, this.maxPage);
    const where = ['c.deleted_at IS NULL'];
    const vals: unknown[] = [];
    const bind = (v: unknown) => { vals.push(v); return `$${vals.length}`; };
    if (q.q) { const lit = bind(`%${like(q.q)}%`); where.push(`(c.name ILIKE ${lit} OR c.code ILIKE ${lit})`); }
    if (q.status) where.push(`c.status = ${bind(q.status)}`);
    if (q.operatingEligibility) where.push(`c.operating_eligibility = ${bind(q.operatingEligibility)}`);
    if (q.vehicleClass) where.push(`c.vehicle_class = ${bind(q.vehicleClass)}`);
    if (q.minSeats) where.push(`c.passenger_capacity >= ${bind(q.minSeats)}`);
    if (q.maxSeats) where.push(`c.passenger_capacity <= ${bind(q.maxSeats)}`);
    if (q.acAvailable !== undefined) where.push(`c.ac_available = ${bind(q.acAvailable)}`);
    const from = `FROM vehicle_categories c WHERE ${where.join(' AND ')}`;
    const dir = (q.sortOrder ?? 'asc') === 'asc' ? 'ASC' : 'DESC';
    const total = Number((await this.ds.query(`SELECT count(*) AS n ${from}`, vals))[0].n);
    // Deterministic: chosen column, then the unique id.
    const rows = await this.ds.query(`SELECT ${COLS} ${from} ORDER BY ${SORT[q.sortBy ?? 'displayOrder']} ${dir}, c.id ASC LIMIT ${bind(limit)} OFFSET ${bind((q.page - 1) * limit)}`, vals);
    return paginate(rows.map((r: any) => this.item(r)), total, q.page, limit) as CategoryListDto;
  }

  async get(id: string): Promise<CategoryDetailDto> {
    const r = (await this.ds.query(`SELECT ${COLS} FROM vehicle_categories c WHERE c.id = $1 AND c.deleted_at IS NULL`, [id]))[0];
    if (!r) throw notFound();
    return this.detail(this.ds.manager, r);
  }

  async create(actor: AuthPrincipal, dto: CreateCategoryDto, ctx: ClientContext): Promise<CategoryDetailDto> {
    this.requireCoherentCapacity(dto.minPassengerCapacity ?? null, dto.passengerCapacity);
    try {
      return await this.ds.transaction(async (m) => {
        const r = (await m.query(
          `INSERT INTO vehicle_categories (code, name, vehicle_class, passenger_capacity, min_passenger_capacity, large_luggage_capacity, small_luggage_capacity,
                                           ac_available, rank_order, display_order, description, operating_eligibility)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${RETURNING}`,
          [dto.code, dto.name, dto.vehicleClass, dto.passengerCapacity, dto.minPassengerCapacity ?? null, dto.largeLuggageCapacity ?? 0, dto.smallLuggageCapacity ?? 0,
            dto.acAvailable ?? true, dto.rankOrder ?? 0, dto.displayOrder ?? 0, dto.description ?? null, defaultOperatingEligibility(dto.vehicleClass)],
        ))[0];
        if (dto.features) await this.replaceFeatures(m, r.id, dto.features);
        await this.audit.record(m, { action: 'fleet.category.created', actorUserId: actor.userId, entityType: ENTITY, entityId: r.id, ctx,
          after: { status: r.status, seatsMin: r.min_passenger_capacity, seatsMax: r.passenger_capacity } });
        await this.audit.publish(m, 'fleet.category.created', ENTITY, r.id, { categoryId: r.id, code: r.code, status: r.status, minPassengerCapacity: r.min_passenger_capacity, passengerCapacity: r.passenger_capacity });
        return this.detail(m, r);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  async update(actor: AuthPrincipal, id: string, dto: UpdateCategoryDto, ctx: ClientContext): Promise<CategoryDetailDto> {
    const keys = (Object.keys(FIELD) as (keyof typeof FIELD)[]).filter((k) => dto[k] !== undefined);
    if (!keys.length && dto.features === undefined) throw new BadRequestException({ message: 'No editable field was supplied', code: 'NO_CHANGES' });
    try {
      return await this.ds.transaction(async (m) => {
        const cur = (await m.query(`SELECT ${COLS} FROM vehicle_categories c WHERE c.id = $1 AND c.deleted_at IS NULL FOR UPDATE`, [id]))[0];
        if (!cur) throw notFound();
        const was: Record<string, unknown> = {
          name: cur.name, vehicle_class: cur.vehicle_class, passenger_capacity: cur.passenger_capacity, min_passenger_capacity: cur.min_passenger_capacity,
          large_luggage_capacity: cur.large_luggage_capacity, small_luggage_capacity: cur.small_luggage_capacity, ac_available: cur.ac_available,
          rank_order: cur.rank_order, display_order: cur.display_order, description: cur.description,
        };
        const changed = keys.filter((k) => (dto[k] ?? null) !== (was[FIELD[k]] ?? null));
        const next = { max: dto.passengerCapacity ?? cur.passenger_capacity, min: dto.minPassengerCapacity !== undefined ? dto.minPassengerCapacity : cur.min_passenger_capacity };
        const capacityChanged = next.max !== cur.passenger_capacity || (next.min ?? null) !== (cur.min_passenger_capacity ?? null);
        if (capacityChanged) {
          this.requireCoherentCapacity(next.min, next.max);
          // Never silently change vehicles: refuse when a live vehicle would fall outside the new range.
          const n = Number((await m.query(
            `SELECT count(*) AS n FROM vehicles WHERE vehicle_category_id = $1 AND deleted_at IS NULL AND (seating_capacity > $2 OR seating_capacity < $3)`,
            [id, next.max, next.min ?? MVP_MIN_PASSENGERS],
          ))[0].n);
          if (n > 0) throw new ConflictException({ message: `${n} registered vehicle(s) would fall outside the new capacity range; re-categorise them first`, code: 'CATEGORY_CAPACITY_CONFLICT' });
        }
        // A category moved INTO a two-wheeler class can never silently stay commercially eligible (D-29).
        const forcePending = dto.vehicleClass !== undefined && CLASSES_REQUIRING_COMPLIANCE_VERIFICATION.includes(dto.vehicleClass) && cur.operating_eligibility === 'eligible';
        const featureChange = dto.features !== undefined && (await this.featuresDiffer(m, id, dto.features));
        if (!changed.length && !featureChange && !forcePending) return this.detail(m, cur); // idempotent no-op, no audit noise
        if (cur.status === 'active') {
          const bad = completenessProblems({ vehicleClass: dto.vehicleClass ?? cur.vehicle_class, name: dto.name ?? cur.name });
          if (bad.length) throw new UnprocessableEntityException({ message: `An active category must stay complete: ${bad.join('; ')}`, code: 'CATEGORY_INCOMPLETE' });
        }
        let r = cur;
        if (changed.length || forcePending) {
          r = returnedRows<any>(await m.query(
            `UPDATE vehicle_categories SET ${[...changed.map((k, i) => `${FIELD[k]} = $${i + 2}`), ...(forcePending ? [`operating_eligibility = 'compliance_pending'`] : [])].join(', ')} WHERE id = $1 RETURNING ${RETURNING}`,
            [id, ...changed.map((k) => dto[k] ?? null)],
          ))[0];
        }
        if (featureChange) await this.replaceFeatures(m, id, dto.features!);
        const fields = [...changed, ...(forcePending ? ['operatingEligibility'] : []), ...(featureChange ? ['features'] : [])];
        await this.audit.record(m, { action: 'fleet.category.updated', actorUserId: actor.userId, entityType: ENTITY, entityId: id, ctx, after: { fields: fields.join(',') } });
        if (capacityChanged) {
          await this.audit.record(m, { action: 'fleet.category.capacity_changed', actorUserId: actor.userId, entityType: ENTITY, entityId: id, ctx,
            // keys avoid the words the audit sanitiser treats as secrets ("pass...", "code")
            before: { seatsMin: cur.min_passenger_capacity, seatsMax: cur.passenger_capacity },
            after: { seatsMin: r.min_passenger_capacity, seatsMax: r.passenger_capacity } });
        }
        await this.audit.publish(m, 'fleet.category.updated', ENTITY, id, { categoryId: id, code: r.code, fields, capacityChanged,
          minPassengerCapacity: r.min_passenger_capacity, passengerCapacity: r.passenger_capacity, status: r.status });
        return this.detail(m, r);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  async act(actor: AuthPrincipal, id: string, action: CategoryAction, reason: string | undefined, ctx: ClientContext): Promise<CategoryStatusResultDto> {
    if (action === 'deactivate' && !reason) throw new BadRequestException({ message: 'A reason is required to deactivate a category', code: 'REASON_REQUIRED' });
    return this.ds.transaction(async (m) => {
      const cur = (await m.query(`SELECT ${COLS} FROM vehicle_categories c WHERE c.id = $1 AND c.deleted_at IS NULL FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound();
      const to = nextCategoryStatus(action, cur.status);
      if (!to) {
        const allowed = allowedCategoryActions(cur.status);
        throw new ConflictException({
          message: `A ${cur.status} category cannot be ${action}d. ${allowed.length ? `Allowed actions: ${allowed.join(', ')}.` : 'No further actions are possible.'}`,
          code: 'CATEGORY_INVALID_TRANSITION',
        });
      }
      if (to === 'active') {
        const bad = completenessProblems({ vehicleClass: cur.vehicle_class, name: cur.name });
        if (bad.length) throw new UnprocessableEntityException({ message: `The category is incomplete: ${bad.join('; ')}`, code: 'CATEGORY_INCOMPLETE' });
      }
      await m.query(`UPDATE vehicle_categories SET status = $2 WHERE id = $1`, [id, to]);
      const verb = action === 'activate' ? 'activated' : 'deactivated';
      await this.audit.record(m, { action: `fleet.category.${verb}`, actorUserId: actor.userId, entityType: ENTITY, entityId: id, reason: reason ?? null, ctx,
        before: { status: cur.status }, after: { status: to } });
      // Consumers (search, catalogue, pricing) must treat anything but `active` as unavailable for NEW use; nothing existing is touched.
      await this.audit.publish(m, 'fleet.category.status_changed', ENTITY, id, { categoryId: id, code: cur.code, statusFrom: cur.status, statusTo: to });
      return { id, status: to, allowedActions: allowedCategoryActions(to) };
    });
  }

  /**
   * Records whether jurisdiction-specific compliance was verified for commercial operation of a category (D-29). Separate from
   * activation: it never changes `status`, vehicles, drivers or bookings. Needs step-up and a reason; audited and evented.
   */
  async setOperatingEligibility(actor: AuthPrincipal, id: string, to: 'eligible' | 'compliance_pending', reason: string, ctx: ClientContext): Promise<CategoryDetailDto> {
    return this.ds.transaction(async (m) => {
      const cur = (await m.query(`SELECT ${COLS} FROM vehicle_categories c WHERE c.id = $1 AND c.deleted_at IS NULL FOR UPDATE`, [id]))[0];
      if (!cur) throw notFound();
      if (cur.operating_eligibility === to) return this.detail(m, cur); // idempotent
      const r = returnedRows<any>(await m.query(`UPDATE vehicle_categories SET operating_eligibility = $2 WHERE id = $1 RETURNING ${RETURNING}`, [id, to]))[0];
      await this.audit.record(m, { action: 'fleet.category.operating_eligibility_changed', actorUserId: actor.userId, entityType: ENTITY, entityId: id, reason, ctx,
        before: { operatingEligibility: cur.operating_eligibility }, after: { operatingEligibility: to } });
      await this.audit.publish(m, 'fleet.category.operating_eligibility_changed', ENTITY, id, { categoryId: id, code: cur.code, from: cur.operating_eligibility, to });
      return this.detail(m, r);
    });
  }

  // ───────── helpers ─────────
  private requireCoherentCapacity(min: number | null, max: number): void {
    const problem = capacityRangeProblem({ min, max });
    if (problem === 'MIN_ABOVE_MAX') throw new BadRequestException({ message: 'minPassengerCapacity must not exceed passengerCapacity', code: 'INVALID_CAPACITY_RANGE' });
    if (problem) throw new BadRequestException({ message: 'Passenger capacity must be between 1 and 16 (driver or rider excluded)', code: 'INVALID_CAPACITY_RANGE' });
  }

  private async featuresDiffer(m: EntityManager, id: string, next: { code: string; label: string }[]): Promise<boolean> {
    const cur = await m.query(`SELECT feature_code, label FROM vehicle_category_features WHERE vehicle_category_id = $1 ORDER BY display_order, feature_code`, [id]);
    return JSON.stringify(cur.map((f: any) => [f.feature_code, f.label])) !== JSON.stringify(next.map((f) => [f.code, f.label]));
  }

  /** Replaces the whole list in the caller's transaction. Request order is kept as display order. */
  private async replaceFeatures(m: EntityManager, id: string, features: { code: string; label: string }[]): Promise<void> {
    if (new Set(features.map((f) => f.code)).size !== features.length) throw new BadRequestException({ message: 'Feature codes must be unique', code: 'DUPLICATE_FEATURE' });
    await m.query(`DELETE FROM vehicle_category_features WHERE vehicle_category_id = $1`, [id]);
    for (const [i, f] of features.entries()) {
      await m.query(`INSERT INTO vehicle_category_features (vehicle_category_id, feature_code, label, display_order) VALUES ($1,$2,$3,$4)`, [id, f.code, f.label, i]);
    }
  }

  private item(r: any): CategoryListItemDto {
    return {
      id: r.id, code: r.code, name: r.name, vehicleClass: r.vehicle_class, status: r.status, operatingEligibility: r.operating_eligibility, minPassengerCapacity: r.min_passenger_capacity,
      passengerCapacity: r.passenger_capacity, largeLuggageCapacity: r.large_luggage_capacity, smallLuggageCapacity: r.small_luggage_capacity,
      acAvailable: r.ac_available, rankOrder: r.rank_order, displayOrder: r.display_order,
    };
  }

  private async detail(m: EntityManager, r: any): Promise<CategoryDetailDto> {
    const [features, refs] = await Promise.all([
      m.query(`SELECT feature_code, label FROM vehicle_category_features WHERE vehicle_category_id = $1 ORDER BY display_order, feature_code`, [r.id]),
      m.query(
        `SELECT (SELECT count(*) FROM vehicles WHERE vehicle_category_id = $1 AND deleted_at IS NULL) AS vehicles,
                (SELECT count(*) FROM tariff_plans WHERE vehicle_category_id = $1) AS plans,
                (SELECT count(*) FROM travel_packages WHERE vehicle_category_id = $1) AS packages,
                (SELECT count(*) FROM bookings WHERE vehicle_category_id = $1) AS bookings`, [r.id]),
    ]);
    return {
      ...this.item(r), description: r.description,
      features: features.map((f: any) => ({ code: f.feature_code, label: f.label })),
      references: { vehicles: Number(refs[0].vehicles), tariffPlans: Number(refs[0].plans), packages: Number(refs[0].packages), bookings: Number(refs[0].bookings) },
      incomplete: completenessProblems({ vehicleClass: r.vehicle_class, name: r.name }),
      allowedActions: allowedCategoryActions(r.status as CategoryStatus),
      createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
    };
  }
}
