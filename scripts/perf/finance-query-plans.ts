/**
 * Phase 18 closure (C09): representative-volume EXPLAIN (ANALYZE, BUFFERS) of the critical finance queries on a DISPOSABLE database (sb_travels_test_perf, localhost only).
 * Synthetic rows are bulk-loaded with session_replication_role = replica (parents are not created: only row volume and key distribution matter for plans). Each tier is loaded into a freshly migrated database.
 * Usage: npx ts-node --transpile-only scripts/perf/finance-query-plans.ts [tier,tier,...]   (default 10000,100000,500000; output: docs/finance/phase-18-query-plans.md)
 */
import { writeFileSync } from 'node:fs';
import { DataSource } from 'typeorm';
import { createTestDataSource, recreateDatabase } from '../../test/database/support/test-db';

const NAME = 'sb_travels_test_perf';
const TIERS = (process.argv[2] ?? '10000,100000,500000').split(',').map(Number);
const u = (e: string) => `md5(${e})::uuid`;

async function load(ds: DataSource, from: number, to: number) {
  const qr = ds.createQueryRunner(); await qr.connect(); // one session: replica mode and no statement timeout apply to every statement below
  await qr.query(`SET statement_timeout = 0`);
  const r = `generate_series(${from + 1}, ${to}) i`;
  await qr.query(`SET session_replication_role = replica`);
  await qr.query(`INSERT INTO financial_journals (id, classification, source_type, source_id, effective_at, idempotency_key) SELECT ${u(`'j'||i`)}, 'earning_recognition', 'trip', ${u(`'trip'||i`)}, now() - (i || ' minutes')::interval, 'k'||i FROM ${r}`);
  await qr.query(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, dedupe_key, driver_id) SELECT ${u(`'j'||i`)}, 'driver', 'trip_earning', d, 90000, 'l'||d||'-'||i, ${u(`'drv'||(i % 5000)`)} FROM ${r}, (VALUES ('credit'),('debit')) v(d)`);
  await qr.query(`INSERT INTO driver_earnings (driver_id, trip_id, trip_completion_id, commission_version_id, bill_version, gross_fare_minor, commission_minor, net_earning_minor, status, earned_at, policy_snapshot, journal_id)
    SELECT ${u(`'drv'||(i % 5000)`)}, ${u(`'trip'||i`)}, ${u(`'tc'||i`)}, ${u(`'cv'`)}, 1, 100000, 10000, 90000,
      CASE WHEN i % 100 < 5 THEN 'pending' WHEN i % 100 < 20 THEN 'available' WHEN i % 100 < 22 THEN 'on_hold' WHEN i % 100 < 24 THEN 'reversed' ELSE 'settled' END,
      now() - (i || ' minutes')::interval, '{"v":1}'::jsonb, ${u(`'j'||i`)} FROM ${r}`);
  await qr.query(`INSERT INTO fleet_partner_earnings (fleet_partner_id, trip_id, commission_version_id, bill_version, gross_fare_minor, commission_minor, net_earning_minor, status, earned_at, policy_snapshot, journal_id)
    SELECT ${u(`'ptr'||(i % 500)`)}, ${u(`'ftrip'||i`)}, ${u(`'cv'`)}, 1, 100000, 10000, 90000, CASE WHEN i % 100 < 15 THEN 'available' ELSE 'settled' END, now() - (i || ' minutes')::interval, '{"v":1}'::jsonb, ${u(`'j'||i`)} FROM generate_series(${Math.floor(from / 4) + 1}, ${Math.floor(to / 4)}) i`);
  await qr.query(`INSERT INTO invoices (invoice_number, invoice_sequence_id, sequence_value, booking_id, customer_id, issuer_billing_profile_id, invoice_type, status, subtotal_minor, discount_minor, tax_minor, total_minor, issued_at, created_at)
    SELECT 'INV/'||i, ${u(`'seq'`)}, i, ${u(`'bk'||i`)}, ${u(`'cust'||(i % 20000)`)}, ${u(`'iss'`)}, 'invoice', CASE WHEN i % 50 = 0 THEN 'draft' ELSE 'issued' END, 100000, 0, 5000, 105000, now(), now() - (i || ' minutes')::interval FROM ${r}`);
  await qr.query(`INSERT INTO credit_notes (credit_note_number, invoice_sequence_id, sequence_value, invoice_id, reason, status, subtotal_minor, tax_minor, total_minor, issued_at) SELECT 'CN/'||sequence_value, ${u(`'seq'`)}, sequence_value, id, 'x', 'issued', 1000, 0, 1000, now() FROM invoices WHERE sequence_value > ${from} AND sequence_value % 10 = 0 AND status = 'issued'`);
  await qr.query(`INSERT INTO settlements (driver_id, status, total_minor, item_count, created_by, approved_by, approved_at) SELECT ${u(`'drv'||(i % 5000)`)}, CASE WHEN i % 10 = 0 THEN 'approved' ELSE 'paid' END, 90000, 1, ${u(`'staff'`)}, ${u(`'staff2'`)}, now() FROM generate_series(${Math.floor(from / 20) + 1}, ${Math.floor(to / 20)}) i`);
  await qr.query(`INSERT INTO settlement_items (settlement_id, driver_earning_id, amount_minor, status) SELECT s.id, e.id, 90000, 'active' FROM (SELECT id, row_number() OVER (ORDER BY created_at, id) rn FROM settlements) s JOIN (SELECT id, row_number() OVER (ORDER BY earned_at, id) rn FROM driver_earnings WHERE status = 'settled') e ON e.rn = s.rn WHERE NOT EXISTS (SELECT 1 FROM settlement_items x WHERE x.settlement_id = s.id)`);
  await qr.query(`INSERT INTO payouts (payout_account_id, amount_minor, status, requested_by, approved_by, approved_at, created_at, unknown_since)
    SELECT ${u(`'acct'||(i % 5000)`)}, 90000, CASE WHEN i % 1000 = 0 THEN 'processing_unknown' WHEN i % 500 = 1 THEN 'submitted' ELSE 'completed' END, ${u(`'staff'`)}, ${u(`'staff2'`)}, now(), now() - (i || ' minutes')::interval, CASE WHEN i % 1000 = 0 THEN now() END FROM generate_series(${Math.floor(from / 20) + 1}, ${Math.floor(to / 20)}) i`);
  await qr.query(`INSERT INTO payout_items (payout_id, driver_earning_id, amount_minor, status) SELECT p.id, e.id, 90000, 'included' FROM (SELECT id, row_number() OVER (ORDER BY created_at, id) rn FROM payouts) p JOIN (SELECT driver_earning_id AS id, row_number() OVER (ORDER BY created_at, id) rn FROM settlement_items) e ON e.rn = p.rn WHERE NOT EXISTS (SELECT 1 FROM payout_items x WHERE x.payout_id = p.id)`);
  await qr.query(`INSERT INTO financial_exceptions (exception_type, severity, status, summary, dedupe_key, created_at, resolved_by, resolved_at, resolution_note) SELECT 'post_settlement_refund', 'warning', CASE WHEN i % 10 = 0 THEN 'open' ELSE 'resolved' END, 'synthetic', 'ex'||i, now() - (i || ' minutes')::interval, CASE WHEN i % 10 = 0 THEN NULL ELSE ${u(`'staff'`)} END, CASE WHEN i % 10 = 0 THEN NULL ELSE now() END, CASE WHEN i % 10 = 0 THEN NULL ELSE 'synthetic' END FROM generate_series(${Math.floor(from / 50) + 1}, ${Math.floor(to / 50)}) i`);
  await qr.query(`SET session_replication_role = origin`); await qr.release();
}

const QUERIES: { id: string; area: string; sql: string; params?: unknown[]; tx?: boolean }[] = [
  { id: 'Q01', area: 'earnings: beneficiary balance (available / reserved / paid)', sql: `SELECT COALESCE(sum(e.net_earning_minor) FILTER (WHERE e.status = 'pending'),0), COALESCE(sum(e.net_earning_minor) FILTER (WHERE e.status = 'available' AND s.id IS NULL),0), COALESCE(sum(e.net_earning_minor) FILTER (WHERE e.status = 'available' AND s.id IS NOT NULL),0), COALESCE(sum(e.net_earning_minor) FILTER (WHERE e.status = 'settled'),0), COUNT(*) FROM driver_earnings e LEFT JOIN settlement_items s ON s.driver_earning_id = e.id AND s.status = 'active' WHERE e.driver_id = $1`, params: ['DRV'] },
  { id: 'Q02', area: 'settlement eligibility (generate): available, unreserved, FOR UPDATE SKIP LOCKED', tx: true, sql: `SELECT e.id, e.net_earning_minor FROM driver_earnings e WHERE e.driver_id = $1 AND e.status = 'available' AND e.currency = 'INR' AND e.net_earning_minor > 0 AND NOT EXISTS (SELECT 1 FROM settlement_items s WHERE s.driver_earning_id = e.id AND s.status = 'active') ORDER BY e.earned_at, e.id LIMIT 500 FOR UPDATE SKIP LOCKED`, params: ['DRV'] },
  { id: 'Q03', area: 'driver earnings history (page 1) and count', sql: `SELECT e.id, e.trip_id, e.net_earning_minor, e.status, e.earned_at FROM driver_earnings e WHERE e.driver_id = $1 ORDER BY e.earned_at DESC, e.id LIMIT 20 OFFSET 0`, params: ['DRV'] },
  { id: 'Q03c', area: 'driver earnings history count', sql: `SELECT count(*) FROM driver_earnings e WHERE e.driver_id = $1`, params: ['DRV'] },
  { id: 'Q04', area: 'fleet partner earnings history (page 1)', sql: `SELECT e.id, e.trip_id, e.net_earning_minor, e.status, e.earned_at FROM fleet_partner_earnings e WHERE e.fleet_partner_id = $1 ORDER BY e.earned_at DESC, e.id LIMIT 20 OFFSET 0`, params: ['PTR'] },
  { id: 'Q05', area: 'earnings statement (period, 500 lines)', sql: `SELECT id, trip_id, earned_at, status, net_earning_minor FROM driver_earnings WHERE driver_id = $1 AND earned_at >= now() - interval '30 days' AND earned_at < now() ORDER BY earned_at LIMIT 500`, params: ['DRV'] },
  { id: 'Q06', area: 'customer invoice list (page 1)', sql: `SELECT i.id, i.invoice_number, i.status, i.total_minor, i.issued_at FROM invoices i WHERE i.customer_id = $1 AND i.status = 'issued' ORDER BY i.created_at DESC, i.id LIMIT 20 OFFSET 0`, params: ['CUST'] },
  { id: 'Q06c', area: 'customer invoice list count', sql: `SELECT count(*) FROM invoices i WHERE i.customer_id = $1 AND i.status = 'issued'`, params: ['CUST'] },
  { id: 'Q07', area: 'staff invoice list by status (page 1)', sql: `SELECT i.id, i.invoice_number, i.status, i.total_minor FROM invoices i WHERE i.status = 'draft' ORDER BY i.created_at DESC, i.id LIMIT 20`, },
  { id: 'Q08', area: 'ledger: lines of one journal (reversal / read)', sql: `SELECT account_type, driver_id, entry_type, direction, amount_minor FROM financial_ledger_entries WHERE journal_id = $1 ORDER BY created_at, id`, params: ['JRN'] },
  { id: 'Q09', area: 'ledger: beneficiary payable (sum of lines)', sql: `SELECT COALESCE(sum(CASE direction WHEN 'credit' THEN amount_minor ELSE -amount_minor END),0) FROM financial_ledger_entries WHERE account_type = 'driver' AND driver_id = $1 AND currency = 'INR'`, params: ['DRV'] },
  { id: 'Q10', area: 'payout worker: pending selection', sql: `SELECT id FROM payouts WHERE status = 'submitted' ORDER BY created_at LIMIT 5` },
  { id: 'Q11', area: 'payout worker: unknown outcome selection', sql: `SELECT id FROM payouts WHERE status IN ('processing_unknown') ORDER BY unknown_since LIMIT 5` },
  { id: 'Q12', area: 'financial exceptions: open list (page 1)', sql: `SELECT id, exception_type, severity, status, summary, created_at FROM financial_exceptions WHERE status = 'open' ORDER BY created_at DESC LIMIT 20` },
  { id: 'R01', area: 'reconciliation: unbalanced journals', sql: `SELECT journal_id, currency, sum(CASE direction WHEN 'debit' THEN amount_minor ELSE -amount_minor END) FROM financial_ledger_entries GROUP BY journal_id, currency HAVING sum(CASE direction WHEN 'debit' THEN amount_minor ELSE -amount_minor END) <> 0 LIMIT 200` },
  { id: 'R02', area: 'reconciliation: journals without lines', sql: `SELECT j.id FROM financial_journals j WHERE NOT EXISTS (SELECT 1 FROM financial_ledger_entries e WHERE e.journal_id = j.id) LIMIT 200` },
  { id: 'R03', area: 'reconciliation: credit notes above invoice total', sql: `SELECT i.id, sum(c.total_minor) FROM invoices i JOIN credit_notes c ON c.invoice_id = i.id AND c.status = 'issued' GROUP BY i.id HAVING sum(c.total_minor) > i.total_minor LIMIT 200` },
  { id: 'R04', area: 'reconciliation: earning without policy snapshot', sql: `SELECT id, trip_id FROM driver_earnings WHERE status <> 'reversed' AND (commission_version_id IS NULL OR policy_snapshot = '{}'::jsonb) LIMIT 200` },
  { id: 'R05', area: 'reconciliation: earning without journal', sql: `SELECT id, trip_id FROM driver_earnings WHERE status <> 'reversed' AND journal_id IS NULL AND EXISTS (SELECT 1 FROM financial_journals LIMIT 1) LIMIT 200` },
  { id: 'R06', area: 'reconciliation: duplicate beneficiary (driver + partner for one trip)', sql: `SELECT d.trip_id, d.bill_version FROM driver_earnings d JOIN fleet_partner_earnings f ON f.trip_id = d.trip_id AND f.bill_version = d.bill_version WHERE d.status <> 'reversed' AND f.status <> 'reversed' LIMIT 200` },
  { id: 'R07', area: 'reconciliation: settlement total vs items', sql: `SELECT s.id, s.total_minor, COALESCE(sum(i.amount_minor),0) FROM settlements s LEFT JOIN settlement_items i ON i.settlement_id = s.id AND i.status = 'active' WHERE s.status IN ('approved','paid') GROUP BY s.id HAVING COALESCE(sum(i.amount_minor),0) <> s.total_minor LIMIT 200` },
  { id: 'R08', area: 'reconciliation: settled earning without a completed payout', sql: `SELECT e.id, e.trip_id FROM driver_earnings e WHERE e.status = 'settled' AND NOT EXISTS (SELECT 1 FROM payout_items i JOIN payouts p ON p.id = i.payout_id AND p.status = 'completed' WHERE i.driver_earning_id = e.id) LIMIT 200` },
  { id: 'R09', area: 'reconciliation: reservation held by a failed payout', sql: `SELECT DISTINCT p.id FROM payout_items i JOIN payouts p ON p.id = i.payout_id WHERE i.status = 'included' AND p.status IN ('failed','cancelled','rejected') LIMIT 200` },
  { id: 'R10', area: 'reconciliation: unknown payouts', sql: `SELECT id FROM payouts WHERE status IN ('processing_unknown','reconciliation_required') LIMIT 200` },
  { id: 'R11', area: 'reconciliation: provider success but payout not completed', sql: `SELECT p.id FROM payouts p JOIN payout_transactions t ON t.payout_id = p.id AND t.status = 'succeeded' WHERE p.status <> 'completed' LIMIT 200` },
];

async function main() {
  await recreateDatabase(NAME); let ds = await createTestDataSource(NAME);
  await ds.runMigrations({ transaction: 'all' }); const version = (await ds.query('SHOW server_version'))[0].server_version; await ds.destroy();
  const out: string[] = ['# Phase 18 — representative-volume query plans (C09)', '', `Generated by \`scripts/perf/finance-query-plans.ts\` on a disposable database (\`${NAME}\`), PostgreSQL ${version}. Synthetic rows; each tier is a fresh database; \`ANALYZE\` is run before measuring; every query is run twice and the second (warm cache) run is reported. Times are wall-clock execution times on a developer workstation: relative growth is the evidence, not absolute numbers.`, ''];
  const summary: string[] = []; const planDocs: string[] = []; let loaded = 0;
  for (const tier of TIERS) {
    await recreateDatabase(NAME); ds = await createTestDataSource(NAME); await ds.runMigrations({ transaction: 'all' });
    const t0 = Date.now(); await load(ds, 0, tier); loaded = tier;
    await ds.query(`ANALYZE`);
    const counts = (await ds.query(`SELECT (SELECT count(*) FROM driver_earnings)::int de, (SELECT count(*) FROM fleet_partner_earnings)::int pe, (SELECT count(*) FROM financial_journals)::int j, (SELECT count(*) FROM financial_ledger_entries)::int l, (SELECT count(*) FROM invoices)::int inv, (SELECT count(*) FROM credit_notes)::int cn, (SELECT count(*) FROM settlements)::int s, (SELECT count(*) FROM settlement_items)::int si, (SELECT count(*) FROM payouts)::int p, (SELECT count(*) FROM payout_items)::int pi, (SELECT count(*) FROM financial_exceptions)::int fx`))[0];
    const drv = (await ds.query(`SELECT driver_id FROM (SELECT driver_id, count(*) c FROM driver_earnings GROUP BY 1 ORDER BY c DESC LIMIT 1) x`))[0].driver_id;
    const ptr = (await ds.query(`SELECT fleet_partner_id FROM fleet_partner_earnings LIMIT 1`))[0].fleet_partner_id;
    const cust = (await ds.query(`SELECT customer_id FROM invoices GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`))[0].customer_id;
    const jrn = (await ds.query(`SELECT id FROM financial_journals LIMIT 1`))[0].id;
    out.push(`## Tier ${tier.toLocaleString('en')} earnings`, '', `Rows: ${Object.entries(counts).map(([k, v]) => `${k}=${(v as number).toLocaleString('en')}`).join(', ')} (loaded in ${Math.round((Date.now() - t0) / 1000)} s). Largest beneficiary has ${(await ds.query(`SELECT count(*)::int n FROM driver_earnings WHERE driver_id = $1`, [drv]))[0].n} earnings.`, '', '| Query | Area | Exec ms | Shared hit | Read | Top node |', '|---|---|---:|---:|---:|---|');
    for (const q of QUERIES) {
      const params = (q.params ?? []).map((p) => (p === 'DRV' ? drv : p === 'PTR' ? ptr : p === 'CUST' ? cust : p === 'JRN' ? jrn : p));
      const run = async () => {
        const qr = ds.createQueryRunner(); await qr.connect();
        try { if (q.tx) await qr.startTransaction(); const rows = await qr.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) ${q.sql}`, params); if (q.tx) await qr.rollbackTransaction(); return rows.map((r: any) => r['QUERY PLAN'] as string); } finally { await qr.release(); }
      };
      await run(); const plan = await run();
      const ms = Number(/Execution Time: ([\d.]+) ms/.exec(plan.join('\n'))![1]);
      const hit = /Buffers: shared hit=(\d+)/.exec(plan.join('\n'))?.[1] ?? '0'; const read = /Buffers: shared[^\n]*read=(\d+)/.exec(plan.join('\n'))?.[1] ?? '0';
      out.push(`| ${q.id} | ${q.area} | ${ms.toFixed(2)} | ${hit} | ${read} | ${plan[0].replace(/\s*\(cost.*$/, '').trim().replace(/\|/g, '/')} |`);
      summary.push(`${tier}\t${q.id}\t${ms.toFixed(2)}`); planDocs.push(`### Tier ${tier} — ${q.id} ${q.area}\n\n\`\`\`\n${plan.join('\n')}\n\`\`\`\n`);
    }
    out.push(''); await ds.destroy();
  }
  out.push('## Raw plans', '', ...planDocs);
  writeFileSync('docs/finance/phase-18-query-plans.md', out.join('\n'));
  console.log(summary.join('\n'));
  await recreateDatabase(NAME);
}
main().catch((e) => { console.error(e); process.exit(1); });
