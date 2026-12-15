import { Writable } from 'node:stream';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { AppLoggerService } from '../../src/infrastructure/logger/app-logger.service';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { Cust, Drv, call, codeOf, newCustomer, newDriver, readyBooking, readyVehicle, staffToken } from './support';

/**
 * Phase 15 closure: pickup verification security against the REAL logger, database, outbox and Redis. Codes here are the synthetic ones the
 * application derives for synthetic test trips; nothing real is involved. The expected code is only ever read through the customer endpoint.
 */
describe('pickup verification security (Phase 15 closure)', () => {
  let ctx: TestCtx; let redis: Redis;
  let disp: Awaited<ReturnType<typeof staffToken>>; let ops: Awaited<ReturnType<typeof staffToken>>; let sup: Awaited<ReturnType<typeof staffToken>>; let admin: Awaited<ReturnType<typeof staffToken>>;
  let cust: Cust; let other: Cust; let stranger: Drv;
  const lines: string[] = [];
  const sink = new Writable({ write(chunk, _e, cb) { lines.push(chunk.toString()); cb(); } });
  const q = (sql: string, p: unknown[] = []) => ctx.ds.query(sql, p);
  const cfg = () => ctx.app.get(ConfigService) as any;

  beforeAll(async () => {
    AppLoggerService.destination = sink;
    ctx = await createAuthApp();
    disp = await staffToken(ctx, 'DISPATCHER'); ops = await staffToken(ctx, 'OPERATIONS'); sup = await staffToken(ctx, 'SUPPORT'); admin = await staffToken(ctx, 'SUPER_ADMIN');
    cust = await newCustomer(ctx); other = await newCustomer(ctx); stranger = await newDriver(ctx);
    redis = new Redis({ host: cfg().get('REDIS_HOST'), port: Number(cfg().get('REDIS_PORT') ?? 6380), lazyConnect: false });
  });
  afterAll(async () => { cfg().set('PICKUP_OTP_MAX_ATTEMPTS', ''); await redis.quit().catch(() => undefined); await ctx.close(); AppLoggerService.destination = undefined; });

  /** A trip whose driver has arrived (a code is active). */
  async function arrived(over: { maxAttempts?: string } = {}) {
    if (over.maxAttempts) cfg().set('PICKUP_OTP_MAX_ATTEMPTS', over.maxAttempts);
    const b = await readyBooking(ctx, cust); const drv = await newDriver(ctx); const vehicleId = await readyVehicle(ctx, b.categoryId);
    const a = (await call(ctx, disp.access, 'POST', `/admin/dispatch/bookings/${b.bookingId}/assignments`, { driverId: drv.driverId, vehicleId })).data;
    expect((await call(ctx, drv.access, 'POST', `/driver/assignments/${a.id}/accept`)).status).toBe(200);
    const tripId = (await q(`SELECT id FROM trips WHERE booking_id = $1`, [b.bookingId]))[0].id as string;
    expect((await call(ctx, drv.access, 'POST', `/driver/trips/${tripId}/en-route`)).status).toBe(200);
    expect((await call(ctx, drv.access, 'POST', `/driver/trips/${tripId}/arrived`)).status).toBe(200);
    return { b, drv, tripId, assignmentId: a.id as string, vehicleId };
  }
  const codeOfTrip = async (bookingId: string) => (await call(ctx, cust.access, 'GET', `/trips/booking/${bookingId}/pickup-code`)).data.code as string;
  const wrongFor = (code: string) => (code === '123456' ? '654321' : '123456');
  const start = (drv: Drv, tripId: string, code: string) => call(ctx, drv.access, 'POST', `/driver/trips/${tripId}/start`, { code });
  const tripRow = async (id: string) => (await q(`SELECT trip_status, pin_attempts, pin_generation, start_pin_hash, pin_verified_at, current_assignment_id FROM trips WHERE id = $1`, [id]))[0];
  const hasCode = (text: string, code: string) => new RegExp(`(?<!\\d)${code}(?!\\d)`).test(text);

  it('the booking\'s own customer can read the code; no other customer, driver or staff member can', async () => {
    const t = await arrived();
    const code = await codeOfTrip(t.b.bookingId);
    expect(code).toMatch(/^\d{6}$/);
    const mine = await call(ctx, cust.access, 'GET', `/trips/booking/${t.b.bookingId}/pickup-code`);
    expect(mine.status).toBe(200); expect(new Date(mine.data.expiresAt).getTime()).toBeGreaterThan(Date.now());
    const denied = [
      await call(ctx, other.access, 'GET', `/trips/booking/${t.b.bookingId}/pickup-code`),
      await call(ctx, t.drv.access, 'GET', `/trips/booking/${t.b.bookingId}/pickup-code`),
      await call(ctx, stranger.access, 'GET', `/trips/booking/${t.b.bookingId}/pickup-code`),
      await call(ctx, disp.access, 'GET', `/trips/booking/${t.b.bookingId}/pickup-code`),
      await call(ctx, ops.access, 'GET', `/trips/booking/${t.b.bookingId}/pickup-code`),
      await call(ctx, sup.access, 'GET', `/trips/booking/${t.b.bookingId}/pickup-code`),
      await call(ctx, admin.access, 'GET', `/trips/booking/${t.b.bookingId}/pickup-code`),
    ];
    for (const r of denied) { expect([401, 403, 404]).toContain(r.status); expect(JSON.stringify(r.body)).not.toContain(code); }
    expect((await call(ctx, other.access, 'POST', `/trips/booking/${t.b.bookingId}/pickup-code/refresh`)).status).not.toBe(200);
    expect((await call(ctx, t.drv.access, 'POST', `/trips/booking/${t.b.bookingId}/pickup-code/refresh`)).status).not.toBe(200);
  });

  it('the code never appears in logs, responses seen by drivers or staff, the database, audit, outbox, trip events or Redis jobs, through a full wrong-then-right flow', async () => {
    lines.length = 0;
    const t = await arrived();
    const code = await codeOfTrip(t.b.bookingId); const wrong = wrongFor(code);
    const seen: string[] = [];
    const rec = <T extends { body: unknown }>(r: T): T => { seen.push(JSON.stringify(r.body)); return r; };
    // validation errors and a wrong code: the submitted value must not be echoed back
    const bad = rec(await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/start`, { code: 'abc' }));
    expect(bad.status).toBe(400);
    const w = rec(await start(t.drv, t.tripId, wrong));
    expect(w.status).toBe(409); expect(codeOf(w)).toContain('PICKUP_CODE_INVALID'); expect(JSON.stringify(w.body)).not.toContain(wrong);
    rec(await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/start`, { code: '12345678901234567890' }));
    // the driver and staff views never carry it
    rec(await call(ctx, t.drv.access, 'GET', `/driver/trips/${t.tripId}`));
    rec(await call(ctx, t.drv.access, 'GET', `/driver/trips`));
    for (const tok of [disp, ops, sup, admin]) { rec(await call(ctx, tok.access, 'GET', `/admin/trips/${t.tripId}`)); rec(await call(ctx, tok.access, 'GET', `/admin/trips?bookingId=${t.b.bookingId}`)); rec(await call(ctx, tok.access, 'GET', `/admin/dispatch/bookings/${t.b.bookingId}`)); }
    const ok = rec(await start(t.drv, t.tripId, code));
    expect(ok.status).toBe(200);
    rec(await call(ctx, cust.access, 'GET', `/trips/booking/${t.b.bookingId}`)); // the customer's trip view: status only
    for (const s of seen) { expect(hasCode(s, code)).toBe(false); expect(hasCode(s, wrong)).toBe(false); }
    // logs (HTTP request logging included)
    await new Promise((r) => setTimeout(r, 200));
    const logText = lines.join('\n');
    expect(logText).toContain('/driver/trips'); // request logging was captured, so the absence below means something
    expect(hasCode(logText, code)).toBe(false); expect(hasCode(logText, wrong)).toBe(false);
    // database rows
    const rows = JSON.stringify({
      trip: await q(`SELECT * FROM trips WHERE id = $1`, [t.tripId]),
      events: await q(`SELECT * FROM trip_events WHERE trip_id = $1`, [t.tripId]),
      history: await q(`SELECT * FROM trip_status_history WHERE trip_id = $1`, [t.tripId]),
      audit: await q(`SELECT * FROM audit_logs WHERE entity_id::text = ANY($1::text[])`, [[t.tripId, t.b.bookingId, t.assignmentId]]),
      outbox: await q(`SELECT * FROM outbox_events WHERE aggregate_id::text = ANY($1::text[])`, [[t.tripId, t.b.bookingId, t.assignmentId]]),
      attempts: await q(`SELECT * FROM dispatch_attempts WHERE assignment_id = $1`, [t.assignmentId]).catch(() => []),
    });
    expect(hasCode(rows, code)).toBe(false); expect(hasCode(rows, wrong)).toBe(false);
    // no verifier survives a successful start, and the stored verifier was never the code itself
    expect((await tripRow(t.tripId)).start_pin_hash).toBeNull();
    // background jobs: nothing in the queue namespace carries it
    let blob = '';
    for (const k of await redis.keys(`${process.env.QUEUE_PREFIX ?? 'sb-travels-e2e'}*`)) {
      const type = await redis.type(k);
      if (type === 'hash') blob += JSON.stringify(await redis.hgetall(k)); else if (type === 'string') blob += (await redis.get(k)) ?? ''; else if (type === 'list') blob += JSON.stringify(await redis.lrange(k, 0, -1)); else if (type === 'zset') blob += JSON.stringify(await redis.zrange(k, 0, -1));
    }
    expect(hasCode(blob, code)).toBe(false);
  });

  it('missing or short PICKUP_OTP_KEY fails safely: no code is issued and the trip does not advance', async () => {
    const b = await readyBooking(ctx, cust); const drv = await newDriver(ctx); const vehicleId = await readyVehicle(ctx, b.categoryId);
    const a = (await call(ctx, disp.access, 'POST', `/admin/dispatch/bookings/${b.bookingId}/assignments`, { driverId: drv.driverId, vehicleId })).data;
    await call(ctx, drv.access, 'POST', `/driver/assignments/${a.id}/accept`);
    const tripId = (await q(`SELECT id FROM trips WHERE booking_id = $1`, [b.bookingId]))[0].id as string;
    await call(ctx, drv.access, 'POST', `/driver/trips/${tripId}/en-route`);
    const original = cfg().get('PICKUP_OTP_KEY');
    try {
      for (const bad of ['', 'too-short']) {
        cfg().set('PICKUP_OTP_KEY', bad);
        const r = await call(ctx, drv.access, 'POST', `/driver/trips/${tripId}/arrived`);
        expect(r.status).toBe(409); expect(codeOf(r)).toContain('PICKUP_VERIFICATION_NOT_CONFIGURED');
        const row = await tripRow(tripId);
        expect(row.trip_status).toBe('driver_en_route'); expect(row.start_pin_hash).toBeNull();
      }
    } finally { cfg().set('PICKUP_OTP_KEY', original); }
    expect((await call(ctx, drv.access, 'POST', `/driver/trips/${tripId}/arrived`)).status).toBe(200); // works again once configured
  });

  it('counts wrong attempts exactly, locks at the limit even for the right code, and a staff re-issue gives a fresh code that works', async () => {
    const t = await arrived({ maxAttempts: '3' });
    const code = await codeOfTrip(t.b.bookingId); const wrong = wrongFor(code);
    for (let i = 1; i <= 3; i++) {
      expect(codeOf(await start(t.drv, t.tripId, wrong))).toContain('PICKUP_CODE_INVALID');
      expect(Number((await tripRow(t.tripId)).pin_attempts)).toBe(i);
    }
    expect(codeOf(await start(t.drv, t.tripId, code))).toContain('PICKUP_CODE_LOCKED'); // the right code is refused now
    expect(Number((await tripRow(t.tripId)).pin_attempts)).toBe(3); // a locked trip stops counting
    expect(codeOf(await call(ctx, cust.access, 'GET', `/trips/booking/${t.b.bookingId}/pickup-code`))).toContain('PICKUP_CODE_LOCKED');
    expect((await call(ctx, t.drv.access, 'POST', `/admin/trips/${t.tripId}/pickup-code/reissue`, { reason: 'x' })).status).toBe(403); // a driver cannot re-issue
    expect((await call(ctx, sup.access, 'POST', `/admin/trips/${t.tripId}/pickup-code/reissue`, { reason: 'customer lost the code' })).status).toBe(403); // nor can support
    const gen = Number((await tripRow(t.tripId)).pin_generation);
    const re = await call(ctx, ops.access, 'POST', `/admin/trips/${t.tripId}/pickup-code/reissue`, { reason: 'customer lost the code' });
    expect(re.status).toBe(200); expect(JSON.stringify(re.body)).not.toMatch(/"code"/);
    expect(Number((await tripRow(t.tripId)).pin_generation)).toBe(gen + 1); expect(Number((await tripRow(t.tripId)).pin_attempts)).toBe(0);
    const fresh = await codeOfTrip(t.b.bookingId);
    if (fresh !== code) expect(codeOf(await start(t.drv, t.tripId, code))).toContain('PICKUP_CODE_INVALID'); // the old code no longer verifies
    expect((await start(t.drv, t.tripId, fresh)).status).toBe(200);
    expect(await q(`SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'trip.pickup_code_reissued'`, [t.tripId])).toHaveLength(1);
    cfg().set('PICKUP_OTP_MAX_ATTEMPTS', '');
  });

  it('parallel verification consumes the code once: one transition, one event, no double start', async () => {
    const t = await arrived();
    const code = await codeOfTrip(t.b.bookingId);
    const rs = await Promise.all([1, 2, 3, 4].map(() => start(t.drv, t.tripId, code)));
    expect(rs.every((r) => r.status === 200)).toBe(true); // later callers see the already started trip
    expect((await q(`SELECT 1 FROM trip_status_history WHERE trip_id = $1 AND to_status = 'in_progress'`, [t.tripId]))).toHaveLength(1);
    expect((await q(`SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'trip.started'`, [t.tripId]))).toHaveLength(1);
    expect((await q(`SELECT 1 FROM trip_events WHERE trip_id = $1 AND event_type = 'started'`, [t.tripId]))).toHaveLength(1);
    expect((await tripRow(t.tripId)).start_pin_hash).toBeNull();
  });

  it('parallel wrong guesses cannot exceed the attempt limit', async () => {
    const t = await arrived({ maxAttempts: '3' });
    const code = await codeOfTrip(t.b.bookingId); const wrong = wrongFor(code);
    const rs = await Promise.all([1, 2, 3, 4, 5, 6].map(() => start(t.drv, t.tripId, wrong)));
    const codes = rs.map((r) => codeOf(r));
    expect(codes.filter((c) => c.includes('PICKUP_CODE_INVALID'))).toHaveLength(3);
    expect(codes.filter((c) => c.includes('PICKUP_CODE_LOCKED'))).toHaveLength(3);
    expect(Number((await tripRow(t.tripId)).pin_attempts)).toBe(3);
    expect((await tripRow(t.tripId)).trip_status).toBe('driver_arrived');
    cfg().set('PICKUP_OTP_MAX_ATTEMPTS', '');
  });

  it('an expired code is refused (even the right one) and the customer can refresh to a working one; a valid code cannot be refreshed', async () => {
    const t = await arrived();
    const code = await codeOfTrip(t.b.bookingId);
    expect(codeOf(await call(ctx, cust.access, 'POST', `/trips/booking/${t.b.bookingId}/pickup-code/refresh`))).toContain('PICKUP_CODE_STILL_VALID');
    await q(`UPDATE trips SET pin_issued_at = now() - interval '2 hours', pin_expires_at = now() - interval '1 minute' WHERE id = $1`, [t.tripId]);
    expect(codeOf(await start(t.drv, t.tripId, code))).toContain('PICKUP_CODE_EXPIRED');
    expect(codeOf(await call(ctx, cust.access, 'GET', `/trips/booking/${t.b.bookingId}/pickup-code`))).toContain('PICKUP_CODE_EXPIRED');
    expect((await tripRow(t.tripId)).trip_status).toBe('driver_arrived');
    const r = await call(ctx, cust.access, 'POST', `/trips/booking/${t.b.bookingId}/pickup-code/refresh`);
    expect(r.status).toBe(200);
    expect((await start(t.drv, t.tripId, r.data.code)).status).toBe(200);
  });

  it('a consumed code cannot be replayed: nothing changes, nothing is re-issued, and the customer endpoint no longer gives a code', async () => {
    const t = await arrived();
    const code = await codeOfTrip(t.b.bookingId);
    expect((await start(t.drv, t.tripId, code)).status).toBe(200);
    const snapshot = JSON.stringify(await tripRow(t.tripId));
    const hist = (await q(`SELECT count(*)::int AS n FROM trip_status_history WHERE trip_id = $1`, [t.tripId]))[0].n;
    const again = await start(t.drv, t.tripId, code); // a repeat of the same request is idempotent, never a second start
    expect(again.status).toBe(200);
    const wrongReplay = await start(t.drv, t.tripId, wrongFor(code));
    expect(wrongReplay.status).toBe(200); // the trip is already started: the call is a no-op and does not count an attempt
    expect(JSON.stringify(await tripRow(t.tripId))).toBe(snapshot);
    expect((await q(`SELECT count(*)::int AS n FROM trip_status_history WHERE trip_id = $1`, [t.tripId]))[0].n).toBe(hist);
    expect(codeOf(await call(ctx, cust.access, 'GET', `/trips/booking/${t.b.bookingId}/pickup-code`))).toContain('PICKUP_CODE_NOT_AVAILABLE');
    // another driver cannot use it either
    expect(((await start(stranger, t.tripId, code)).status)).toBe(404);
  });

  it('reassignment voids the old code: the trip returns to scheduled with no verifier, and a new arrival issues a new generation the old code does not satisfy', async () => {
    const t = await arrived();
    const oldCode = await codeOfTrip(t.b.bookingId); const gen0 = Number((await tripRow(t.tripId)).pin_generation);
    const drv2 = await newDriver(ctx); const v2 = await readyVehicle(ctx, t.b.categoryId);
    const re = await call(ctx, ops.access, 'POST', `/admin/assignments/${t.assignmentId}/reassign`, { driverId: drv2.driverId, vehicleId: v2, reason: 'driver unavailable' });
    expect(re.status).toBe(201);
    const row = await tripRow(t.tripId);
    expect(row.start_pin_hash).toBeNull(); expect(Number(row.pin_attempts)).toBe(0); expect(row.pin_verified_at).toBeNull();
    expect(Number(row.pin_generation)).toBe(gen0); // generations only ever grow
    // the previous driver can no longer act on the trip or start it
    expect(codeOf(await start(t.drv, t.tripId, oldCode))).not.toContain('"started"');
    expect([403, 404, 409]).toContain((await start(t.drv, t.tripId, oldCode)).status);
    expect((await tripRow(t.tripId)).trip_status).not.toBe('in_progress');
    // the new driver runs the trip; a new code (new generation) is issued on arrival
    const newAssignment = (await q(`SELECT id FROM booking_assignments WHERE booking_id = $1 AND status IN ('offered','accepted')`, [t.b.bookingId]))[0].id;
    expect((await call(ctx, drv2.access, 'POST', `/driver/assignments/${newAssignment}/accept`)).status).toBe(200);
    expect((await call(ctx, drv2.access, 'POST', `/driver/trips/${t.tripId}/en-route`)).status).toBe(200);
    expect((await call(ctx, drv2.access, 'POST', `/driver/trips/${t.tripId}/arrived`)).status).toBe(200);
    expect(Number((await tripRow(t.tripId)).pin_generation)).toBe(gen0 + 1);
    const newCode = await codeOfTrip(t.b.bookingId);
    if (newCode !== oldCode) expect(codeOf(await start(drv2, t.tripId, oldCode))).toContain('PICKUP_CODE_INVALID');
    expect((await start(drv2, t.tripId, newCode)).status).toBe(200);
  });
});
