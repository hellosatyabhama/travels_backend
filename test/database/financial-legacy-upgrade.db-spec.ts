import { DataSource } from 'typeorm';
import { createTestDataSource, recreateDatabase } from './support/test-db';
import { DbFactory } from '../../src/database/factories/db-factory';
import { seedReferenceData } from '../../src/database/seeds/reference.seed';

/**
 * Phase 18 closure (C04-C06): migration 45 applied to a DISPOSABLE Phase 17 schema that already holds legacy financial records written by plain SQL
 * (no Phase 18 code ever wrote them): invoices with items and tax components, issued and draft; credit notes with items; commission rule/version; driver and fleet-partner
 * earnings in several statuses; ledger lines. The records themselves are compared by value, and the new integrity controls are then exercised against them.
 */
const NAME = 'sb_travels_test_flegacy';
const ids: Record<string, string> = {};
const rejects = async (p: Promise<unknown>, re: RegExp) => { await expect(p).rejects.toThrow(re); };

describe('legacy financial records through migration 45 (populated upgrade)', () => {
  let ds: DataSource; let before: Record<string, string>;
  const one = async (sql: string, p: unknown[] = []) => (await ds.query(sql, p))[0];
  const fingerprint = async () => (await ds.query(`SELECT
    (SELECT md5(string_agg(concat_ws(',', id, invoice_number, invoice_sequence_id, sequence_value, booking_id, customer_id, issuer_billing_profile_id, invoice_type, status, final_bill_version, currency, subtotal_minor, discount_minor, tax_minor, total_minor, buyer_snapshot::text, issuer_snapshot::text, issued_at), '|' ORDER BY id::text)) FROM invoices) AS invoices,
    (SELECT md5(string_agg(concat_ws(',', id, invoice_id, line_number, description, hsn_sac_code, quantity, unit_amount_minor, taxable_amount_minor, tax_minor, total_minor), '|' ORDER BY id::text)) FROM invoice_items) AS items,
    (SELECT md5(string_agg(concat_ws(',', id, invoice_id, tax_type, rate_bps, taxable_minor, tax_minor), '|' ORDER BY id::text)) FROM invoice_tax_components) AS components,
    (SELECT md5(string_agg(concat_ws(',', id, credit_note_number, invoice_sequence_id, sequence_value, invoice_id, reason, status, currency, subtotal_minor, tax_minor, total_minor, issued_at), '|' ORDER BY id::text)) FROM credit_notes WHERE reason <> 'limit probe') AS credit_notes,
    (SELECT md5(string_agg(concat_ws(',', id, credit_note_id, line_number, description, taxable_amount_minor, tax_minor), '|' ORDER BY id::text)) FROM credit_note_items) AS cn_items,
    (SELECT md5(string_agg(concat_ws(',', id, driver_id, trip_id, trip_completion_id, commission_version_id, bill_version, currency, gross_fare_minor, commission_minor, adjustments_minor, net_earning_minor, cash_collected_minor, status, earned_at), '|' ORDER BY id::text)) FROM driver_earnings) AS driver_earnings,
    (SELECT md5(string_agg(concat_ws(',', id, fleet_partner_id, trip_id, driver_earning_id, bill_version, currency, gross_fare_minor, commission_minor, adjustments_minor, net_earning_minor, status), '|' ORDER BY id::text)) FROM fleet_partner_earnings) AS partner_earnings,
    (SELECT md5(string_agg(concat_ws(',', id, account_type, direction, amount_minor, currency, dedupe_key), '|' ORDER BY dedupe_key)) FROM financial_ledger_entries) AS ledger`))[0] as Record<string, string>;

  beforeAll(async () => {
    await recreateDatabase(NAME); ds = await createTestDataSource(NAME);
    await ds.runMigrations({ transaction: 'all' }); await ds.undoLastMigration({ transaction: 'each' }); // Phase 17 schema (44 migrations)
  }, 300_000);
  afterAll(async () => { await ds.destroy(); await recreateDatabase(NAME); });

  it('fills the Phase 17 schema with legacy invoices, items, tax components, credit notes, commission policy, earnings and ledger lines', async () => {
    await seedReferenceData(ds);
    await ds.transaction(async (m) => {
      const f = new DbFactory(m); const c = await f.bookingChain(); const staff = await f.staff(); const drv = await f.driver();
      Object.assign(ids, { booking: c.bookingId, customer: c.customerId, staff, driver: drv.driverId, driverUser: drv.userId });
      const q = async (sql: string, p: unknown[] = []) => (await m.query(sql, p))[0];
      ids.issuer = (await q(`INSERT INTO billing_profiles (profile_type, legal_name, address_line1, city, state_code) VALUES ('platform','Legacy Platform Pvt Ltd','1 Test Road','Testville','29') RETURNING id`)).id;
      ids.buyer = (await q(`INSERT INTO billing_profiles (profile_type, customer_id, legal_name, address_line1, city, state_code) VALUES ('customer',$1,'Legacy Buyer','2 Test Road','Testville','29') RETURNING id`, [c.customerId])).id;
      ids.seq = (await q(`INSERT INTO invoice_sequences (series_code, financial_year, prefix, next_value) VALUES ('LEG','2025-26','LEG/25-26/',4) RETURNING id`)).id;
      const inv = (num: number, status: string, subtotal: number, tax: number) => q(`INSERT INTO invoices (invoice_number, invoice_sequence_id, sequence_value, booking_id, customer_id, buyer_billing_profile_id, issuer_billing_profile_id, invoice_type, status, subtotal_minor, discount_minor, tax_minor, total_minor, buyer_snapshot, issuer_snapshot, issued_at) VALUES ($1,$2,$3,$4,$5,$6,$7,'invoice',$8,$9,0,$10,$11,'{"name":"Legacy Buyer"}','{"name":"Legacy Platform Pvt Ltd"}', CASE WHEN $8='issued' THEN now() END) RETURNING id`, [`LEG/25-26/${num}`, ids.seq, num, c.bookingId, c.customerId, ids.buyer, ids.issuer, status, subtotal, tax, subtotal + tax]);
      ids.invIssued = (await inv(1, 'issued', 100000, 5000)).id; ids.invDraft = (await inv(2, 'draft', 20000, 0)).id;
      ids.item = (await q(`INSERT INTO invoice_items (invoice_id, line_number, description, hsn_sac_code, quantity, unit_amount_minor, taxable_amount_minor, tax_minor, total_minor) VALUES ($1,1,'Legacy trip','996601',1,100000,100000,5000,105000) RETURNING id`, [ids.invIssued])).id;
      await q(`INSERT INTO invoice_items (invoice_id, line_number, description, quantity, unit_amount_minor, taxable_amount_minor, tax_minor, total_minor) VALUES ($1,1,'Legacy draft line',1,20000,20000,0,20000)`, [ids.invDraft]);
      await q(`INSERT INTO invoice_tax_components (invoice_id, invoice_item_id, tax_type, rate_bps, taxable_minor, tax_minor) VALUES ($1,$2,'cgst',250,100000,2500), ($1,$2,'sgst',250,100000,2500)`, [ids.invIssued, ids.item]);
      ids.cn = (await q(`INSERT INTO credit_notes (credit_note_number, invoice_sequence_id, sequence_value, invoice_id, reason, status, subtotal_minor, tax_minor, total_minor, issued_at) VALUES ('LEG/25-26/CN3',$1,3,$2,'legacy goodwill','issued',40000,2000,42000, now()) RETURNING id`, [ids.seq, ids.invIssued])).id;
      await q(`INSERT INTO credit_note_items (credit_note_id, invoice_item_id, line_number, description, taxable_amount_minor, tax_minor) VALUES ($1,$2,1,'Legacy credit',40000,2000)`, [ids.cn, ids.item]);
      // trips, completion records, commission policy and earnings
      ids.partner = (await q(`INSERT INTO fleet_partners (partner_type, legal_name, contact_name, contact_phone) VALUES ('business','Legacy Partner','Legacy Contact','+919000000001') RETURNING id`)).id;
      ids.trip = (await q(`INSERT INTO trips (booking_id, trip_status, scheduled_start_at, scheduled_end_at, arrived_at, started_at, pin_verified_at, ended_at) VALUES ($1,'completed', now() - interval '2 days', now() - interval '1 day', now() - interval '2 days', now() - interval '2 days', now() - interval '2 days', now() - interval '1 day') RETURNING id`, [c.bookingId])).id;
      ids.completion = (await q(`INSERT INTO trip_completion_records (trip_id, completed_by, final_distance_km, final_duration_minutes, bill_version, final_fare_minor, completion_idempotency_key) VALUES ($1,$2,50,60,1,100000,'legacy-completion') RETURNING id`, [ids.trip, drv.userId])).id;
      const rule = (await q(`INSERT INTO commission_rules (code, name, scope, status) VALUES ('LEGACY','Legacy default','default','active') RETURNING id`)).id;
      ids.version = (await q(`INSERT INTO commission_versions (commission_rule_id, version_number, status, commission_bps, effective_from, published_at, published_by) VALUES ($1,1,'published',1000,'2020-01-01',now(),$2) RETURNING id`, [rule, staff])).id;
      const de = (bill: number, status: string) => q(`INSERT INTO driver_earnings (driver_id, trip_id, trip_completion_id, commission_version_id, bill_version, gross_fare_minor, commission_minor, net_earning_minor, status) VALUES ($1,$2,$3,$4,$5,100000,10000,90000,$6) RETURNING id`, [drv.driverId, ids.trip, ids.completion, ids.version, bill, status]);
      ids.deAvailable = (await de(1, 'available')).id; ids.deSettled = (await de(2, 'settled')).id; ids.dePending = (await de(3, 'pending')).id;
      ids.pe = (await q(`INSERT INTO fleet_partner_earnings (fleet_partner_id, trip_id, driver_earning_id, commission_version_id, bill_version, gross_fare_minor, commission_minor, net_earning_minor, status) VALUES ($1,$2,$3,$4,1,100000,10000,90000,'available') RETURNING id`, [ids.partner, ids.trip, ids.deAvailable, ids.version])).id;
      const jid = (await q(`SELECT gen_random_uuid() AS id`)).id; ids.legacyJournal = jid;
      await q(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment','debit',500,'INR','legacy-a'), ($1,'platform','adjustment','credit',500,'INR','legacy-b')`, [jid]);
    });
    before = await fingerprint();
    expect(Object.values(before).every(Boolean)).toBe(true); // every legacy table really holds rows
    expect(Number((await one(`SELECT count(*) n FROM driver_earnings`)).n)).toBe(3);
  }, 180_000);

  it('migration 45 applies; every legacy value is identical afterwards; every legacy ledger line has a journal; zero pending migrations', async () => {
    await ds.runMigrations({ transaction: 'all' });
    expect(await ds.showMigrations()).toBe(false);
    expect(Number((await one(`SELECT count(*) n FROM schema_migrations`)).n)).toBe(45);
    expect(await fingerprint()).toEqual(before);
    expect(Number((await one(`SELECT count(*) n FROM financial_ledger_entries l WHERE NOT EXISTS (SELECT 1 FROM financial_journals j WHERE j.id = l.journal_id)`)).n)).toBe(0);
    const j = await one(`SELECT count(*)::int AS n, sum(CASE WHEN direction='debit' THEN amount_minor ELSE -amount_minor END)::int AS bal FROM financial_ledger_entries WHERE dedupe_key LIKE 'legacy-%'`);
    expect([j.n, j.bal]).toEqual([2, 0]);
  }, 180_000);

  it('legacy invoices and credit notes cannot bypass the new document controls', async () => {
    // lines cannot be added to an issued invoice or credit note
    await rejects(ds.query(`INSERT INTO invoice_items (invoice_id, line_number, description, quantity, unit_amount_minor, taxable_amount_minor, tax_minor, total_minor) VALUES ($1,2,'sneaky',1,1,1,0,1)`, [ids.invIssued]), /draft document/);
    await rejects(ds.query(`INSERT INTO credit_note_items (credit_note_id, line_number, description, taxable_amount_minor, tax_minor) VALUES ($1,2,'sneaky',1,0)`, [ids.cn]), /draft document/);
    // an issued invoice cannot change its status or be cancelled; items are append-only
    await rejects(ds.query(`UPDATE invoices SET status = 'cancelled' WHERE id = $1`, [ids.invIssued]), /not permitted|immutable/);
    await rejects(ds.query(`UPDATE invoice_items SET total_minor = total_minor WHERE invoice_id = $1`, [ids.invIssued]), /.+/);
    await rejects(ds.query(`DELETE FROM invoice_items WHERE invoice_id = $1`, [ids.invIssued]), /.+/);
    // cumulative credit-note limit counts the legacy credit note (invoice total 105000, legacy credit 42000): 70000 more is refused, 63000 exactly is accepted
    const cn = (n: number, total: number, cur = 'INR') => ds.query(`INSERT INTO credit_notes (credit_note_number, invoice_sequence_id, sequence_value, invoice_id, reason, status, currency, subtotal_minor, tax_minor, total_minor, issued_at) VALUES ($1,$2,$3,$4,'limit probe','issued',$5,$6,0,$6, now())`, [`LEG/25-26/CN${n}`, ids.seq, n, ids.invIssued, cur, total]);
    await rejects(cn(10, 70000), /would exceed the invoice total/);
    await rejects(cn(11, 1000, 'USD'), /same currency/);
    await cn(12, 63000);
    await rejects(cn(13, 1), /would exceed the invoice total/);
    // a credit note against a legacy DRAFT invoice is refused (needs an issued invoice)
    await rejects(ds.query(`INSERT INTO credit_notes (credit_note_number, invoice_sequence_id, sequence_value, invoice_id, reason, status, subtotal_minor, tax_minor, total_minor, issued_at) VALUES ('LEG/25-26/CN14',$1,14,$2,'x','issued',1,0,1, now())`, [ids.seq, ids.invDraft]), /issued invoice/);
  }, 120_000);

  it('legacy earnings cannot bypass the new earning, settlement and ledger controls', async () => {
    await rejects(ds.query(`UPDATE driver_earnings SET net_earning_minor = 1, gross_fare_minor = 10001 WHERE id = $1`, [ids.deAvailable]), /immutable/);
    await rejects(ds.query(`UPDATE driver_earnings SET status = 'settled' WHERE id = $1`, [ids.dePending]), /transition pending -> settled/);
    await rejects(ds.query(`UPDATE driver_earnings SET status = 'available' WHERE id = $1`, [ids.deSettled]), /transition settled -> available/);
    // only an available earning of the settlement's beneficiary, in full, can be settled
    const s = (await ds.query(`INSERT INTO settlements (driver_id, currency, status, total_minor, item_count, created_by) VALUES ($1,'INR','draft',90000,1,$2) RETURNING id`, [ids.driver, ids.staff]))[0].id;
    await rejects(ds.query(`INSERT INTO settlement_items (settlement_id, driver_earning_id, amount_minor) VALUES ($1,$2,90000)`, [s, ids.deSettled]), /only an available earning/);
    await rejects(ds.query(`INSERT INTO settlement_items (settlement_id, driver_earning_id, amount_minor) VALUES ($1,$2,90000)`, [s, ids.dePending]), /only an available earning/);
    await rejects(ds.query(`INSERT INTO settlement_items (settlement_id, driver_earning_id, amount_minor) VALUES ($1,$2,1)`, [s, ids.deAvailable]), /only an available earning/); // partial amount
    await ds.query(`INSERT INTO settlement_items (settlement_id, driver_earning_id, amount_minor) VALUES ($1,$2,90000)`, [s, ids.deAvailable]); // the legitimate path works
    await rejects(ds.query(`INSERT INTO settlement_items (settlement_id, driver_earning_id, amount_minor) SELECT $1, $2, 90000`, [s, ids.deAvailable]), /duplicate key|only an available/); // and cannot be settled twice
    // a posted (backfilled) legacy journal accepts no extra line from a later transaction and cannot be edited or deleted
    const hdr = (await ds.query(`SELECT journal_id FROM financial_ledger_entries WHERE dedupe_key = 'legacy-a'`))[0].journal_id;
    await rejects(ds.query(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment','debit',1,'INR','late-line')`, [hdr]), /.+/);
    await rejects(ds.query(`UPDATE financial_ledger_entries SET amount_minor = 1 WHERE dedupe_key = 'legacy-a'`), /.+/);
    await rejects(ds.query(`DELETE FROM financial_ledger_entries WHERE dedupe_key = 'legacy-a'`), /.+/);
    expect(await fingerprint()).toEqual({ ...before }); // none of the refused statements changed a legacy value
  }, 120_000);

  it('rolling migration 45 back is refused while legacy-derived financial records exist, and the legacy values stay intact', async () => {
    await expect(ds.undoLastMigration({ transaction: 'each' })).rejects.toThrow(/.+/);
    expect(await fingerprint()).toEqual(before);
  }, 120_000);
});
