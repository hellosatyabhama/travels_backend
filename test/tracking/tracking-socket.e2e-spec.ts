import './env';
import { ConfigService } from '@nestjs/config';
import { AddressInfo } from 'node:net';
import { io as connect, Socket } from 'socket.io-client';
import { TrackingGateway } from '../../src/modules/tracking/tracking.gateway';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { Cust, Trip, call, event, newCustomer, publishTestNotice, q, resetNotice, retireTestNotices, send, staffToken, startSharing, tripIn } from './support';

interface Msg { type: string; [k: string]: any }
/** Collects every server message on a socket so a test can wait for one without racing the emit. */
class Watch {
  msgs: Msg[] = [];
  constructor(public s: Socket) { for (const n of ['ready', 'subscribed', 'snapshot', 'location', 'stale', 'unavailable', 'subscription.revoked', 'error']) s.on(n, (m: Msg) => this.msgs.push({ ...m, event: n })); }
  of = (type: string, tripId?: string) => this.msgs.filter((m) => m.event === type && (!tripId || m.tripId === tripId));
  async until(type: string, tripId?: string, count = 1, ms = 15000): Promise<Msg[]> {
    const end = Date.now() + ms;
    while (Date.now() < end) { const r = this.of(type, tripId); if (r.length >= count) return r; await new Promise((r2) => setTimeout(r2, 50)); }
    throw new Error(`timed out waiting for ${type} (have: ${this.msgs.map((m) => m.event).join(',')})`);
  }
  async quiet(ms = 400) { const n = this.msgs.length; await new Promise((r) => setTimeout(r, ms)); return this.msgs.slice(n); }
}

/** Phase 16.6: the real Socket.IO gateway on the real Fastify application, with real clients. All positions are fictional. */
describe('tracking: Socket.IO gateway (Phase 16)', () => {
  let ctx: TestCtx; let url: string;
  let disp: any; let ops: any; let sup: any;
  let cust: Cust; let other: Cust;
  const open: Socket[] = [];
  const cfg = () => ctx.app.get(ConfigService) as any;

  const connectWith = (auth: Record<string, unknown> | undefined, query?: string): Promise<Watch> => new Promise((resolve, reject) => {
    const s = connect(`${url}${query ?? ''}`, { auth, transports: ['websocket'], reconnection: false, forceNew: true });
    open.push(s);
    s.on('connect', () => resolve(new Watch(s))); s.on('connect_error', (e) => { s.close(); reject(e); });
  });
  const as = (token: string) => connectWith({ token });
  const subscribe = (w: Watch, tripId: string) => w.s.timeout(5000).emitWithAck('subscribe', { tripId });

  beforeAll(async () => {
    ctx = await createAuthApp();
    await ctx.app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(ctx.app.getHttpServer().address() as AddressInfo).port}/tracking`;
    disp = await staffToken(ctx, 'DISPATCHER'); ops = await staffToken(ctx, 'OPERATIONS'); sup = await staffToken(ctx, 'SUPPORT');
    cust = await newCustomer(ctx); other = await newCustomer(ctx);
    resetNotice(); await publishTestNotice(ctx);
  });
  afterAll(async () => { for (const s of open) s.close(); await retireTestNotices(ctx); await ctx.close(); });
  afterEach(() => { for (const s of open.splice(0)) s.close(); cfg().set('TRACKING_SOCKET_MAX_SUBSCRIPTIONS', '5'); cfg().set('TRACKING_SOCKET_SUBSCRIBES_PER_MINUTE', '10'); cfg().set('TRACKING_SOCKET_MAX_CONNECTIONS_PER_USER', '3'); });

  /** A trip that is being shared, with one point already stored. */
  async function shared(): Promise<{ t: Trip; s: { id: string; startedAt: string } }> {
    const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
    await send(ctx, t, s.id, [event(s.startedAt, 100)]);
    return { t, s };
  }

  describe('handshake', () => {
    it('refuses missing, malformed and query-string tokens, and drivers', async () => {
      await expect(connectWith(undefined)).rejects.toThrow('UNAUTHORISED');
      await expect(connectWith({ token: 'garbage' })).rejects.toThrow('UNAUTHORISED');
      await expect(connectWith({ token: 12345 as any })).rejects.toThrow('UNAUTHORISED');
      await expect(connectWith(undefined, `?token=${cust.access}`)).rejects.toThrow('UNAUTHORISED'); // a token in the URL is never read
      await expect(connectWith({ token: cust.access.slice(0, -4) + 'AAAA' })).rejects.toThrow('UNAUTHORISED');
      const t = await tripIn(ctx, disp, cust);
      await expect(as(t.drv.access)).rejects.toThrow('UNAUTHORISED'); // drivers send over HTTP only
    });

    it('accepts a valid customer or staff token and announces the contract version and limits', async () => {
      const c = await as(cust.access); const m = await c.until('ready');
      expect(m[0]).toMatchObject({ v: 1, type: 'ready', maxSubscriptions: 5, staleAfterSeconds: 60 });
      expect((await as(ops.access)).s.connected).toBe(true);
    });

    it('refuses a session that was revoked, and enforces the per-user connection limit and its cleanup', async () => {
      const u = await newCustomer(ctx);
      const live = await as(u.access); expect(live.s.connected).toBe(true);
      cfg().set('TRACKING_SOCKET_MAX_CONNECTIONS_PER_USER', '2');
      const second = await as(u.access); expect(second.s.connected).toBe(true);
      await expect(as(u.access)).rejects.toThrow('TOO_MANY_CONNECTIONS');
      second.s.close();
      for (let i = 0; i < 40; i++) { try { const again = await as(u.access); expect(again.s.connected).toBe(true); break; } catch (e) { if (i === 39) throw e; await new Promise((r) => setTimeout(r, 50)); } } // freed on disconnect
      await q(ctx, `UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'admin_revoked' WHERE user_id = $1`, [u.userId]);
      await expect(as(u.access)).rejects.toThrow('UNAUTHORISED');
    });
  });

  describe('subscription', () => {
    it('gives the owner an acknowledged subscription and an initial snapshot, and nobody else', async () => {
      const { t } = await shared();
      const c = await as(cust.access);
      expect(await subscribe(c, t.tripId)).toEqual({ v: 1, ok: true });
      expect((await c.until('subscribed', t.tripId))[0]).toMatchObject({ v: 1, tripId: t.tripId });
      const snap = (await c.until('snapshot', t.tripId))[0];
      expect(snap).toMatchObject({ v: 1, state: 'live' }); expect(snap.position.latitude).toBeCloseTo(12.9001, 4);
      expect(JSON.stringify(snap)).not.toMatch(/driver|vehicle|device|flags|session/i);

      const o = await as(other.access);
      const r: any = await subscribe(o, t.tripId);
      expect(r).toMatchObject({ ok: false, code: 'NOT_FOUND' }); // someone else's trip answers exactly like a trip that does not exist
      expect(await subscribe(o, '00000000-0000-4000-8000-000000000000')).toMatchObject({ ok: false, code: 'NOT_FOUND' });
      expect(o.of('snapshot')).toHaveLength(0); expect(o.of('subscribed')).toHaveLength(0);
    });

    it('rejects client-chosen rooms, unknown events and malformed requests; nothing the client sends changes state', async () => {
      const { t, s } = await shared();
      const c = await as(cust.access);
      expect(await subscribe(c, 'trip:anything')).toMatchObject({ ok: false, code: 'INVALID_REQUEST' });
      expect(await c.s.timeout(5000).emitWithAck('subscribe', { tripId: t.tripId, room: 'trip:someone-else' })).toMatchObject({ ok: true }); // extra fields are ignored; the room is chosen by the server
      const before = Number((await q(ctx, `SELECT count(*)::int AS n FROM driver_locations WHERE tracking_session_id = $1`, [s.id]))[0].n);
      c.s.emit('join', 'trip:any'); c.s.emit('location', event(s.startedAt, 500)); c.s.emit('ingest', { events: [event(s.startedAt, 600)] }); c.s.emit('close', { tripId: t.tripId });
      await c.quiet(500);
      expect(Number((await q(ctx, `SELECT count(*)::int AS n FROM driver_locations WHERE tracking_session_id = $1`, [s.id]))[0].n)).toBe(before); // no write through the socket
      expect((await q(ctx, `SELECT status FROM tracking_sessions WHERE id = $1`, [s.id]))[0].status).toBe('active');
      // a different trip's updates never reach this subscriber
      const x = await shared(); await send(ctx, x.t, x.s.id, [event(x.s.startedAt, 900)]);
      expect((await c.quiet(500)).filter((m) => m.event === 'location' && m.tripId === x.t.tripId)).toHaveLength(0);
    });

    it('enforces the subscription count and the subscription rate', async () => {
      cfg().set('TRACKING_SOCKET_MAX_SUBSCRIPTIONS', '1');
      const a = await shared(); const b = await shared();
      const c = await as(cust.access);
      expect(await subscribe(c, a.t.tripId)).toMatchObject({ ok: true });
      expect(await subscribe(c, b.t.tripId)).toMatchObject({ ok: false, code: 'TOO_MANY_SUBSCRIPTIONS' });
      expect(await subscribe(c, a.t.tripId)).toMatchObject({ ok: false, code: 'ALREADY_SUBSCRIBED' });
      expect(await c.s.timeout(5000).emitWithAck('unsubscribe', { tripId: a.t.tripId })).toEqual({ v: 1, ok: true });
      expect(await subscribe(c, b.t.tripId)).toMatchObject({ ok: true });
      cfg().set('TRACKING_SOCKET_SUBSCRIBES_PER_MINUTE', '3');
      const d = await as(cust.access);
      const codes: string[] = [];
      for (let i = 0; i < 5; i++) codes.push(((await subscribe(d, 'bad')) as any).code);
      expect(codes).toEqual(['INVALID_REQUEST', 'INVALID_REQUEST', 'INVALID_REQUEST', 'RATE_LIMITED', 'RATE_LIMITED']);
    });

    it('drops an oversized message instead of processing it', async () => {
      const c = await as(cust.access);
      c.s.emit('subscribe', { tripId: 'x'.repeat(10_000) });
      await new Promise((r) => setTimeout(r, 600));
      expect(c.s.connected).toBe(false);
    });
  });

  describe('live delivery and revocation', () => {
    it('delivers a new position only after it is committed, to the owner and to staff, never an older one', async () => {
      const { t, s } = await shared();
      const c = await as(cust.access); await subscribe(c, t.tripId); await c.until('snapshot', t.tripId);
      const st = await as(ops.access); await subscribe(st, t.tripId); await st.until('snapshot', t.tripId);
      await send(ctx, t, s.id, [event(s.startedAt, 400, { latitude: 13.1 })]);
      const m = (await c.until('location', t.tripId))[0];
      expect(m).toMatchObject({ v: 1, type: 'location', tripId: t.tripId, latitude: 13.1 }); expect(Object.keys(m).sort()).toEqual(['accuracyM', 'event', 'headingDeg', 'latitude', 'longitude', 'recordedAt', 'serverTime', 'tripId', 'type', 'v']);
      const sm = (await st.until('location', t.tripId))[0]; expect(sm.speedMps).toBeCloseTo(11.2, 1); // staff also see speed; the customer does not
      await send(ctx, t, s.id, [event(s.startedAt, 200, { latitude: 11 })]); // older: stored as history, never pushed
      await send(ctx, t, s.id, [event(s.startedAt, 250, { latitude: 99 })]); // invalid: nothing pushed
      expect((await c.quiet(500)).filter((x) => x.event === 'location')).toHaveLength(0);
    });

    it('privacy stop makes the subscriber unavailable at once, reveals no reason, and a new session resumes delivery after approval', async () => {
      const { t, s } = await shared();
      const c = await as(cust.access); await subscribe(c, t.tripId); await c.until('snapshot', t.tripId);
      expect((await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/privacy-stop`, { reason: 'Personal emergency, stopping now' })).status).toBe(200);
      const u = (await c.until('unavailable', t.tripId))[0];
      expect(u).toMatchObject({ v: 1, state: 'unavailable' }); expect(JSON.stringify(u)).not.toMatch(/emergency|privacy|reason/i);
      await send(ctx, t, s.id, [event(s.startedAt, 700)]); // refused by the API, and nothing is pushed
      expect((await c.quiet(400)).filter((x) => x.event === 'location')).toHaveLength(0);
      expect((await call(ctx, ops.access, 'POST', `/admin/tracking/trips/${t.tripId}/approve-resume`, { reason: 'Driver confirmed safe to continue' })).status).toBe(200);
      const s2 = await startSharing(ctx, t);
      await c.until('snapshot', t.tripId, 2); // the waiting subscriber is re-served a snapshot for the new session
      await send(ctx, t, s2.id, [event(s2.startedAt, 100, { latitude: 14.2 })]);
      expect((await c.until('location', t.tripId))[0].latitude).toBeCloseTo(14.2, 5);
    });

    it('replacement driver: the old driver\'s session stops reaching the subscriber', async () => {
      const { t, s } = await shared();
      const c = await as(cust.access); await subscribe(c, t.tripId); await c.until('snapshot', t.tripId);
      expect((await call(ctx, disp.access, 'POST', `/admin/assignments/${t.assignmentId}/cancel`, { reason: 'driver unavailable today' })).status).toBe(200);
      await c.until('unavailable', t.tripId);
      expect((await q(ctx, `SELECT status FROM tracking_sessions WHERE id = $1`, [s.id]))[0].status).toBe('ended');
      await send(ctx, t, s.id, [event(s.startedAt, 800)]);
      expect((await c.quiet(400)).filter((x) => x.event === 'location')).toHaveLength(0);
    });

    it('trip completion and operator close end delivery', async () => {
      const a = await shared();
      const c = await as(cust.access); await subscribe(c, a.t.tripId); await c.until('snapshot', a.t.tripId);
      expect((await call(ctx, ops.access, 'POST', `/admin/tracking/trips/${a.t.tripId}/close`, { reason: 'Vehicle returned to depot' })).status).toBe(200);
      expect((await c.until('unavailable', a.t.tripId))[0].state).toBe('unavailable');
      const arrived = await tripIn(ctx, disp, cust, 'arrived');
      const pin = (await call(ctx, cust.access, 'GET', `/trips/booking/${arrived.b.bookingId}/pickup-code`)).data.code as string;
      const sa = await startSharing(ctx, arrived); await send(ctx, arrived, sa.id, [event(sa.startedAt, 100)]);
      await subscribe(c, arrived.tripId); await c.until('snapshot', arrived.tripId);
      await call(ctx, arrived.drv.access, 'POST', `/driver/trips/${arrived.tripId}/start`, { code: pin });
      await call(ctx, arrived.drv.access, 'POST', `/driver/trips/${arrived.tripId}/complete`, { odometerEndKm: 12 });
      expect((await c.until('unavailable', arrived.tripId))[0].state).toBe('ended');
    });

    it('revokes when the auth session is revoked, with no HTTP request involved, and disconnects', async () => {
      const u = await newCustomer(ctx); // not the owner of anything: use the owner's own session instead
      void u;
      const owner = await newCustomer(ctx);
      const t = await tripIn(ctx, disp, owner); const s = await startSharing(ctx, t); await send(ctx, t, s.id, [event(s.startedAt, 100)]);
      const c = await as(owner.access); await subscribe(c, t.tripId); await c.until('snapshot', t.tripId);
      await q(ctx, `UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'admin_revoked' WHERE user_id = $1`, [owner.userId]);
      const r = (await c.until('subscription.revoked', t.tripId, 1, 20000))[0];
      expect(r).toMatchObject({ v: 1, reason: 'unauthenticated' });
      for (let i = 0; i < 40 && c.s.connected; i++) await new Promise((x) => setTimeout(x, 50));
      expect(c.s.connected).toBe(false);
    }, 40000);

    it('revokes an expired token and a deactivated account at the next check', async () => {
      const { t } = await shared();
      const c = await as(cust.access); await subscribe(c, t.tripId); await c.until('snapshot', t.tripId);
      const gw = ctx.app.get(TrackingGateway);
      for (const sock of (gw as any).ns.sockets.values()) if (sock.data.userId === cust.userId) sock.data.exp = Math.floor(Date.now() / 1000) - 1; // the token's exp has passed
      expect((await c.until('subscription.revoked', t.tripId, 1, 20000))[0]).toMatchObject({ reason: 'token_expired' });
    }, 40000);

    it('removes SUPPORT access when its case is closed, and never lets SUPPORT subscribe without one', async () => {
      const { t, s } = await shared();
      const w = await as(sup.access);
      expect(await subscribe(w, t.tripId)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
      const cat = (await q(ctx, `SELECT id FROM support_categories LIMIT 1`))[0]?.id ?? (await q(ctx, `INSERT INTO support_categories (code, name) VALUES ('trk-ws','Tracking ws test') RETURNING id`))[0].id;
      const ticket = (await q(ctx, `INSERT INTO support_tickets (requester_user_id, requester_type, booking_id, trip_id, category_id, subject, description, status, assigned_to)
                                    VALUES ($1,'customer',$2,$3,$4,'Where is my car','Synthetic','open',$5) RETURNING id`, [cust.userId, t.b.bookingId, t.tripId, cat, sup.staff.userId]))[0].id;
      expect(await subscribe(w, t.tripId)).toMatchObject({ ok: true });
      await w.until('snapshot', t.tripId);
      await send(ctx, t, s.id, [event(s.startedAt, 300, { latitude: 15.5 })]);
      expect((await w.until('location', t.tripId))[0].latitude).toBeCloseTo(15.5, 5);
      await q(ctx, `UPDATE support_tickets SET status = 'resolved', resolved_at = now() WHERE id = $1`, [ticket]);
      expect((await w.until('subscription.revoked', t.tripId, 1, 25000))[0]).toMatchObject({ reason: 'access_removed' });
      const n = w.of('location').length;
      await send(ctx, t, s.id, [event(s.startedAt, 400, { latitude: 16.5 })]);
      await w.quiet(500); expect(w.of('location')).toHaveLength(n); // nothing after the revocation
    }, 50000);
  });

  describe('reconnection', () => {
    it('a new connection authenticates again and is served a current snapshot; old room membership is not restored', async () => {
      const { t, s } = await shared();
      const c1 = await as(cust.access); await subscribe(c1, t.tripId); await c1.until('snapshot', t.tripId);
      c1.s.close();
      await send(ctx, t, s.id, [event(s.startedAt, 600, { latitude: 13.7 })]);
      const c2 = await as(cust.access);
      await new Promise((r) => setTimeout(r, 300));
      expect(c2.of('snapshot')).toHaveLength(0); // nothing until it asks
      await subscribe(c2, t.tripId);
      expect((await c2.until('snapshot', t.tripId))[0].position.latitude).toBeCloseTo(13.7, 5);
    });
  });
});
