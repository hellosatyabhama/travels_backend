import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { returnedRows } from '../../auth/crypto/db-rows';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { AuthorizationService } from '../../auth/authorization/authorization.service';
import { FleetAuditService } from '../fleet-audit.service';
import { mapFleetDbError } from '../fleet-db-errors';
import type { AvailabilityBlockDto, CalendarDto, CalendarItemDto, CreateAvailabilityBlockDto } from './availability.dto';

const DAY = 86_400_000;
const MANAGED = ['operator_block', 'leave', 'temporary_unavailability'];
const iso = (v: unknown): string => new Date(v as string).toISOString();
const block = (r: any): AvailabilityBlockDto => ({
  id: r.id, vehicleId: r.vehicle_id ?? null, driverId: r.driver_id ?? null, kind: r.kind, status: r.status, startsAt: iso(r.starts_at), endsAt: iso(r.ends_at),
  reason: r.reason ?? null, maintenanceRecordId: r.maintenance_record_id ?? null,
});

/**
 * Phase 11.20: staff-managed unavailability (operator block, leave, temporary unavailability) and the vehicle / driver calendars.
 * A block never overrides a commitment: creating one while a live booking assignment overlaps is refused (409 BLOCK_CONFLICTS_WITH_COMMITMENT) and
 * the booking-assignment guard refuses new assignments over an active block (migration AssignmentAvailabilityGuard). Both sides serialise on the
 * resource row lock, so neither can slip past the other. Maintenance windows are created through maintenance records, never here.
 */
@Injectable()
export class AvailabilityService {
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, private readonly authz: AuthorizationService) {}

  async create(actor: AuthPrincipal, d: CreateAvailabilityBlockDto, ctx: ClientContext): Promise<AvailabilityBlockDto> {
    if (!!d.vehicleId === !!d.driverId) throw new UnprocessableEntityException({ message: 'BLOCK_RESOURCE_INVALID: give exactly one of vehicleId or driverId', code: 'BLOCK_RESOURCE_INVALID' });
    if ((d.kind === 'leave' || d.kind === 'temporary_unavailability') && !d.driverId) throw new UnprocessableEntityException({ message: `BLOCK_KIND_INVALID: ${d.kind} applies to a driver`, code: 'BLOCK_KIND_INVALID' });
    await this.requirePermission(actor, d.vehicleId ? 'vehicles:manage' : 'drivers:manage');
    this.validateWindow(d.startsAt, d.endsAt);
    try {
      return await this.ds.transaction(async (m) => {
        const table = d.vehicleId ? 'vehicles' : 'driver_profiles';
        const rid = (d.vehicleId ?? d.driverId) as string;
        if (!(await m.query(`SELECT 1 FROM ${table} WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [rid])).length) {
          throw new NotFoundException({ message: d.vehicleId ? 'Vehicle not found' : 'Driver not found', code: d.vehicleId ? 'VEHICLE_NOT_FOUND' : 'DRIVER_NOT_FOUND' });
        }
        await this.assertNoCommitment(m, d.vehicleId ? 'vehicle_id' : 'driver_id', rid, d.startsAt, d.endsAt, 'BLOCK_CONFLICTS_WITH_COMMITMENT');
        const r = (await m.query(
          `INSERT INTO availability_blocks (vehicle_id, driver_id, kind, starts_at, ends_at, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
          [d.vehicleId ?? null, d.driverId ?? null, d.kind, d.startsAt, d.endsAt, d.reason, actor.userId]))[0];
        await this.audit.record(m, { action: 'fleet.availability_block.created', actorUserId: actor.userId, entityType: 'availability_block', entityId: r.id, after: { kind: d.kind, resource: d.vehicleId ? 'vehicle' : 'driver', resourceId: rid }, reason: d.reason, ctx });
        await this.audit.publish(m, 'fleet.availability_block.created', 'availability_block', r.id, { blockId: r.id, kind: d.kind, vehicleId: d.vehicleId ?? null, driverId: d.driverId ?? null, startsAt: iso(r.starts_at), endsAt: iso(r.ends_at) });
        return block(r);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  async release(actor: AuthPrincipal, id: string, ctx: ClientContext): Promise<AvailabilityBlockDto> {
    return this.ds.transaction(async (m) => {
      const cur = (await m.query(`SELECT * FROM availability_blocks WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (!cur) throw new NotFoundException({ message: 'Block not found', code: 'BLOCK_NOT_FOUND' });
      if (cur.maintenance_record_id) throw new UnprocessableEntityException({ message: 'BLOCK_MANAGED_BY_MAINTENANCE: complete or cancel the maintenance record instead', code: 'BLOCK_MANAGED_BY_MAINTENANCE' });
      if (!MANAGED.includes(cur.kind)) throw new UnprocessableEntityException({ message: `BLOCK_KIND_NOT_MANAGEABLE: ${cur.kind} blocks belong to the booking flow`, code: 'BLOCK_KIND_NOT_MANAGEABLE' });
      await this.requirePermission(actor, cur.vehicle_id ? 'vehicles:manage' : 'drivers:manage');
      if (cur.status !== 'active') throw new ConflictException({ message: `BLOCK_NOT_ACTIVE: the block is already ${cur.status}`, code: 'BLOCK_NOT_ACTIVE' });
      const r = returnedRows<any>(await m.query(`UPDATE availability_blocks SET status = 'released', released_at = now() WHERE id = $1 RETURNING *`, [id]))[0];
      await this.audit.record(m, { action: 'fleet.availability_block.released', actorUserId: actor.userId, entityType: 'availability_block', entityId: id, before: { status: 'active' }, after: { status: 'released' }, ctx });
      await this.audit.publish(m, 'fleet.availability_block.released', 'availability_block', id, { blockId: id, kind: cur.kind, vehicleId: cur.vehicle_id ?? null, driverId: cur.driver_id ?? null });
      return block(r);
    });
  }

  async calendar(resource: 'vehicle' | 'driver', id: string, from: Date, to: Date): Promise<CalendarDto> {
    if (!(to > from)) throw new UnprocessableEntityException({ message: 'RANGE_INVALID: `to` must be after `from`', code: 'RANGE_INVALID' });
    if (to.getTime() - from.getTime() > 62 * DAY) throw new UnprocessableEntityException({ message: 'RANGE_TOO_LARGE: at most 62 days per request', code: 'RANGE_TOO_LARGE' });
    const table = resource === 'vehicle' ? 'vehicles' : 'driver_profiles';
    if (!(await this.ds.query(`SELECT 1 FROM ${table} WHERE id = $1 AND deleted_at IS NULL`, [id])).length) {
      throw new NotFoundException({ message: resource === 'vehicle' ? 'Vehicle not found' : 'Driver not found', code: resource === 'vehicle' ? 'VEHICLE_NOT_FOUND' : 'DRIVER_NOT_FOUND' });
    }
    const col = resource === 'vehicle' ? 'vehicle_id' : 'driver_id';
    const counter = resource === 'vehicle' ? 'driver_id' : 'vehicle_id';
    const win = `tstzrange($2::timestamptz, $3::timestamptz, '[)')`;
    const blocks = await this.ds.query(
      `SELECT id, kind, status, starts_at, ends_at, reason, NULL::uuid AS counterpart, booking_id FROM availability_blocks WHERE ${col} = $1 AND status = 'active' AND period && ${win} ORDER BY starts_at, id LIMIT 501`, [id, from, to]);
    const booked = await this.ds.query(
      `SELECT id, status AS kind, status, starts_at, ends_at, NULL::text AS reason, ${counter} AS counterpart, booking_id FROM booking_assignments WHERE ${col} = $1 AND status IN ('offered','accepted') AND period && ${win} ORDER BY starts_at, id LIMIT 501`, [id, from, to]);
    const standing = await this.ds.query(
      `SELECT id, status AS kind, status, starts_at, ends_at, NULL::text AS reason, ${counter} AS counterpart, NULL::uuid AS booking_id FROM driver_vehicle_assignments WHERE ${col} = $1 AND status = 'active' AND valid_during && ${win} ORDER BY starts_at, id LIMIT 501`, [id, from, to]);
    const all: CalendarItemDto[] = [
      ...blocks.map((r: any) => ({ source: 'block', id: r.id, kind: r.kind, status: r.status, startsAt: iso(r.starts_at), endsAt: iso(r.ends_at), counterpartId: null, bookingId: r.booking_id ?? null, reason: r.reason ?? null })),
      ...booked.map((r: any) => ({ source: 'booking_assignment', id: r.id, kind: r.kind, status: r.status, startsAt: iso(r.starts_at), endsAt: iso(r.ends_at), counterpartId: r.counterpart ?? null, bookingId: r.booking_id ?? null, reason: null })),
      ...standing.map((r: any) => ({ source: 'standing_assignment', id: r.id, kind: r.kind, status: r.status, startsAt: iso(r.starts_at), endsAt: r.ends_at ? iso(r.ends_at) : null, counterpartId: r.counterpart ?? null, bookingId: null, reason: null })),
    ].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
    return { resource, resourceId: id, from: from.toISOString(), to: to.toISOString(), items: all.slice(0, 500), truncated: all.length > 500 };
  }

  /** A live (offered or accepted) booking assignment overlapping the window means the change would silently break a commitment. */
  async assertNoCommitment(m: DataSource | import('typeorm').EntityManager, col: 'vehicle_id' | 'driver_id', id: string, start: Date, end: Date, code: string): Promise<void> {
    const n = Number((await m.query(`SELECT count(*) AS n FROM booking_assignments WHERE ${col} = $1 AND status IN ('offered','accepted') AND period && tstzrange($2::timestamptz, $3::timestamptz, '[)')`, [id, start, end]))[0].n);
    if (n > 0) throw new ConflictException({ message: `${code}: ${n} live assignment(s) overlap this period; reassign them first`, code });
  }

  validateWindow(start: Date, end: Date): void {
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || !(end > start)) throw new UnprocessableEntityException({ message: 'WINDOW_INVALID: endsAt must be after startsAt', code: 'WINDOW_INVALID' });
    if (end.getTime() <= Date.now()) throw new UnprocessableEntityException({ message: 'WINDOW_IN_PAST: the window has already ended', code: 'WINDOW_IN_PAST' });
    if (end.getTime() - start.getTime() > 366 * DAY) throw new UnprocessableEntityException({ message: 'WINDOW_TOO_LONG: at most 366 days', code: 'WINDOW_TOO_LONG' });
  }

  private async requirePermission(actor: AuthPrincipal, perm: string): Promise<void> {
    if (!(await this.authz.hasPermissions(actor, [perm]))) throw new ForbiddenException('Insufficient permissions');
  }
}
