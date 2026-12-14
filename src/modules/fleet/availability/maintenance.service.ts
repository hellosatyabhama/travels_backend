import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { returnedRows } from '../../auth/crypto/db-rows';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { FleetAuditService } from '../fleet-audit.service';
import { mapFleetDbError } from '../fleet-db-errors';
import { AvailabilityService } from './availability.service';
import type { CompleteMaintenanceDto, MaintenanceRecordDto, ScheduleMaintenanceDto, UpdateMaintenanceDto } from './availability.dto';

const COLS = `id, vehicle_id, maintenance_type, status, scheduled_start, scheduled_end, completed_at, odometer_km::float8 AS odometer_km, cost_minor::text AS cost_minor, description`;
const dto = (r: any): MaintenanceRecordDto => ({
  id: r.id, vehicleId: r.vehicle_id, maintenanceType: r.maintenance_type, status: r.status, scheduledStart: new Date(r.scheduled_start).toISOString(), scheduledEnd: new Date(r.scheduled_end).toISOString(),
  completedAt: r.completed_at ? new Date(r.completed_at).toISOString() : null, odometerKm: r.odometer_km === null || r.odometer_km === undefined ? null : Number(r.odometer_km),
  costMinor: r.cost_minor === null || r.cost_minor === undefined ? null : Number(r.cost_minor), description: r.description ?? null,
});

/**
 * Phase 11.21: vehicle maintenance records. A scheduled or in-progress record owns a mirrored `maintenance` availability block, so a vehicle under
 * maintenance cannot be given NEW assignments over that window (the booking guard reads the block). Maintenance is a calendar fact: it does NOT
 * change the vehicle's lifecycle status (D-35 status changes remain explicit staff decisions with a reason) and it never cancels or reassigns an
 * existing commitment: scheduling over a live assignment is refused (409 MAINTENANCE_CONFLICTS_WITH_COMMITMENT) until staff reassign it.
 * Lock order: vehicle row first (FOR UPDATE), then the record, then its block.
 */
@Injectable()
export class MaintenanceService {
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, private readonly availability: AvailabilityService) {}

  async list(vehicleId: string): Promise<{ items: MaintenanceRecordDto[] }> {
    if (!(await this.ds.query(`SELECT 1 FROM vehicles WHERE id = $1 AND deleted_at IS NULL`, [vehicleId])).length) throw new NotFoundException({ message: 'Vehicle not found', code: 'VEHICLE_NOT_FOUND' });
    return { items: (await this.ds.query(`SELECT ${COLS} FROM vehicle_maintenance_records WHERE vehicle_id = $1 ORDER BY scheduled_start DESC, id DESC LIMIT 200`, [vehicleId])).map(dto) };
  }

  async schedule(actor: AuthPrincipal, vehicleId: string, d: ScheduleMaintenanceDto, ctx: ClientContext): Promise<MaintenanceRecordDto> {
    this.availability.validateWindow(d.scheduledStart, d.scheduledEnd);
    try {
      return await this.ds.transaction(async (m) => {
        await this.lockVehicle(m, vehicleId);
        await this.availability.assertNoCommitment(m, 'vehicle_id', vehicleId, d.scheduledStart, d.scheduledEnd, 'MAINTENANCE_CONFLICTS_WITH_COMMITMENT');
        const r = (await m.query(
          `INSERT INTO vehicle_maintenance_records (vehicle_id, maintenance_type, scheduled_start, scheduled_end, description, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${COLS}`,
          [vehicleId, d.maintenanceType, d.scheduledStart, d.scheduledEnd, d.description ?? null, actor.userId]))[0];
        await m.query(`INSERT INTO availability_blocks (vehicle_id, kind, starts_at, ends_at, maintenance_record_id, reason, created_by) VALUES ($1,'maintenance',$2,$3,$4,$5,$6)`,
          [vehicleId, d.scheduledStart, d.scheduledEnd, r.id, `maintenance: ${d.maintenanceType}`, actor.userId]);
        await this.audit.record(m, { action: 'fleet.maintenance.scheduled', actorUserId: actor.userId, entityType: 'vehicle_maintenance_record', entityId: r.id, after: { vehicleId, maintenanceType: d.maintenanceType }, ctx });
        await this.audit.publish(m, 'fleet.maintenance.scheduled', 'vehicle_maintenance_record', r.id, { maintenanceId: r.id, vehicleId, maintenanceType: d.maintenanceType, scheduledStart: new Date(r.scheduled_start).toISOString(), scheduledEnd: new Date(r.scheduled_end).toISOString() });
        return dto(r);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  async update(actor: AuthPrincipal, id: string, d: UpdateMaintenanceDto, ctx: ClientContext): Promise<MaintenanceRecordDto> {
    if (Object.values(d).every((v) => v === undefined)) throw new UnprocessableEntityException({ message: 'NO_CHANGES: nothing to update', code: 'NO_CHANGES' });
    try {
      return await this.ds.transaction(async (m) => {
        const cur = await this.lockRecord(m, id);
        if (!['scheduled', 'in_progress'].includes(cur.status)) throw new ConflictException({ message: `MAINTENANCE_CLOSED: a ${cur.status} record cannot be changed`, code: 'MAINTENANCE_CLOSED' });
        const start = d.scheduledStart ?? new Date(cur.scheduled_start); const end = d.scheduledEnd ?? new Date(cur.scheduled_end);
        const windowChanged = d.scheduledStart !== undefined || d.scheduledEnd !== undefined;
        if (windowChanged) {
          this.availability.validateWindow(start, end);
          await this.availability.assertNoCommitment(m, 'vehicle_id', cur.vehicle_id, start, end, 'MAINTENANCE_CONFLICTS_WITH_COMMITMENT');
        }
        const r = returnedRows<any>(await m.query(
          `UPDATE vehicle_maintenance_records SET scheduled_start = $2, scheduled_end = $3, description = COALESCE($4, description), maintenance_type = COALESCE($5, maintenance_type) WHERE id = $1 RETURNING ${COLS}`,
          [id, start, end, d.description ?? null, d.maintenanceType ?? null]))[0];
        if (windowChanged) await m.query(`UPDATE availability_blocks SET starts_at = $2, ends_at = $3 WHERE maintenance_record_id = $1 AND status = 'active'`, [id, start, end]);
        await this.audit.record(m, { action: 'fleet.maintenance.updated', actorUserId: actor.userId, entityType: 'vehicle_maintenance_record', entityId: id, after: { windowChanged, fields: Object.keys(d).filter((k) => (d as any)[k] !== undefined).join(',') }, ctx });
        await this.audit.publish(m, 'fleet.maintenance.updated', 'vehicle_maintenance_record', id, { maintenanceId: id, vehicleId: cur.vehicle_id, status: r.status, windowChanged });
        return dto(r);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  async start(actor: AuthPrincipal, id: string, ctx: ClientContext): Promise<MaintenanceRecordDto> {
    return this.transition(actor, id, ctx, 'in_progress', ['scheduled'], 'fleet.maintenance.updated', null, {});
  }

  async complete(actor: AuthPrincipal, id: string, d: CompleteMaintenanceDto, ctx: ClientContext): Promise<MaintenanceRecordDto> {
    return this.transition(actor, id, ctx, 'completed', ['scheduled', 'in_progress'], 'fleet.maintenance.completed', null, { odometer: d.odometerKm ?? null, cost: d.costMinor ?? null });
  }

  async cancel(actor: AuthPrincipal, id: string, reason: string, ctx: ClientContext): Promise<MaintenanceRecordDto> {
    return this.transition(actor, id, ctx, 'cancelled', ['scheduled', 'in_progress'], 'fleet.maintenance.cancelled', reason, {});
  }

  private async transition(actor: AuthPrincipal, id: string, ctx: ClientContext, to: string, from: string[], action: 'fleet.maintenance.updated' | 'fleet.maintenance.completed' | 'fleet.maintenance.cancelled',
    reason: string | null, extra: { odometer?: number | null; cost?: number | null }): Promise<MaintenanceRecordDto> {
    return this.ds.transaction(async (m) => {
      const cur = await this.lockRecord(m, id);
      if (!from.includes(cur.status)) throw new ConflictException({ message: `MAINTENANCE_INVALID_TRANSITION: cannot move a ${cur.status} record to ${to}`, code: 'MAINTENANCE_INVALID_TRANSITION' });
      const r = returnedRows<any>(await m.query(
        `UPDATE vehicle_maintenance_records SET status = $2, completed_at = CASE WHEN $2 = 'completed' THEN now() ELSE completed_at END,
                odometer_km = COALESCE($3::numeric, odometer_km), cost_minor = COALESCE($4::bigint, cost_minor) WHERE id = $1 RETURNING ${COLS}`,
        [id, to, extra.odometer ?? null, extra.cost ?? null]))[0];
      // completing or cancelling frees the calendar immediately (a job finished early releases the vehicle)
      if (to === 'completed' || to === 'cancelled') await m.query(`UPDATE availability_blocks SET status = 'released', released_at = now() WHERE maintenance_record_id = $1 AND status = 'active'`, [id]);
      await this.audit.record(m, { action, actorUserId: actor.userId, entityType: 'vehicle_maintenance_record', entityId: id, before: { status: cur.status }, after: { status: to }, reason, ctx });
      await this.audit.publish(m, action, 'vehicle_maintenance_record', id, { maintenanceId: id, vehicleId: cur.vehicle_id, from: cur.status, to });
      return dto(r);
    });
  }

  private async lockVehicle(m: EntityManager, vehicleId: string): Promise<void> {
    if (!(await m.query(`SELECT 1 FROM vehicles WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [vehicleId])).length) throw new NotFoundException({ message: 'Vehicle not found', code: 'VEHICLE_NOT_FOUND' });
  }

  /** Vehicle first, then the record: the same order as scheduling, so two operations on one vehicle serialise instead of deadlocking. */
  private async lockRecord(m: EntityManager, id: string): Promise<any> {
    const peek = (await m.query(`SELECT vehicle_id FROM vehicle_maintenance_records WHERE id = $1`, [id]))[0];
    if (!peek) throw new NotFoundException({ message: 'Maintenance record not found', code: 'MAINTENANCE_NOT_FOUND' });
    await this.lockVehicle(m, peek.vehicle_id);
    const cur = (await m.query(`SELECT * FROM vehicle_maintenance_records WHERE id = $1 FOR UPDATE`, [id]))[0];
    if (!cur) throw new NotFoundException({ message: 'Maintenance record not found', code: 'MAINTENANCE_NOT_FOUND' });
    return cur;
  }
}
