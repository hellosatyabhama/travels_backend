// NOTE: ./env is deliberately NOT imported. This suite runs on the real default configuration (TRACKING_ENABLED unset => false).
import { ConfigService } from '@nestjs/config';
import { AddressInfo } from 'node:net';
import { io as connect } from 'socket.io-client';
import { RedisService } from '../../src/infrastructure/redis/redis.service';
import { TrackingConfig } from '../../src/modules/tracking/tracking.config';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { Cust, call, event, newCustomer, publishTestNotice, q, resetNotice, retireTestNotices, send, staffToken, startSharing, tripIn } from './support';

const code = (r: { body: any }): string => String(r.body?.error?.code ?? r.body?.code ?? JSON.stringify(r.body));
const FICTIONAL_SESSION = '00000000-0000-4000-8000-000000000001';

/** Phase 16 hardening: exactly what every tracking endpoint does while TRACKING_ENABLED is false (the shipped default), and that switching it off later never traps a driver. */
describe('tracking disabled mode (default configuration)', () => {
  let ctx: TestCtx; let disp: any; let ops: any; let sup: any; let cust: Cust; let url: string;
  const cfg = () => ctx.app.get(ConfigService) as any;
  const redisKeys = async () => (await (ctx.app.get(RedisService) as any).getClient().keys('sb-travels:trk:*')).length;
  const counts = async () => ({
    sessions: Number((await q(ctx, `SELECT count(*) n FROM tracking_sessions`))[0].n),
    locations: Number((await q(ctx, `SELECT count(*) n FROM driver_locations`))[0].n),
    latest: Number((await q(ctx, `SELECT count(*) n FROM driver_location_latest`))[0].n),
    redis: await redisKeys(),
  });
  const enable = (on: boolean) => cfg().set('TRACKING_ENABLED', on ? 'true' : 'false');

  beforeAll(async () => {
    for (const k of Object.keys(process.env)) if (k.startsWith('TRACKING_')) delete process.env[k]; // other suites in the same worker set them
    ctx = await createAuthApp();
    await ctx.app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(ctx.app.getHttpServer().address() as AddressInfo).port}/tracking`;
    disp = await staffToken(ctx, 'DISPATCHER'); ops = await staffToken(ctx, 'OPERATIONS'); sup = await staffToken(ctx, 'SUPPORT');
    cust = await newCustomer(ctx);
    resetNotice(); await retireTestNotices(ctx); await publishTestNotice(ctx); // a published notice exists: the flag alone must still block
  });
  afterAll(async () => { await retireTestNotices(ctx); await ctx.close(); });

  it('the shipped default is OFF, read from the real validated configuration (not a mock)', () => {
    expect(cfg().get('TRACKING_ENABLED')).toBeFalsy();
    expect(ctx.app.get(TrackingConfig).enabled).toBe(false);
  });

  it('drivers cannot start, send one event or a batch; nothing is written anywhere, even with a published notice', async () => {
    const t = await tripIn(ctx, disp, cust);
    const before = await counts();
    const status = await call(ctx, t.drv.access, 'GET', `/driver/trips/${t.tripId}/tracking`);
    expect(status.status).toBe(200); expect(status.data).toMatchObject({ state: 'none', canStart: false, blockedBy: 'TRACKING_DISABLED' });
    const notice = await call(ctx, t.drv.access, 'GET', '/driver/tracking/consent-notice');
    expect(notice.status).toBe(409); expect(code(notice)).toBe('TRACKING_DISABLED');
    const start = await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: true });
    expect(start.status).toBe(409); expect(code(start)).toBe('TRACKING_DISABLED');
    const one = await send(ctx, t, FICTIONAL_SESSION, [event(new Date().toISOString(), 0)]);
    expect(one.status).toBe(409); expect(code(one)).toBe('TRACKING_DISABLED');
    const batch = await send(ctx, t, FICTIONAL_SESSION, Array.from({ length: 10 }, (_, i) => event(new Date().toISOString(), i * 10)));
    expect(batch.status).toBe(409); expect(code(batch)).toBe('TRACKING_DISABLED');
    expect(await counts()).toEqual(before);
    expect(await q(ctx, `SELECT 1 FROM tracking_sessions WHERE trip_id = $1`, [t.tripId])).toHaveLength(0);
  });

  it('readers get the documented disabled answers and never a coordinate; the socket refuses to connect', async () => {
    const t = await tripIn(ctx, disp, cust);
    const c = await call(ctx, cust.access, 'GET', `/trips/booking/${t.b.bookingId}/tracking`);
    expect(c.status).toBe(200); expect(c.data).toMatchObject({ state: 'not_started', position: null });
    const cur = await call(ctx, ops.access, 'GET', `/admin/tracking/trips/${t.tripId}`);
    expect(cur.status).toBe(404); // staff "current" needs an active session: none can exist while disabled
    const list = await call(ctx, ops.access, 'GET', '/admin/tracking/trips');
    expect(list.status).toBe(200); expect(list.data.items ?? list.data).toHaveLength(0);
    const hist = await call(ctx, ops.access, 'GET', `/admin/tracking/trips/${t.tripId}/history?from=${encodeURIComponent(new Date(Date.now() - 3600e3).toISOString())}&to=${encodeURIComponent(new Date().toISOString())}&purpose=disabled-mode%20check`);
    expect(hist.status).toBe(409); expect(code(hist)).toBe('TRACKING_DISABLED');
    expect((await call(ctx, sup.access, 'GET', `/admin/tracking/trips/${t.tripId}`)).status).toBe(404); // case-gated, no case
    const refused = await new Promise<string>((resolve) => {
      const s = connect(url, { auth: { token: ops.access }, transports: ['websocket'], reconnection: false, forceNew: true });
      s.on('connect', () => { s.close(); resolve('connected'); }); s.on('connect_error', (e) => { s.close(); resolve(e.message); });
    });
    expect(refused).not.toBe('connected');
  });

  it('the operating workflows are unaffected: dispatch, accept, en route, arrive, pickup code, start, complete, support and SOS', async () => {
    const t = await tripIn(ctx, disp, cust, 'arrived');
    const pin = (await call(ctx, cust.access, 'GET', `/trips/booking/${t.b.bookingId}/pickup-code`)).data.code as string;
    expect((await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/start`, { code: pin })).status).toBe(200);
    expect((await call(ctx, cust.access, 'POST', '/safety/sos', { tripId: t.tripId, note: 'disabled-mode check' })).status).toBeLessThan(300);
    expect((await call(ctx, cust.access, 'POST', '/support/tickets', { categoryCode: 'OTHER', subject: 'Question', description: 'Something to ask', tripId: t.tripId })).status).toBe(201);
    const done = await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/complete`, { odometerEndKm: 1120.5 });
    expect(done.status).toBe(200); expect(done.data.status).toBe('completed');
    expect((await q(ctx, `SELECT booking_status FROM bookings WHERE id = $1`, [t.b.bookingId]))[0].booking_status).toBe('completed');
    expect(await q(ctx, `SELECT 1 FROM tracking_sessions WHERE trip_id = $1`, [t.tripId])).toHaveLength(0);
  });

  describe('switched off AFTER being active', () => {
    afterEach(() => enable(false));

    it('serves no coordinate from Redis or PostgreSQL, takes no new event, but lets the driver stop at once and operations close', async () => {
      enable(true);
      const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
      expect((await send(ctx, t, s.id, [event(s.startedAt, 300)])).status).toBe(200);
      expect((await call(ctx, cust.access, 'GET', `/trips/booking/${t.b.bookingId}/tracking`)).data.position).not.toBeNull(); // proof it was live and cached
      enable(false);
      const view = await call(ctx, cust.access, 'GET', `/trips/booking/${t.b.bookingId}/tracking`);
      expect(view.data).toMatchObject({ state: 'unavailable', position: null });
      const cur = await call(ctx, ops.access, 'GET', `/admin/tracking/trips/${t.tripId}`);
      expect(cur.status).toBe(404); expect(JSON.stringify(cur.body)).not.toMatch(/latitude|longitude/);
      const before = await counts();
      expect((await send(ctx, t, s.id, [event(s.startedAt, 600)])).status).toBe(409);
      expect(await counts()).toEqual(before);
      const stop = await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/privacy-stop`, { reason: 'Personal safety concern', withdrawConsent: true });
      expect(stop.status).toBe(200);
      expect((await q(ctx, `SELECT status, ended_reason FROM tracking_sessions WHERE id = $1`, [s.id]))[0]).toMatchObject({ status: 'ended', ended_reason: 'privacy_stop' });
      expect((await q(ctx, `SELECT 1 FROM driver_location_latest WHERE tracking_session_id = $1`, [s.id]))).toHaveLength(0);
    });

    it('operator close and the automatic end on completion still work while disabled', async () => {
      enable(true);
      const a = await tripIn(ctx, disp, cust); const sa = await startSharing(ctx, a);
      const b = await tripIn(ctx, disp, cust, 'arrived'); const sb = await startSharing(ctx, b);
      enable(false);
      expect((await call(ctx, ops.access, 'POST', `/admin/tracking/trips/${a.tripId}/close`, { reason: 'Closing while the feature is off' })).status).toBe(200);
      expect((await q(ctx, `SELECT status FROM tracking_sessions WHERE id = $1`, [sa.id]))[0].status).toBe('ended');
      const pin = (await call(ctx, cust.access, 'GET', `/trips/booking/${b.b.bookingId}/pickup-code`)).data.code as string;
      expect((await call(ctx, b.drv.access, 'POST', `/driver/trips/${b.tripId}/start`, { code: pin })).status).toBe(200);
      expect((await call(ctx, b.drv.access, 'POST', `/driver/trips/${b.tripId}/complete`, {})).status).toBe(200);
      expect((await q(ctx, `SELECT status FROM tracking_sessions WHERE id = $1`, [sb.id]))[0].status).toBe('ended');
    });
  });
});
