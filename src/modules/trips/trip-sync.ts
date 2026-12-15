import { EntityManager } from 'typeorm';
import { Actor, addTripHistory } from '../dispatch/dispatch-support';

/**
 * Keeps the trip consistent with the booking's assignment, inside the assignment's transaction. Lock order: booking -> assignment -> trip.
 * The trip row is created at the FIRST assignment (decision DX-17); the database transition guard (fn_check_trip_transition) is the last line of defence.
 */
export interface BookingWindow { id: string; scheduled_start_at: Date | string; scheduled_end_at: Date | string }

const BEFORE_START = ['driver_assigned', 'driver_accepted', 'driver_en_route', 'driver_arrived'];

export async function ensureTrip(m: EntityManager, b: BookingWindow, actor: Actor): Promise<{ id: string; trip_status: string }> {
  await m.query(`INSERT INTO trips (booking_id, scheduled_start_at, scheduled_end_at) VALUES ($1,$2,$3) ON CONFLICT (booking_id) DO NOTHING`, [b.id, b.scheduled_start_at, b.scheduled_end_at]);
  const t = (await m.query(`SELECT id, trip_status, (SELECT count(*) FROM trip_status_history h WHERE h.trip_id = trips.id) AS hist FROM trips WHERE booking_id = $1 FOR UPDATE`, [b.id]))[0];
  if (Number(t.hist) === 0) await addTripHistory(m, t.id, null, 'scheduled', actor, 'trip created for the first assignment');
  return t;
}

/** A driver and vehicle were offered the booking: the trip waits for their answer. A re-offer (reassignment) clears everything the previous driver did. */
export async function tripOnOffer(m: EntityManager, b: BookingWindow, assignmentId: string, actor: Actor, reason: string): Promise<string> {
  const t = await ensureTrip(m, b, actor);
  if (t.trip_status === 'driver_assigned') {
    await m.query(`UPDATE trips SET current_assignment_id = $2, scheduled_start_at = $3, scheduled_end_at = $4, start_pin_hash = NULL, pin_issued_at = NULL, pin_expires_at = NULL, pin_attempts = 0, version = version + 1 WHERE id = $1`, [t.id, assignmentId, b.scheduled_start_at, b.scheduled_end_at]);
  } else {
    await m.query(
      `UPDATE trips SET trip_status = 'driver_assigned', current_assignment_id = $2, scheduled_start_at = $3, scheduled_end_at = $4, arrived_at = NULL,
              start_pin_hash = NULL, pin_issued_at = NULL, pin_expires_at = NULL, pin_attempts = 0, version = version + 1 WHERE id = $1`, [t.id, assignmentId, b.scheduled_start_at, b.scheduled_end_at]);
    await addTripHistory(m, t.id, t.trip_status, 'driver_assigned', actor, reason);
  }
  return t.id;
}

export async function tripOnAccept(m: EntityManager, bookingId: string, actor: Actor): Promise<string | null> {
  const t = (await m.query(`SELECT id, trip_status FROM trips WHERE booking_id = $1 FOR UPDATE`, [bookingId]))[0];
  if (!t) return null;
  if (t.trip_status === 'driver_assigned') {
    await m.query(`UPDATE trips SET trip_status = 'driver_accepted', version = version + 1 WHERE id = $1`, [t.id]);
    await addTripHistory(m, t.id, 'driver_assigned', 'driver_accepted', actor, 'driver accepted the assignment');
  }
  return t.id;
}

/** The assignment ended before the trip started: the trip returns to waiting for a driver. */
export async function tripOnRelease(m: EntityManager, bookingId: string, actor: Actor, reason: string): Promise<void> {
  const t = (await m.query(`SELECT id, trip_status FROM trips WHERE booking_id = $1 FOR UPDATE`, [bookingId]))[0];
  if (!t || !BEFORE_START.includes(t.trip_status)) return;
  await m.query(`UPDATE trips SET trip_status = 'scheduled', current_assignment_id = NULL, arrived_at = NULL, start_pin_hash = NULL, pin_issued_at = NULL, pin_expires_at = NULL, pin_attempts = 0, version = version + 1 WHERE id = $1`, [t.id]);
  await addTripHistory(m, t.id, t.trip_status, 'scheduled', actor, reason);
}
