import { randomUUID } from 'node:crypto';
import { TestCtx } from '../support/auth-app';
import { Cust, Drv, call, newCustomer, newDriver, readyBooking, readyVehicle, staffToken } from '../dispatch/support';

export { call, newCustomer, newDriver, staffToken };
export type { Cust, Drv };
export const q = (ctx: TestCtx, sql: string, p: unknown[] = []) => ctx.ds.query(sql, p);
let noticeId: string | null = null;

/** A clearly synthetic notice. It is a TEST FIXTURE ("not legal text"): production wording is a legal decision this codebase never supplies. */
export async function publishTestNotice(ctx: TestCtx): Promise<string> {
  if (noticeId) return noticeId;
  const lang = `t${randomUUID().slice(0, 6)}`;
  noticeId = (await q(ctx, `INSERT INTO legal_documents (doc_type, version, language, title, content, status, effective_from, published_at)
                            VALUES ('location_consent', $1, $2, 'TEST NOTICE (not legal text)', 'Synthetic test content only.', 'published', now() - interval '1 day', now()) RETURNING id`, [`test-${lang}`, lang]))[0].id as string;
  return noticeId;
}
export const resetNotice = () => { noticeId = null; };
/** Retires only the synthetic fixture notices, so a suite that needs "no notice is published" does not depend on which suite ran before it (all suites of one run share a database). */
export async function retireTestNotices(ctx: TestCtx): Promise<void> {
  await q(ctx, `UPDATE legal_documents SET status = 'retired' WHERE doc_type = 'location_consent' AND status = 'published' AND title = 'TEST NOTICE (not legal text)'`);
  noticeId = null;
}

export interface Trip { b: Awaited<ReturnType<typeof readyBooking>>; drv: Drv; cust: Cust; tripId: string; assignmentId: string; vehicleId: string }
/** A booking with an accepted assignment, advanced to the wanted trip state through the real Phase 15 endpoints. */
export async function tripIn(ctx: TestCtx, disp: { access: string }, cust: Cust, upTo: 'accepted' | 'en_route' | 'arrived' = 'en_route'): Promise<Trip> {
  const b = await readyBooking(ctx, cust); const drv = await newDriver(ctx); const vehicleId = await readyVehicle(ctx, b.categoryId);
  const a = (await call(ctx, disp.access, 'POST', `/admin/dispatch/bookings/${b.bookingId}/assignments`, { driverId: drv.driverId, vehicleId })).data;
  expect((await call(ctx, drv.access, 'POST', `/driver/assignments/${a.id}/accept`)).status).toBe(200);
  const tripId = (await q(ctx, `SELECT id FROM trips WHERE booking_id = $1`, [b.bookingId]))[0].id as string;
  if (upTo !== 'accepted') expect((await call(ctx, drv.access, 'POST', `/driver/trips/${tripId}/en-route`)).status).toBe(200);
  if (upTo === 'arrived') expect((await call(ctx, drv.access, 'POST', `/driver/trips/${tripId}/arrived`)).status).toBe(200);
  return { b, drv, cust, tripId, assignmentId: a.id as string, vehicleId };
}

/** Starts a tracking session through the API and returns it. */
export async function startSharing(ctx: TestCtx, t: Trip): Promise<{ id: string; startedAt: string }> {
  const r = await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: true });
  expect(r.status).toBe(200);
  return { id: r.data.trackingSessionId as string, startedAt: r.data.startedAt as string };
}

let seq = 0;
/** A synthetic event recorded `ms` after the session started (never before it). Coordinates are fictional. */
export function event(startedAt: string, ms: number, o: Record<string, unknown> = {}) {
  seq += 1;
  return { clientEventId: `evt-${randomUUID().slice(0, 12)}`, clientSequence: seq, recordedAt: new Date(Date.parse(startedAt) + ms).toISOString(), latitude: 12.9 + ms / 1e6, longitude: 77.5 + ms / 1e6, accuracyM: 8.5, speedMps: 11.2, headingDeg: 90, source: 'gps', ...o };
}
export const send = (ctx: TestCtx, t: Trip, sessionId: string, events: unknown[], token = t.drv.access, tripId = t.tripId) =>
  call(ctx, token, 'POST', `/driver/trips/${tripId}/locations`, { trackingSessionId: sessionId, events });
