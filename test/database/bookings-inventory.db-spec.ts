import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';
import { DbFactory } from '../../src/database/factories/db-factory';

const H = 3_600_000;
const at = (offsetH: number) => new Date(Date.now() + offsetH * H).toISOString();

describe('bookings, pricing snapshots and inventory', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  it('generates unique business references', () =>
    inTx(ds, async (m, f) => {
      const a = await f.bookingChain();
      const b = await f.bookingChain();
      const refs = await q(m, `SELECT booking_number FROM bookings WHERE id = ANY($1)`, [[a.bookingId, b.bookingId]]);
      expect(new Set(refs.map((r: any) => r.booking_number)).size).toBe(2);
      expect(refs[0].booking_number).toMatch(/^[A-Z0-9-]{6,}$/);
    }));

  it('rejects a quote whose totals do not reconcile and a booking with a negative total', () =>
    inTx(ds, async (m, f) => {
      const c = await f.customer();
      const quote = await f.quote({ userId: c.userId });
      await dbError(m, () => q(m, `UPDATE quotes SET total_minor = total_minor + 1 WHERE id = $1`, [quote.id]), /immutable|ck_quotes|total/i);
      await dbError(m, () => q(m, `UPDATE quotes SET total_minor = -5, subtotal_minor = -5, tax_minor = 0, amount_due_now_minor = 0 WHERE id = $1`, [quote.id]), /immutable|ck_|check/i);
    }));

  it('prevents booking one quote twice and enforces passenger capacity against the category', () =>
    inTx(ds, async (m, f) => {
      const c = await f.customer();
      const quote = await f.quote({ userId: c.userId, passengers: 3 });
      await f.booking({ customerId: c.customerId, quote });
      await dbError(m, () => f.booking({ customerId: c.customerId, quote }), /uq_bookings_quote_id/);
      const quote2 = await f.quote({ userId: c.userId, passengers: 3 });
      await dbError(m, () => f.booking({ customerId: c.customerId, quote: quote2, passengers: 40 }), /passenger|capacity|ck_/i);
    }));

  it('freezes the commercial snapshot of a booking while allowing status transitions', () =>
    inTx(ds, async (m, f) => {
      const { bookingId } = await f.bookingChain();
      await q(m, `UPDATE bookings SET booking_status = 'confirmed', confirmed_at = now() WHERE id = $1`, [bookingId]);
      await dbError(m, () => q(m, `UPDATE bookings SET total_minor = 1 WHERE id = $1`, [bookingId]), /immutable/i);
      await dbError(m, () => q(m, `UPDATE booking_fare_components SET amount_minor = 1 WHERE booking_id = $1`, [bookingId]), /immutable|not permitted|append-only/i);
    }));

  it('prevents overlapping active blocks for one vehicle but allows adjacent and released ones', () =>
    inTx(ds, async (m, f) => {
      const v = await f.vehicle();
      const c1 = await f.bookingChain();
      const c2 = await f.bookingChain();
      const block = (booking: string, s: number, e: number, status = 'active') =>
        q(m, `INSERT INTO availability_blocks (vehicle_id, kind, status, starts_at, ends_at, booking_id, released_at) VALUES ($1,'booked',$2,$3,$4,$5, CASE WHEN $2 = 'released' THEN now() END) RETURNING id`, [v, status, at(s), at(e), booking]);
      await block(c1.bookingId, 10, 20);
      await dbError(m, () => block(c2.bookingId, 15, 25), /ex_availability_blocks_no_overlap/);
      await block(c2.bookingId, 20, 30); // back-to-back is fine ([) ranges)
      await expect(block(c2.bookingId, 40, 50, 'released')).resolves.toBeDefined();
      await expect(block(c1.bookingId, 41, 49, 'released')).resolves.toBeDefined();
    }));

  it('rejects a block that references both a vehicle and a driver or neither', () =>
    inTx(ds, async (m, f) => {
      const v = await f.vehicle();
      const d = await f.driver();
      await dbError(m, () => q(m, `INSERT INTO availability_blocks (vehicle_id, driver_id, kind, starts_at, ends_at) VALUES ($1,$2,'maintenance',$3,$4)`, [v, d.driverId, at(1), at(2)]), /ck_/);
      await dbError(m, () => q(m, `INSERT INTO availability_blocks (kind, starts_at, ends_at) VALUES ('maintenance',$1,$2)`, [at(1), at(2)]), /ck_/);
      await dbError(m, () => q(m, `INSERT INTO availability_blocks (vehicle_id, kind, starts_at, ends_at) VALUES ($1,'maintenance',$2,$2)`, [v, at(1)]), /ck_/);
    }));

  it('enforces category capacity exactly, including partially overlapping windows', () =>
    inTx(ds, async (m, f) => {
      const area = await f.serviceArea();
      const cat = await f.category('SEATER_6');
      await q(m, `INSERT INTO inventory_pools (service_area_id, vehicle_category_id, sellable_units) VALUES ($1,$2,2)`, [area, cat]);
      const hold = async (s: number, e: number, units = 1) => {
        const { bookingId } = await f.bookingChain();
        return q(m, `SELECT fn_allocate_inventory_hold($1,$2,$3,$4,$5,$6,$7) AS id`, [bookingId, area, cat, units, at(s), at(e), at(1)]);
      };
      await hold(10, 20);
      await hold(15, 25);
      await dbError(m, () => hold(16, 18), /inventory exhausted|SB001/); // peak 2 already at 16-18
      await expect(hold(25, 30)).resolves.toBeDefined(); // no overlap with the 2 holds at exactly 25
      await expect(hold(5, 10)).resolves.toBeDefined(); // adjacent before
      await dbError(m, () => hold(10, 12, 3), /SB001|exhausted/);
    }));

  it('fails clearly when no inventory pool is configured', () =>
    inTx(ds, async (m, f) => {
      const area = await f.serviceArea();
      const { bookingId } = await f.bookingChain();
      const cat7 = await f.category('SEATER_7');
      await dbError(m, () => q(m, `SELECT fn_allocate_inventory_hold($1,$2,$3,1,$4,$5,$6)`, [bookingId, area, cat7, at(1), at(2), at(1)]), /SB003|not configured/);
    }));

  it('ignores expired holds, reclaims them, and converts a live hold to a reservation exactly once', () =>
    inTx(ds, async (m, f) => {
      const area = await f.serviceArea();
      const cat = await f.category('SEATER_8');
      await q(m, `INSERT INTO inventory_pools (service_area_id, vehicle_category_id, sellable_units) VALUES ($1,$2,1)`, [area, cat]);
      const a = await f.bookingChain();
      const b = await f.bookingChain();
      const first = (await q(m, `SELECT fn_allocate_inventory_hold($1,$2,$3,1,$4,$5,now() + interval '1 hour') AS id`, [a.bookingId, area, cat, at(10), at(20)]))[0].id;
      await q(m, `UPDATE inventory_holds SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 minute' WHERE id = $1`, [first]);
      // expired hold no longer blocks
      const second = (await q(m, `SELECT fn_allocate_inventory_hold($1,$2,$3,1,$4,$5,now() + interval '1 hour') AS id`, [b.bookingId, area, cat, at(10), at(20)]))[0].id;
      const reclaimed = await q(m, `SELECT fn_reclaim_expired_holds() AS n`);
      expect(Number(reclaimed[0].n)).toBeGreaterThanOrEqual(1);
      expect((await q(m, `SELECT status FROM inventory_holds WHERE id = $1`, [first]))[0].status).not.toBe('active');
      await q(m, `SELECT fn_convert_hold_to_reservation($1)`, [second]);
      await dbError(m, () => q(m, `SELECT fn_convert_hold_to_reservation($1)`, [second]), /SB002|not active|already/i);
      expect((await q(m, `SELECT count(*)::int n FROM inventory_reservations WHERE booking_id = $1`, [b.bookingId]))[0].n).toBe(1);
    }));
});

describe('concurrency (independent committed connections)', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  async function committed<T>(fn: (f: DbFactory) => Promise<T>): Promise<T> {
    return ds.transaction(async (m) => fn(new DbFactory(m)));
  }

  it('never oversells category inventory under parallel hold requests', async () => {
    const setup = await committed(async (f) => {
      const area = await f.serviceArea();
      const cat = await f.category('SEATER_10');
      await f.m.query(`INSERT INTO inventory_pools (service_area_id, vehicle_category_id, sellable_units) VALUES ($1,$2,3)`, [area, cat]);
      const bookings: string[] = [];
      for (let i = 0; i < 10; i++) bookings.push((await f.bookingChain()).bookingId);
      return { area, cat, bookings };
    });
    const results = await Promise.allSettled(
      setup.bookings.map((bookingId) =>
        ds.transaction((m) => m.query(`SELECT fn_allocate_inventory_hold($1,$2,$3,1,$4,$5,$6)`, [bookingId, setup.area, setup.cat, at(48), at(56), at(1)])),
      ),
    );
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toBe(3);
    expect(failed).toHaveLength(7);
    for (const f of failed) expect(String(f.reason?.message)).toMatch(/inventory exhausted/);
    const n = await ds.query(`SELECT count(*)::int n FROM inventory_holds WHERE service_area_id = $1 AND status = 'active'`, [setup.area]);
    expect(n[0].n).toBe(3);
  });

  it('lets exactly one of many concurrent bookings claim the same vehicle window', async () => {
    const setup = await committed(async (f) => {
      const vehicleId = await f.vehicle();
      const bookings: string[] = [];
      for (let i = 0; i < 6; i++) bookings.push((await f.bookingChain()).bookingId);
      return { vehicleId, bookings };
    });
    const results = await Promise.allSettled(
      setup.bookings.map((b) =>
        ds.query(`INSERT INTO availability_blocks (vehicle_id, kind, starts_at, ends_at, booking_id) VALUES ($1,'booked',$2,$3,$4)`, [setup.vehicleId, at(100), at(110), b]),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results.filter((x): x is PromiseRejectedResult => x.status === 'rejected')) {
      expect(String(r.reason?.message)).toMatch(/ex_availability_blocks_no_overlap/);
    }
  });
});
