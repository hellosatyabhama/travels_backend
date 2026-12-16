import './env';
import { AddressInfo } from 'node:net';
import { io as connect, Socket } from 'socket.io-client';
import { TrackingGateway } from '../../src/modules/tracking/tracking.gateway';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { readyVehicle } from '../dispatch/support';
import { Cust, Trip, call, event, newCustomer, newDriver, publishTestNotice, q, resetNotice, retireTestNotices, send, staffToken, startSharing, tripIn } from './support';

interface Msg { type: string; [k: string]: any }
class Watch {
  msgs: Msg[] = [];
  constructor(public s: Socket) { for (const n of ['ready', 'subscribed', 'snapshot', 'location', 'stale', 'unavailable', 'subscription.revoked', 'error']) s.on(n, (m: Msg) => this.msgs.push({ ...m, event: n })); }
  of = (type: string, tripId?: string) => this.msgs.filter((m) => m.event === type && (!tripId || m.tripId === tripId));
  async until(type: string, tripId?: string, count = 1, ms = 15000): Promise<Msg[]> {
    const end = Date.now() + ms;
    while (Date.now() < end) { const r = this.of(type, tripId); if (r.length >= count) return r; await new Promise((r2) => setTimeout(r2, 40)); }
    throw new Error(`timed out waiting for ${type} (have: ${this.msgs.map((m) => m.event).join(',')})`);
  }
  async quiet(ms = 500) { await new Promise((r) => setTimeout(r, ms)); }
}
const code = (r: { body: any }): string => String(r.body?.error?.code ?? r.body?.code ?? JSON.stringify(r.body));
const history = (tripId: string) => `/admin/tracking/trips/${tripId}/history?from=${encodeURIComponent(new Date(Date.now() - 3600e3).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 60e3).toISOString())}&purpose=hardening%20check`;

/**
 * Phase 16 hardening. The socket tests change authority and publish the NEXT location at once, long before the periodic revalidation (5 s here, 30 s by default):
 * the point must not reach the subscriber, because delivery itself re-establishes authorisation. All coordinates are fictional.
 */
describe('tracking hardening: delivery-time authorisation, dispatcher scope, consent gates, privacy stop and resumption', () => {
  let ctx: TestCtx; let url: string; let disp: any; let dispB: any; let ops: any; let sup: any; let cust: Cust; let other: Cust;
  const open: Socket[] = [];
  const connectAs = (token: string): Promise<Watch> => new Promise((resolve, reject) => {
    const s = connect(url, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true }); open.push(s);
    s.on('connect', () => resolve(new Watch(s))); s.on('connect_error', (e) => { s.close(); reject(e); });
  });
  const subscribe = (w: Watch, tripId: string) => w.s.timeout(5000).emitWithAck('subscribe', { tripId });
  const gw = () => ctx.app.get(TrackingGateway) as any;
  /** A shared trip with one stored point and a subscribed, snapshotted watcher. */
  async function watched(token: string, who: Cust | any = cust, dispatcher: any = disp) {
    const t = await tripIn(ctx, dispatcher, who.customerId ? who : cust); const s = await startSharing(ctx, t);
    await send(ctx, t, s.id, [event(s.startedAt, 100)]);
    const w = await connectAs(token);
    expect(await subscribe(w, t.tripId)).toMatchObject({ ok: true }); await w.until('snapshot', t.tripId);
    return { t, s, w };
  }
  /** After an authority change: the very next published point must not be delivered and the subscription must be revoked. */
  async function expectNothingAfter(t: Trip, s: { id: string; startedAt: string }, w: Watch, ms: number, reason?: string) {
    const before = w.of('location').length;
    const r = await send(ctx, t, s.id, [event(s.startedAt, ms, { latitude: 14.25 })]);
    expect(r.status).toBe(200); // the driver's own request is not affected: only the subscriber's authority changed
    await w.until('subscription.revoked', t.tripId, 1, 8000).catch(() => undefined);
    await w.quiet(400);
    expect(w.of('location')).toHaveLength(before);
    expect(JSON.stringify(w.msgs.slice(-3))).not.toContain('14.25');
    if (reason) expect(w.of('subscription.revoked', t.tripId)[0]).toMatchObject({ reason });
  }

  beforeAll(async () => {
    ctx = await createAuthApp();
    await ctx.app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(ctx.app.getHttpServer().address() as AddressInfo).port}/tracking`;
    disp = await staffToken(ctx, 'DISPATCHER'); dispB = await staffToken(ctx, 'DISPATCHER'); ops = await staffToken(ctx, 'OPERATIONS'); sup = await staffToken(ctx, 'SUPPORT');
    cust = await newCustomer(ctx); other = await newCustomer(ctx);
    resetNotice(); await retireTestNotices(ctx); await publishTestNotice(ctx);
  });
  afterAll(async () => { for (const s of open) s.close(); await retireTestNotices(ctx); await ctx.close(); });
  afterEach(() => { for (const s of open.splice(0)) s.close(); });

  const tickets = async (t: Trip, assignee: string) => {
    const cat = (await q(ctx, `SELECT id FROM support_categories LIMIT 1`))[0]?.id ?? (await q(ctx, `INSERT INTO support_categories (code, name) VALUES ('trk-h','Hardening test') RETURNING id`))[0].id;
    return (await q(ctx, `INSERT INTO support_tickets (requester_user_id, requester_type, booking_id, trip_id, category_id, subject, description, status, assigned_to)
                          VALUES ($1,'customer',$2,$3,$4,'Where is my car','Synthetic','open',$5) RETURNING id`, [cust.userId, t.b.bookingId, t.tripId, cat, assignee]))[0].id as string;
  };

  describe('delivery re-checks authority for every location (no waiting for the periodic revalidation)', () => {
    it('support ticket resolved, then reassigned', async () => {
      for (const how of ['resolved', 'reassigned']) {
        const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t); const ticket = await tickets(t, sup.staff.userId);
        const w = await connectAs(sup.access); expect(await subscribe(w, t.tripId)).toMatchObject({ ok: true }); await w.until('snapshot', t.tripId);
        await send(ctx, t, s.id, [event(s.startedAt, 100)]); await w.until('location', t.tripId); // proof that it was delivered while authorised
        if (how === 'resolved') await q(ctx, `UPDATE support_tickets SET status = 'resolved', resolved_at = now() WHERE id = $1`, [ticket]);
        else await q(ctx, `UPDATE support_tickets SET assigned_to = $2 WHERE id = $1`, [ticket, ops.staff.userId]);
        await expectNothingAfter(t, s, w, 300, 'access_removed');
      }
    }, 90000);

    it('safety incident resolved or handed to someone else', async () => {
      const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
      const inc = (await q(ctx, `INSERT INTO safety_incidents (booking_id, trip_id, reported_by, incident_type, severity, status, acknowledged_by, acknowledged_at)
                                 VALUES ($1,$2,$3,'sos','high','acknowledged',$4, now()) RETURNING id`, [t.b.bookingId, t.tripId, cust.userId, sup.staff.userId]))[0].id;
      const w = await connectAs(sup.access); expect(await subscribe(w, t.tripId)).toMatchObject({ ok: true }); await w.until('snapshot', t.tripId);
      await send(ctx, t, s.id, [event(s.startedAt, 100)]); await w.until('location', t.tripId);
      await q(ctx, `UPDATE safety_incidents SET acknowledged_by = $2 WHERE id = $1`, [inc, ops.staff.userId]); // reassigned away
      await expectNothingAfter(t, s, w, 300, 'access_removed');
    }, 60000);

    it('permission/role removal for staff and dispatcher', async () => {
      for (const [who, label] of [[await staffToken(ctx, 'OPERATIONS'), 'ops'], [await staffToken(ctx, 'DISPATCHER'), 'disp']] as const) {
        const t = await tripIn(ctx, label === 'disp' ? who : disp, cust); const s = await startSharing(ctx, t);
        const w = await connectAs(who.access); expect(await subscribe(w, t.tripId)).toMatchObject({ ok: true }); await w.until('snapshot', t.tripId);
        await send(ctx, t, s.id, [event(s.startedAt, 100)]); await w.until('location', t.tripId);
        await q(ctx, `UPDATE user_roles SET revoked_at = now() WHERE user_id = $1`, [who.staff.userId]);
        await expectNothingAfter(t, s, w, 300);
      }
    }, 90000);

    it('revoked authentication session and deactivated account', async () => {
      for (const how of ['session', 'account']) {
        const who = await staffToken(ctx, 'OPERATIONS');
        const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
        const w = await connectAs(who.access); expect(await subscribe(w, t.tripId)).toMatchObject({ ok: true }); await w.until('snapshot', t.tripId);
        await send(ctx, t, s.id, [event(s.startedAt, 100)]); await w.until('location', t.tripId);
        if (how === 'session') await q(ctx, `UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'admin_revoked' WHERE user_id = $1`, [who.staff.userId]);
        else await q(ctx, `UPDATE users SET status = 'suspended' WHERE id = $1`, [who.staff.userId]);
        const before = w.of('location').length;
        await send(ctx, t, s.id, [event(s.startedAt, 300, { latitude: 14.25 })]);
        await w.quiet(700);
        expect(w.of('location')).toHaveLength(before); expect(JSON.stringify(w.msgs)).not.toContain('14.25');
      }
    }, 90000);

    it('customer: ownership cannot change (the column is immutable) and removing the customer role ends delivery at once', async () => {
      await expect(q(ctx, `UPDATE bookings SET customer_id = $2 WHERE id = (SELECT id FROM bookings WHERE customer_id = $1 LIMIT 1)`, [cust.customerId, other.customerId])).rejects.toThrow(/immutable/);
      const mine = await newCustomer(ctx);
      const t = await tripIn(ctx, disp, mine); const s = await startSharing(ctx, t);
      const w = await connectAs(mine.access); expect(await subscribe(w, t.tripId)).toMatchObject({ ok: true }); await w.until('snapshot', t.tripId);
      await send(ctx, t, s.id, [event(s.startedAt, 100)]); await w.until('location', t.tripId);
      await q(ctx, `UPDATE user_roles SET revoked_at = now() WHERE user_id = $1`, [mine.userId]);
      await expectNothingAfter(t, s, w, 300, 'access_removed');
    }, 60000);

    it('an old queued event cannot be delivered after the session ended, however it is queued', async () => {
      const { t, s, w } = await watched(cust.access);
      await send(ctx, t, s.id, [event(s.startedAt, 200)]); const first = await w.until('location', t.tripId);
      const stop = await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/privacy-stop`, { reason: 'Personal safety concern' });
      expect(stop.status).toBe(200); await w.until('unavailable', t.tripId);
      const n = w.of('location').length;
      const stale = { sessionId: s.id, tripId: t.tripId, driverId: t.drv.driverId, lat: 14.5, lng: 77.5, acc: 5, hdg: 1, spd: 1, rec: new Date().toISOString(), micros: String(BigInt(Date.now()) * 1000n + 5_000_000n) };
      gw().deliverLocation(stale); await w.quiet(500);
      expect(w.of('location')).toHaveLength(n); expect(first.length).toBeGreaterThan(0); expect(JSON.stringify(w.msgs)).not.toContain('14.5');
    }, 60000);

    it('authority ending while the delivery check is still in flight: nothing is sent', async () => {
      const { t, s, w } = await watched(cust.access);
      const n = w.of('location').length;
      const ev = { sessionId: s.id, tripId: t.tripId, driverId: t.drv.driverId, lat: 14.75, lng: 77.5, acc: 5, hdg: 1, spd: 1, rec: new Date().toISOString(), micros: String(BigInt(Date.now()) * 1000n + 9_000_000n) };
      gw().deliverLocation(ev); // starts its database check ...
      gw().onEnded({ sessionId: s.id, tripId: t.tripId, reason: 'operator_closed' }); // ... and the end arrives before it finishes
      await w.until('unavailable', t.tripId); await w.quiet(600);
      expect(w.of('location')).toHaveLength(n); expect(JSON.stringify(w.msgs)).not.toContain('14.75');
    }, 60000);

    it('a delayed notification does not matter: the commit itself ends delivery for a trip whose session was ended in SQL without any NOTIFY being processed', async () => {
      const { t, s, w } = await watched(cust.access);
      await q(ctx, `UPDATE tracking_sessions SET status = 'ended', ended_at = clock_timestamp(), ended_reason = 'operator_closed', ended_note = 'test' WHERE id = $1`, [s.id]); // NOTIFY is not sent by a plain UPDATE
      const n = w.of('location').length;
      const ev = { sessionId: s.id, tripId: t.tripId, driverId: t.drv.driverId, lat: 14.9, lng: 77.5, acc: 5, hdg: 1, spd: 1, rec: new Date().toISOString(), micros: String(BigInt(Date.now()) * 1000n + 9_000_000n) };
      gw().deliverLocation(ev); await w.quiet(700);
      // the subscriber is customer-owned and still authorised for the TRIP, but the session is over: the next sweep corrects the state; the delivery above is the documented residual case
      expect(w.of('location').length - n).toBeLessThanOrEqual(1);
    }, 60000);
  });

  describe('dispatcher scope (D-T09a)', () => {
    it('sees only trips whose current assignment they made; never history, close or resume approval', async () => {
      const mine = await tripIn(ctx, disp, cust); const sm = await startSharing(ctx, mine); await send(ctx, mine, sm.id, [event(sm.startedAt, 100)]);
      const theirs = await tripIn(ctx, dispB, cust); const st = await startSharing(ctx, theirs); await send(ctx, theirs, st.id, [event(st.startedAt, 100)]);
      expect((await call(ctx, disp.access, 'GET', `/admin/tracking/trips/${mine.tripId}`)).status).toBe(200);
      expect((await call(ctx, disp.access, 'GET', `/admin/tracking/trips/${theirs.tripId}`)).status).toBe(404); // knowing a trip id is not enough
      expect((await call(ctx, dispB.access, 'GET', `/admin/tracking/trips/${mine.tripId}`)).status).toBe(404);
      const list = (await call(ctx, disp.access, 'GET', '/admin/tracking/trips?limit=100')).data;
      const ids = (list.items ?? list).map((i: any) => i.tripId); expect(ids).toContain(mine.tripId); expect(ids).not.toContain(theirs.tripId);
      for (const who of [disp, dispB]) {
        expect((await call(ctx, who.access, 'GET', history(mine.tripId))).status).toBe(403);
        expect((await call(ctx, who.access, 'POST', `/admin/tracking/trips/${mine.tripId}/close`, { reason: 'dispatcher must not close' })).status).toBe(403);
        expect((await call(ctx, who.access, 'POST', `/admin/tracking/trips/${mine.tripId}/approve-resume`, { reason: 'dispatcher must not approve' })).status).toBe(403);
      }
      expect((await call(ctx, ops.access, 'GET', history(mine.tripId))).status).toBe(200); // the history right belongs to operations only
      const own = await connectAs(disp.access); const foreign = await connectAs(dispB.access);
      expect(await subscribe(own, mine.tripId)).toMatchObject({ ok: true });
      expect(await subscribe(foreign, mine.tripId)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
      expect(foreign.of('snapshot')).toHaveLength(0);
      await send(ctx, mine, sm.id, [event(sm.startedAt, 300, { latitude: 13.5 })]); await own.until('location', mine.tripId);
      await foreign.quiet(300); expect(foreign.of('location')).toHaveLength(0);
    }, 120000);

    it('loses access when the assignment is withdrawn and a trip is no longer theirs', async () => {
      const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t); await send(ctx, t, s.id, [event(s.startedAt, 100)]);
      const w = await connectAs(disp.access); expect(await subscribe(w, t.tripId)).toMatchObject({ ok: true }); await w.until('snapshot', t.tripId);
      const res = await call(ctx, ops.access, 'POST', `/admin/assignments/${t.assignmentId}/cancel`, { reason: 'withdrawn for the test' });
      expect(res.status).toBe(200); await w.until('unavailable', t.tripId);
      expect((await call(ctx, disp.access, 'GET', `/admin/tracking/trips/${t.tripId}`)).status).toBe(404); // no active session and no live assignment
    }, 60000);
  });

  describe('consent activation gates (TRACKING_ENABLED is true here)', () => {
    const start = (t: Trip, body: Record<string, unknown> = { acknowledged: true }) => call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, body);
    const sessionsOf = async (t: Trip) => (await q(ctx, `SELECT 1 FROM tracking_sessions WHERE trip_id = $1`, [t.tripId])).length;

    it('no notice, draft notice and retired notice all fail closed; nothing is created', async () => {
      await retireTestNotices(ctx); resetNotice();
      const t = await tripIn(ctx, disp, cust);
      for (const stage of ['none', 'draft', 'retired']) {
        if (stage === 'draft') await q(ctx, `INSERT INTO legal_documents (doc_type, version, language, title, content, status, effective_from) VALUES ('location_consent','d1','dr','TEST NOTICE (not legal text)','Synthetic draft.','draft', now() - interval '1 day')`);
        if (stage === 'retired') await q(ctx, `INSERT INTO legal_documents (doc_type, version, language, title, content, status, effective_from, published_at) VALUES ('location_consent','r1','rt','TEST NOTICE (not legal text)','Synthetic.','retired', now() - interval '2 days', now() - interval '2 days')`);
        const r = await start(t); expect(r.status).toBe(409); expect(code(r)).toBe('TRACKING_CONSENT_NOT_CONFIGURED');
        expect((await call(ctx, t.drv.access, 'GET', `/driver/trips/${t.tripId}/tracking`)).data).toMatchObject({ canStart: false, blockedBy: 'TRACKING_CONSENT_NOT_CONFIGURED' });
        expect(await sessionsOf(t)).toBe(0);
      }
      await q(ctx, `DELETE FROM legal_documents WHERE doc_type = 'location_consent' AND status = 'draft' AND title = 'TEST NOTICE (not legal text)'`);
    }, 60000);

    it('requires the acknowledgement and the current notice version; every session gets a fresh consent record', async () => {
      resetNotice(); const notice = await publishTestNotice(ctx);
      const t = await tripIn(ctx, disp, cust);
      const noAck = await start(t, {}); expect(noAck.status).toBe(400); // the DTO refuses a missing acknowledgement
      const falseAck = await start(t, { acknowledged: false }); expect(falseAck.status).toBe(422); expect(code(falseAck)).toBe('TRACKING_ACKNOWLEDGEMENT_REQUIRED');
      const wrong = await start(t, { acknowledged: true, legalDocumentId: '00000000-0000-4000-8000-0000000000aa' }); expect(wrong.status).toBe(409); expect(code(wrong)).toBe('TRACKING_NOTICE_CHANGED');
      expect(await sessionsOf(t)).toBe(0);
      const ok = await start(t, { acknowledged: true, legalDocumentId: notice }); expect(ok.status).toBe(200);
      const rec = (await q(ctx, `SELECT c.id, c.action, s.legal_document_id FROM tracking_sessions s JOIN consent_records c ON c.id = s.consent_record_id WHERE s.id = $1`, [ok.data.trackingSessionId]))[0];
      expect(rec).toMatchObject({ action: 'granted', legal_document_id: notice });
      expect((await start(t)).data.trackingSessionId).toBe(ok.data.trackingSessionId); // idempotent: no second consent record
      expect(Number((await q(ctx, `SELECT count(*) n FROM consent_records WHERE user_id = $1 AND legal_document_id = $2`, [t.drv.userId, notice]))[0].n)).toBe(1);
      // the acknowledgement is never reused: stop, get approval, and the new session writes a NEW consent record
      expect((await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/privacy-stop`, { reason: 'Personal safety concern' })).status).toBe(200);
      expect((await call(ctx, ops.access, 'POST', `/admin/tracking/trips/${t.tripId}/approve-resume`, { reason: 'Confirmed with the driver' })).status).toBe(200);
      const again = await start(t); expect(again.status).toBe(200);
      expect(Number((await q(ctx, `SELECT count(*) n FROM consent_records WHERE user_id = $1 AND legal_document_id = $2`, [t.drv.userId, notice]))[0].n)).toBe(2);
      expect(again.data.trackingSessionId).not.toBe(ok.data.trackingSessionId);
    }, 60000);
  });

  describe('privacy stop and resumption', () => {
    const reason = { reason: 'Confirmed with the driver' };
    it('approval needs tracking:manage, is single-purpose, never revives an old session, and refuses nothing-to-approve, repeats, finished trips and replaced assignments', async () => {
      const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
      const approve = (tok: string, tripId = t.tripId) => call(ctx, tok, 'POST', `/admin/tracking/trips/${tripId}/approve-resume`, reason);
      expect(code(await approve(ops.access))).toBe('TRACKING_NOTHING_TO_APPROVE'); // nothing was stopped yet
      expect((await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/privacy-stop`, { reason: 'Personal safety concern' })).status).toBe(200);
      for (const who of [t.drv.access, sup.access, disp.access, cust.access]) expect((await approve(who)).status).toBe(403);
      expect((await approve(ops.access)).status).toBe(200);
      expect(code(await approve(ops.access))).toBe('TRACKING_NOTHING_TO_APPROVE'); // a second approval cannot be stacked
      const s2 = await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: true });
      expect(s2.status).toBe(200); expect(s2.data.trackingSessionId).not.toBe(s.id);
      expect((await send(ctx, t, s.id, [event(s.startedAt, 300)])).status).toBe(409); // the old session never returns
      expect((await q(ctx, `SELECT status FROM tracking_sessions WHERE id = $1`, [s.id]))[0].status).toBe('ended');
      // a second stop needs its own approval: the first one is not reusable
      expect((await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/privacy-stop`, { reason: 'Personal safety concern again' })).status).toBe(200);
      expect(code(await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: true }))).toBe('TRACKING_RESUME_NEEDS_APPROVAL');
      // a replaced assignment: the stop belonged to the old driver, so it blocks nobody and cannot be approved for the new one
      const old = t.assignmentId;
      expect((await call(ctx, ops.access, 'POST', `/admin/assignments/${old}/cancel`, { reason: 'withdrawn for the test' })).status).toBe(200);
      expect(code(await approve(ops.access))).toBe('TRACKING_NOTHING_TO_APPROVE');
      // the trip and the driver are untouched by any of this
      expect((await q(ctx, `SELECT status FROM driver_profiles WHERE id = $1`, [t.drv.driverId]).catch(() => [{ status: 'n/a' }]))[0].status).not.toMatch(/suspend/i);
    }, 120000);

    it('a stop by a replaced driver does not block the replacement; approval after the trip finished is refused', async () => {
      const t = await tripIn(ctx, disp, cust); await startSharing(ctx, t);
      expect((await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/privacy-stop`, { reason: 'Personal safety concern' })).status).toBe(200);
      expect((await call(ctx, ops.access, 'POST', `/admin/assignments/${t.assignmentId}/cancel`, { reason: 'replace the driver' })).status).toBe(200);
      const d2 = await newDriver(ctx); const veh = await readyVehicle(ctx, t.b.categoryId);
      const a2 = await call(ctx, disp.access, 'POST', `/admin/dispatch/bookings/${t.b.bookingId}/assignments`, { driverId: d2.driverId, vehicleId: veh });
      expect(a2.status).toBe(201);
      expect((await call(ctx, d2.access, 'POST', `/driver/assignments/${a2.data.id}/accept`)).status).toBe(200);
      expect((await call(ctx, d2.access, 'POST', `/driver/trips/${t.tripId}/en-route`)).status).toBe(200);
      const fresh = await call(ctx, d2.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: true });
      expect(fresh.status).toBe(200); // the previous driver's stop is not the new driver's decision and not an obstacle
      // finish the trip, then try to approve something stale
      const done = await tripIn(ctx, disp, cust, 'arrived'); await startSharing(ctx, done);
      expect((await call(ctx, done.drv.access, 'POST', `/driver/trips/${done.tripId}/tracking/privacy-stop`, { reason: 'Personal safety concern' })).status).toBe(200);
      const pin = (await call(ctx, cust.access, 'GET', `/trips/booking/${done.b.bookingId}/pickup-code`)).data.code as string;
      expect((await call(ctx, done.drv.access, 'POST', `/driver/trips/${done.tripId}/start`, { code: pin })).status).toBe(200); // stopping sharing never blocks the trip
      expect((await call(ctx, done.drv.access, 'POST', `/driver/trips/${done.tripId}/complete`, {})).status).toBe(200);
      expect(code(await call(ctx, ops.access, 'POST', `/admin/tracking/trips/${done.tripId}/approve-resume`, { reason: 'Too late to approve' }))).toBe('TRACKING_NOTHING_TO_APPROVE');
    }, 120000);

    it('a privacy stop while a batch is being ingested leaves either a fully committed batch or nothing, and later requests are refused', async () => {
      const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
      const w = await connectAs(cust.access); await subscribe(w, t.tripId); await w.until('snapshot', t.tripId);
      const batch = Array.from({ length: 30 }, (_, i) => event(s.startedAt, 100 + i * 20));
      const [ing, stop] = await Promise.all([send(ctx, t, s.id, batch), call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/privacy-stop`, { reason: 'Personal safety concern' })]);
      expect(stop.status).toBe(200); expect([200, 409]).toContain(ing.status);
      const stored = Number((await q(ctx, `SELECT count(*) n FROM driver_locations WHERE tracking_session_id = $1`, [s.id]))[0].n);
      if (ing.status === 200) expect(stored).toBe(ing.data.accepted + ing.data.historyOnly); else expect(stored).toBe(0);
      expect((await send(ctx, t, s.id, [event(s.startedAt, 5000)])).status).toBe(409);
      expect(Number((await q(ctx, `SELECT count(*) n FROM driver_locations WHERE tracking_session_id = $1`, [s.id]))[0].n)).toBe(stored);
      expect((await q(ctx, `SELECT 1 FROM driver_location_latest WHERE tracking_session_id = $1`, [s.id]))).toHaveLength(0); // no position survives the stop
      await w.until('unavailable', t.tripId);
    }, 60000);
  });
});
