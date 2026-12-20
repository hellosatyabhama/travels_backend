import { DataSource, QueryRunner } from 'typeorm';
import { createTestDataSource, recreateDatabase } from './support/test-db';
import { DbFactory } from '../../src/database/factories/db-factory';
import { seedReferenceData } from '../../src/database/seeds/reference.seed';
import { insertPoint, startSession, trackedTrip, upsertLatest, type Session } from './support/tracking';

/**
 * Phase 16.2 concurrency: real parallel connections against COMMITTED fixtures in a dedicated disposable database (created, migrated and dropped here).
 * Each case proves that the second connection was actually BLOCKED (pg_stat_activity) before it was released, so the outcome is the lock's doing, not luck.
 */
const NAME = 'sb_travels_test_track';
describe('tracking concurrency (Phase 16.2, disposable database)', () => {
  let ds: DataSource;
  beforeAll(async () => {
    await recreateDatabase(NAME);
    ds = await createTestDataSource(NAME);
    await ds.runMigrations({ transaction: 'all' });
    await seedReferenceData(ds);
  }, 300_000);
  afterAll(async () => { await ds.destroy(); await recreateDatabase(NAME); });

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  async function open(): Promise<{ qr: QueryRunner; pid: number }> {
    const qr = ds.createQueryRunner(); await qr.connect(); await qr.startTransaction();
    return { qr, pid: (await qr.query(`SELECT pg_backend_pid() AS pid`))[0].pid };
  }
  /**
   * Waits (bounded, polling every 20 ms for at most 20 s) until the backend `waiter` is observably blocked BY the backend `holder`, using pg_blocking_pids. That is a
   * positive observation of the lock relationship the test is about, not "some lock wait". On timeout it fails with the real state of both backends and the
   * locks, so a failure explains itself instead of showing a bare `false`.
   */
  async function blockedBy(waiter: number, holder: number): Promise<void> {
    const end = Date.now() + 20_000;
    while (Date.now() < end) {
      const r = await ds.query(`SELECT $2::int = ANY (pg_blocking_pids($1::int)) AS by_holder FROM pg_stat_activity WHERE pid = $1::int`, [waiter, holder]);
      if (r[0]?.by_holder === true) return;
      await sleep(20);
    }
    const act = await ds.query(`SELECT pid, state, wait_event_type, wait_event, pg_blocking_pids(pid) AS blocked_by, left(query, 120) AS q FROM pg_stat_activity WHERE pid = ANY($1::int[])`, [[waiter, holder]]);
    const locks = await ds.query(`SELECT pid, locktype, mode, granted FROM pg_locks WHERE pid = ANY($1::int[]) AND locktype IN ('relation','transactionid','tuple','advisory') AND NOT granted`, [[waiter, holder]]);
    throw new Error(`backend ${waiter} was never observed blocked by ${holder}: ${JSON.stringify({ act, ungranted: locks })}`);
  }
  const settle = <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: Error & { constraint?: string }) => ({ ok: false as const, e }));
  /** Committed fixtures: built in ONE transaction because the quote fare-line check is deferred to commit. */
  async function fresh(): Promise<Session> { return ds.transaction(async (m) => startSession(m, await trackedTrip(m, new DbFactory(m)))); }
  const count = async (sql: string, p: unknown[]) => Number((await ds.query(sql, p))[0].n);

  it('two connections submitting the same event at once: exactly one row, the loser is blocked and then refused with the named unique violation', async () => {
    const s = await fresh();
    const a = await open(); const b = await open();
    await insertPoint(a.qr.manager, s, { eventId: 'concurrent-dup-0001', recordedAt: '2 seconds' });
    const pb = settle(insertPoint(b.qr.manager, s, { eventId: 'concurrent-dup-0001', recordedAt: '2 seconds' }));
    await blockedBy(b.pid, a.pid);
    await a.qr.commitTransaction();
    const r = await pb;
    expect(r.ok).toBe(false);
    expect((r as { e: { constraint?: string; message: string } }).e.message).toMatch(/already recorded/);
    await b.qr.rollbackTransaction(); await a.qr.release(); await b.qr.release();
    expect(await count(`SELECT count(*) n FROM driver_locations WHERE tracking_session_id = $1 AND client_event_id = 'concurrent-dup-0001'`, [s.sessionId])).toBe(1);
  }, 60_000);

  it('a retry with a different timestamp racing the original is refused the same way', async () => {
    const s = await fresh();
    const a = await open(); const b = await open();
    await insertPoint(a.qr.manager, s, { eventId: 'concurrent-dup-0002', recordedAt: '2 seconds' });
    const pb = settle(insertPoint(b.qr.manager, s, { eventId: 'concurrent-dup-0002', recordedAt: '9 seconds', lat: 13.1 }));
    await blockedBy(b.pid, a.pid);
    await a.qr.commitTransaction();
    expect((await pb).ok).toBe(false);
    await b.qr.rollbackTransaction(); await a.qr.release(); await b.qr.release();
    expect(await count(`SELECT count(*) n FROM driver_locations WHERE tracking_session_id = $1`, [s.sessionId])).toBe(1);
  }, 60_000);

  it('ingestion that holds the session first makes the ending wait; the point is committed under the old authority and the end follows', async () => {
    const s = await fresh();
    const ingest = await open(); const ender = await open();
    await insertPoint(ingest.qr.manager, s, { eventId: 'ingest-before-end-1', recordedAt: '0 seconds' });
    const pe = settle(ender.qr.query(`SELECT fn_end_tracking_sessions($1, 'assignment_withdrawn', NULL, NULL) AS n`, [s.tripId]));
    await blockedBy(ender.pid, ingest.pid);
    await ingest.qr.commitTransaction();
    expect((await pe).ok).toBe(true);
    await ender.qr.commitTransaction(); await ingest.qr.release(); await ender.qr.release();
    expect(await count(`SELECT count(*) n FROM driver_locations WHERE tracking_session_id = $1`, [s.sessionId])).toBe(1);
    expect((await ds.query(`SELECT status FROM tracking_sessions WHERE id = $1`, [s.sessionId]))[0].status).toBe('ended');
  }, 60_000);

  it('an ending that holds the session first makes ingestion wait; once it commits, a new point is refused: nothing commits after the authority is gone', async () => {
    const s = await fresh();
    const ender = await open(); const ingest = await open();
    await ender.qr.query(`SELECT fn_end_tracking_sessions($1, 'trip_cancelled', NULL, NULL)`, [s.tripId]);
    const pi = settle(insertPoint(ingest.qr.manager, s, { eventId: 'ingest-after-end-01', recordedAt: '5 seconds' }));
    await blockedBy(ingest.pid, ender.pid);
    await ender.qr.commitTransaction();
    const r = await pi;
    expect(r.ok).toBe(false);
    expect((r as { e: Error }).e.message).toMatch(/not active for this location event/);
    await ingest.qr.rollbackTransaction(); await ender.qr.release(); await ingest.qr.release();
    expect(await count(`SELECT count(*) n FROM driver_locations WHERE tracking_session_id = $1`, [s.sessionId])).toBe(0);
  }, 60_000);

  it('lock order against a Phase 15 lifecycle transaction that holds the trip FOR UPDATE: no deadlock, and the ending wins cleanly', async () => {
    // Phase 15 locks the trip FOR UPDATE and then ends the tracking session (step 11). An ingestion insert must not take the session first and
    // then wait for the trip through its foreign-key check, or the two would wait for each other.
    const s = await fresh();
    const life = await open(); const ingest = await open();
    await life.qr.query(`SELECT id FROM trips WHERE id = $1 FOR UPDATE`, [s.tripId]);
    const pi = settle(insertPoint(ingest.qr.manager, s, { eventId: 'lock-order-trip-0001', recordedAt: '3 seconds' }));
    await blockedBy(ingest.pid, life.pid);
    const ended = await settle(life.qr.query(`SELECT fn_end_tracking_sessions($1, 'trip_completed', NULL, NULL) AS n`, [s.tripId]));
    if (!ended.ok) throw ended.e; // a deadlock would abort one side here (SQLSTATE 40P01)
    await life.qr.commitTransaction();
    const r = await pi;
    expect(r.ok).toBe(false);
    expect((r as { e: Error }).e.message).toMatch(/not active for this location event/);
    await ingest.qr.rollbackTransaction(); await life.qr.release(); await ingest.qr.release();
    expect(await count(`SELECT count(*) n FROM driver_locations WHERE tracking_session_id = $1`, [s.sessionId])).toBe(0);
  }, 60_000);

  it('lock order, session start vs a booking cancel/reschedule (booking, assignment, trip, then the ender): no deadlock, the start is then refused', async () => {
    const t = await ds.transaction(async (m) => trackedTrip(m, new DbFactory(m)));
    const life = await open(); const starter = await open();
    await life.qr.query(`SELECT id FROM bookings WHERE id = $1 FOR UPDATE`, [t.bookingId]);
    const ps = settle(startSession(starter.qr.manager, t));
    await blockedBy(starter.pid, life.pid);
    await life.qr.query(`SELECT id FROM booking_assignments WHERE id = $1 FOR UPDATE`, [t.assignmentId]);
    await life.qr.query(`SELECT id FROM trips WHERE id = $1 FOR UPDATE`, [t.tripId]);
    await life.qr.query(`UPDATE booking_assignments SET status = 'withdrawn' WHERE id = $1`, [t.assignmentId]);
    await life.qr.query(`SELECT fn_end_tracking_sessions($1, 'booking_cancelled', NULL, NULL)`, [t.tripId]);
    await life.qr.commitTransaction();
    const r = await ps;
    expect(r.ok).toBe(false);
    expect((r as { e: Error }).e.message).toMatch(/needs an accepted assignment/);
    await starter.qr.rollbackTransaction(); await life.qr.release(); await starter.qr.release();
    expect(await count(`SELECT count(*) n FROM tracking_sessions WHERE trip_id = $1`, [t.tripId])).toBe(0);
  }, 60_000);

  it('lock order, session start vs an offer creator that holds the driver row first (driver, booking, assignment, trip): no deadlock', async () => {
    const t = await ds.transaction(async (m) => trackedTrip(m, new DbFactory(m)));
    const offer = await open(); const starter = await open();
    await offer.qr.query(`SELECT id FROM driver_profiles WHERE id = $1 FOR UPDATE`, [t.driverId]);
    const ps = settle(startSession(starter.qr.manager, t));
    await blockedBy(starter.pid, offer.pid);
    await offer.qr.query(`SELECT id FROM bookings WHERE id = $1 FOR SHARE`, [t.bookingId]);
    await offer.qr.query(`SELECT id FROM booking_assignments WHERE id = $1 FOR UPDATE`, [t.assignmentId]);
    await offer.qr.query(`SELECT id FROM trips WHERE id = $1 FOR UPDATE`, [t.tripId]);
    await offer.qr.commitTransaction();
    const r = await ps;
    if (!r.ok) throw r.e; // a deadlock would abort one side (SQLSTATE 40P01)
    await starter.qr.commitTransaction(); await offer.qr.release(); await starter.qr.release();
    expect(await count(`SELECT count(*) n FROM tracking_sessions WHERE trip_id = $1 AND status = 'active'`, [t.tripId])).toBe(1);
  }, 60_000);

  it('lock order, ingestion vs a reassignment that holds the old driver row and ends the session: no deadlock, the point is refused', async () => {
    const s = await fresh();
    const re = await open(); const ingest = await open();
    await re.qr.query(`SELECT id FROM driver_profiles WHERE id = $1 FOR UPDATE`, [s.driverId]);
    const pi = settle(insertPoint(ingest.qr.manager, s, { eventId: 'lock-order-driver-001', recordedAt: '3 seconds' }));
    await blockedBy(ingest.pid, re.pid);
    await re.qr.query(`SELECT id FROM trips WHERE id = $1 FOR UPDATE`, [s.tripId]);
    const ended = await settle(re.qr.query(`SELECT fn_end_tracking_sessions($1, 'assignment_replaced', NULL, NULL) AS n`, [s.tripId]));
    if (!ended.ok) throw ended.e;
    await re.qr.commitTransaction();
    const r = await pi;
    expect(r.ok).toBe(false);
    expect((r as { e: Error }).e.message).toMatch(/not active for this location event/);
    await ingest.qr.rollbackTransaction(); await re.qr.release(); await ingest.qr.release();
  }, 60_000);

  it('lock order, an assignment withdrawal (trigger ends the session) racing ingestion that already holds the trip: the withdrawal waits, then both finish with no deadlock', async () => {
    const s = await fresh();
    const ingest = await open(); const life = await open();
    await insertPoint(ingest.qr.manager, s, { eventId: 'asg-trigger-order-01', recordedAt: '2 seconds' });
    const pl = settle(life.qr.query(`UPDATE booking_assignments SET status = 'withdrawn' WHERE id = $1`, [s.assignmentId]));
    await blockedBy(life.pid, ingest.pid);
    await ingest.qr.commitTransaction();
    const r = await pl; if (!r.ok) throw r.e;
    await life.qr.commitTransaction(); await ingest.qr.release(); await life.qr.release();
    expect(await count(`SELECT count(*) n FROM driver_locations WHERE tracking_session_id = $1`, [s.sessionId])).toBe(1);
    expect((await ds.query(`SELECT status, ended_reason FROM tracking_sessions WHERE id = $1`, [s.sessionId]))[0]).toEqual({ status: 'ended', ended_reason: 'assignment_withdrawn' });
  }, 60_000);

  it('lock order, an assignment withdrawal that already ended the session while ingestion arrives: ingestion waits at the trip and is then refused, with no deadlock', async () => {
    const s = await fresh();
    const life = await open(); const ingest = await open();
    await life.qr.query(`UPDATE booking_assignments SET status = 'withdrawn' WHERE id = $1`, [s.assignmentId]);
    const pi = settle(insertPoint(ingest.qr.manager, s, { eventId: 'asg-trigger-order-02', recordedAt: '2 seconds' }));
    await blockedBy(ingest.pid, life.pid);
    await life.qr.commitTransaction();
    const r = await pi;
    expect(r.ok).toBe(false);
    expect((r as { e: Error }).e.message).toMatch(/not active for this location event/);
    await ingest.qr.rollbackTransaction(); await life.qr.release(); await ingest.qr.release();
  }, 60_000);

  it('concurrent latest-location upserts converge on the newest event whatever the interleaving', async () => {
    const s = await fresh();
    const E = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
    const jobs = [4, 1, 9, 3, 7, 2, 8, 5, 6, 0].map((n) => upsertLatest(ds.manager, s, { at: `${n + 1} seconds`, seq: n, eventId: E(n) }));
    await Promise.all(jobs);
    const row = (await ds.query(`SELECT client_sequence::int seq, event_id FROM driver_location_latest WHERE driver_id = $1`, [s.driverId]))[0];
    expect(row).toEqual({ seq: 9, event_id: E(9) });
  }, 60_000);

  it('two partition-maintenance calls at once end with every month present once and no error', async () => {
    const [a, b] = await Promise.all([settle(ds.query(`SELECT fn_ensure_driver_location_partitions(8) AS n`)), settle(ds.query(`SELECT fn_ensure_driver_location_partitions(8) AS n`))]);
    if (!a.ok) throw a.e; if (!b.ok) throw b.e;
    const parts = await ds.query(`SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = 'driver_locations'::regclass AND c.relname ~ '^driver_locations_[0-9]{6}$'`);
    expect(new Set(parts.map((p: any) => p.relname)).size).toBe(parts.length);
    expect((await ds.query(`SELECT fn_ensure_driver_location_partitions(8) AS n`))[0].n).toBe(0);
  }, 60_000);

  it('permission synchronisation from the Phase 15 baseline: removing tracking:history and tracking:manage and re-seeding restores 9/125/366 (the Phase 17 total), and a second run changes nothing, and a second run changes nothing', async () => {
    const counts = async () => (await ds.query(`SELECT (SELECT count(*)::int FROM roles) roles, (SELECT count(*)::int FROM permissions) perms, (SELECT count(*)::int FROM role_permissions) maps`))[0];
    for (const code of ['tracking:history', 'tracking:manage']) {
      await ds.query(`DELETE FROM role_permissions WHERE permission_id = (SELECT id FROM permissions WHERE code = $1)`, [code]);
      await ds.query(`DELETE FROM permissions WHERE code = $1`, [code]);
    }
    expect(await counts()).toEqual({ roles: 9, perms: 123, maps: 360 }); // tracking:history and tracking:manage (six mappings) removed; the Phase 17 and Phase 18 permissions stay
    await seedReferenceData(ds);
    expect(await counts()).toEqual({ roles: 9, perms: 125, maps: 366 });
    await seedReferenceData(ds);
    expect(await counts()).toEqual({ roles: 9, perms: 125, maps: 366 });
    for (const code of ['tracking:history', 'tracking:manage']) {
      const holders = (await ds.query(`SELECT r.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE p.code = $1 ORDER BY 1`, [code])).map((r: any) => r.code);
      expect(holders).toEqual(['ADMIN', 'OPERATIONS', 'SUPER_ADMIN']);
    }
  }, 60_000);
});
