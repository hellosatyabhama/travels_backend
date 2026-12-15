import { ConflictException, ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EntityManager } from 'typeorm';
import { returnedRows } from '../auth/crypto/db-rows';

export type ActorType = 'customer' | 'driver' | 'staff' | 'system';
export interface Actor { type: ActorType; userId: string | null }
export const LIVE_ASSIGNMENT = ['offered', 'accepted'];
/** The business time zone used to turn an instant into the calendar date the Phase 11 guards judge documents on (see fn_check_assignment_eligibility). */
export const BUSINESS_DATE = (col: string) => `(${col} AT TIME ZONE 'Asia/Kolkata')::date`;

export const cfgPosInt = (c: ConfigService, k: string): number | null => { const n = Number(c.get(k)); return Number.isInteger(n) && n > 0 ? n : null; };
export const cfgBool = (c: ConfigService, k: string): boolean => c.get(k) === true || c.get(k) === 'true';

export const conflictErr = (code: string, text: string) => new ConflictException({ message: `${code}: ${text}`, code });
export const notFoundErr = (code: string, text: string) => new NotFoundException({ message: `${code}: ${text}`, code });
export const unprocessableErr = (code: string, text: string) => new UnprocessableEntityException({ message: `${code}: ${text}`, code });
export const forbiddenErr = (code: string, text: string) => new ForbiddenException({ message: `${code}: ${text}`, code });

/**
 * Database integrity errors raised by the assignment guards, as stable API errors. Messages never echo row values beyond ids.
 * Anything unrecognised is rethrown (the global filter hides it).
 */
export function mapAssignmentDbError(e: unknown): never {
  const err = e as { code?: string; message?: string; constraint?: string };
  const msg = String(err?.message ?? '');
  if (err?.code === '23P01') {
    if (/driver_no_overlap/.test(msg + (err.constraint ?? ''))) throw conflictErr('DRIVER_ALREADY_COMMITTED', 'the driver already has an assignment that overlaps this period');
    if (/vehicle_no_overlap/.test(msg + (err.constraint ?? ''))) throw conflictErr('VEHICLE_ALREADY_COMMITTED', 'the vehicle already has an assignment that overlaps this period');
    throw conflictErr('RESOURCE_OVERLAP', 'the request overlaps an existing commitment');
  }
  if (err?.code === '23505' && /one_live_per_booking/.test(msg + (err.constraint ?? ''))) throw conflictErr('ASSIGNMENT_ALREADY_EXISTS', 'the booking already has a live assignment');
  if (err?.code === '40001' || err?.code === '40P01') throw conflictErr('ASSIGNMENT_CHANGED_RETRY', 'a concurrent change affected this operation; retry');
  if (err?.code === '23000') {
    if (/unavailable during this period/.test(msg)) throw conflictErr('RESOURCE_BLOCKED', 'the driver or the vehicle is blocked or in maintenance during this period');
    if (/is closed and cannot receive/.test(msg)) throw conflictErr('BOOKING_CLOSED', 'the booking is closed and cannot receive an assignment');
    if (/not operationally eligible|is not active|lacks a valid approved document|seating capacity|not commercially eligible|not available for new assignments|no approved licence-class rule|same fleet partner/.test(msg)) {
      throw unprocessableErr('ASSIGNMENT_BLOCKED', 'the driver or the vehicle is not eligible for this assignment');
    }
    if (/cannot move from/.test(msg)) throw conflictErr('INVALID_TRANSITION', 'the requested status change is not allowed from the current status');
    if (/can no longer change/.test(msg)) throw conflictErr('TRIP_FINAL', 'the trip is in a final state and can no longer change');
  }
  throw e;
}

export async function addAssignmentHistory(m: EntityManager, assignmentId: string, from: string | null, to: string, actor: Actor, reason: string | null): Promise<void> {
  await m.query(`INSERT INTO assignment_status_history (assignment_id, from_status, to_status, actor_type, actor_user_id, reason, occurred_at) VALUES ($1,$2,$3,$4,$5,$6, clock_timestamp())`, [assignmentId, from, to, actor.type, actor.userId, reason]);
}
export async function addTripHistory(m: EntityManager, tripId: string, from: string | null, to: string, actor: Actor, reason: string | null): Promise<void> {
  await m.query(`INSERT INTO trip_status_history (trip_id, from_status, to_status, actor_type, actor_user_id, reason, occurred_at) VALUES ($1,$2,$3,$4,$5,$6, clock_timestamp())`, [tripId, from, to, actor.type, actor.userId, reason]);
}
export async function addAttempt(m: EntityManager, requestId: string | null, a: { by: string | null; driverId: string | null; vehicleId: string | null; outcome: string; reason?: string | null }): Promise<void> {
  if (!requestId) return;
  await m.query(`INSERT INTO dispatch_attempts (dispatch_request_id, attempted_by, candidate_driver_id, candidate_vehicle_id, outcome, reason, occurred_at) VALUES ($1,$2,$3,$4,$5,$6, clock_timestamp())`, [requestId, a.by, a.driverId, a.vehicleId, a.outcome, a.reason ?? null]);
}

/** The booking's open (or escalated) dispatch request, created when there is none. Rows are never reused once assigned or cancelled. */
export async function openRequestFor(m: EntityManager, bookingId: string): Promise<string> {
  const ex = (await m.query(`SELECT id FROM dispatch_requests WHERE booking_id = $1 AND status IN ('open','escalated') FOR UPDATE`, [bookingId]))[0];
  if (ex) return ex.id;
  const ins: any[] = returnedRows(await m.query(`INSERT INTO dispatch_requests (booking_id) VALUES ($1) ON CONFLICT (booking_id) WHERE status IN ('open','escalated') DO NOTHING RETURNING id`, [bookingId]));
  if (ins.length) return ins[0].id;
  return (await m.query(`SELECT id FROM dispatch_requests WHERE booking_id = $1 AND status IN ('open','escalated')`, [bookingId]))[0].id;
}
export async function closeRequest(m: EntityManager, requestId: string | null, status: 'assigned' | 'cancelled'): Promise<void> {
  if (!requestId) return;
  await m.query(`UPDATE dispatch_requests SET status = $2, closed_at = now() WHERE id = $1 AND status IN ('open','escalated')`, [requestId, status]);
}

/** Ids and statuses only: nothing personal, no pickup code, no document data, ever. */
export const safeText = (v: unknown, max = 500): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
