import { DataSource, EntityManager } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';
import { DbFactory } from '../../src/database/factories/db-factory';

const H = 3_600_000;
const at = (h: number) => new Date(Date.now() + h * H).toISOString();

/** Phase 11.20: the booking-assignment guard refuses NEW assignments over an active availability block (migration #37). Fictional fixtures, rolled back. */
describe('availability blocks in the assignment guard (Phase 11.20)', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  async function ready(f: DbFactory) {
    const vehicleId = await f.vehicle(); await f.approveRequiredDocuments({ vehicleId });
    const d = await f.driver(); await f.approveRequiredDocuments({ driverId: d.driverId });
    return { vehicleId, driverId: d.driverId };
  }
  const block = async (m: EntityManager, f: DbFactory, col: 'vehicle_id' | 'driver_id', id: string, kind: string, s: number, e: number) =>
    (await q(m, `INSERT INTO availability_blocks (${col}, kind, starts_at, ends_at, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [id, kind, at(s), at(e), await f.staff()]))[0].id as string;
  const assign = async (m: EntityManager, f: DbFactory, p: { vehicleId: string; driverId: string }, s: number, e: number, links: { driverBlock?: string; vehicleBlock?: string } = {}) =>
    (await q(m, `INSERT INTO booking_assignments (booking_id, driver_id, vehicle_id, assigned_by, starts_at, ends_at, driver_block_id, vehicle_block_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [(await f.bookingChain()).bookingId, p.driverId, p.vehicleId, await f.staff(), at(s), at(e), links.driverBlock ?? null, links.vehicleBlock ?? null]))[0].id as string;

  it.each(['operator_block', 'maintenance'])('refuses a new assignment overlapping an active %s block on the vehicle, but not outside it', (kind) => inTx(ds, async (m, f) => {
    const p = await ready(f);
    await block(m, f, 'vehicle_id', p.vehicleId, kind, 10, 20);
    await dbError(m, () => assign(m, f, p, 15, 25), /unavailable during this period/);
    await expect(assign(m, f, p, 30, 40)).resolves.toBeDefined(); // before or after the window is fine
    await expect(assign(m, f, p, 1, 9)).resolves.toBeDefined();
  }));

  it.each(['leave', 'temporary_unavailability', 'operator_block'])('refuses a new assignment overlapping an active %s block on the driver', (kind) => inTx(ds, async (m, f) => {
    const p = await ready(f);
    await block(m, f, 'driver_id', p.driverId, kind, 10, 20);
    await dbError(m, () => assign(m, f, p, 12, 14), /unavailable during this period/);
  }));

  it('is possible again once the block is released', () => inTx(ds, async (m, f) => {
    const p = await ready(f);
    const b = await block(m, f, 'vehicle_id', p.vehicleId, 'operator_block', 10, 20);
    await dbError(m, () => assign(m, f, p, 12, 14), /unavailable during this period/);
    await q(m, `UPDATE availability_blocks SET status = 'released', released_at = now() WHERE id = $1`, [b]);
    await expect(assign(m, f, p, 12, 14)).resolves.toBeDefined();
  }));

  it('does not refuse an assignment that is linked to the block (the block belongs to the assignment itself)', () => inTx(ds, async (m, f) => {
    const p = await ready(f);
    const b = await block(m, f, 'vehicle_id', p.vehicleId, 'operator_block', 10, 20);
    await expect(assign(m, f, p, 12, 14, { vehicleBlock: b })).resolves.toBeDefined();
  }));

  it('never touches an existing assignment when a block is later created over it (blocks do not rewrite commitments)', () => inTx(ds, async (m, f) => {
    const p = await ready(f);
    const a = await assign(m, f, p, 12, 14);
    await block(m, f, 'vehicle_id', p.vehicleId, 'operator_block', 10, 20); // the API refuses this; the database itself leaves the assignment untouched
    expect((await q(m, `SELECT status FROM booking_assignments WHERE id = $1`, [a]))[0].status).toBe('offered');
  }));
});
