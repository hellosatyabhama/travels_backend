import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import { IdempotencyService } from '../../infrastructure/idempotency/idempotency.service';
import type { AuthPrincipal, ClientContext } from '../auth/auth.types';
import { DispatchReadinessService } from '../dispatch/dispatch-readiness.service';
import { iso } from '../dispatch/dispatch-dto-support';
import {
  Actor, addAssignmentHistory, addAttempt, BUSINESS_DATE, cfgPosInt, closeRequest, conflictErr, forbiddenErr, LIVE_ASSIGNMENT, mapAssignmentDbError, notFoundErr, openRequestFor, safeText,
  unprocessableErr,
} from '../dispatch/dispatch-support';
import { FleetAuditService } from '../fleet/fleet-audit.service';
import { tripOnAccept, tripOnOffer, tripOnRelease } from '../trips/trip-sync';

const staff = (p: AuthPrincipal): Actor => ({ type: 'staff', userId: p.userId });
const SYSTEM: Actor = { type: 'system', userId: null };

/**
 * Assignments of a driver and a vehicle to a booking (Phase 15.3 / 15.4). All the hard rules live in the database (exclusion constraints against
 * double-booking, one live assignment per booking, the eligibility trigger, the transition guards); this service revalidates the booking and the
 * pair first so the caller gets friendly structured codes, then lets the guards have the last word inside the same transaction.
 *
 * LOCK ORDER (every writer, same as docs/fleet/lock-order.md plus the Phase 15 rows):
 *   vehicle category -> fleet partner -> vehicle -> vehicle documents -> driver -> driver documents -> BOOKING -> assignment -> trip -> dispatch request.
 * A transition that the trigger re-validates (create, reassign, accept) takes the fleet rows first; one that only closes (reject, withdraw, expire)
 * starts at the booking. Cancellation takes the booking first and then the assignment, which is consistent with this. Deadlock freedom is NOT claimed:
 * PostgreSQL detects a cycle and the loser gets 409 ASSIGNMENT_CHANGED_RETRY.
 */
@Injectable()
export class AssignmentsService {
  constructor(
    private readonly ds: DataSource, private readonly audit: FleetAuditService, private readonly idem: IdempotencyService,
    private readonly readiness: DispatchReadinessService, private readonly cfg: ConfigService,
  ) {}

  // ---------------------------------------------------------------- shared pieces
  private respondBy(): Date | null {
    const minutes = cfgPosInt(this.cfg, 'ASSIGNMENT_ACCEPT_WINDOW_MINUTES'); // no default: unset means offers never expire on their own (DX-01)
    return minutes ? new Date(Date.now() + minutes * 60_000) : null;
  }

  private async lockFleetChain(m: EntityManager, driverId: string, vehicleId: string, driverLock: 'UPDATE' | 'SHARE'): Promise<{ vehicle_category_id: string; fleet_partner_id: string | null; seating_capacity: number }> {
    const v = (await m.query(`SELECT vehicle_category_id, fleet_partner_id, seating_capacity FROM vehicles WHERE id = $1 AND deleted_at IS NULL`, [vehicleId]))[0];
    if (!v) throw notFoundErr('VEHICLE_NOT_FOUND', 'vehicle not found');
    await m.query(`SELECT 1 FROM vehicle_categories WHERE id = $1 FOR SHARE`, [v.vehicle_category_id]);
    if (v.fleet_partner_id) await m.query(`SELECT 1 FROM fleet_partners WHERE id = $1 FOR SHARE`, [v.fleet_partner_id]);
    if (!(await m.query(`SELECT 1 FROM vehicles WHERE id = $1 AND vehicle_category_id = $2 AND fleet_partner_id IS NOT DISTINCT FROM $3 FOR SHARE`, [vehicleId, v.vehicle_category_id, v.fleet_partner_id ?? null])).length) throw conflictErr('ASSIGNMENT_CHANGED_RETRY', 'the vehicle changed while it was being assigned; retry');
    await m.query(`SELECT 1 FROM vehicle_documents WHERE vehicle_id = $1 AND status = 'approved' FOR SHARE`, [vehicleId]);
    if (!(await m.query(`SELECT 1 FROM driver_profiles WHERE id = $1 AND deleted_at IS NULL FOR ${driverLock}`, [driverId])).length) throw notFoundErr('DRIVER_NOT_FOUND', 'driver not found');
    await m.query(`SELECT 1 FROM driver_documents WHERE driver_id = $1 AND status = 'approved' FOR SHARE`, [driverId]);
    return v;
  }
  private async lockBookingShare(m: EntityManager, bookingId: string): Promise<any> {
    const b = (await m.query(`SELECT id, booking_number, booking_status, vehicle_category_id, passenger_count, scheduled_start_at, scheduled_end_at FROM bookings WHERE id = $1 FOR SHARE`, [bookingId]))[0];
    if (!b) throw notFoundErr('BOOKING_NOT_FOUND', 'booking not found');
    return b;
  }

  /** Revalidates everything, then writes the offer. Returns the new assignment id. */
  private async offerIn(m: EntityManager, a: { bookingId: string; driverId: string; vehicleId: string; actor: Actor; note: string | null; replaceId?: string; reason?: string }): Promise<{ id: string; booking: any }> {
    const veh = await this.lockFleetChain(m, a.driverId, a.vehicleId, 'UPDATE');
    const b = await this.lockBookingShare(m, a.bookingId);
    const ready = (await this.readiness.evaluate([a.bookingId], m)).get(a.bookingId)!;
    const live = ready.indicators.liveAssignmentId;
    const blockers = ready.blockers.filter((c) => !(a.replaceId && live === a.replaceId && false));
    if (blockers.length) throw unprocessableErr('BOOKING_NOT_DISPATCHABLE', blockers.join(', '));
    if (veh.vehicle_category_id !== b.vehicle_category_id) throw unprocessableErr('ASSIGNMENT_BLOCKED', 'VEHICLE_CATEGORY_MISMATCH');
    const pair: string[] = (await m.query(`SELECT fn_assignment_pair_blockers($1, $2, ${BUSINESS_DATE('$3::timestamptz')}, ${BUSINESS_DATE('now()')}) AS b`, [a.driverId, a.vehicleId, b.scheduled_end_at]))[0].b;
    const blockersPair = [...pair]; if (veh.seating_capacity < b.passenger_count) blockersPair.push('SEATING_BELOW_PASSENGERS');
    if (blockersPair.length) throw unprocessableErr('ASSIGNMENT_BLOCKED', blockersPair.join(', '));

    let old: any = null;
    if (a.replaceId) {
      old = (await m.query(`SELECT id, status, driver_id, vehicle_id, booking_id, dispatch_request_id FROM booking_assignments WHERE id = $1 FOR UPDATE`, [a.replaceId]))[0];
      if (!old || old.booking_id !== a.bookingId) throw notFoundErr('ASSIGNMENT_NOT_FOUND', 'assignment not found');
      if (!LIVE_ASSIGNMENT.includes(old.status)) throw conflictErr('ASSIGNMENT_NOT_LIVE', 'the assignment is no longer live');
      await m.query(`UPDATE booking_assignments SET status = 'replaced', reassignment_reason = $2 WHERE id = $1`, [old.id, a.reason ?? null]);
      await addAssignmentHistory(m, old.id, old.status, 'replaced', a.actor, a.reason ?? null);
    } else if (live) throw conflictErr('ASSIGNMENT_ALREADY_EXISTS', 'the booking already has a live assignment');

    const reqId = await openRequestFor(m, a.bookingId);
    const respondBy = this.respondBy();
    const ins = (await m.query(
      `INSERT INTO booking_assignments (booking_id, dispatch_request_id, driver_id, vehicle_id, assigned_by, status, respond_by, starts_at, ends_at)
       VALUES ($1,$2,$3,$4,$5,'offered',$6,$7,$8) RETURNING id`,
      [a.bookingId, reqId, a.driverId, a.vehicleId, a.actor.userId, respondBy, b.scheduled_start_at, b.scheduled_end_at]))[0];
    await addAssignmentHistory(m, ins.id, null, 'offered', a.actor, a.note);
    await addAttempt(m, reqId, { by: a.actor.userId, driverId: a.driverId, vehicleId: a.vehicleId, outcome: 'offered', reason: a.note });
    await closeRequest(m, reqId, 'assigned');
    if (old) {
      await m.query(`UPDATE booking_assignments SET replaced_by_assignment_id = $2 WHERE id = $1`, [old.id, ins.id]);
      await addAttempt(m, old.dispatch_request_id, { by: a.actor.userId, driverId: old.driver_id, vehicleId: old.vehicle_id, outcome: 'withdrawn', reason: a.reason ?? null });
    }
    await tripOnOffer(m, b, ins.id, a.actor, old ? 'reassigned' : 'driver offered the booking');
    const base = { bookingId: a.bookingId, assignmentId: ins.id, driverId: a.driverId, vehicleId: a.vehicleId, respondBy: respondBy ? respondBy.toISOString() : null };
    if (old) {
      await this.audit.record(m, { action: 'assignment.replaced', actorUserId: a.actor.userId, entityType: 'assignment', entityId: old.id, before: { status: old.status }, after: { status: 'replaced', replacedBy: ins.id }, reason: a.reason ?? null });
      await this.audit.publish(m, 'assignment.replaced', 'assignment', old.id, { bookingId: a.bookingId, assignmentId: old.id, driverId: old.driver_id, vehicleId: old.vehicle_id, replacedByAssignmentId: ins.id });
      await this.audit.publish(m, 'booking.reassigned', 'booking', a.bookingId, { ...base, previousAssignmentId: old.id, previousDriverId: old.driver_id, previousVehicleId: old.vehicle_id });
    }
    await this.audit.record(m, { action: 'assignment.created', actorUserId: a.actor.userId, entityType: 'assignment', entityId: ins.id, after: { status: 'offered', bookingId: a.bookingId, driverId: a.driverId, vehicleId: a.vehicleId }, reason: a.note });
    await this.audit.publish(m, 'assignment.created', 'assignment', ins.id, { ...base, previousAssignmentId: old?.id ?? null });
    return { id: ins.id, booking: b };
  }

  // ---------------------------------------------------------------- staff
  async create(p: AuthPrincipal, bookingId: string, dto: { driverId: string; vehicleId: string; note?: string }, key: string | undefined, _ctx: ClientContext) {
    const r = await this.idem.run({ scope: 'dispatch.assignment.create', actorId: p.userId, key, request: { bookingId, ...dto } }, async (m) => {
      try {
        const out = await this.offerIn(m, { bookingId, driverId: dto.driverId, vehicleId: dto.vehicleId, actor: staff(p), note: safeText(dto.note) });
        return { code: 201, body: { assignmentId: out.id }, resourceType: 'assignment', resourceId: out.id };
      } catch (e) { return mapAssignmentDbError(e); }
    });
    return { statusCode: r.code, ...(await this.getAdmin(r.body.assignmentId)) };
  }

  async reassign(p: AuthPrincipal, assignmentId: string, dto: { driverId: string; vehicleId: string; reason: string }, key: string | undefined, _ctx: ClientContext) {
    const head = (await this.ds.query(`SELECT booking_id FROM booking_assignments WHERE id = $1`, [assignmentId]))[0];
    if (!head) throw notFoundErr('ASSIGNMENT_NOT_FOUND', 'assignment not found');
    const r = await this.idem.run({ scope: 'dispatch.assignment.reassign', actorId: p.userId, key, request: { assignmentId, ...dto } }, async (m) => {
      try {
        const out = await this.offerIn(m, { bookingId: head.booking_id, driverId: dto.driverId, vehicleId: dto.vehicleId, actor: staff(p), note: safeText(dto.reason), replaceId: assignmentId, reason: safeText(dto.reason) ?? undefined });
        return { code: 201, body: { assignmentId: out.id }, resourceType: 'assignment', resourceId: out.id };
      } catch (e) { return mapAssignmentDbError(e); }
    });
    return { statusCode: r.code, ...(await this.getAdmin(r.body.assignmentId)) };
  }

  /** Staff withdraw a live assignment (driver or vehicle unavailable, operational exception). The booking returns to the queue. */
  async withdraw(p: AuthPrincipal, assignmentId: string, reason: string, key: string | undefined, _ctx: ClientContext) {
    const head = (await this.ds.query(`SELECT booking_id FROM booking_assignments WHERE id = $1`, [assignmentId]))[0];
    if (!head) throw notFoundErr('ASSIGNMENT_NOT_FOUND', 'assignment not found');
    const r = await this.idem.run({ scope: 'dispatch.assignment.withdraw', actorId: p.userId, key, request: { assignmentId, reason } }, async (m) => {
      try {
        await this.lockBookingShare(m, head.booking_id);
        const a = (await m.query(`SELECT * FROM booking_assignments WHERE id = $1 FOR UPDATE`, [assignmentId]))[0];
        if (!LIVE_ASSIGNMENT.includes(a.status)) throw conflictErr('ASSIGNMENT_NOT_LIVE', 'the assignment is no longer live');
        const trip = (await m.query(`SELECT trip_status FROM trips WHERE booking_id = $1 FOR UPDATE`, [a.booking_id]))[0];
        if (trip?.trip_status === 'in_progress') throw conflictErr('TRIP_IN_PROGRESS', 'the trip has started; use the trip exception workflow');
        await this.closeIn(m, a, 'withdrawn', staff(p), reason, 'withdrawn');
        return { code: 200, body: { assignmentId }, resourceType: 'assignment', resourceId: assignmentId };
      } catch (e) { return mapAssignmentDbError(e); }
    });
    return { statusCode: r.code, ...(await this.getAdmin(assignmentId)) };
  }

  /** Closing transition shared by withdraw, reject and expire: status, history, attempt, trip, queue, audit and event. */
  private async closeIn(m: EntityManager, a: any, to: 'withdrawn' | 'rejected' | 'expired', actor: Actor, reason: string | null, outcome: 'withdrawn' | 'rejected' | 'expired'): Promise<void> {
    await m.query(
      to === 'rejected'
        ? `UPDATE booking_assignments SET status = 'rejected', responded_at = now(), rejection_reason = $2 WHERE id = $1`
        : `UPDATE booking_assignments SET status = $3, reassignment_reason = $2 WHERE id = $1`, to === 'rejected' ? [a.id, reason] : [a.id, reason, to]);
    await addAssignmentHistory(m, a.id, a.status, to, actor, reason);
    await addAttempt(m, a.dispatch_request_id, { by: actor.userId, driverId: a.driver_id, vehicleId: a.vehicle_id, outcome, reason });
    await tripOnRelease(m, a.booking_id, actor, `assignment ${to}`);
    await openRequestFor(m, a.booking_id);
    await this.audit.record(m, { action: `assignment.${to}`, actorUserId: actor.userId, entityType: 'assignment', entityId: a.id, before: { status: a.status }, after: { status: to }, reason });
    await this.audit.publish(m, `assignment.${to}`, 'assignment', a.id, { bookingId: a.booking_id, assignmentId: a.id, driverId: a.driver_id, vehicleId: a.vehicle_id, by: actor.type });
  }

  async getAdmin(assignmentId: string) {
    const a = (await this.ds.query(
      `SELECT a.*, du.display_name AS driver_name, v.registration_number, v.model, b.booking_number, t.id AS trip_id, t.trip_status
         FROM booking_assignments a JOIN driver_profiles d ON d.id = a.driver_id JOIN users du ON du.id = d.user_id JOIN vehicles v ON v.id = a.vehicle_id JOIN bookings b ON b.id = a.booking_id LEFT JOIN trips t ON t.booking_id = a.booking_id WHERE a.id = $1`, [assignmentId]))[0];
    if (!a) throw notFoundErr('ASSIGNMENT_NOT_FOUND', 'assignment not found');
    const hist = await this.ds.query(`SELECT from_status, to_status, actor_type, reason, occurred_at FROM assignment_status_history WHERE assignment_id = $1 ORDER BY occurred_at, id`, [assignmentId]);
    return {
      id: a.id, bookingId: a.booking_id, bookingNumber: a.booking_number, status: a.status, driverId: a.driver_id, driverName: a.driver_name, vehicleId: a.vehicle_id, registrationNumber: a.registration_number, vehicleModel: a.model ?? null,
      assignedAt: iso(a.assigned_at), startsAt: iso(a.starts_at), endsAt: iso(a.ends_at), respondBy: iso(a.respond_by), respondedAt: iso(a.responded_at), rejectionReason: a.rejection_reason ?? null,
      reassignmentReason: a.reassignment_reason ?? null, replacedByAssignmentId: a.replaced_by_assignment_id ?? null, tripId: a.trip_id ?? null, tripStatus: a.trip_status ?? null,
      history: hist.map((h: any) => ({ from: h.from_status, to: h.to_status, actor: h.actor_type, reason: h.reason, at: iso(h.occurred_at) })),
    };
  }

  // ---------------------------------------------------------------- driver
  private async driverOf(userId: string): Promise<string> {
    const d = (await this.ds.query(`SELECT id FROM driver_profiles WHERE user_id = $1 AND deleted_at IS NULL`, [userId]))[0];
    if (!d) throw forbiddenErr('DRIVER_PROFILE_REQUIRED', 'a driver profile is required');
    return d.id;
  }

  /** What a driver may see of an assignment: the job, never the customer's contact details (decision DX-13). */
  private driverView(r: any, stops: any[]) {
    return {
      id: r.id, status: r.status, bookingNumber: r.booking_number, respondBy: iso(r.respond_by), respondedAt: iso(r.responded_at), assignedAt: iso(r.assigned_at),
      pickupAt: iso(r.starts_at), endAt: iso(r.ends_at), passengerCount: r.passenger_count, largeLuggageCount: r.large_luggage_count, smallLuggageCount: r.small_luggage_count, specialInstructions: r.special_instructions ?? null,
      vehicle: { id: r.vehicle_id, registrationNumber: r.registration_number, model: r.model ?? null, color: r.color ?? null },
      stops: stops.filter((s) => s.booking_id === r.booking_id).map((s) => ({ sequence: s.stop_sequence, type: s.stop_type, address: s.address, plannedAt: iso(s.planned_at) })),
      tripId: r.trip_id ?? null, tripStatus: r.trip_status ?? null, rejectionReason: r.rejection_reason ?? null,
    };
  }

  async listMine(userId: string, scope: 'offers' | 'upcoming' | 'history', limit: number, offset: number) {
    const driverId = await this.driverOf(userId);
    const cond = scope === 'offers' ? `a.status = 'offered'` : scope === 'upcoming' ? `a.status IN ('offered','accepted') AND a.ends_at > now()` : `(a.status NOT IN ('offered','accepted') OR a.ends_at <= now())`;
    const order = scope === 'history' ? 'a.assigned_at DESC, a.id' : 'a.starts_at ASC, a.id';
    const total = Number((await this.ds.query(`SELECT count(*) AS n FROM booking_assignments a WHERE a.driver_id = $1 AND ${cond}`, [driverId]))[0].n);
    const rows: any[] = await this.ds.query(
      `SELECT a.*, b.booking_number, b.passenger_count, b.large_luggage_count, b.small_luggage_count, b.special_instructions, v.registration_number, v.model, v.color, t.id AS trip_id, t.trip_status
         FROM booking_assignments a JOIN bookings b ON b.id = a.booking_id JOIN vehicles v ON v.id = a.vehicle_id LEFT JOIN trips t ON t.booking_id = a.booking_id
        WHERE a.driver_id = $1 AND ${cond} ORDER BY ${order} LIMIT $2 OFFSET $3`, [driverId, limit, offset]);
    const stops = rows.length ? await this.ds.query(`SELECT booking_id, stop_sequence, stop_type, address, planned_at FROM booking_stops WHERE booking_id = ANY($1) ORDER BY stop_sequence`, [rows.map((r) => r.booking_id)]) : [];
    return { total, items: rows.map((r) => this.driverView(r, stops)) };
  }

  async getMine(userId: string, id: string) {
    const driverId = await this.driverOf(userId);
    const r = (await this.ds.query(
      `SELECT a.*, b.booking_number, b.passenger_count, b.large_luggage_count, b.small_luggage_count, b.special_instructions, v.registration_number, v.model, v.color, t.id AS trip_id, t.trip_status
         FROM booking_assignments a JOIN bookings b ON b.id = a.booking_id JOIN vehicles v ON v.id = a.vehicle_id LEFT JOIN trips t ON t.booking_id = a.booking_id WHERE a.id = $1 AND a.driver_id = $2`, [id, driverId]))[0];
    if (!r) throw notFoundErr('ASSIGNMENT_NOT_FOUND', 'assignment not found'); // never reveals another driver's assignment
    const stops = await this.ds.query(`SELECT booking_id, stop_sequence, stop_type, address, planned_at FROM booking_stops WHERE booking_id = $1 ORDER BY stop_sequence`, [r.booking_id]);
    const hist = await this.ds.query(`SELECT from_status, to_status, actor_type, occurred_at FROM assignment_status_history WHERE assignment_id = $1 ORDER BY occurred_at, id`, [id]);
    return { ...this.driverView(r, stops), history: hist.map((h: any) => ({ from: h.from_status, to: h.to_status, actor: h.actor_type, at: iso(h.occurred_at) })) };
  }

  private async mineForUpdate(userId: string, id: string): Promise<{ driverId: string; vehicleId: string; bookingId: string }> {
    const driverId = await this.driverOf(userId);
    const head = (await this.ds.query(`SELECT booking_id, vehicle_id FROM booking_assignments WHERE id = $1 AND driver_id = $2`, [id, driverId]))[0];
    if (!head) throw notFoundErr('ASSIGNMENT_NOT_FOUND', 'assignment not found');
    return { driverId, vehicleId: head.vehicle_id, bookingId: head.booking_id };
  }

  async accept(p: AuthPrincipal, id: string, key: string | undefined) {
    const own = await this.mineForUpdate(p.userId, id);
    const actor: Actor = { type: 'driver', userId: p.userId };
    await this.idem.run({ scope: 'assignment.accept', actorId: p.userId, key, request: { id } }, async (m) => {
      try {
        await this.lockFleetChain(m, own.driverId, own.vehicleId, 'SHARE');
        await this.lockBookingShare(m, own.bookingId);
        const a = (await m.query(`SELECT * FROM booking_assignments WHERE id = $1 AND driver_id = $2 FOR UPDATE`, [id, own.driverId]))[0];
        if (!a) throw notFoundErr('ASSIGNMENT_NOT_FOUND', 'assignment not found');
        if (a.status === 'accepted') return { code: 200, body: { assignmentId: id }, resourceType: 'assignment', resourceId: id };
        if (a.status !== 'offered') throw conflictErr('ASSIGNMENT_NOT_OPEN', `the assignment is ${a.status} and can no longer be accepted`);
        if (a.respond_by && new Date(a.respond_by) <= new Date()) throw conflictErr('ASSIGNMENT_EXPIRED', 'the time to accept this assignment has passed');
        const bk = (await m.query(`SELECT booking_status FROM bookings WHERE id = $1`, [own.bookingId]))[0];
        if (bk.booking_status !== 'confirmed') throw conflictErr('BOOKING_CLOSED', 'the booking is no longer active');
        await m.query(`UPDATE booking_assignments SET status = 'accepted', responded_at = now() WHERE id = $1`, [id]); // the eligibility trigger re-validates driver, vehicle, documents and blocks here
        await addAssignmentHistory(m, id, 'offered', 'accepted', actor, null);
        await addAttempt(m, a.dispatch_request_id, { by: p.userId, driverId: a.driver_id, vehicleId: a.vehicle_id, outcome: 'accepted' });
        await tripOnAccept(m, own.bookingId, actor);
        await this.audit.record(m, { action: 'assignment.accepted', actorUserId: p.userId, entityType: 'assignment', entityId: id, before: { status: 'offered' }, after: { status: 'accepted' } });
        await this.audit.publish(m, 'assignment.accepted', 'assignment', id, { bookingId: own.bookingId, assignmentId: id, driverId: a.driver_id, vehicleId: a.vehicle_id });
        return { code: 200, body: { assignmentId: id }, resourceType: 'assignment', resourceId: id };
      } catch (e) { return mapAssignmentDbError(e); }
    });
    return this.getMine(p.userId, id);
  }

  async reject(p: AuthPrincipal, id: string, reason: string, key: string | undefined) {
    const own = await this.mineForUpdate(p.userId, id);
    await this.idem.run({ scope: 'assignment.reject', actorId: p.userId, key, request: { id, reason } }, async (m) => {
      try {
        await this.lockBookingShare(m, own.bookingId);
        const a = (await m.query(`SELECT * FROM booking_assignments WHERE id = $1 AND driver_id = $2 FOR UPDATE`, [id, own.driverId]))[0];
        if (!a) throw notFoundErr('ASSIGNMENT_NOT_FOUND', 'assignment not found');
        if (a.status === 'rejected') return { code: 200, body: { assignmentId: id }, resourceType: 'assignment', resourceId: id };
        if (a.status !== 'offered') throw conflictErr('ASSIGNMENT_NOT_OPEN', `the assignment is ${a.status}; an accepted assignment can only be withdrawn by dispatch`);
        await this.closeIn(m, a, 'rejected', { type: 'driver', userId: p.userId }, safeText(reason), 'rejected');
        return { code: 200, body: { assignmentId: id }, resourceType: 'assignment', resourceId: id };
      } catch (e) { return mapAssignmentDbError(e); }
    });
    return this.getMine(p.userId, id);
  }

  // ---------------------------------------------------------------- timeout sweep (off unless configured)
  /** Marks unanswered offers whose answer time has passed as expired. Does nothing when no acceptance window is configured. Safe to repeat. */
  async expireDue(limit = 50): Promise<number> {
    if (!cfgPosInt(this.cfg, 'ASSIGNMENT_ACCEPT_WINDOW_MINUTES')) return 0;
    const due: any[] = await this.ds.query(`SELECT id, booking_id FROM booking_assignments WHERE status = 'offered' AND respond_by IS NOT NULL AND respond_by <= now() ORDER BY respond_by LIMIT $1`, [limit]);
    let n = 0;
    for (const d of due) {
      try {
        const done = await this.ds.transaction(async (m) => {
          await this.lockBookingShare(m, d.booking_id);
          const a = (await m.query(`SELECT * FROM booking_assignments WHERE id = $1 AND status = 'offered' AND respond_by <= now() FOR UPDATE SKIP LOCKED`, [d.id]))[0];
          if (!a) return false;
          await this.closeIn(m, a, 'expired', SYSTEM, 'the driver did not answer in time', 'expired');
          return true;
        });
        if (done) n++;
      } catch { /* the next run retries */ }
    }
    return n;
  }
}
