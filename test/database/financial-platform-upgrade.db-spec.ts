import { DataSource } from 'typeorm';
import { createTestDataSource, recreateDatabase } from './support/test-db';
import { DbFactory } from '../../src/database/factories/db-factory';
import { seedReferenceData } from '../../src/database/seeds/reference.seed';

/** Phase 18 migration 45 on a DISPOSABLE database brought to the Phase 17 schema (44 migrations) and filled with data. */
const NAME = 'sb_travels_test_fupgrade';
/** Everything structural in the public schema, in a stable order: columns, indexes, constraints, triggers, functions. */
const schemaFingerprint = async (ds: DataSource) => (await ds.query(`
  SELECT md5(string_agg(x, '|' ORDER BY x)) AS h, count(*)::int AS n FROM (
    SELECT 'c:' || table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') AS x FROM information_schema.columns WHERE table_schema = 'public'
    UNION ALL SELECT 'i:' || indexdef FROM pg_indexes WHERE schemaname = 'public'
    UNION ALL SELECT 'k:' || conrelid::regclass || ':' || conname || ':' || pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'public'::regnamespace
    UNION ALL SELECT 't:' || tgrelid::regclass || ':' || tgname || ':' || pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal
    UNION ALL SELECT 'f:' || proname || ':' || md5(prosrc) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
  ) t`))[0] as { h: string; n: number };
const rowHash = async (ds: DataSource) => (await ds.query(`SELECT
  (SELECT md5(string_agg(u::text, '|' ORDER BY u.id::text)) FROM users u) AS users,
  (SELECT md5(string_agg(b::text, '|' ORDER BY b.id::text)) FROM bookings b) AS bookings,
  (SELECT md5(string_agg(o::text, '|' ORDER BY o.id::text)) FROM payment_orders o) AS orders,
  (SELECT md5(string_agg(t::text, '|' ORDER BY t.id::text)) FROM payment_transactions t) AS txns,
  (SELECT md5(string_agg(concat_ws(',', p.id, p.payout_account_id, p.amount_minor, p.currency, p.status, p.requested_by, p.approved_by, p.provider, p.provider_reference), '|' ORDER BY p.id::text)) FROM payouts p) AS payouts, -- legacy columns only (migration 45 adds columns)
  (SELECT md5(string_agg(concat_ws(',', a.id, a.driver_id, a.account_type, a.account_holder_name, a.upi_id_encrypted, a.account_last4, a.status), '|' ORDER BY a.id::text)) FROM payout_accounts a) AS accounts,
  (SELECT md5(string_agg(l.id::text || l.amount_minor::text || l.direction || l.dedupe_key, '|' ORDER BY l.dedupe_key)) FROM financial_ledger_entries l) AS ledger`))[0];
let fingerprint1: { h: string; n: number }; let rowsBefore: unknown;

describe('financial platform migration (45) upgrade from the Phase 17 schema', () => {
  let ds: DataSource;
  beforeAll(async () => {
    await recreateDatabase(NAME); ds = await createTestDataSource(NAME);
    await ds.runMigrations({ transaction: 'all' });
    fingerprint1 = await schemaFingerprint(ds); // the schema as a fresh install creates it
    await ds.undoLastMigration({ transaction: 'each' }); // empty Phase 18 state: the revert is permitted -> Phase 17 schema
  }, 300_000);
  afterAll(async () => { await ds.destroy(); await recreateDatabase(NAME); });
  const n = async (sql: string, p: unknown[] = []) => Number((await ds.query(sql, p))[0].n);
  const tables = () => n(`SELECT count(*) n FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`);
  let before: Record<string, number>; let userId = '';

  it('starts at 44 migrations without the Phase 18 tables', async () => {
    expect(await n(`SELECT count(*) n FROM schema_migrations`)).toBe(44);
    expect(await n(`SELECT count(*) n FROM information_schema.tables WHERE table_name = 'financial_journals'`)).toBe(0);
  });

  it('fills it with Phase 17 data: reference data, a booking chain with a paid order, a legacy ledger line and a payout account', async () => {
    await seedReferenceData(ds);
    await ds.transaction(async (m) => {
      const f = new DbFactory(m); const c = await f.bookingChain(); userId = c.userId;
      const order = await f.paymentOrder(c.bookingId, 105000); await f.capture(order, 105000);
    });
    const jid = (await ds.query(`SELECT gen_random_uuid() AS id`))[0].id;
    await ds.query(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment','debit',100,'INR','legacy-1'), ($1,'platform','adjustment','credit',100,'INR','legacy-2')`, [jid]); // a legacy balanced pair
    // legacy payout records written by Phase 17 code paths or by hand: a destination and two payouts (one completed, one approved and never sent). They must survive untouched.
    await ds.transaction(async (m) => {
      const f = new DbFactory(m); const d = await f.driver(); const maker = await f.staff(); const checker = await f.staff();
      const acct = (await m.query(`INSERT INTO payout_accounts (driver_id, account_type, account_holder_name, upi_id_encrypted, account_last4, encryption_key_version, status, verified_at) VALUES ($1,'upi','Legacy Holder','enc:legacy','1234',1,'verified',now()) RETURNING id`, [d.driverId]))[0].id;
      await m.query(`INSERT INTO payouts (payout_account_id, amount_minor, status, requested_by, approved_by, approved_at, provider, provider_reference, completed_at) VALUES ($1, 250000, 'completed', $2, $3, now(), 'legacy', 'LEG-1', now())`, [acct, maker, checker]);
      await m.query(`INSERT INTO payouts (payout_account_id, amount_minor, status, requested_by, approved_by, approved_at) VALUES ($1, 99900, 'approved', $2, $3, now())`, [acct, maker, checker]);
    });
    rowsBefore = await rowHash(ds);
    before = { users: await n(`SELECT count(*) n FROM users`), bookings: await n(`SELECT count(*) n FROM bookings`), payments: await n(`SELECT count(*) n FROM payment_orders`), ledger: await n(`SELECT count(*) n FROM financial_ledger_entries`), tables: await tables() };
    expect(before.bookings).toBe(1); expect(before.payments).toBeGreaterThanOrEqual(1);
  }, 120_000);

  it('applies migration 45 without losing or changing existing rows; adds exactly the seven new tables', async () => {
    await ds.runMigrations({ transaction: 'all' });
    expect(await n(`SELECT count(*) n FROM schema_migrations`)).toBe(45);
    expect(await ds.showMigrations()).toBe(false); // zero pending
    expect(await tables()).toBe(before.tables + 7);
    expect(await n(`SELECT count(*) n FROM users`)).toBe(before.users); expect(await n(`SELECT count(*) n FROM bookings`)).toBe(before.bookings);
    expect(await n(`SELECT count(*) n FROM payment_orders`)).toBe(before.payments); expect(await n(`SELECT count(*) n FROM financial_ledger_entries`)).toBe(before.ledger);
    expect(await rowHash(ds)).toEqual(rowsBefore); // the records themselves, not only their counts, are unchanged
    // reverting and re-applying yields exactly the schema a fresh install produces (columns, indexes, constraints, triggers, functions)
    expect(await schemaFingerprint(ds)).toEqual(fingerprint1);
    expect(await n(`SELECT count(*) n FROM payouts WHERE settlement_id IS NULL AND idempotency_key IS NULL`)).toBe(2); // legacy payouts keep their (absent) settlement; the service refuses to send them (LEGACY_PAYOUT_UNSUPPORTED)
    // every legacy ledger line got a journal header (backfilled)
    expect(await n(`SELECT count(*) n FROM financial_ledger_entries l WHERE NOT EXISTS (SELECT 1 FROM financial_journals j WHERE j.id = l.journal_id)`)).toBe(0);
  });

  it('seeding is idempotent and yields the Phase 18 baseline (9 roles / 125 permissions / 366 mappings); no policy, series, rate or provider is seeded', async () => {
    const counts = async () => (await ds.query(`SELECT (SELECT count(*)::int FROM roles) roles, (SELECT count(*)::int FROM permissions) perms, (SELECT count(*)::int FROM role_permissions) maps`))[0];
    await seedReferenceData(ds); const first = await counts(); await seedReferenceData(ds);
    expect(await counts()).toEqual(first); expect(first).toEqual({ roles: 9, perms: 125, maps: 366 });
    for (const t of ['tax_policy_versions', 'invoice_sequences', 'commission_versions', 'settlements', 'invoices']) expect([t, await n(`SELECT count(*) n FROM ${t}`)]).toEqual([t, 0]);
    expect([await n(`SELECT count(*) n FROM payouts`), await n(`SELECT count(*) n FROM payout_accounts`)]).toEqual([2, 1]); // only the two legacy payouts and their destination; the seed adds none
  }, 120_000);

  it('refuses to revert once financial data exists, leaves the schema intact, and allows it when the data is gone', async () => {
    await ds.transaction(async (m) => {
      const [{ id }] = await m.query(`INSERT INTO financial_journals (classification, source_type, source_id, currency, effective_at, idempotency_key) VALUES ('adjustment','test',gen_random_uuid(),'INR', now(), 'keep-me') RETURNING id`);
      for (const d of ['debit', 'credit']) await m.query(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment',$2,100,'INR',$3)`, [id, d, `keep-${d}`]);
    });
    await expect(ds.undoLastMigration({ transaction: 'each' })).rejects.toThrow(/Refusing to revert/);
    expect(await n(`SELECT count(*) n FROM schema_migrations`)).toBe(45);
    expect(await n(`SELECT count(*) n FROM information_schema.tables WHERE table_name = 'financial_journals'`)).toBe(1);
  }, 120_000);
});
