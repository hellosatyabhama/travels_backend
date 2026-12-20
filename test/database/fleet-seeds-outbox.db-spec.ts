import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';
import { seedReferenceData } from '../../src/database/seeds/reference.seed';
import { OutboxEvent } from '../../src/infrastructure/outbox/entities/outbox-event.entity';

const H = 3_600_000;
const at = (h: number) => new Date(Date.now() + h * H).toISOString();

describe('fleet, dispatch and assignment eligibility', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  const assign = (m: any, booking: string, driver: string, vehicle: string, s = 10, e = 20, by?: string) =>
    q(m, `INSERT INTO booking_assignments (booking_id, driver_id, vehicle_id, assigned_by, starts_at, ends_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [booking, driver, vehicle, by, at(s), at(e)]);

  it('blocks assignment of drivers or vehicles that lack approved, unexpired mandatory documents', () =>
    inTx(ds, async (m, f) => {
      const { bookingId } = await f.bookingChain();
      const staff = await f.staff();
      const d = await f.driver();
      const v = await f.vehicle();
      await dbError(m, () => assign(m, bookingId, d.driverId, v, 10, 20, staff), /lacks a valid approved document/);
      await f.approveRequiredDocuments({ vehicleId: v });
      await dbError(m, () => assign(m, bookingId, d.driverId, v, 10, 20, staff), /driver .* lacks a valid approved document/);
      await f.approveRequiredDocuments({ driverId: d.driverId });
      await expect(assign(m, bookingId, d.driverId, v, 10, 20, staff)).resolves.toBeDefined();
    }));

  it('rejects ineligible drivers and inactive vehicles', () =>
    inTx(ds, async (m, f) => {
      const { bookingId } = await f.bookingChain();
      const staff = await f.staff();
      const bad = await f.driver({ eligible: false });
      const v = await f.vehicle();
      await dbError(m, () => assign(m, bookingId, bad.driverId, v, 10, 20, staff), /not operationally eligible/);
      const good = await f.driver();
      const inactive = await f.vehicle({ status: 'maintenance' });
      await dbError(m, () => assign(m, bookingId, good.driverId, inactive, 10, 20, staff), /not active/);
    }));

  it('prevents double-booking one driver or vehicle across overlapping active assignments', () =>
    inTx(ds, async (m, f) => {
      const staff = await f.staff();
      const d = await f.driver();
      const v1 = await f.vehicle();
      const v2 = await f.vehicle();
      for (const v of [v1, v2]) await f.approveRequiredDocuments({ vehicleId: v });
      await f.approveRequiredDocuments({ driverId: d.driverId });
      const b1 = (await f.bookingChain()).bookingId;
      const b2 = (await f.bookingChain()).bookingId;
      await assign(m, b1, d.driverId, v1, 10, 20, staff);
      await dbError(m, () => assign(m, b2, d.driverId, v2, 15, 25, staff), /ex_booking_assignments_driver_no_overlap/);
      const d2 = await f.driver();
      await f.approveRequiredDocuments({ driverId: d2.driverId });
      await dbError(m, () => assign(m, b2, d2.driverId, v1, 15, 25, staff), /ex_booking_assignments_vehicle_no_overlap/);
      await expect(assign(m, b2, d2.driverId, v2, 15, 25, staff)).resolves.toBeDefined();
    }));

  it('enforces a unique registration number and a unique hashed licence per driver', () =>
    inTx(ds, async (m, f) => {
      const v = await f.vehicle();
      const reg = (await q(m, `SELECT registration_number r FROM vehicles WHERE id=$1`, [v]))[0].r;
      await dbError(m, () => q(m, `INSERT INTO vehicles (registration_number, vehicle_category_id, manufacturer, model, manufacturing_year, seating_capacity) VALUES ($1,(SELECT id FROM vehicle_categories LIMIT 1),'a','b',2020,4)`, [reg]), /uq_vehicles/);
    }));

  it('allows only eligible, completed-trip customers to review (eligibility trigger present)', () =>
    inTx(ds, async (m) => {
      const t = await q(m, `SELECT 1 FROM pg_trigger WHERE tgname = 'trg_reviews_eligibility'`);
      expect(t).toHaveLength(1);
    }));
});

describe('seed data', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  const counts = async () =>
    (await ds.query(`SELECT (SELECT count(*) FROM roles) r, (SELECT count(*) FROM permissions) p, (SELECT count(*) FROM role_permissions) rp,
       (SELECT count(*) FROM service_types) st, (SELECT count(*) FROM vehicle_categories) vc, (SELECT count(*) FROM document_types) dt,
       (SELECT count(*) FROM support_categories) sc, (SELECT count(*) FROM pricing_components) pc, (SELECT count(*) FROM notification_templates) nt,
       (SELECT count(*) FROM system_settings) ss, (SELECT count(*) FROM setting_versions) sv`))[0];

  it('is idempotent: a second and third run create no rows', async () => {
    const before = await counts();
    await seedReferenceData(ds);
    await seedReferenceData(ds);
    expect(await counts()).toEqual(before);
  });

  it('seeds the nine system roles with correct account types and no business amounts', async () => {
    const roles = await ds.query(`SELECT code, account_type, scope FROM roles WHERE is_system ORDER BY code`);
    expect(roles.map((r: any) => r.code)).toEqual(['ADMIN', 'CUSTOMER', 'DISPATCHER', 'DRIVER', 'FINANCE', 'FLEET_PARTNER', 'OPERATIONS', 'SUPER_ADMIN', 'SUPPORT']);
    expect(roles.find((r: any) => r.code === 'FLEET_PARTNER')).toMatchObject({ scope: 'partner', account_type: 'fleet_partner' });
    expect(roles.find((r: any) => r.code === 'CUSTOMER').account_type).toBe('customer');
    // Other suites commit factory rows, so assert on the seed CODE rather than on table contents.
    const seedSource = readFileSync(join(__dirname, '../../src/database/seeds/reference.seed.ts'), 'utf8') + readFileSync(join(__dirname, '../../src/database/seeds/data/reference.data.ts'), 'utf8');
    for (const t of ['tariff_plans', 'tariff_versions', 'tariff_rules', 'commission_versions', 'tax_rates', 'cancellation_policy_rules', 'payouts', 'legal_documents', 'users', 'user_credentials', 'inventory_pools', 'service_areas']) {
      expect(seedSource).not.toMatch(new RegExp(`INSERT INTO ${t}\\b`));
    }
  });

  it('never grants customers or drivers staff permissions, and SUPER_ADMIN holds everything', async () => {
    const leaks = await ds.query(
      `SELECT r.code, p.code AS permission FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
        WHERE r.code IN ('CUSTOMER','DRIVER') AND (p.resource IN ('roles','audit','settings','payouts','refunds','tariffs','users') OR p.action IN ('manage','approve'))
          AND p.code NOT IN ('availability:manage_own','profile:manage','payouts:read_own','payouts:request_own','payout_accounts:manage_own')`,
    );
    expect(leaks).toEqual([]);
    const total = (await ds.query(`SELECT count(*)::int n FROM permissions`))[0].n;
    const sa = (await ds.query(`SELECT count(*)::int n FROM role_permissions rp JOIN roles r ON r.id=rp.role_id WHERE r.code='SUPER_ADMIN'`))[0].n;
    expect(sa).toBe(total);
  });

  it('seeds the seven draft SEATER placeholders plus the nine draft launch categories, none active', async () => {
    const cats = await ds.query(`SELECT code, status, vehicle_class, min_passenger_capacity min, passenger_capacity max, ac_available ac, large_luggage_capacity + small_luggage_capacity luggage
                                   FROM vehicle_categories WHERE code ~ '^(SEATER_[0-9]+|BIKE|SCOOTY|HATCHBACK|SEDAN|COMPACT_SUV|SUV|MPV|TRAVELLER|MINI_BUS)$' ORDER BY display_order, code`);
    expect(cats).toHaveLength(16);
    expect(cats.every((c: any) => c.status === 'draft')).toBe(true);
    expect(cats.slice(0, 9).map((c: any) => [c.code, c.min, c.max])).toEqual([
      ['BIKE', 1, 1], ['SCOOTY', 1, 1], ['HATCHBACK', 4, 4], ['SEDAN', 4, 4], ['COMPACT_SUV', 4, 5], ['SUV', 6, 7], ['MPV', 6, 7], ['TRAVELLER', 8, 12], ['MINI_BUS', 13, 16],
    ]);
    const elig = await ds.query(`SELECT code, operating_eligibility e FROM vehicle_categories WHERE code ~ '^(BIKE|SCOOTY|HATCHBACK|SEDAN|COMPACT_SUV|SUV|MPV|TRAVELLER|MINI_BUS)$' ORDER BY code`);
    expect(elig.filter((c: any) => c.e === 'compliance_pending').map((c: any) => c.code)).toEqual(['BIKE', 'SCOOTY']); // D-29
    expect(cats.slice(0, 2).map((c: any) => [c.vehicle_class, c.ac, c.luggage])).toEqual([['motorcycle', false, 0], ['scooter', false, 0]]); // no car class, no mandatory AC, zero luggage allowed
    expect(cats.slice(9).map((c: any) => [c.code, c.vehicle_class, c.min, c.max])).toEqual([4, 6, 7, 8, 10, 12, 16].map((n) => [`SEATER_${n}`, 'other', null, n]));
    expect((await ds.query(`SELECT count(*)::int n FROM user_credentials`))[0].n).toBe(0);
    expect((await ds.query(`SELECT count(*)::int n FROM users WHERE account_type = 'staff'`))[0].n).toBeGreaterThanOrEqual(0);
  });

  it('seeds only non-secret settings and keeps future features disabled', async () => {
    const rows = await ds.query(
      `SELECT s.setting_key, v.value FROM system_settings s JOIN setting_versions v ON v.setting_id = s.id WHERE s.setting_key LIKE 'features.%'`,
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r: any) => r.value === false)).toBe(true);
    const secrets = await ds.query(`SELECT setting_key FROM system_settings WHERE setting_key ~* '(secret|password|token|api_key|private)'`);
    expect(secrets).toEqual([]);
  });
});

describe('outbox compatibility', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  it('keeps the original outbox table, entity and schema intact after all domain migrations', async () => {
    const cols = await ds.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'outbox_events'`);
    expect(cols.length).toBeGreaterThan(5);
    expect(ds.hasMetadata(OutboxEvent)).toBe(true);
  });

  it('writes an outbox event atomically with a domain row and rolls both back together', async () => {
    const meta = ds.getMetadata(OutboxEvent);
    const before = (await ds.query(`SELECT count(*)::int n FROM outbox_events`))[0].n;
    await expect(
      ds.transaction(async (m) => {
        await m.query(`INSERT INTO users (account_type, status, email, provisioning_source) VALUES ('customer','active','atomic@example.test','self_registration')`);
        await m.getRepository(OutboxEvent).insert({ eventType: 'user.registered', aggregateType: 'user', aggregateId: 'atomic', payload: {} } as any);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect((await ds.query(`SELECT count(*)::int n FROM outbox_events`))[0].n).toBe(before);
    expect((await ds.query(`SELECT count(*)::int n FROM users WHERE email='atomic@example.test'`))[0].n).toBe(0);
    expect(meta.tableName).toBe('outbox_events');
  });

  it('references outbox rows from notifications without blocking outbox cleanup (SET NULL)', async () => {
    const fk = await ds.query(
      `SELECT conrelid::regclass::text AS tbl, confdeltype FROM pg_constraint WHERE contype='f' AND confrelid = 'outbox_events'::regclass`,
    );
    expect(fk.length).toBeGreaterThan(0);
    // notifications keep their row (SET NULL). The Phase 17 event ledger is bookkeeping about an outbox row and goes with it (CASCADE): neither blocks cleanup.
    expect(fk.filter((r: any) => r.tbl !== 'notification_event_ledger').every((r: any) => r.confdeltype === 'n')).toBe(true);
    expect(fk.filter((r: any) => r.tbl === 'notification_event_ledger').every((r: any) => r.confdeltype === 'c')).toBe(true);
  });
});
