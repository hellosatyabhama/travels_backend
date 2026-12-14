import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';

/** Migration CommercialCatalogue (Phase 12): the database-level guarantees behind the commercial catalogue and quotation. Rolled back after each test. */
describe('commercial catalogue integrity (Phase 12)', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  describe('immutable codes', () => {
    it('refuses to change the code of a service type, a package or a tariff plan', () =>
      inTx(ds, async (m, f) => {
        const st = await f.serviceType();
        await dbError(m, () => q(m, `UPDATE service_types SET code = 'X_CHANGED' WHERE id = $1`, [st]), /immutable/);
        const plan = (await q(m, `INSERT INTO tariff_plans (code, name, service_type_id) VALUES ('T12_IMM','Plan',$1) RETURNING id`, [st]))[0].id;
        await dbError(m, () => q(m, `UPDATE tariff_plans SET code = 'T12_IMM2' WHERE id = $1`, [plan]), /immutable/);
        const hourly = await f.serviceType('LOCAL_HOURLY');
        const pk = (await q(m, `INSERT INTO travel_packages (code, name, service_type_id, included_hours) VALUES ('T12_PK','Pkg',$1,3) RETURNING id`, [hourly]))[0].id;
        await dbError(m, () => q(m, `UPDATE travel_packages SET code = 'T12_PK2' WHERE id = $1`, [pk]), /immutable/);
        await q(m, `UPDATE tariff_plans SET name = 'Renamed' WHERE id = $1`, [plan]); // other columns remain editable
      }));
  });

  describe('one active tariff plan per envelope', () => {
    it('refuses a second active plan with the same dimensions, treating NULL as a value, but allows it once the first is archived', () =>
      inTx(ds, async (m, f) => {
        const st = await f.serviceType(); const cat = await f.testCategory(); const area = await f.serviceArea();
        const mk = (code: string, status: string, a: string | null) => q(m,
          `INSERT INTO tariff_plans (code, name, service_type_id, service_area_id, vehicle_category_id, status) VALUES ($1,'P',$2,$3,$4,$5) RETURNING id`, [code, st, a, cat, status]);
        const first = (await mk('T12_A', 'active', null))[0].id;
        await dbError(m, () => mk('T12_B', 'active', null), /uq_tariff_plans_active_envelope/); // two "any area" plans: NULLs are not distinct
        await mk('T12_C', 'active', area);                                                       // a different envelope is fine
        await mk('T12_D', 'draft', null);                                                        // drafts do not count
        await q(m, `UPDATE tariff_plans SET status = 'archived' WHERE id = $1`, [first]);
        await expect(mk('T12_E', 'active', null)).resolves.toBeDefined();
      }));
  });

  describe('service areas may not overlap while active', () => {
    const area = (m: any, city: string, code: string, x1: number, y1: number, x2: number, y2: number, status = 'active') =>
      q(m, `INSERT INTO service_areas (city_id, code, name, boundary, status) VALUES ($1,$2,'A', ST_Multi(ST_MakeEnvelope($3::float8,$4::float8,$5::float8,$6::float8,4326)), $7) RETURNING id`, [city, code, x1, y1, x2, y2, status]);
    const city = async (m: any) => {
      const c = (await q(m, `SELECT id FROM countries WHERE iso2 = 'IN'`))[0].id;
      const s = (await q(m, `INSERT INTO states (country_id, name) VALUES ($1,'S ' || gen_random_uuid()::text) RETURNING id`, [c]))[0].id;
      return (await q(m, `INSERT INTO cities (state_id, name) VALUES ($1,'C ' || gen_random_uuid()::text) RETURNING id`, [s]))[0].id as string;
    };
    it('refuses an overlapping active area, allows touching edges and draft overlaps, and checks again on activation', () =>
      inTx(ds, async (m) => {
        const c = await city(m);
        await area(m, c, 'T12_O1', -150, 10, -149, 11);
        await dbError(m, () => area(m, c, 'T12_O2', -149.5, 10.5, -148.5, 11.5), /overlaps/);
        await expect(area(m, c, 'T12_O3', -149, 10, -148, 11)).resolves.toBeDefined();           // shares an edge only
        const draft = (await area(m, c, 'T12_O4', -149.5, 10.5, -148.5, 11.5, 'draft'))[0].id;   // overlap allowed while draft...
        await dbError(m, () => q(m, `UPDATE service_areas SET status = 'active' WHERE id = $1`, [draft]), /overlaps/); // ...refused on activation
      }));
    it('ignores soft-deleted and inactive areas', () =>
      inTx(ds, async (m) => {
        const c = await city(m);
        const a = (await area(m, c, 'T12_P1', -140, 10, -139, 11))[0].id;
        await q(m, `UPDATE service_areas SET status = 'inactive' WHERE id = $1`, [a]);
        await expect(area(m, c, 'T12_P2', -139.8, 10.2, -139.2, 10.8)).resolves.toBeDefined();
      }));
  });

  describe('a quotation is only insertable for something offerable (D-41 backstop)', () => {
    async function base(m: any, f: any) {
      const { userId } = await f.customer();
      const areaId = await f.serviceArea(); const categoryId = await f.testCategory();
      const tariffVersionId = await f.tariffVersion({ areaId, categoryId }); const policy = await f.policyVersion();
      const st = await f.serviceType();
      const insert = (over: Record<string, string> = {}) => q(m,
        `INSERT INTO quotes (user_id, service_type_id, service_area_id, vehicle_category_id, pickup_at, estimated_end_at, passenger_count, tariff_version_id, cancellation_policy_version_id, currency, subtotal_minor, discount_minor, tax_minor, total_minor, amount_due_now_minor, expires_at, price_hash)
         VALUES ($1,$2,$3,$4, now() + interval '2 days', now() + interval '2 days 8 hours', 3, $5, $6, 'INR', 100, 0, 0, 100, 100, now() + interval '1 hour', $7) RETURNING id`,
        [userId, over.st ?? st, over.area ?? areaId, over.cat ?? categoryId, over.tv ?? tariffVersionId, policy, 'a'.repeat(64)]);
      return { insert, areaId, categoryId, tariffVersionId };
    }
    it('accepts an active, eligible category in an active area with a published tariff', () =>
      inTx(ds, async (m, f) => { const b = await base(m, f); await expect(b.insert()).resolves.toBeDefined(); }));
    it.each([
      ['a draft category', `UPDATE vehicle_categories SET status = 'draft' WHERE id = $1`, 'cat'],
      ['an inactive category', `UPDATE vehicle_categories SET status = 'inactive' WHERE id = $1`, 'cat'],
      ['a compliance_pending category', `UPDATE vehicle_categories SET operating_eligibility = 'compliance_pending' WHERE id = $1`, 'cat'],
      ['an inactive service area', `UPDATE service_areas SET status = 'inactive' WHERE id = $1`, 'area'],
    ])('refuses %s', (_n, sql, target) =>
      inTx(ds, async (m, f) => {
        const b = await base(m, f);
        await q(m, sql, [target === 'cat' ? b.categoryId : b.areaId]);
        await dbError(m, () => b.insert(), /cannot be quoted/);
      }));
    it('refuses an inactive service type and a tariff version that is not published', () =>
      inTx(ds, async (m, f) => {
        const b = await base(m, f);
        const inactive = (await q(m, `INSERT INTO service_types (code, name, trip_type, billing_basis, status) VALUES ('T12_INACT','x','one_way','distance','inactive') RETURNING id`))[0].id;
        await dbError(m, () => b.insert({ st: inactive }), /cannot be quoted/);
        const plan = (await q(m, `INSERT INTO tariff_plans (code, name, service_type_id) VALUES ('T12_DRAFTP','x',$1) RETURNING id`, [await f.serviceType()]))[0].id;
        const draft = (await q(m, `INSERT INTO tariff_versions (tariff_plan_id, version_number, status, effective_from) VALUES ($1,1,'draft', now()) RETURNING id`, [plan]))[0].id;
        await dbError(m, () => b.insert({ tv: draft }), /cannot be quoted/);
      }));
    it('keeps the Bike and Scooty categories commercially blocked in the seed', async () => {
      const rows = await ds.query(`SELECT code, operating_eligibility FROM vehicle_categories WHERE code IN ('BIKE','SCOOTY')`);
      expect(rows).toHaveLength(2);
      for (const r of rows) expect(r.operating_eligibility).toBe('compliance_pending');
    });
  });
});
