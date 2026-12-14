import { ConflictException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { badRequest, notFound, unprocessable } from '../../commercial/common';
import { binder, pageLimit, pageOf } from '../../commercial/query';
import type { AvailabilityQuery, PoolQuery, UpsertPoolDto } from './inventory.dto';

export interface AvailabilityInput { areaId: string; categoryId: string; start: Date; end: Date }
export interface Availability { poolConfigured: boolean; configuredUnits: number; eligibleVehicles: number; peakUnits: number; reservableUnits: number }

/**
 * Inventory is promised per CATEGORY and service area (a customer buys a category, never a vehicle): inventory_pools holds the operator-set
 * ceiling, inventory_holds are temporary promises (they lapse at expires_at, with or without a background job) and inventory_reservations
 * are confirmed promises. fn_allocate_inventory_hold is the authority: it locks the pool row and counts the peak overlap, so parallel
 * requests can never oversell. The evaluator here answers the read-side question ("could one more unit be promised for this interval?") and
 * additionally requires enough ELIGIBLE vehicles (the Phase 11 assignment eligibility, reused as is). No vehicle or driver is chosen: that is dispatch.
 */
@Injectable()
export class InventoryService {
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService) {}

  async evaluate(db: DataSource | EntityManager, i: AvailabilityInput): Promise<Availability> {
    if (!(i.end > i.start)) throw badRequest('INTERVAL_INVALID', 'the end of the interval must be after its start');
    const pool = (await db.query(`SELECT sellable_units FROM inventory_pools WHERE service_area_id = $1 AND vehicle_category_id = $2 AND is_active`, [i.areaId, i.categoryId]))[0];
    if (!pool) return { poolConfigured: false, configuredUnits: 0, eligibleVehicles: 0, peakUnits: 0, reservableUnits: 0 };
    const configured = Number(pool.sellable_units);
    const peak = Number((await db.query(
      `WITH active_rows AS (
         SELECT units, period FROM inventory_holds WHERE service_area_id = $1 AND vehicle_category_id = $2 AND status = 'active' AND expires_at > now() AND period && tstzrange($3::timestamptz, $4::timestamptz, '[)')
         UNION ALL
         SELECT units, period FROM inventory_reservations WHERE service_area_id = $1 AND vehicle_category_id = $2 AND status = 'confirmed' AND period && tstzrange($3::timestamptz, $4::timestamptz, '[)')
       ), points AS (
         SELECT $3::timestamptz AS t UNION SELECT lower(period) FROM active_rows WHERE lower(period) > $3::timestamptz AND lower(period) < $4::timestamptz
       )
       SELECT COALESCE(MAX(c), 0) AS peak FROM (SELECT (SELECT COALESCE(SUM(a.units), 0) FROM active_rows a WHERE a.period @> pt.t) AS c FROM points pt) x`,
      [i.areaId, i.categoryId, i.start, i.end]))[0].peak);
    const eligible = Number((await db.query(
      `SELECT count(*) AS n FROM vehicles v
        WHERE v.service_area_id = $1 AND v.vehicle_category_id = $2 AND v.deleted_at IS NULL AND v.status = 'active'
          AND cardinality(fn_vehicle_assignment_blockers(v.id, ($3::timestamptz AT TIME ZONE 'Asia/Kolkata')::date, ($3::timestamptz AT TIME ZONE 'Asia/Kolkata')::date)) = 0
          AND NOT EXISTS (SELECT 1 FROM availability_blocks ab WHERE ab.vehicle_id = v.id AND ab.status = 'active'
                            AND ab.kind IN ('maintenance', 'operator_block', 'leave', 'temporary_unavailability') AND ab.period && tstzrange($3::timestamptz, $4::timestamptz, '[)'))`,
      [i.areaId, i.categoryId, i.start, i.end]))[0].n);
    return { poolConfigured: true, configuredUnits: configured, eligibleVehicles: eligible, peakUnits: peak, reservableUnits: Math.max(0, Math.min(configured, eligible) - peak) };
  }

  async availability(q: AvailabilityQuery) {
    return this.evaluate(this.ds, { areaId: q.serviceAreaId, categoryId: q.vehicleCategoryId, start: new Date(q.from), end: new Date(q.to) });
  }

  /** Creates the hold under the pool lock. Throws INVENTORY_UNAVAILABLE / INVENTORY_NOT_CONFIGURED; the caller's transaction rolls back with it. */
  async allocateHold(m: EntityManager, a: { bookingId: string; areaId: string; categoryId: string; start: Date; end: Date; expiresAt: Date; changeRequestId?: string | null }): Promise<string> {
    // lapsed holds of this pool are persisted as expired first (they never counted, this only keeps the table honest and frees the per-booking unique slot)
    await m.query(`UPDATE inventory_holds SET status = 'expired', released_at = now() WHERE service_area_id = $1 AND vehicle_category_id = $2 AND status = 'active' AND expires_at <= now() AND booking_id = $3`, [a.areaId, a.categoryId, a.bookingId]);
    const sp = `hold_${Math.random().toString(36).slice(2, 10)}`;
    await m.query(`SAVEPOINT ${sp}`);
    try {
      const r = await m.query(`SELECT fn_allocate_inventory_hold($1,$2,$3,1,$4,$5,$6,$7) AS id`, [a.bookingId, a.areaId, a.categoryId, a.start, a.end, a.expiresAt, a.changeRequestId ?? null]);
      await m.query(`RELEASE SAVEPOINT ${sp}`);
      return r[0].id;
    } catch (e: any) {
      await m.query(`ROLLBACK TO SAVEPOINT ${sp}`);
      if (e?.code === 'SB001') throw new ConflictException({ message: 'INVENTORY_UNAVAILABLE: no vehicle of this category can be promised for these dates', code: 'INVENTORY_UNAVAILABLE' });
      if (e?.code === 'SB003') throw unprocessable('INVENTORY_NOT_CONFIGURED', 'this category is not open for booking in this area: no inventory has been configured');
      throw e;
    }
  }

  /* ------------------------------------------------------------ pools (administration) */
  private poolView = (r: any) => ({ id: r.id, serviceAreaId: r.service_area_id, vehicleCategoryId: r.vehicle_category_id, sellableUnits: Number(r.sellable_units), isActive: r.is_active });

  listPools(q: PoolQuery) {
    const vals: unknown[] = []; const b = binder(vals); const where: string[] = [];
    if (q.serviceAreaId) where.push(`t.service_area_id = ${b(q.serviceAreaId)}`);
    if (q.vehicleCategoryId) where.push(`t.vehicle_category_id = ${b(q.vehicleCategoryId)}`);
    if (q.isActive !== undefined) where.push(`t.is_active = ${b(q.isActive)}`);
    return pageOf(this.ds, { select: 't.*', from: 'inventory_pools t', where, vals, orderBy: `t.created_at ${q.sortOrder === 'desc' ? 'DESC' : 'ASC'}`, page: q.page ?? 1, limit: pageLimit(q.limit ?? 20) }, this.poolView);
  }

  async upsertPool(p: AuthPrincipal, dto: UpsertPoolDto, ctx: ClientContext) {
    return this.ds.transaction(async (m) => {
      const cat = (await m.query(`SELECT id FROM vehicle_categories WHERE id = $1 AND deleted_at IS NULL FOR SHARE`, [dto.vehicleCategoryId]))[0];
      if (!cat) throw notFound('vehicle category', 'CATEGORY_NOT_FOUND');
      const area = (await m.query(`SELECT id FROM service_areas WHERE id = $1 AND deleted_at IS NULL FOR SHARE`, [dto.serviceAreaId]))[0];
      if (!area) throw notFound('service area', 'SERVICE_AREA_NOT_FOUND');
      const before = (await m.query(`SELECT sellable_units, is_active FROM inventory_pools WHERE service_area_id = $1 AND vehicle_category_id = $2 FOR UPDATE`, [dto.serviceAreaId, dto.vehicleCategoryId]))[0];
      const r = (await m.query(
        `INSERT INTO inventory_pools (service_area_id, vehicle_category_id, sellable_units, is_active) VALUES ($1,$2,$3,$4)
         ON CONFLICT (service_area_id, vehicle_category_id) DO UPDATE SET sellable_units = EXCLUDED.sellable_units, is_active = EXCLUDED.is_active RETURNING *`,
        [dto.serviceAreaId, dto.vehicleCategoryId, dto.sellableUnits, dto.isActive ?? true]))[0];
      await this.audit.record(m, { action: 'commercial.inventory_pool.changed', actorUserId: p.userId, entityType: 'inventory_pool', entityId: r.id,
        before: before ? { sellableUnits: Number(before.sellable_units), isActive: before.is_active } : undefined, after: { sellableUnits: dto.sellableUnits, isActive: dto.isActive ?? true }, ctx });
      return this.poolView(r);
    });
  }
}
