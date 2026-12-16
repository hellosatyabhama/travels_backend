import './env';
import { RedisService } from '../../src/infrastructure/redis/redis.service';
import { TrackingAccessService } from '../../src/modules/tracking/tracking-access.service';
import { LatestLocationCache } from '../../src/modules/tracking/latest-location.cache';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { readyVehicle } from '../dispatch/support';
import { Cust, call, event, newCustomer, newDriver, publishTestNotice, q, resetNotice, retireTestNotices, send, staffToken, startSharing, tripIn } from './support';

/** Phase 16 hardening: the real application against a real Redis. Every position is fictional. */
describe('tracking: Redis recovery and stale-location isolation (real application)', () => {
  let ctx: TestCtx; let disp: any; let ops: any; let cust: Cust;
  const client = () => (ctx.app.get(RedisService) as any).getClient();
  const cache = () => ctx.app.get(LatestLocationCache);
  const view = (b: string, who = cust) => call(ctx, who.access, 'GET', `/trips/booking/${b}/tracking`);
  const key = (sid: string) => `sb-travels:trk:v1:latest:${sid}`;

  beforeAll(async () => {
    ctx = await createAuthApp();
    disp = await staffToken(ctx, 'DISPATCHER'); ops = await staffToken(ctx, 'OPERATIONS'); cust = await newCustomer(ctx);
    resetNotice(); await retireTestNotices(ctx); await publishTestNotice(ctx);
  });
  afterAll(async () => { await retireTestNotices(ctx); await ctx.close(); });

  it('PostgreSQL commits first: when the cache write fails afterwards the driver still gets "accepted", a retry is a duplicate, and the position is recovered from the database', async () => {
    const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
    const spy = jest.spyOn(cache(), 'put').mockImplementation(async () => { throw new Error('redis went away after the commit'); });
    const e1 = event(s.startedAt, 200, { latitude: 12.34 });
    const r = await send(ctx, t, s.id, [e1]);
    spy.mockRestore();
    expect(r.status).toBe(200); expect(r.data).toMatchObject({ accepted: 1, rejected: 0 });
    expect(Number((await q(ctx, `SELECT count(*) n FROM driver_locations WHERE tracking_session_id = $1`, [s.id]))[0].n)).toBe(1);
    expect(await client().exists(key(s.id))).toBe(0); // nothing was cached
    const again = await send(ctx, t, s.id, [e1]); expect(again.data).toMatchObject({ duplicates: 1, accepted: 0 }); // same id: no new event id is needed
    const v = await view(t.b.bookingId); expect(v.data.position.latitude).toBeCloseTo(12.34, 4); // recovered from PostgreSQL
    expect(await client().exists(key(s.id))).toBe(1); // and the cache was refilled
  }, 60000);

  it('expiry and eviction change nothing about the trip and are repaired from PostgreSQL', async () => {
    const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
    await send(ctx, t, s.id, [event(s.startedAt, 200, { latitude: 12.5 })]);
    expect(await client().exists(key(s.id))).toBe(1);
    await client().pexpire(key(s.id), 50); await new Promise((r) => setTimeout(r, 120)); // expiry
    expect(await client().exists(key(s.id))).toBe(0);
    expect((await view(t.b.bookingId)).data).toMatchObject({ state: 'live' });
    await client().del(key(s.id)); // eviction
    expect((await view(t.b.bookingId)).data.position.latitude).toBeCloseTo(12.5, 4);
    expect((await q(ctx, `SELECT trip_status FROM trips WHERE id = $1`, [t.tripId]))[0].trip_status).toBe('driver_en_route');
    expect((await q(ctx, `SELECT status FROM tracking_sessions WHERE id = $1`, [s.id]))[0].status).toBe('active');
  }, 60000);

  it('out-of-order and duplicate events never move the cached or stored latest backwards', async () => {
    const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
    const newer = event(s.startedAt, 900, { latitude: 13.9 }); const older = event(s.startedAt, 300, { latitude: 13.1 });
    await send(ctx, t, s.id, [newer]);
    const r = await send(ctx, t, s.id, [older, newer]);
    expect(r.data.results.map((x: any) => x.outcome)).toEqual(['history_only', 'duplicate']);
    const cached = JSON.parse(await client().hget(key(s.id), 'v')); expect(cached.lat).toBeCloseTo(13.9, 4);
    expect(Number((await q(ctx, `SELECT st_y(location::geometry) y FROM driver_location_latest WHERE tracking_session_id = $1`, [s.id]))[0].y)).toBeCloseTo(13.9, 4);
  }, 60000);

  it('a replacement driver is never shown the previous driver\'s position, even if a delayed write lands after the replacement', async () => {
    const t = await tripIn(ctx, disp, cust); const a = await startSharing(ctx, t);
    await send(ctx, t, a.id, [event(a.startedAt, 200, { latitude: 11.11 })]);
    expect((await view(t.b.bookingId)).data.position.latitude).toBeCloseTo(11.11, 4);
    expect((await call(ctx, ops.access, 'POST', `/admin/assignments/${t.assignmentId}/cancel`, { reason: 'replace the driver' })).status).toBe(200);
    expect(await client().exists(key(a.id))).toBe(0); // dropped and fenced when the session ended
    const stale = { micros: String(BigInt(Date.now()) * 1000n), seq: '9', eid: 'f'.repeat(32), lat: 11.11, lng: 77.5, acc: 5, hdg: null, spd: null, rec: new Date().toISOString() };
    expect(await cache().put(a.id, stale)).toBe(false); // the delayed write of the old request is a no-op
    expect(await client().exists(key(a.id))).toBe(0);
    const during = await view(t.b.bookingId); expect(during.data.position ?? null).toBeNull(); expect(JSON.stringify(during.body)).not.toContain('11.11');
    // the new driver
    const d2 = await newDriver(ctx); const veh = await readyVehicle(ctx, t.b.categoryId);
    const a2 = await call(ctx, disp.access, 'POST', `/admin/dispatch/bookings/${t.b.bookingId}/assignments`, { driverId: d2.driverId, vehicleId: veh });
    expect((await call(ctx, d2.access, 'POST', `/driver/assignments/${a2.data.id}/accept`)).status).toBe(200);
    expect((await call(ctx, d2.access, 'POST', `/driver/trips/${t.tripId}/en-route`)).status).toBe(200);
    const b = await call(ctx, d2.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: true }); expect(b.status).toBe(200);
    const before = await view(t.b.bookingId); expect(before.data.position ?? null).toBeNull(); expect(JSON.stringify(before.body)).not.toContain('11.11');
    const sb = { id: b.data.trackingSessionId as string, startedAt: b.data.startedAt as string };
    const r = await call(ctx, d2.access, 'POST', `/driver/trips/${t.tripId}/locations`, { trackingSessionId: sb.id, events: [event(sb.startedAt, 200, { latitude: 22.22 })] });
    expect(r.status).toBe(200);
    const after = await view(t.b.bookingId); expect(after.data.position.latitude).toBeCloseTo(22.22, 4);
    // the old driver's own late request is refused outright and writes nothing
    const late = await send(ctx, t, a.id, [event(a.startedAt, 400, { latitude: 11.99 })]); expect(late.status).toBe(409);
    expect(JSON.stringify((await view(t.b.bookingId)).body)).not.toContain('11.99');
  }, 120000);

  it('an application restart loses nothing: a new instance serves the committed position with an empty cache', async () => {
    const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
    await send(ctx, t, s.id, [event(s.startedAt, 200, { latitude: 12.77 })]);
    await client().del(key(s.id)); // the cache is gone with the old process
    await ctx.close();
    ctx = await createAuthApp(); // a fresh application instance on the same databases (its token keys differ, so the service is called directly)
    const snap = await ctx.app.get(TrackingAccessService).snapshot(t.tripId);
    expect(snap).toMatchObject({ state: 'live', sessionId: s.id }); expect(snap!.position!.latitude).toBeCloseTo(12.77, 4);
    expect(await client().exists(key(s.id))).toBe(1); // refilled from PostgreSQL
    // the application re-logs-in as everyone: the fixtures of this suite belong to the previous instance, so rebuild them
    cust = await newCustomer(ctx); disp = await staffToken(ctx, 'DISPATCHER'); ops = await staffToken(ctx, 'OPERATIONS');
  }, 120000);

  it('Redis unavailable before ingestion: accepted from PostgreSQL, no misleading failure, and no unauthorised position afterwards', async () => {
    const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
    const orig = client().eval.bind(client());
    const ev = jest.spyOn(client(), 'eval').mockImplementation(((...a: any[]) => String(a[2] ?? '').includes('trk:') ? Promise.reject(new Error('ECONNREFUSED')) : orig(...a)) as any);
    const r = await send(ctx, t, s.id, [event(s.startedAt, 200, { latitude: 12.01 })]);
    expect(r.status).toBe(200); expect(r.data.accepted).toBe(1);
    ev.mockRestore();
    expect((await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/privacy-stop`, { reason: 'Personal safety concern' })).status).toBe(200);
    const after = await view(t.b.bookingId); expect(after.data).toMatchObject({ state: 'unavailable', position: null });
    expect(JSON.stringify(after.body)).not.toContain('12.01');
  }, 60000);
});
