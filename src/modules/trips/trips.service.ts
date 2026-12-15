import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { returnedRows } from '../auth/crypto/db-rows';
import type { AuthPrincipal } from '../auth/auth.types';
import { addHistory } from '../booking-engine/bookings/booking-support';
import { iso } from '../dispatch/dispatch-dto-support';
import { Actor, addAssignmentHistory, addTripHistory, conflictErr, forbiddenErr, notFoundErr, safeText, unprocessableErr } from '../dispatch/dispatch-support';
import { FleetAuditService } from '../fleet/fleet-audit.service';
import { PickupCodeService } from './pickup-code.service';

const IN_FLIGHT = ['driver_accepted', 'driver_en_route', 'driver_arrived', 'in_progress'];

/**
 * The operational trip lifecycle (Phase 15.5-15.7). The SERVER owns state and timestamps: a client names an ACTION (en route, arrived, start with the
 * pickup code, complete); it never sends a status or a time. Each action is one transaction that locks booking -> assignment -> trip, writes the trip,
 * the history, the event ledger, the audit record and an outbox event together, and the database transition guard (fn_check_trip_transition) refuses
 * any move this code might get wrong.
 *
 * Money is NOT touched here. Odometer and duration are operational EVIDENCE; the completion record copies the fare the booking already carries and
 * adds no charge (decision DX-07). No invoice, ledger entry, commission or payout is created (Phase 18 reads the completion record).
 */
@Injectable()
export class TripsService {
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, private readonly pins: PickupCodeService) {}

  // ---------------------------------------------------------------- helpers
  private async driverOf(userId: string): Promise<string> {
    const d = (await this.ds.query(`SELECT id FROM driver_profiles WHERE user_id = $1 AND deleted_at IS NULL`, [userId]))[0];
    if (!d) throw forbiddenErr('DRIVER_PROFILE_REQUIRED', 'a driver profile is required');
    return d.id;
  }

  /** Locks booking -> assignment -> trip for the driver's trip. 404 when the trip is not this driver's current assignment (never reveals others). */
  private async lockMine(m: EntityManager, userId: string, tripId: string): Promise<{ trip: any; booking: any; assignment: any; driverId: string }> {
    const driverId = (await m.query(`SELECT id FROM driver_profiles WHERE user_id = $1 AND deleted_at IS NULL`, [userId]))[0]?.id;
    if (!driverId) throw forbiddenErr('DRIVER_PROFILE_REQUIRED', 'a driver profile is required');
    const head = (await m.query(`SELECT booking_id FROM trips WHERE id = $1`, [tripId]))[0];
    if (!head) throw notFoundErr('TRIP_NOT_FOUND', 'trip not found');
    const booking = (await m.query(`SELECT id, booking_number, booking_status, total_minor, scheduled_start_at, scheduled_end_at FROM bookings WHERE id = $1 FOR SHARE`, [head.booking_id]))[0];
    const trip = (await m.query(`SELECT * FROM trips WHERE id = $1 FOR UPDATE`, [tripId]))[0];
    const assignment = trip.current_assignment_id ? (await m.query(`SELECT * FROM booking_assignments WHERE id = $1 FOR UPDATE`, [trip.current_assignment_id]))[0] : null;
    if (!assignment || assignment.driver_id !== driverId) throw notFoundErr('TRIP_NOT_FOUND', 'trip not found');
    return { trip, booking, assignment, driverId };
  }

  private async event(m: EntityManager, tripId: string, driverId: string | null, type: string, payload: Record<string, unknown> = {}, outcome = 'applied'): Promise<void> {
    await m.query(`INSERT INTO trip_events (trip_id, driver_id, event_type, occurred_at, payload, outcome) VALUES ($1,$2,$3,clock_timestamp(),$4::jsonb,$5)`, [tripId, driverId, type, JSON.stringify(payload), outcome]);
  }

  private setStatus(m: EntityManager, tripId: string, to: string, extra = ''): Promise<unknown> {
    return m.query(`UPDATE trips SET trip_status = '${to}', version = version + 1${extra} WHERE id = $1`, [tripId]);
  }

  // ---------------------------------------------------------------- driver actions
  async enRoute(p: AuthPrincipal, tripId: string) {
    await this.ds.transaction(async (m) => {
      const { trip, driverId } = await this.lockMine(m, p.userId, tripId);
      if (trip.trip_status === 'driver_en_route') return; // repeating the call changes nothing
      if (trip.trip_status !== 'driver_accepted') throw conflictErr('INVALID_TRIP_TRANSITION', `a trip that is ${trip.trip_status} cannot go en route`);
      await this.setStatus(m, tripId, 'driver_en_route');
      await addTripHistory(m, tripId, 'driver_accepted', 'driver_en_route', { type: 'driver', userId: p.userId }, null);
      await this.event(m, tripId, driverId, 'en_route');
      await this.audit.record(m, { action: 'trip.en_route', actorUserId: p.userId, entityType: 'trip', entityId: tripId, before: { status: 'driver_accepted' }, after: { status: 'driver_en_route' } });
      await this.audit.publish(m, 'trip.en_route', 'trip', tripId, { tripId, bookingId: trip.booking_id, driverId });
    });
    return this.getDriver(p.userId, tripId);
  }

  async arrived(p: AuthPrincipal, tripId: string) {
    await this.ds.transaction(async (m) => {
      const { trip, driverId } = await this.lockMine(m, p.userId, tripId);
      if (trip.trip_status === 'driver_arrived') return;
      if (trip.trip_status !== 'driver_en_route') throw conflictErr('INVALID_TRIP_TRANSITION', `a trip that is ${trip.trip_status} cannot be marked arrived`);
      await this.setStatus(m, tripId, 'driver_arrived', ', arrived_at = now()');
      await this.pins.issue(m, tripId); // fails closed (409 PICKUP_VERIFICATION_NOT_CONFIGURED) when no key is set
      await addTripHistory(m, tripId, 'driver_en_route', 'driver_arrived', { type: 'driver', userId: p.userId }, null);
      await this.event(m, tripId, driverId, 'arrived');
      await this.audit.record(m, { action: 'trip.arrived', actorUserId: p.userId, entityType: 'trip', entityId: tripId, before: { status: 'driver_en_route' }, after: { status: 'driver_arrived' } });
      await this.audit.publish(m, 'trip.driver_arrived', 'trip', tripId, { tripId, bookingId: trip.booking_id, driverId });
    });
    return this.getDriver(p.userId, tripId);
  }

  /**
   * Verifies the pickup code and starts the trip in ONE transaction (decision DX-18: "pickup verified" is not a separate state). A wrong code is recorded in a
   * transaction of its own so the attempt survives the error response.
   */
  async start(p: AuthPrincipal, tripId: string, dto: { code: string; odometerStartKm?: number }) {
    const verdict = await this.ds.transaction(async (m): Promise<{ ok: true } | { ok: false; code: string; message: string }> => {
      const { trip, booking, driverId } = await this.lockMine(m, p.userId, tripId);
      if (trip.trip_status === 'in_progress' && trip.pin_verified_at) return { ok: true }; // already started: idempotent
      if (booking.booking_status !== 'confirmed') return { ok: false, code: 'BOOKING_CLOSED', message: 'the booking is no longer active' };
      if (trip.trip_status !== 'driver_arrived') return { ok: false, code: 'INVALID_TRIP_TRANSITION', message: `a trip that is ${trip.trip_status} cannot be started` };
      if (!trip.start_pin_hash) return { ok: false, code: 'PICKUP_CODE_NOT_ISSUED', message: 'no pickup code is active; ask dispatch to issue one' };
      if (Number(trip.pin_attempts) >= this.pins.maxAttempts()) return { ok: false, code: 'PICKUP_CODE_LOCKED', message: 'too many wrong codes; ask dispatch to issue a new code' };
      if (new Date(trip.pin_expires_at) <= new Date()) return { ok: false, code: 'PICKUP_CODE_EXPIRED', message: 'the pickup code has expired; the customer can refresh it' };
      if (!this.pins.matches(tripId, Number(trip.pin_generation), trip.start_pin_hash, dto.code)) {
        await m.query(`UPDATE trips SET pin_attempts = pin_attempts + 1 WHERE id = $1`, [tripId]); // no version bump: not a state change
        await this.event(m, tripId, driverId, 'pin_failed', {}, 'rejected');
        return { ok: false, code: 'PICKUP_CODE_INVALID', message: 'the pickup code is not correct' };
      }
      const r = returnedRows<{ waiting: number }>(await m.query(
        `UPDATE trips SET trip_status = 'in_progress', started_at = now(), pin_verified_at = now(), start_pin_hash = NULL, odometer_start_km = $2,
                waiting_minutes = GREATEST(0, floor(extract(epoch FROM (now() - arrived_at)) / 60))::int, version = version + 1 WHERE id = $1 RETURNING waiting_minutes AS waiting`, [tripId, dto.odometerStartKm ?? null]));
      await addTripHistory(m, tripId, 'driver_arrived', 'in_progress', { type: 'driver', userId: p.userId }, 'pickup code verified');
      await this.event(m, tripId, driverId, 'started', { waitingMinutes: r[0].waiting });
      await this.audit.record(m, { action: 'trip.started', actorUserId: p.userId, entityType: 'trip', entityId: tripId, before: { status: 'driver_arrived' }, after: { status: 'in_progress' } });
      await this.audit.publish(m, 'trip.pickup_verified', 'trip', tripId, { tripId, bookingId: trip.booking_id, driverId });
      await this.audit.publish(m, 'trip.started', 'trip', tripId, { tripId, bookingId: trip.booking_id, driverId });
      return { ok: true };
    });
    if (!verdict.ok) throw conflictErr(verdict.code, verdict.message);
    return this.getDriver(p.userId, tripId);
  }

  async complete(p: AuthPrincipal, tripId: string, dto: { odometerEndKm?: number; remarks?: string; exceptionNote?: string }) {
    await this.ds.transaction(async (m) => {
      const { trip, booking, assignment, driverId } = await this.lockMine(m, p.userId, tripId);
      if (trip.trip_status === 'completed') return; // duplicate completion: one record, nothing repeated
      if (trip.trip_status !== 'in_progress') throw conflictErr('INVALID_TRIP_TRANSITION', `a trip that is ${trip.trip_status} cannot be completed`);
      const startKm = trip.odometer_start_km == null ? null : Number(trip.odometer_start_km);
      if (dto.odometerEndKm != null && startKm != null && dto.odometerEndKm < startKm) throw unprocessableErr('ODOMETER_INVALID', 'the closing odometer reading is below the opening reading');
      const distance = dto.odometerEndKm != null && startKm != null ? Math.round((dto.odometerEndKm - startKm) * 100) / 100 : null;
      const done = returnedRows<{ minutes: number }>(await m.query(
        `UPDATE trips SET trip_status = 'completed', ended_at = now(), odometer_end_km = $2, actual_distance_km = $3,
                actual_duration_minutes = GREATEST(0, round(extract(epoch FROM (now() - started_at)) / 60))::int, version = version + 1 WHERE id = $1 RETURNING actual_duration_minutes AS minutes`,
        [tripId, dto.odometerEndKm ?? null, distance]));
      await m.query(
        `INSERT INTO trip_completion_records (trip_id, completed_by, completed_at, final_distance_km, final_duration_minutes, bill_version, final_fare_minor, extra_charges_minor, cash_collected_minor, completion_idempotency_key)
         VALUES ($1,$2,now(),$3,$4,1,$5,0,0,$6)`, [tripId, p.userId, distance ?? 0, done[0].minutes, booking.total_minor, `trip:${tripId}`]);
      await m.query(`UPDATE booking_assignments SET status = 'completed' WHERE id = $1`, [assignment.id]);
      await addAssignmentHistory(m, assignment.id, assignment.status, 'completed', { type: 'driver', userId: p.userId }, null);
      await m.query(`UPDATE bookings SET booking_status = 'completed', completed_at = now(), version = version + 1 WHERE id = $1`, [booking.id]);
      await addHistory(m, booking.id, booking.booking_status, 'completed', 'staff', p.userId, 'trip completed');
      await addTripHistory(m, tripId, 'in_progress', 'completed', { type: 'driver', userId: p.userId }, safeText(dto.remarks));
      await this.event(m, tripId, driverId, 'completed', { remarks: safeText(dto.remarks), exceptionNote: safeText(dto.exceptionNote), odometerEndKm: dto.odometerEndKm ?? null });
      await this.audit.record(m, { action: 'trip.completed', actorUserId: p.userId, entityType: 'trip', entityId: tripId, before: { status: 'in_progress' }, after: { status: 'completed', distanceKm: distance, durationMinutes: done[0].minutes } });
      await this.audit.publish(m, 'trip.completed', 'trip', tripId, { tripId, bookingId: booking.id, driverId, distanceKm: distance, durationMinutes: done[0].minutes });
      if (safeText(dto.exceptionNote)) await this.audit.publish(m, 'trip.exception_recorded', 'trip', tripId, { tripId, bookingId: booking.id, driverId, recordedAt: 'completion' });
    });
    return this.getDriver(p.userId, tripId);
  }

  // ---------------------------------------------------------------- views
  private tripCore(r: any) {
    return {
      id: r.id, bookingId: r.booking_id, bookingNumber: r.booking_number ?? null, status: r.trip_status, scheduledStartAt: iso(r.scheduled_start_at), scheduledEndAt: iso(r.scheduled_end_at),
      arrivedAt: iso(r.arrived_at), startedAt: iso(r.started_at), endedAt: iso(r.ended_at),
    };
  }

  async getDriver(userId: string, tripId: string) {
    const driverId = await this.driverOf(userId);
    const r = (await this.ds.query(
      `SELECT t.*, b.booking_number, b.special_instructions FROM trips t JOIN bookings b ON b.id = t.booking_id JOIN booking_assignments a ON a.id = t.current_assignment_id WHERE t.id = $1 AND a.driver_id = $2`, [tripId, driverId]))[0];
    if (!r) throw notFoundErr('TRIP_NOT_FOUND', 'trip not found');
    const stops = await this.ds.query(`SELECT stop_sequence, stop_type, address, planned_at FROM booking_stops WHERE booking_id = $1 ORDER BY stop_sequence`, [r.booking_id]);
    return {
      ...this.tripCore(r), specialInstructions: r.special_instructions ?? null, odometerStartKm: r.odometer_start_km == null ? null : Number(r.odometer_start_km), odometerEndKm: r.odometer_end_km == null ? null : Number(r.odometer_end_km),
      actualDistanceKm: r.actual_distance_km == null ? null : Number(r.actual_distance_km), actualDurationMinutes: r.actual_duration_minutes ?? null, waitingMinutes: r.waiting_minutes,
      pickupCode: { active: !!r.start_pin_hash && r.trip_status === 'driver_arrived', expiresAt: r.start_pin_hash ? iso(r.pin_expires_at) : null, attemptsLeft: r.start_pin_hash ? Math.max(0, this.pins.maxAttempts() - Number(r.pin_attempts)) : null }, // never the code itself
      stops: stops.map((s: any) => ({ sequence: s.stop_sequence, type: s.stop_type, address: s.address, plannedAt: iso(s.planned_at) })),
    };
  }

  async listDriver(userId: string, limit: number, offset: number) {
    const driverId = await this.driverOf(userId);
    const base = `FROM trips t JOIN bookings b ON b.id = t.booking_id JOIN booking_assignments a ON a.id = t.current_assignment_id WHERE a.driver_id = $1 AND t.trip_status = ANY($2)`;
    const total = Number((await this.ds.query(`SELECT count(*) AS n ${base}`, [driverId, IN_FLIGHT]))[0].n);
    const rows = await this.ds.query(`SELECT t.*, b.booking_number ${base} ORDER BY t.scheduled_start_at, t.id LIMIT $3 OFFSET $4`, [driverId, IN_FLIGHT, limit, offset]);
    return { total, items: rows.map((r: any) => this.tripCore(r)) };
  }

  /** The customer's view: the trip, the driver's FIRST NAME and the vehicle once accepted. No phone or e-mail (decision DX-13). */
  async getForCustomer(userId: string, bookingId: string) {
    const r = (await this.ds.query(
      `SELECT t.*, b.booking_number, a.status AS a_status, split_part(du.display_name, ' ', 1) AS driver_first_name, v.registration_number, v.model, v.color
         FROM bookings b JOIN customer_profiles c ON c.id = b.customer_id AND c.user_id = $2 LEFT JOIN trips t ON t.booking_id = b.id
         LEFT JOIN booking_assignments a ON a.id = t.current_assignment_id LEFT JOIN driver_profiles d ON d.id = a.driver_id LEFT JOIN users du ON du.id = d.user_id LEFT JOIN vehicles v ON v.id = a.vehicle_id
        WHERE b.id = $1`, [bookingId, userId]))[0];
    if (!r) throw notFoundErr('BOOKING_NOT_FOUND', 'booking not found');
    if (!r.id) return { bookingId, status: 'not_scheduled', driver: null, vehicle: null };
    const visible = ['accepted', 'completed'].includes(r.a_status);
    return {
      ...this.tripCore(r), driver: visible ? { firstName: r.driver_first_name } : null, vehicle: visible ? { registrationNumber: r.registration_number, model: r.model ?? null, color: r.color ?? null } : null,
      pickupCodeAvailable: r.trip_status === 'driver_arrived' && !!r.start_pin_hash,
    };
  }

  /** Shows the customer their code (derived, never stored). 409 PICKUP_CODE_EXPIRED when it lapsed; refresh then issues a new one. */
  async customerCode(userId: string, bookingId: string, refresh: boolean) {
    return this.ds.transaction(async (m) => {
      const own = (await m.query(`SELECT b.id FROM bookings b JOIN customer_profiles c ON c.id = b.customer_id WHERE b.id = $1 AND c.user_id = $2 FOR SHARE OF b`, [bookingId, userId]))[0];
      if (!own) throw notFoundErr('BOOKING_NOT_FOUND', 'booking not found');
      const t = (await m.query(`SELECT * FROM trips WHERE booking_id = $1 FOR UPDATE`, [bookingId]))[0];
      if (!t || t.trip_status !== 'driver_arrived') throw conflictErr('PICKUP_CODE_NOT_AVAILABLE', 'a pickup code is available once the driver has arrived');
      const expired = !t.start_pin_hash || new Date(t.pin_expires_at) <= new Date();
      if (expired && !refresh) throw conflictErr('PICKUP_CODE_EXPIRED', 'the pickup code has expired; request a new one');
      if (!expired && refresh) throw conflictErr('PICKUP_CODE_STILL_VALID', 'the current pickup code is still valid');
      if (Number(t.pin_attempts) >= this.pins.maxAttempts() && !refresh) throw conflictErr('PICKUP_CODE_LOCKED', 'too many wrong codes were entered; contact support');
      let gen = Number(t.pin_generation); let expiresAt = new Date(t.pin_expires_at);
      if (refresh) {
        const next = await this.pins.issue(m, t.id); gen = next.generation; expiresAt = next.expiresAt;
        await this.audit.record(m, { action: 'trip.pickup_code_refreshed', actorUserId: userId, entityType: 'trip', entityId: t.id, reason: 'customer refreshed an expired code' });
      }
      return { code: this.pins.codeFor(t.id, gen), expiresAt: expiresAt.toISOString() };
    });
  }

  // ---------------------------------------------------------------- staff
  async listAdmin(q: { status?: string; bookingId?: string; limit: number; offset: number }) {
    const vals: unknown[] = []; const w: string[] = [];
    if (q.status) { vals.push(q.status); w.push(`t.trip_status = $${vals.length}`); }
    if (q.bookingId) { vals.push(q.bookingId); w.push(`t.booking_id = $${vals.length}`); }
    const where = w.length ? `WHERE ${w.join(' AND ')}` : '';
    const total = Number((await this.ds.query(`SELECT count(*) AS n FROM trips t ${where}`, vals))[0].n);
    vals.push(q.limit, q.offset);
    const rows = await this.ds.query(`SELECT t.*, b.booking_number FROM trips t JOIN bookings b ON b.id = t.booking_id ${where} ORDER BY t.scheduled_start_at DESC, t.id LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals);
    return { total, items: rows.map((r: any) => this.tripCore(r)) };
  }

  async getAdmin(tripId: string) {
    const r = (await this.ds.query(
      `SELECT t.*, b.booking_number, a.driver_id, a.vehicle_id, a.status AS a_status, du.display_name AS driver_name, v.registration_number
         FROM trips t JOIN bookings b ON b.id = t.booking_id LEFT JOIN booking_assignments a ON a.id = t.current_assignment_id LEFT JOIN driver_profiles d ON d.id = a.driver_id LEFT JOIN users du ON du.id = d.user_id LEFT JOIN vehicles v ON v.id = a.vehicle_id WHERE t.id = $1`, [tripId]))[0];
    if (!r) throw notFoundErr('TRIP_NOT_FOUND', 'trip not found');
    const [hist, events, completion] = await Promise.all([
      this.ds.query(`SELECT from_status, to_status, actor_type, reason, occurred_at FROM trip_status_history WHERE trip_id = $1 ORDER BY occurred_at, id`, [tripId]),
      this.ds.query(`SELECT event_type, outcome, occurred_at FROM trip_events WHERE trip_id = $1 ORDER BY occurred_at, id`, [tripId]),
      this.ds.query(`SELECT completed_by, completed_at, final_distance_km, final_duration_minutes, final_fare_minor::text AS fare, extra_charges_minor::text AS extra FROM trip_completion_records WHERE trip_id = $1`, [tripId]),
    ]);
    return {
      ...this.tripCore(r), assignment: r.current_assignment_id ? { id: r.current_assignment_id, status: r.a_status, driverId: r.driver_id, driverName: r.driver_name, vehicleId: r.vehicle_id, registrationNumber: r.registration_number } : null,
      odometerStartKm: r.odometer_start_km == null ? null : Number(r.odometer_start_km), odometerEndKm: r.odometer_end_km == null ? null : Number(r.odometer_end_km), actualDistanceKm: r.actual_distance_km == null ? null : Number(r.actual_distance_km),
      actualDurationMinutes: r.actual_duration_minutes ?? null, waitingMinutes: r.waiting_minutes, cancelReason: r.cancel_reason ?? null,
      pickupCode: { active: !!r.start_pin_hash, expiresAt: r.start_pin_hash ? iso(r.pin_expires_at) : null, attempts: r.pin_attempts, verifiedAt: iso(r.pin_verified_at) }, // metadata only: never the code, never the verifier
      history: hist.map((h: any) => ({ from: h.from_status, to: h.to_status, actor: h.actor_type, reason: h.reason, at: iso(h.occurred_at) })),
      events: events.map((e: any) => ({ type: e.event_type, outcome: e.outcome, at: iso(e.occurred_at) })),
      completion: completion[0] ? { completedAt: iso(completion[0].completed_at), distanceKm: Number(completion[0].final_distance_km), durationMinutes: completion[0].final_duration_minutes, fareMinor: completion[0].fare, extraChargesMinor: completion[0].extra } : null,
    };
  }

  /** Re-issues the pickup code of an arrived trip (a lost or locked code). It is the ONLY staff power over pickup: there is no bypass (decision DX-05). */
  async reissueCode(p: AuthPrincipal, tripId: string, reason: string) {
    await this.ds.transaction(async (m) => {
      const head = (await m.query(`SELECT booking_id FROM trips WHERE id = $1`, [tripId]))[0];
      if (!head) throw notFoundErr('TRIP_NOT_FOUND', 'trip not found');
      await m.query(`SELECT 1 FROM bookings WHERE id = $1 FOR SHARE`, [head.booking_id]);
      const t = (await m.query(`SELECT trip_status FROM trips WHERE id = $1 FOR UPDATE`, [tripId]))[0];
      if (t.trip_status !== 'driver_arrived') throw conflictErr('INVALID_TRIP_TRANSITION', 'a pickup code can only be re-issued while the driver has arrived');
      await this.pins.issue(m, tripId);
      await this.audit.record(m, { action: 'trip.pickup_code_reissued', actorUserId: p.userId, entityType: 'trip', entityId: tripId, reason: safeText(reason) });
    });
    return this.getAdmin(tripId);
  }

  /** A started trip that cannot be finished normally. Staff only, with a reason and a recent re-authentication. Booking and assignment are left as they are. */
  async interrupt(p: AuthPrincipal, tripId: string, reason: string) {
    await this.ds.transaction(async (m) => {
      const head = (await m.query(`SELECT booking_id FROM trips WHERE id = $1`, [tripId]))[0];
      if (!head) throw notFoundErr('TRIP_NOT_FOUND', 'trip not found');
      await m.query(`SELECT 1 FROM bookings WHERE id = $1 FOR SHARE`, [head.booking_id]);
      const t = (await m.query(`SELECT * FROM trips WHERE id = $1 FOR UPDATE`, [tripId]))[0];
      if (t.trip_status !== 'in_progress') throw conflictErr('INVALID_TRIP_TRANSITION', `only a trip in progress can be interrupted; this one is ${t.trip_status}`);
      await this.setStatus(m, tripId, 'interrupted', ', ended_at = now()');
      await addTripHistory(m, tripId, 'in_progress', 'interrupted', { type: 'staff', userId: p.userId } as Actor, safeText(reason));
      await this.event(m, tripId, null, 'interrupted', { by: 'staff' });
      await this.audit.record(m, { action: 'trip.interrupted', actorUserId: p.userId, entityType: 'trip', entityId: tripId, before: { status: 'in_progress' }, after: { status: 'interrupted' }, reason: safeText(reason) });
      await this.audit.publish(m, 'trip.exception_recorded', 'trip', tripId, { tripId, bookingId: t.booking_id, kind: 'interrupted' });
    });
    return this.getAdmin(tripId);
  }
}
