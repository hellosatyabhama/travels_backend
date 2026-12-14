import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { returnedRows } from '../../auth/crypto/db-rows';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { DriverEligibilityService } from '../../fleet/drivers/driver-eligibility.service';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { mapFleetDbError } from '../../fleet/fleet-db-errors';
import type { DriverVehicleAssignmentDto } from './driver-vehicle.dto';

const row = (r: any): DriverVehicleAssignmentDto => ({
  id: r.id, driverId: r.driver_id, vehicleId: r.vehicle_id, registrationNumber: r.registration_number ?? null, status: r.status,
  startsAt: new Date(r.starts_at).toISOString(), endsAt: r.ends_at ? new Date(r.ends_at).toISOString() : null,
});

/**
 * Standing driver-vehicle assignments (Phase 11.18). The pair evaluation is the database's own (fn_assignment_pair_blockers, enforced again by
 * the trigger on the table), so the checks here only produce friendly, stable error codes ahead of the guard: they cannot disagree with it.
 * Lock order: category -> partner -> vehicle -> vehicle documents -> driver -> driver documents (see docs/fleet/lock-order.md).
 * Assigning or ending never touches bookings, booking assignments or trips.
 */
@Injectable()
export class AdminDriverVehiclesService {
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, private readonly eligibility: DriverEligibilityService) {}

  async list(driverId: string): Promise<{ items: DriverVehicleAssignmentDto[] }> {
    await this.assertDriver(driverId);
    const rows = await this.ds.query(
      `SELECT a.*, v.registration_number FROM driver_vehicle_assignments a JOIN vehicles v ON v.id = a.vehicle_id WHERE a.driver_id = $1 ORDER BY a.starts_at DESC, a.id DESC LIMIT 100`, [driverId]);
    return { items: rows.map(row) };
  }

  async assign(actor: AuthPrincipal, driverId: string, vehicleId: string, startsAt: Date | undefined, ctx: ClientContext): Promise<DriverVehicleAssignmentDto> {
    try {
      return await this.ds.transaction(async (m) => {
        const v = (await m.query(`SELECT vehicle_category_id, fleet_partner_id FROM vehicles WHERE id = $1 AND deleted_at IS NULL`, [vehicleId]))[0];
        if (!v) throw new NotFoundException({ message: 'Vehicle not found', code: 'VEHICLE_NOT_FOUND' });
        const cat = (await m.query(`SELECT status FROM vehicle_categories WHERE id = $1 FOR SHARE`, [v.vehicle_category_id]))[0];
        if (v.fleet_partner_id) await m.query(`SELECT 1 FROM fleet_partners WHERE id = $1 FOR SHARE`, [v.fleet_partner_id]);
        const stable = (await m.query(`SELECT 1 FROM vehicles WHERE id = $1 AND vehicle_category_id = $2 AND fleet_partner_id IS NOT DISTINCT FROM $3 FOR SHARE`, [vehicleId, v.vehicle_category_id, v.fleet_partner_id ?? null]))[0];
        if (!stable) throw new ConflictException({ message: 'VEHICLE_CHANGED_RETRY: the vehicle changed while it was being assigned; retry', code: 'VEHICLE_CHANGED_RETRY' });
        await m.query(`SELECT 1 FROM vehicle_documents WHERE vehicle_id = $1 AND status = 'approved' FOR SHARE`, [vehicleId]);
        const d = (await m.query(`SELECT id FROM driver_profiles WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [driverId]))[0];
        if (!d) throw new NotFoundException({ message: 'Driver not found', code: 'DRIVER_NOT_FOUND' });
        await m.query(`SELECT 1 FROM driver_documents WHERE driver_id = $1 AND status = 'approved' FOR SHARE`, [driverId]);

        const today = this.eligibility.today();
        const blockers: string[] = (await m.query(`SELECT fn_assignment_pair_blockers($1, $2, $3::date, $3::date) AS b`, [driverId, vehicleId, today]))[0].b;
        if (cat.status !== 'active') blockers.push('CATEGORY_NOT_ACTIVE');
        if (blockers.length) throw new UnprocessableEntityException({ message: `ASSIGNMENT_BLOCKED: ${blockers.join(', ')}`, code: 'ASSIGNMENT_BLOCKED' });

        const r = (await m.query(
          `INSERT INTO driver_vehicle_assignments (driver_id, vehicle_id, starts_at, assigned_by) VALUES ($1,$2,COALESCE($3::timestamptz, now()),$4) RETURNING *`,
          [driverId, vehicleId, startsAt ?? null, actor.userId]))[0];
        await this.audit.record(m, { action: 'fleet.driver_vehicle.assigned', actorUserId: actor.userId, entityType: 'driver_profile', entityId: driverId, after: { assignmentId: r.id, vehicleId }, ctx });
        await this.audit.publish(m, 'fleet.driver_vehicle.assigned', 'driver_profile', driverId, { driverId, vehicleId, assignmentId: r.id });
        return row({ ...r, registration_number: null });
      });
    } catch (e) { throw this.translate(e); }
  }

  async end(actor: AuthPrincipal, driverId: string, assignmentId: string, ctx: ClientContext): Promise<DriverVehicleAssignmentDto> {
    return this.ds.transaction(async (m) => {
      const d = (await m.query(`SELECT id FROM driver_profiles WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [driverId]))[0];
      if (!d) throw new NotFoundException({ message: 'Driver not found', code: 'DRIVER_NOT_FOUND' });
      const cur = (await m.query(`SELECT status FROM driver_vehicle_assignments WHERE id = $1 AND driver_id = $2 FOR UPDATE`, [assignmentId, driverId]))[0];
      if (!cur) throw new NotFoundException({ message: 'Assignment not found', code: 'ASSIGNMENT_NOT_FOUND' });
      if (cur.status !== 'active') throw new ConflictException({ message: 'ASSIGNMENT_ALREADY_ENDED: the assignment has already ended', code: 'ASSIGNMENT_ALREADY_ENDED' });
      const r = returnedRows<any>(await m.query(`UPDATE driver_vehicle_assignments SET status = 'ended', ends_at = GREATEST(now(), starts_at + interval '1 millisecond') WHERE id = $1 RETURNING *`, [assignmentId]))[0];
      await this.audit.record(m, { action: 'fleet.driver_vehicle.ended', actorUserId: actor.userId, entityType: 'driver_profile', entityId: driverId, before: { assignmentId, vehicleId: r.vehicle_id }, ctx });
      await this.audit.publish(m, 'fleet.driver_vehicle.ended', 'driver_profile', driverId, { driverId, vehicleId: r.vehicle_id, assignmentId });
      return row({ ...r, registration_number: null });
    });
  }

  private async assertDriver(id: string): Promise<void> {
    if (!(await this.ds.query(`SELECT 1 FROM driver_profiles WHERE id = $1 AND deleted_at IS NULL`, [id])).length) throw new NotFoundException({ message: 'Driver not found', code: 'DRIVER_NOT_FOUND' });
  }

  /** The table's own guard runs again inside the INSERT: map what it raises to the same stable codes. */
  private translate(e: unknown): never {
    const err = e as { code?: string; message?: string };
    if (err?.code === '23000' && /^assignment refused: /.test(err.message ?? '')) {
      throw new UnprocessableEntityException({ message: `ASSIGNMENT_BLOCKED: ${(err.message as string).slice('assignment refused: '.length)}`, code: 'ASSIGNMENT_BLOCKED' });
    }
    if (err?.code === '40001') throw new ConflictException({ message: 'ASSIGNMENT_CHANGED_RETRY: a concurrent change affected this assignment; retry', code: 'ASSIGNMENT_CHANGED_RETRY' });
    if (err?.code === '23P01' || err?.code === '23505' || err?.code === '23514') return mapFleetDbError(e);
    throw e;
  }
}
