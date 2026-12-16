import './env';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { Cust, call, event, newCustomer, publishTestNotice, q, resetNotice, retireTestNotices, send, staffToken, startSharing, tripIn } from './support';

/**
 * Phase 16.11: races through the real application (one HTTP request = one database transaction, pooled connections). No sleeps decide the outcome: every
 * assertion is an invariant that must hold for ANY interleaving. Stress-scale and sustained load belong to Phase 20.
 */
describe('tracking: concurrency invariants (Phase 16)', () => {
  let ctx: TestCtx; let disp: any; let ops: any; let cust: Cust;
  const rows = async (sid: string) => Number((await q(ctx, `SELECT count(*)::int AS n FROM driver_locations WHERE tracking_session_id = $1`, [sid]))[0].n);

  beforeAll(async () => {
    ctx = await createAuthApp();
    disp = await staffToken(ctx, 'DISPATCHER'); ops = await staffToken(ctx, 'OPERATIONS'); cust = await newCustomer(ctx);
    resetNotice(); await publishTestNotice(ctx);
  });
  afterAll(async () => { await retireTestNotices(ctx); await ctx.close(); });

  it('concurrent starts create exactly one session and every caller receives it', async () => {
    const t = await tripIn(ctx, disp, cust);
    const rs = await Promise.all(Array.from({ length: 8 }, () => call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/start`, { acknowledged: true })));
    expect(rs.map((r) => r.status)).toEqual(Array(8).fill(200));
    expect(new Set(rs.map((r) => r.data.trackingSessionId)).size).toBe(1);
    expect(Number((await q(ctx, `SELECT count(*)::int AS n FROM tracking_sessions WHERE trip_id = $1`, [t.tripId]))[0].n)).toBe(1);
    expect(rs.filter((r) => r.data.created).length).toBe(1);
  });

  it('the same event sent many times at once is stored once; the rest are duplicates', async () => {
    const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
    const e = event(s.startedAt, 100);
    const rs = await Promise.all(Array.from({ length: 10 }, () => send(ctx, t, s.id, [e])));
    expect(rs.map((r) => r.status)).toEqual(Array(10).fill(200));
    const outcomes = rs.map((r) => r.data.results[0].outcome).sort();
    expect(outcomes.filter((o) => o === 'accepted')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'duplicate')).toHaveLength(9);
    expect(await rows(s.id)).toBe(1);
  });

  it('the same event id with different content at once: one version wins, every other is a conflict, and exactly one row exists', async () => {
    const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
    const e = event(s.startedAt, 100);
    const variants = [0, 1, 2, 3, 4, 5].map((i) => ({ ...e, latitude: 12.9 + i / 100 }));
    const rs = await Promise.all(variants.map((v) => send(ctx, t, s.id, [v])));
    const out = rs.map((r) => r.data.results[0]);
    expect(out.filter((o: any) => o.outcome === 'accepted')).toHaveLength(1);
    expect(out.filter((o: any) => o.outcome === 'rejected').every((o: any) => o.code === 'EVENT_ID_CONFLICT')).toBe(true);
    expect(await rows(s.id)).toBe(1);
    const winner = Number((await q(ctx, `SELECT ST_Y(location) AS lat FROM driver_locations WHERE tracking_session_id = $1`, [s.id]))[0].lat);
    const idx = variants.findIndex((v) => Math.abs(v.latitude - winner) < 1e-9);
    expect(out[idx].outcome).toBe('accepted'); // the stored row is the one that was acknowledged
  });

  it('overlapping concurrent batches never move the latest backwards and store each event once', async () => {
    const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
    const all = Array.from({ length: 30 }, (_, i) => event(s.startedAt, 100 + i * 10));
    const batches = [all.slice(0, 20), all.slice(10, 30), all.slice(5, 25), all.slice(0, 30).reverse(), all.slice(15)];
    const rs = await Promise.all(batches.map((b) => send(ctx, t, s.id, b)));
    expect(rs.map((r) => r.status)).toEqual(Array(5).fill(200));
    expect(await rows(s.id)).toBe(30);
    const acked = rs.flatMap((r) => r.data.results.filter((x: any) => x.outcome === 'accepted' || x.outcome === 'history_only')).length;
    expect(acked).toBe(30); // each event was stored by exactly one request, the others saw a duplicate
    const latest = Number((await q(ctx, `SELECT ST_Y(location) AS lat FROM driver_location_latest WHERE tracking_session_id = $1`, [s.id]))[0].lat);
    expect(latest).toBeCloseTo(12.9 + (100 + 29 * 10) / 1e6, 7);
  });

  it('a privacy stop during ingestion: every 200 acknowledgement is a durable row, and nothing is accepted once the stop has returned', async () => {
    const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
    const sends = Array.from({ length: 12 }, (_, i) => send(ctx, t, s.id, [event(s.startedAt, 100 + i * 5), event(s.startedAt, 102 + i * 5)]));
    const stop = call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/tracking/privacy-stop`, { reason: 'Personal emergency, stopping now' });
    const [stopped, ...rs] = await Promise.all([stop, ...sends]);
    expect(stopped.status).toBe(200);
    const accepted = rs.filter((r) => r.status === 200).reduce((n, r) => n + r.data.accepted + r.data.historyOnly, 0);
    expect(rs.filter((r) => r.status !== 200).every((r) => r.status === 409)).toBe(true); // refused cleanly, never a 5xx
    expect(await rows(s.id)).toBe(accepted); // acknowledged <=> stored
    const after = await send(ctx, t, s.id, [event(s.startedAt, 900)]);
    expect(after.status).toBe(409);
    expect(await rows(s.id)).toBe(accepted); // and nothing was added by the late request
  });

  it('assignment replacement during ingestion: acknowledged events are stored, later ones are refused, the old session stays ended', async () => {
    const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
    const sends = Array.from({ length: 10 }, (_, i) => send(ctx, t, s.id, [event(s.startedAt, 100 + i * 7)]));
    const cancel = call(ctx, disp.access, 'POST', `/admin/assignments/${t.assignmentId}/cancel`, { reason: 'driver unavailable today' });
    const [c, ...rs] = await Promise.all([cancel, ...sends]);
    expect(c.status).toBe(200);
    expect(rs.every((r) => r.status === 200 || r.status === 409)).toBe(true);
    const accepted = rs.filter((r) => r.status === 200).reduce((n, r) => n + r.data.accepted + r.data.historyOnly, 0);
    expect(await rows(s.id)).toBe(accepted);
    expect((await q(ctx, `SELECT status FROM tracking_sessions WHERE id = $1`, [s.id]))[0].status).toBe('ended');
    expect((await send(ctx, t, s.id, [event(s.startedAt, 500)])).status).toBe(409);
  });

  it('operator close and trip completion racing ingestion leave no acknowledged-but-missing events', async () => {
    const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
    const sends = Array.from({ length: 10 }, (_, i) => send(ctx, t, s.id, [event(s.startedAt, 100 + i * 6)]));
    const close = call(ctx, ops.access, 'POST', `/admin/tracking/trips/${t.tripId}/close`, { reason: 'Vehicle returned to depot' });
    const [c, ...rs] = await Promise.all([close, ...sends]);
    expect(c.status).toBe(200);
    expect(rs.every((r) => r.status === 200 || r.status === 409)).toBe(true);
    expect(await rows(s.id)).toBe(rs.filter((r) => r.status === 200).reduce((n, r) => n + r.data.accepted + r.data.historyOnly, 0));
  });

  it('concurrent partition maintenance creates each month once and never fails', async () => {
    const rs = await Promise.all(Array.from({ length: 5 }, () => call(ctx, ops.access, 'POST', '/admin/tracking/maintenance/partitions', { monthsAhead: 9 })));
    expect(rs.map((r) => r.status)).toEqual(Array(5).fill(200));
    const names = (await q(ctx, `SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = 'driver_locations'::regclass`)).map((r: any) => r.relname);
    expect(new Set(names).size).toBe(names.length);
    expect((await call(ctx, ops.access, 'GET', '/admin/tracking/maintenance')).data).toMatchObject({ coverageOk: true, defaultPartitionRows: 0 });
  });
});
