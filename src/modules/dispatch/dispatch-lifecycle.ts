import { EntityManager } from 'typeorm';
import { FleetAuditService } from '../fleet/fleet-audit.service';
import { Actor, addAssignmentHistory, addAttempt, addTripHistory, closeRequest, conflictErr, LIVE_ASSIGNMENT, openRequestFor } from './dispatch-support';

/**
 * What a booking cancellation or reschedule does to operational records, in the SAME transaction as the booking change (Phase 13 contract:
 * `booking.cancelled` carries `openAssignments`; dispatch must withdraw offers). Plain SQL so the booking module needs no dependency on dispatch.
 *
 * Lock order: the caller already holds the booking row (booking -> assignment -> trip -> dispatch request). A trip that has started (`in_progress`)
 * is never touched: the change is refused (TRIP_IN_PROGRESS) until an approved post-pickup policy exists (decision DX-09).
 */
export async function closeOperationsForBooking(
  m: EntityManager, audit: FleetAuditService, bookingId: string, kind: 'cancelled' | 'rescheduled', actor: Actor, reason: string,
): Promise<{ withdrawn: number; tripCancelled: boolean }> {
  const trip = (await m.query(`SELECT id, trip_status FROM trips WHERE booking_id = $1 FOR UPDATE`, [bookingId]))[0];
  if (trip?.trip_status === 'in_progress') throw conflictErr('TRIP_IN_PROGRESS', 'the trip has already started; the booking can no longer be changed here');
  // Phase 16: live location sharing ends in THIS transaction with the precise reason (the database triggers would end it anyway, with a generic one). Tracking never outlives the booking change.
  if (trip) await m.query(`SELECT fn_end_tracking_sessions($1, $2, $3, NULL)`, [trip.id, kind === 'cancelled' ? 'booking_cancelled' : 'booking_rescheduled', actor.userId]);
  const live: any[] = await m.query(`SELECT id, status, driver_id, vehicle_id, dispatch_request_id FROM booking_assignments WHERE booking_id = $1 AND status = ANY($2) FOR UPDATE`, [bookingId, LIVE_ASSIGNMENT]);
  for (const a of live) {
    await m.query(`UPDATE booking_assignments SET status = 'withdrawn', reassignment_reason = $2 WHERE id = $1`, [a.id, reason]);
    await addAssignmentHistory(m, a.id, a.status, 'withdrawn', actor, reason);
    await addAttempt(m, a.dispatch_request_id, { by: actor.userId, driverId: a.driver_id, vehicleId: a.vehicle_id, outcome: 'withdrawn', reason });
    await audit.record(m, { action: 'assignment.withdrawn', actorUserId: actor.userId, entityType: 'assignment', entityId: a.id, before: { status: a.status }, after: { status: 'withdrawn' }, reason });
    await audit.publish(m, 'assignment.withdrawn', 'assignment', a.id, { bookingId, assignmentId: a.id, driverId: a.driver_id, vehicleId: a.vehicle_id, reason: kind === 'cancelled' ? 'booking_cancelled' : 'booking_rescheduled' });
  }
  let tripCancelled = false;
  if (trip && !['completed', 'cancelled', 'interrupted', 'no_show'].includes(trip.trip_status)) {
    if (kind === 'cancelled') {
      await m.query(`UPDATE trips SET trip_status = 'cancelled', cancel_reason = $2, current_assignment_id = NULL, start_pin_hash = NULL, pin_expires_at = NULL, version = version + 1 WHERE id = $1`, [trip.id, reason]);
      await addTripHistory(m, trip.id, trip.trip_status, 'cancelled', actor, reason);
      await audit.publish(m, 'trip.cancelled', 'trip', trip.id, { bookingId, tripId: trip.id, reason: 'booking_cancelled' });
      tripCancelled = true;
    } else if (trip.trip_status !== 'scheduled') {
      // the new window must be re-validated by the guards: the trip goes back to waiting for a driver, and any pickup code is void
      await m.query(
        `UPDATE trips t SET trip_status = 'scheduled', current_assignment_id = NULL, start_pin_hash = NULL, pin_issued_at = NULL, pin_expires_at = NULL, pin_attempts = 0, arrived_at = NULL,
                scheduled_start_at = b.scheduled_start_at, scheduled_end_at = b.scheduled_end_at, version = t.version + 1 FROM bookings b WHERE t.id = $1 AND b.id = t.booking_id`, [trip.id]);
      await addTripHistory(m, trip.id, trip.trip_status, 'scheduled', actor, reason);
    } else {
      await m.query(`UPDATE trips t SET scheduled_start_at = b.scheduled_start_at, scheduled_end_at = b.scheduled_end_at, version = t.version + 1 FROM bookings b WHERE t.id = $1 AND b.id = t.booking_id`, [trip.id]);
    }
  }
  const requests: any[] = await m.query(`SELECT id, status FROM dispatch_requests WHERE booking_id = $1 AND status IN ('open','escalated') FOR UPDATE`, [bookingId]);
  if (kind === 'cancelled') for (const r of requests) await closeRequest(m, r.id, 'cancelled');
  else if (live.length && !requests.length) await openRequestFor(m, bookingId); // back in the queue to be assigned for the new window
  return { withdrawn: live.length, tripCancelled };
}
