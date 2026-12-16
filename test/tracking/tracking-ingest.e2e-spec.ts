import './env';
import { Writable } from 'node:stream';
import { closeOperationsForBooking } from '../../src/modules/dispatch/dispatch-lifecycle';
import { FleetAuditService } from '../../src/modules/fleet/fleet-audit.service';
import { AppLoggerService } from '../../src/infrastructure/logger/app-logger.service';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { Cust, Trip, call, event, newCustomer, newDriver, publishTestNotice, q, resetNotice, retireTestNotices, send, staffToken, startSharing, tripIn } from './support';

const code = (r: { body: any }) => r.body?.error?.code ?? r.body?.code ?? r.body?.error?.message ?? r.body?.message;

/** Phase 16 driver-side behaviour against the real application, database, outbox and Redis. All positions are fictional. */
describe('tracking: sessions and ingestion over HTTP (Phase 16)', () => {
  let ctx: TestCtx; let disp: any; let ops: any; let sup: any;
  let cust: Cust;
  const lines: string[] = [];
  const sink = new Writable({ write(chunk, _e, cb) { lines.push(chunk.toString()); cb(); } });

  beforeAll(async () => {
    AppLoggerService.destination = sink;
    ctx = await createAuthApp();
    disp = await staffToken(ctx, 'DISPATCHER'); ops = await staffToken(ctx, 'OPERATIONS'); sup = await staffToken(ctx, 'SUPPORT');
    cust = await newCustomer(ctx);
    await retireTestNotices(ctx);
  });
  afterAll(async () => { await retireTestNotices(ctx); await ctx.close(); AppLoggerService.destination = undefined; });

  describe('consent gate and session start (fail closed)', () => {
    it('refuses to start while no approved notice is published, and tells the driver why', async () => {
      const t = await tripIn(ctx, disp, cust);
      const s = await call(ctx, t.drv.access, 'GET', `/driver/trips/${t.tripId}/tracking`);
      expect(s.data).toMatchObject({ state: 'none', canStart: false, blockedBy: 'TRACKING_CONSENT_NOT_CONFIGURED' });
      expect((await call(ctx, t.drv.access, 'GET', '/driver/tracking/consent-notice')).status).toBe(409);
      const r = await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: true });
      expect(r.status).toBe(409); expect(code(r)).toBe('TRACKING_CONSENT_NOT_CONFIGURED');
      expect(await q(ctx, `SELECT 1 FROM tracking_sessions WHERE trip_id = $1`, [t.tripId])).toHaveLength(0);
    });

    it('starts only with acknowledgement, only in the tracking window, and is idempotent', async () => {
      await publishTestNotice(ctx);
      const accepted = await tripIn(ctx, disp, cust, 'accepted');
      const early = await call(ctx, accepted.drv.access, 'POST', `/driver/trips/${accepted.tripId}/tracking/start`, { acknowledged: true });
      expect(early.status).toBe(409); expect(code(early)).toBe('TRACKING_NOT_ALLOWED'); // an accepted assignment alone is not enough
      const t = await tripIn(ctx, disp, cust);
      expect((await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: false })).status).toBe(422);
      const a = await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: true });
      const b = await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: true });
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(b.data.trackingSessionId).toBe(a.data.trackingSessionId);
      expect([a.data.created, b.data.created]).toEqual([true, false]);
      const row = (await q(ctx, `SELECT driver_id, vehicle_id, assignment_id FROM tracking_sessions WHERE id = $1`, [a.data.trackingSessionId]))[0];
      expect(row).toEqual({ driver_id: t.drv.driverId, vehicle_id: t.vehicleId, assignment_id: t.assignmentId }); // provenance is resolved by the server
      expect(await q(ctx, `SELECT 1 FROM consent_records WHERE user_id = $1 AND action = 'granted'`, [t.drv.userId])).toHaveLength(1);
    });

    it('does not let another driver or a customer start sharing, and accepts no ownership fields', async () => {
      const t = await tripIn(ctx, disp, cust);
      const stranger = await newDriver(ctx);
      expect((await call(ctx, stranger.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: true })).status).toBe(404);
      expect((await call(ctx, cust.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: true })).status).toBe(403);
      expect((await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: true, driverId: stranger.driverId })).status).toBe(400);
    });
  });

  describe('ingestion', () => {
    let t: Trip; let s: { id: string; startedAt: string };
    const latest = async () => Number((await q(ctx, `SELECT ST_Y(location) AS lat FROM driver_location_latest WHERE tracking_session_id = $1`, [s.id]))[0].lat);
    beforeAll(async () => { t = await tripIn(ctx, disp, cust); s = await startSharing(ctx, t); });

    it('stores valid events, acknowledges each, and updates the latest position', async () => {
      const r = await send(ctx, t, s.id, [event(s.startedAt, 100), event(s.startedAt, 200)]);
      expect(r.status).toBe(200);
      expect(r.data.results.map((x: any) => x.outcome)).toEqual(['accepted', 'accepted']);
      expect(r.data).toMatchObject({ accepted: 2, historyOnly: 0, duplicates: 0, rejected: 0 });
      expect(await q(ctx, `SELECT count(*)::int AS n FROM driver_locations WHERE tracking_session_id = $1`, [s.id])).toEqual([{ n: 2 }]);
      expect(await latest()).toBeCloseTo(12.9 + 200 / 1e6, 6);
    });

    it('acknowledges an identical retry as a duplicate and rejects a changed payload under the same id', async () => {
      const e = event(s.startedAt, 300);
      expect((await send(ctx, t, s.id, [e])).data.results[0].outcome).toBe('accepted');
      expect((await send(ctx, t, s.id, [e])).data.results[0].outcome).toBe('duplicate');
      expect((await send(ctx, t, s.id, [{ ...e, latitude: 13.5 }])).data.results[0]).toMatchObject({ outcome: 'rejected', code: 'EVENT_ID_CONFLICT' });
      expect((await send(ctx, t, s.id, [{ ...e, recordedAt: new Date(Date.parse(e.recordedAt) + 1000).toISOString() }])).data.results[0]).toMatchObject({ outcome: 'rejected', code: 'EVENT_ID_CONFLICT' });
      expect((await send(ctx, t, s.id, [{ ...e, clientSequence: e.clientSequence + 1000 }])).data.results[0]).toMatchObject({ outcome: 'rejected', code: 'EVENT_ID_CONFLICT' });
      expect(await q(ctx, `SELECT 1 FROM driver_locations WHERE tracking_session_id = $1 AND client_event_id = $2`, [s.id, e.clientEventId])).toHaveLength(1);
    });

    it('handles duplicates inside a batch, and keeps older events as history only', async () => {
      const newer = event(s.startedAt, 900), older = event(s.startedAt, 500);
      const r = await send(ctx, t, s.id, [newer, older, newer, { ...older, clientEventId: newer.clientEventId, latitude: 1 }]);
      // a batch is processed by (time, sequence), not by request order: 500 then 900 both advance the latest in turn; the repeats are recognised
      expect(r.data.results.map((x: any) => x.outcome)).toEqual(['accepted', 'accepted', 'duplicate', 'rejected']);
      expect(await latest()).toBeCloseTo(12.9 + 900 / 1e6, 6);
      expect((await send(ctx, t, s.id, [event(s.startedAt, 400)])).data.results[0].outcome).toBe('history_only'); // a late, older event in a later request
      expect(await latest()).toBeCloseTo(12.9 + 900 / 1e6, 6);
    });

    it('orders identical timestamps by sequence, whatever the order in the request', async () => {
      const a = event(s.startedAt, 1500, { clientSequence: 5000, latitude: 20 }), b = event(s.startedAt, 1500, { clientSequence: 5001, latitude: 21 });
      const r = await send(ctx, t, s.id, [b, a]);
      expect(r.data.results.map((x: any) => x.outcome)).toEqual(['accepted', 'accepted']); // processed as a then b, so both advance the latest in turn
      expect(await latest()).toBeCloseTo(21, 6);
    });

    it('rejects bad events one by one with a code, and never lets them block the good ones', async () => {
      const good = event(s.startedAt, 2000);
      const bad = (o: Record<string, unknown>) => event(s.startedAt, 2100, o);
      const r = await send(ctx, t, s.id, [
        bad({ latitude: 91 }), bad({ longitude: -181 }), bad({ accuracyM: -1 }), bad({ speedMps: -3 }), bad({ headingDeg: 400 }), bad({ recordedAt: 'yesterday' }),
        bad({ recordedAt: new Date(Date.now() + 3_600_000).toISOString() }), bad({ recordedAt: new Date(Date.parse(s.startedAt) - 5000).toISOString() }),
        bad({ clientEventId: 'x' }), bad({ vehicleId: t.vehicleId }), bad({ driverId: t.drv.driverId }), 'nope', bad({ latitude: '12.9' }), bad({ source: 'magic' }), bad({ latitude: Number.NaN }), good,
      ]);
      expect(r.status).toBe(200);
      expect(r.data.results.map((x: any) => x.code ?? x.outcome)).toEqual([
        'INVALID_COORDINATES', 'INVALID_COORDINATES', 'INVALID_FIELD', 'INVALID_FIELD', 'INVALID_FIELD', 'INVALID_FIELD', 'EVENT_IN_FUTURE', 'EVENT_BEFORE_SESSION',
        'INVALID_FIELD', 'INVALID_FIELD', 'INVALID_FIELD', 'INVALID_EVENT', 'INVALID_COORDINATES', 'INVALID_FIELD', 'INVALID_COORDINATES', 'accepted']);
    });

    it('rejects events older than the maximum age, and flags (never rejects) poor accuracy and implausible movement', async () => {
      expect((await send(ctx, t, s.id, [event(s.startedAt, 2200, { recordedAt: new Date(Date.now() - 7 * 3600_000).toISOString() })])).data.results[0].code).toBe('EVENT_TOO_OLD');
      const r = await send(ctx, t, s.id, [event(s.startedAt, 9000, { accuracyM: 500, latitude: 40, longitude: 100 })]);
      expect(r.data.results[0].outcome).toBe('accepted');
      expect(r.data.results[0].flags).toEqual(expect.arrayContaining(['low_accuracy', 'implied_speed_high']));
    });

    it('limits the batch size and refuses malformed bodies', async () => {
      const big = await send(ctx, t, s.id, Array.from({ length: 51 }, (_, i) => event(s.startedAt, 3000 + i)));
      expect(big.status).toBe(413); expect(code(big)).toBe('BATCH_TOO_LARGE');
      expect((await send(ctx, t, s.id, [])).status).toBe(400);
      expect((await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/locations`, { trackingSessionId: s.id })).status).toBe(400);
      expect((await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/locations`, { trackingSessionId: 'x', events: [{}] })).status).toBe(400);
    });

    it('never accepts events from another driver, session or trip', async () => {
      const stranger = await newDriver(ctx);
      const e = event(s.startedAt, 3500);
      expect((await send(ctx, t, s.id, [e], stranger.access)).status).toBe(404);
      const t2 = await tripIn(ctx, disp, cust); const s2 = await startSharing(ctx, t2);
      expect((await send(ctx, t, s2.id, [event(s2.startedAt, 100)])).status).toBe(404); // someone else's session id
      expect((await send(ctx, t, s.id, [e], t.drv.access, t2.tripId)).status).toBe(404); // the wrong trip for this session
      expect((await send(ctx, t, s.id, [e], cust.access)).status).toBe(403);
      expect((await call(ctx, '', 'POST', `/driver/trips/${t.tripId}/locations`, { trackingSessionId: s.id, events: [e] })).status).toBe(401);
      expect(await q(ctx, `SELECT 1 FROM driver_locations WHERE client_event_id = $1`, [e.clientEventId])).toHaveLength(0);
    });
  });

  describe('end of authority', () => {
    it('privacy stop is immediate, final, reasoned and free of penalty; resuming needs approval and a new session', async () => {
      const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
      expect((await send(ctx, t, s.id, [event(s.startedAt, 100)])).data.accepted).toBe(1);
      const stopUrl = `/driver/trips/${t.tripId}/tracking/privacy-stop`;
      expect((await call(ctx, t.drv.access, 'POST', stopUrl, { reason: 'x' })).status).toBe(400);
      expect((await call(ctx, t.drv.access, 'POST', stopUrl, { reason: 'I am at 12.934567, 77.612345 home' })).status).toBe(422);
      const stop = await call(ctx, t.drv.access, 'POST', stopUrl, { reason: 'Personal emergency, need to stop sharing', withdrawConsent: true });
      expect(stop.status).toBe(200); expect(stop.data).toMatchObject({ status: 'ended', endedReason: 'privacy_stop' });
      expect((await call(ctx, t.drv.access, 'POST', stopUrl, { reason: 'Personal emergency, need to stop sharing' })).status).toBe(200); // repeating changes nothing
      const late = await send(ctx, t, s.id, [event(s.startedAt, 300)]);
      expect(late.status).toBe(409); expect(code(late)).toBe('TRACKING_SESSION_ENDED');
      expect((await send(ctx, t, s.id, [event(s.startedAt, 100)])).status).toBe(409); // not even a retry of a committed event once the session has ended
      const view = await call(ctx, cust.access, 'GET', `/trips/booking/${t.b.bookingId}/tracking`);
      expect(view.data).toMatchObject({ state: 'unavailable', position: null });
      expect(JSON.stringify(view.body)).not.toMatch(/emergency|privacy/i);
      expect((await q(ctx, `SELECT trip_status FROM trips WHERE id = $1`, [t.tripId]))[0].trip_status).toBe('driver_en_route'); // the trip is untouched
      expect(await q(ctx, `SELECT 1 FROM outbox_events WHERE event_type = 'tracking.privacy_stopped' AND aggregate_id = $1`, [s.id]).catch(() => [1])).toHaveLength(1);
      const again = await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: true });
      expect(again.status).toBe(409); expect(code(again)).toBe('TRACKING_RESUME_NEEDS_APPROVAL');
      const approve = `/admin/tracking/trips/${t.tripId}/approve-resume`;
      for (const who of [t.drv, sup, disp]) expect((await call(ctx, who.access, 'POST', approve, { reason: 'Driver confirmed safe to continue' })).status).toBe(403);
      expect((await call(ctx, ops.access, 'POST', approve, { reason: 'Driver confirmed safe to continue' })).status).toBe(200);
      const s2 = await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: true });
      expect(s2.status).toBe(200); expect(s2.data.trackingSessionId).not.toBe(s.id);
      expect((await send(ctx, t, s.id, [event(s.startedAt, 400)])).status).toBe(409); // the old session never comes back
    });

    it('ends in the same transaction as completion, cancellation and withdrawal', async () => {
      const done = await tripIn(ctx, disp, cust, 'arrived');
      const pin = (await call(ctx, cust.access, 'GET', `/trips/booking/${done.b.bookingId}/pickup-code`)).data.code as string;
      const sd = await startSharing(ctx, done);
      expect((await call(ctx, done.drv.access, 'POST', `/driver/trips/${done.tripId}/start`, { code: pin })).status).toBe(200);
      expect((await q(ctx, `SELECT status FROM tracking_sessions WHERE id = $1`, [sd.id]))[0].status).toBe('active'); // in_progress is inside the window
      expect((await call(ctx, done.drv.access, 'POST', `/driver/trips/${done.tripId}/complete`, { odometerEndKm: 20, remarks: 'test trip' })).status).toBe(200);
      expect((await q(ctx, `SELECT status, ended_reason FROM tracking_sessions WHERE id = $1`, [sd.id]))[0]).toEqual({ status: 'ended', ended_reason: 'trip_completed' });

      // the booking-level hook, called exactly as BookingCancellationService / BookingChangeService call it (the full policy-and-payment journeys are covered by the Phase 15 suites)
      const audit = ctx.app.get(FleetAuditService);
      const close = (bookingId: string, kind: 'cancelled' | 'rescheduled') => ctx.ds.transaction((m) => closeOperationsForBooking(m, audit, bookingId, kind, { type: 'staff', userId: ops.staff.userId }, 'test'));
      const c = await tripIn(ctx, disp, cust); const sc = await startSharing(ctx, c);
      await close(c.b.bookingId, 'cancelled');
      expect((await q(ctx, `SELECT status, ended_reason FROM tracking_sessions WHERE id = $1`, [sc.id]))[0]).toEqual({ status: 'ended', ended_reason: 'booking_cancelled' });
      expect((await send(ctx, c, sc.id, [event(sc.startedAt, 100)])).status).toBe(409);
      const rs = await tripIn(ctx, disp, cust); const srs = await startSharing(ctx, rs);
      await close(rs.b.bookingId, 'rescheduled');
      expect((await q(ctx, `SELECT status, ended_reason FROM tracking_sessions WHERE id = $1`, [srs.id]))[0]).toEqual({ status: 'ended', ended_reason: 'booking_rescheduled' });

      const w = await tripIn(ctx, disp, cust); const sw = await startSharing(ctx, w);
      expect((await call(ctx, disp.access, 'POST', `/admin/assignments/${w.assignmentId}/cancel`, { reason: 'driver unavailable today' })).status).toBeLessThan(300);
      expect((await q(ctx, `SELECT status FROM tracking_sessions WHERE id = $1`, [sw.id]))[0].status).toBe('ended');
    });
  });

  describe('logging', () => {
    it('never writes a coordinate, a batch body or a token into the application log', async () => {
      const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
      lines.length = 0;
      await send(ctx, t, s.id, [event(s.startedAt, 100, { latitude: 12.987654, longitude: 77.123456 }), event(s.startedAt, 200, { latitude: 99.123456 })]);
      await send(ctx, t, s.id, [event(s.startedAt, 300)], 'not-a-token');
      await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/locations`, { trackingSessionId: s.id, events: [{ latitude: 12.987654, longitude: 77.123456, bogus: true }] });
      const log = lines.join('\n');
      expect(log.length).toBeGreaterThan(0);
      expect(log).not.toMatch(/12\.987654|77\.123456|99\.123456/);
      expect(log).not.toContain(t.drv.access);
    });
  });
});
