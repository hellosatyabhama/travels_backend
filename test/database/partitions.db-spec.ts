import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';
import { insertPoint, startSession, trackedTrip } from './support/tracking';

describe('driver_locations partitioning', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  const bound = async (m: any, name: string) =>
    (await q(m, `SELECT pg_get_expr(c.relpartbound, c.oid) AS b FROM pg_class c WHERE c.relname = $1`, [name]))[0]?.b as string;

  it('is range-partitioned monthly on recorded_at with a default partition', async () => {
    const key = await ds.query(`SELECT pg_get_partkeydef('driver_locations'::regclass) AS k`);
    expect(key[0].k).toBe('RANGE (recorded_at)');
    const parts = await ds.query(
      `SELECT c.relname, pg_get_expr(c.relpartbound, c.oid) AS b FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = 'driver_locations'::regclass`,
    );
    expect(parts.some((p: any) => p.relname === 'driver_locations_default' && p.b === 'DEFAULT')).toBe(true);
    expect(parts.filter((p: any) => /^driver_locations_\d{6}$/.test(p.relname)).length).toBeGreaterThanOrEqual(1);
  });

  it('creates partitions with UTC-midnight boundaries regardless of the session time zone', () =>
    inTx(ds, async (m) => {
      await q(m, `SET LOCAL TimeZone = 'Asia/Kolkata'`);
      const name = (await q(m, `SELECT fn_create_driver_location_partition(DATE '2029-03-15') AS n`))[0].n;
      expect(name).toBe('driver_locations_202903');
      await q(m, `SET LOCAL TimeZone = 'UTC'`);
      expect(await bound(m, name)).toBe(`FOR VALUES FROM ('2029-03-01 00:00:00+00') TO ('2029-04-01 00:00:00+00')`);
    }));

  it('is idempotent for an existing month', () =>
    inTx(ds, async (m) => {
      const first = (await q(m, `SELECT fn_create_driver_location_partition(DATE '2029-06-01') AS n`))[0].n;
      const second = (await q(m, `SELECT fn_create_driver_location_partition(DATE '2029-06-30') AS n`))[0].n;
      expect(second).toBe(first);
    }));

  it('routes rows outside every partition to the default partition and blocks creating a partition over them', () =>
    inTx(ds, async (m, f) => {
      const sess = await startSession(m, await trackedTrip(m, f));
      await insertPoint(m, sess, { eventId: 'default-partition-01', recordedAt: '2031-05-10T12:00:00Z' });
      const where = await q(m, `SELECT tableoid::regclass::text AS t FROM driver_locations WHERE tracking_session_id = $1`, [sess.sessionId]);
      expect(where[0].t).toBe('driver_locations_default');
      await dbError(m, () => q(m, `SELECT fn_create_driver_location_partition(DATE '2031-05-01')`), /default partition .* would be violated|violated by some row/);
    }));

  it('drains the default partition safely: copy into a standalone table, then attach (documented procedure)', () =>
    inTx(ds, async (m, f) => {
      const sess = await startSession(m, await trackedTrip(m, f));
      await insertPoint(m, sess, { eventId: 'drain-default-0001', recordedAt: '2032-07-10T12:00:00Z' });
      await q(m, `CREATE TABLE driver_locations_203207 (LIKE driver_locations INCLUDING ALL)`);
      await q(m, `WITH moved AS (DELETE FROM driver_locations_default WHERE recorded_at >= '2032-07-01T00:00:00Z' AND recorded_at < '2032-08-01T00:00:00Z' RETURNING *)
                  INSERT INTO driver_locations_203207 SELECT * FROM moved`);
      await q(m, `ALTER TABLE driver_locations ATTACH PARTITION driver_locations_203207 FOR VALUES FROM ('2032-07-01T00:00:00Z') TO ('2032-08-01T00:00:00Z')`);
      const where = await q(m, `SELECT tableoid::regclass::text AS t FROM driver_locations WHERE tracking_session_id = $1`, [sess.sessionId]);
      expect(where[0].t).toBe('driver_locations_203207');
      const inDefault = await q(m, `SELECT count(*)::int n FROM driver_locations_default WHERE tracking_session_id = $1`, [sess.sessionId]);
      expect(inDefault[0].n).toBe(0);
    }));

  it('keeps the partitioned primary key and foreign keys on every partition (no orphan location rows)', async () => {
    const fk = await ds.query(`SELECT count(*)::int n FROM pg_constraint WHERE conrelid = 'driver_locations_default'::regclass AND contype = 'f'`);
    expect(fk[0].n).toBe(4); // driver, trip, session and the composite session binding (Phase 16)
    const pk = await ds.query(`SELECT count(*)::int n FROM pg_constraint WHERE conrelid = 'driver_locations_default'::regclass AND contype = 'p'`);
    expect(pk[0].n).toBe(1);
  });
});
