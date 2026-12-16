import type { EntityManager } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { DbFactory } from '../../../src/database/factories/db-factory';

/** Phase 16 fixtures. Everything is fictional; callers run inside a transaction that is rolled back (or in a disposable database). */
export interface TrackedTrip {
  bookingId: string; categoryId: string; tripId: string; assignmentId: string; vehicleId: string; driverId: string; driverUserId: string;
}
export interface Session extends TrackedTrip { sessionId: string; legalDocumentId: string; consentRecordId: string; startedAt: Date }

const q = (m: EntityManager, sql: string, p: unknown[] = []) => m.query(sql, p);
const tag = () => randomUUID().replace(/-/g, '').slice(0, 8);

/** A confirmed booking whose trip is `status`, with an ACCEPTED current assignment of an eligible driver and vehicle. */
export async function trackedTrip(m: EntityManager, f: DbFactory, status: 'driver_accepted' | 'driver_en_route' | 'driver_arrived' | 'in_progress' | 'scheduled' = 'driver_en_route', reuse?: { driverId: string; userId: string }): Promise<TrackedTrip> {
  const b = await f.bookingChain();
  await q(m, `UPDATE bookings SET booking_status = 'confirmed', confirmed_at = now() WHERE id = $1`, [b.bookingId]);
  const tripId = (await q(m, `INSERT INTO trips (booking_id, scheduled_start_at, scheduled_end_at) SELECT id, scheduled_start_at, scheduled_end_at FROM bookings WHERE id = $1 RETURNING id`, [b.bookingId]))[0].id as string;
  const vehicleId = await f.vehicle({ categoryId: b.quote.categoryId }); await f.approveRequiredDocuments({ vehicleId });
  const d = reuse ?? await f.driver(); if (!reuse) await f.approveRequiredDocuments({ driverId: d.driverId });
  const staff = await f.staff();
  const w = (await q(m, `SELECT scheduled_start_at s, scheduled_end_at e FROM bookings WHERE id = $1`, [b.bookingId]))[0];
  const assignmentId = (await q(m, `INSERT INTO booking_assignments (booking_id, driver_id, vehicle_id, assigned_by, starts_at, ends_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [b.bookingId, d.driverId, vehicleId, staff, w.s, w.e]))[0].id as string;
  await q(m, `UPDATE booking_assignments SET status = 'accepted', responded_at = now() WHERE id = $1`, [assignmentId]);
  if (status !== 'scheduled') {
    await q(m, `UPDATE trips SET trip_status = 'driver_assigned', current_assignment_id = $2 WHERE id = $1`, [tripId, assignmentId]);
    await q(m, `UPDATE trips SET trip_status = 'driver_accepted' WHERE id = $1`, [tripId]);
    if (status !== 'driver_accepted') await q(m, `UPDATE trips SET trip_status = 'driver_en_route' WHERE id = $1`, [tripId]);
    if (status === 'driver_arrived' || status === 'in_progress') await q(m, `UPDATE trips SET trip_status = 'driver_arrived', arrived_at = now() WHERE id = $1`, [tripId]);
    if (status === 'in_progress') await q(m, `UPDATE trips SET trip_status = 'in_progress', started_at = now(), pin_verified_at = now() WHERE id = $1`, [tripId]);
  }
  return { bookingId: b.bookingId, categoryId: b.quote.categoryId, tripId, assignmentId, vehicleId, driverId: d.driverId, driverUserId: d.userId };
}

/** A published, effective location-consent notice. TEST CONTENT ONLY: this is not legal wording and is never seeded. */
export async function consentNotice(m: EntityManager, o: { status?: string; docType?: string; effectiveFrom?: string } = {}): Promise<string> {
  const status = o.status ?? 'published';
  return (await q(m, `INSERT INTO legal_documents (doc_type, version, language, title, content, status, effective_from, published_at)
                      VALUES ($1, $2, $3, 'Test notice (not legal text)', 'Test content only', $4, ${o.effectiveFrom ?? "now() - interval '1 day'"}, ${status === 'published' ? 'now()' : 'NULL'}) RETURNING id`,
    [o.docType ?? 'location_consent', `t-${tag()}`, `t${tag()}`.slice(0, 10), status]))[0].id as string;
}
export const grant = async (m: EntityManager, userId: string, legalDocumentId: string, action: 'granted' | 'withdrawn' = 'granted', ago = '0 seconds') =>
  (await q(m, `INSERT INTO consent_records (user_id, legal_document_id, action, source, occurred_at) VALUES ($1,$2,$3,'app', now() - interval '${ago}') RETURNING id`, [userId, legalDocumentId, action]))[0].id as string;

export async function startSession(m: EntityManager, t: TrackedTrip, o: { legalDocumentId?: string; consentRecordId?: string; resumedFrom?: string } = {}): Promise<Session> {
  const legalDocumentId = o.legalDocumentId ?? (await consentNotice(m));
  const consentRecordId = o.consentRecordId ?? (await grant(m, t.driverUserId, legalDocumentId));
  const r = (await q(m, `INSERT INTO tracking_sessions (trip_id, driver_id, assignment_id, vehicle_id, legal_document_id, consent_record_id, resumed_from_session_id, consent_given_at)
                         VALUES ($1,$2,$3,$4,$5,$6,$7, now()) RETURNING id, started_at`, [t.tripId, t.driverId, t.assignmentId, t.vehicleId, legalDocumentId, consentRecordId, o.resumedFrom ?? null]))[0];
  return { ...t, sessionId: r.id, legalDocumentId, consentRecordId, startedAt: r.started_at };
}

export interface PointOverride { recordedAt?: string; eventId?: string; seq?: number; lng?: number; lat?: number; accuracy?: number | null; driverId?: string; tripId?: string; assignmentId?: string; vehicleId?: string; sessionId?: string }
/** Inserts a history point. `recordedAt` is a SQL interval after the session start unless it is an ISO instant. */
export function insertPoint(m: EntityManager, s: Session, o: PointOverride = {}) {
  const at = o.recordedAt ?? '1 second';
  const iso = /^\d{4}-/.test(at);
  const params: unknown[] = [o.driverId ?? s.driverId, o.sessionId ?? s.sessionId, o.tripId ?? s.tripId, o.assignmentId ?? s.assignmentId, o.vehicleId ?? s.vehicleId,
    o.eventId ?? `evt-${tag()}${tag()}`, o.seq ?? 1, o.lng ?? 77.6, o.lat ?? 12.95, o.accuracy === undefined ? 8 : o.accuracy];
  let when: string;
  if (iso) { params.push(at); when = '$11::timestamptz'; } else { when = `(SELECT started_at + interval '${at}' FROM tracking_sessions WHERE id = $2)`; }
  return q(m, `INSERT INTO driver_locations (driver_id, tracking_session_id, trip_id, assignment_id, vehicle_id, client_event_id, client_sequence, location, accuracy_m, recorded_at)
               VALUES ($1,$2,$3,$4,$5,$6,$7, ST_SetSRID(ST_MakePoint($8, $9), 4326), $10, ${when})`, params);
}

export const upsertLatest = async (m: EntityManager, s: Session, o: { eventId?: string; seq?: number; at: string; lat?: number; sessionId?: string }): Promise<boolean> =>
  (await q(m, `SELECT fn_upsert_driver_location_latest($1,$2,$3,$4,$5,$6,$7, ST_SetSRID(ST_MakePoint(77.6, $8), 4326), 8, NULL, NULL, (SELECT started_at + interval '${o.at}' FROM tracking_sessions WHERE id = $3), now()) AS ok`,
    [s.driverId, s.tripId, o.sessionId ?? s.sessionId, s.assignmentId, s.vehicleId, o.eventId ?? randomUUID(), o.seq ?? 1, o.lat ?? 12.95]))[0].ok as boolean;
