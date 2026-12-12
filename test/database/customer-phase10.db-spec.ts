import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';

describe('Phase 10 forward migration (CustomerPhase10): customer profile picture reference', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  it('adds a nullable reference with ON DELETE SET NULL and a partial unique index', async () => {
    const col = await ds.query(`SELECT is_nullable FROM information_schema.columns WHERE table_name = 'customer_profiles' AND column_name = 'profile_photo_file_id'`);
    expect(col[0].is_nullable).toBe('YES');
    const fk = await ds.query(`SELECT confdeltype FROM pg_constraint WHERE conname = 'fk_customer_profiles_profile_photo_file_id'`);
    expect(fk[0].confdeltype).toBe('n'); // SET NULL
    const ix = await ds.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'uq_customer_profiles_profile_photo_file'`);
    expect(ix[0].indexdef).toMatch(/UNIQUE.*WHERE \(profile_photo_file_id IS NOT NULL\)/);
  });

  it('one file can be the picture of only one customer; many customers may have none', () =>
    inTx(ds, async (m, f) => {
      const a = await f.customer(); const b = await f.customer(); const c = await f.customer();
      const file = await f.file('profile_photo', a.userId);
      await q(m, `UPDATE customer_profiles SET profile_photo_file_id = $1 WHERE id = $2`, [file, a.customerId]);
      await dbError(m, () => q(m, `UPDATE customer_profiles SET profile_photo_file_id = $1 WHERE id = $2`, [file, b.customerId]), /uq_customer_profiles_profile_photo_file/);
      expect((await q(m, `SELECT count(*)::int AS n FROM customer_profiles WHERE id IN ($1,$2) AND profile_photo_file_id IS NULL`, [b.customerId, c.customerId]))[0].n).toBe(2);
    }));

  it('removing the file row clears the reference but never deletes the profile', () =>
    inTx(ds, async (m, f) => {
      const a = await f.customer();
      const file = await f.file('profile_photo', a.userId);
      await q(m, `UPDATE customer_profiles SET profile_photo_file_id = $1 WHERE id = $2`, [file, a.customerId]);
      await q(m, `DELETE FROM stored_files WHERE id = $1`, [file]);
      const r = await q(m, `SELECT profile_photo_file_id FROM customer_profiles WHERE id = $1`, [a.customerId]);
      expect(r).toEqual([{ profile_photo_file_id: null }]);
    }));

  it('customer_addresses has one live default per customer and stores SRID 4326 points', () =>
    inTx(ds, async (m, f) => {
      const a = await f.customer();
      const ins = (def: boolean) => q(m, `INSERT INTO customer_addresses (customer_id, label, line1, city, location, is_default) VALUES ($1,'home','x','y', ST_SetSRID(ST_MakePoint(77.59, 12.97), 4326), $2) RETURNING id`, [a.customerId, def]);
      await ins(true);
      await dbError(m, () => ins(true), /one_default_per_customer/);
      expect((await q(m, `SELECT ST_SRID(location) AS s, ST_X(location) AS lon FROM customer_addresses WHERE customer_id = $1`, [a.customerId]))[0]).toMatchObject({ s: 4326 });
    }));
});
