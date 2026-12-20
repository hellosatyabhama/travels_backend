import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { inTx, q } from './support/helpers';

const header = (m: any, id: string, cur = 'INR') => m.query(`INSERT INTO financial_journals (id, classification, source_type, source_id, currency, effective_at, idempotency_key) VALUES ($1,'adjustment','test',$1,$2,now(),$3)`, [id, cur, `t-${id}`]);

describe('architecture hardening guards', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  it('has no SECURITY DEFINER functions and pins search_path on every fn_* function', async () => {
    const rows = await ds.query(
      `SELECT proname, prosecdef, proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND proname LIKE 'fn\_%'`,
    );
    expect(rows.length).toBe(75); // Phase 17 adds 1 (fn_check_notification_transition: managed notification content immutability and status transitions); Phase 16 adds 9 (the two lifecycle triggers fn_end_tracking_on_trip_change and fn_end_tracking_on_assignment_change, and tracking session guard and transition guard, end-sessions, driver-location event guard, latest-location ordered upsert, partition ensure and default-partition count); Phase 15 adds 3 (trip transition guard, trip-assignment booking guard, assignment transition guard); Phase 14 adds 5 (payment-order, payment-transaction, refund and refund-transaction transition guards, exception guard); Phase 13 adds 3 (booking commercial guard, booking terminal guard, promotion limit guard); Phase 12 adds 2 (service-area overlap guard, quote offerability guard); Phase 11.18 adds 4 (licence compatibility, pair blockers, standing guard, default-vehicle sync; the booking guard is replaced in place); Phase 11.14 adds the 3 shared driver evaluation functions; Phase 11.11 adds the 4 shared vehicle evaluation functions; 25 + fn_stored_files_guard + fn_document_file_guard (11.2) + fn_vehicle_photo_guard + fn_vehicle_photo_sync_primary (11.9)
    expect(rows.filter((r: any) => r.prosecdef)).toEqual([]);
    const unpinned = rows.filter((r: any) => !(r.proconfig ?? []).some((c: string) => c.startsWith('search_path=')));
    expect(unpinned.map((r: any) => r.proname)).toEqual([]);
  });

  it('has no duplicate or prefix-redundant btree indexes', async () => {
    const rows = await ds.query(`
      WITH idx AS (
        SELECT i.indrelid::regclass::text tbl, c.relname, i.indisunique u, i.indisprimary p, i.indnatts n,
               string_to_array(i.indkey::text, ' ')::int[] k, COALESCE(pg_get_expr(i.indpred, i.indrelid), '') pred,
               i.indexprs IS NOT NULL ex, a.amname
          FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_am a ON a.oid = c.relam
          JOIN pg_namespace ns ON ns.oid = c.relnamespace
         WHERE ns.nspname = 'public' AND i.indrelid::regclass::text NOT LIKE 'driver_locations_%' AND i.indrelid::regclass::text <> 'spatial_ref_sys')
      SELECT a.tbl, a.relname, b.relname AS covered_by FROM idx a JOIN idx b ON a.tbl = b.tbl AND a.relname <> b.relname
       WHERE a.amname = 'btree' AND b.amname = 'btree' AND NOT a.u AND NOT a.p AND NOT a.ex AND NOT b.ex
         AND a.pred = b.pred AND a.n <= b.n AND a.k[1:a.n] = b.k[1:a.n]
         AND (a.n < b.n OR b.u OR b.p OR a.relname > b.relname)`);
    expect(rows).toEqual([]);
  });

  it('has no table carrying both a >= 0 and a > 0 check on the same money column', async () => {
    const rows = await ds.query(
      `SELECT conrelid::regclass::text AS tbl FROM pg_constraint WHERE contype = 'c' AND connamespace = 'public'::regnamespace
          AND conname ~ '_minor_(fmt|pos)$' GROUP BY conrelid, regexp_replace(conname, '_(fmt|pos)$', '') HAVING count(*) > 1`,
    );
    expect(rows).toEqual([]);
  });

  it('rejects an unbalanced journal at commit and a line whose currency differs from its journal header', () =>
    inTx(ds, async (m) => {
      const journal = (await q(m, `SELECT gen_random_uuid() AS id`))[0].id;
      await header(m, journal);
      const entry = (dir: string, cur: string, amount: number, key: string) =>
        q(m, `INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment',$2,$3,$4,$5)`, [journal, dir, amount, cur, key]);
      await entry('debit', 'INR', 100, `${journal}-1`);
      await entry('credit', 'INR', 90, `${journal}-2`);
      await expect(q(m, `SET CONSTRAINTS ALL IMMEDIATE`)).rejects.toThrow(/unbalanced by/);
    }));

  it('refuses a line in another currency than its journal (a journal is single-currency)', () =>
    inTx(ds, async (m) => {
      const journal = (await q(m, `SELECT gen_random_uuid() AS id`))[0].id;
      await header(m, journal);
      await expect(q(m, `INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment','debit',100,'USD',$2)`, [journal, `${journal}-1`])).rejects.toThrow(/currency differs/);
    }));

  it('accepts a balanced journal of two lines', () =>
    inTx(ds, async (m) => {
      const journal = (await q(m, `SELECT gen_random_uuid() AS id`))[0].id;
      await header(m, journal);
      const entry = (dir: string, key: string) =>
        q(m, `INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment',$2,100,'INR',$3)`, [journal, dir, key]);
      await entry('debit', `${journal}-d`);
      await entry('credit', `${journal}-c`);
      await expect(q(m, `SET CONSTRAINTS ALL IMMEDIATE`)).resolves.toBeDefined();
    }));

  it('counts only application triggers in the public schema as application triggers', async () => {
    const n = await ds.query(
      `SELECT count(*)::int n FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
        WHERE NOT t.tgisinternal AND t.tgparentid = 0 AND ns.nspname = 'public'`,
    );
    expect(n[0].n).toBe(229 + 22); // Phase 17 adds 3 (notifications transition guard, notification_event_ledger updated_at, notification_orchestrator_state updated_at); Phase 16 adds 5 (trips and booking_assignments lifecycle triggers end tracking sessions, plus tracking session guard and transition, driver-location event guard; clones on partitions are excluded so the count does not depend on how many monthly partitions exist); Phase 15 adds 3 (trip transition, trip-assignment booking, assignment transition); Phase 14 adds 12 (transition + immutability guards on payment orders, transactions, refunds and refund transactions; exception guard, immutability, no-delete, updated_at); Phase 13 adds 3 triggers (bookings commercial, bookings terminal, promotion redemption limits); Phase 12 adds 5 (3 code-immutability, service-area overlap, quote offerability); 11.18: licence rules updated_at + standing guard + default-vehicle sync; 187 + 4 (11.2) + vehicle_photos updated_at, guard, sync + vehicle_document_policies updated_at (11.9)
  });
});
