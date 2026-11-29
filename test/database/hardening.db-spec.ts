import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { inTx, q } from './support/helpers';

describe('architecture hardening guards', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  it('has no SECURITY DEFINER functions and pins search_path on every fn_* function', async () => {
    const rows = await ds.query(
      `SELECT proname, prosecdef, proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND proname LIKE 'fn\_%'`,
    );
    expect(rows.length).toBe(25);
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

  it('requires ledger journals to balance per currency, not across currencies', () =>
    inTx(ds, async (m) => {
      const journal = (await q(m, `SELECT gen_random_uuid() AS id`))[0].id;
      const entry = (dir: string, cur: string, key: string) =>
        q(m, `INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment',$2,100,$3,$4)`, [journal, dir, cur, key]);
      await entry('debit', 'INR', `${journal}-1`);
      await entry('credit', 'USD', `${journal}-2`);
      await expect(q(m, `SET CONSTRAINTS ALL IMMEDIATE`)).rejects.toThrow(/unbalanced by/);
    }));

  it('accepts a journal balanced in each currency', () =>
    inTx(ds, async (m) => {
      const journal = (await q(m, `SELECT gen_random_uuid() AS id`))[0].id;
      const entry = (dir: string, cur: string, key: string) =>
        q(m, `INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment',$2,100,$3,$4)`, [journal, dir, cur, key]);
      for (const [i, cur] of ['INR', 'USD'].entries()) {
        await entry('debit', cur, `${journal}-d${i}`);
        await entry('credit', cur, `${journal}-c${i}`);
      }
      await expect(q(m, `SET CONSTRAINTS ALL IMMEDIATE`)).resolves.toBeDefined();
    }));

  it('counts only application triggers in the public schema as application triggers', async () => {
    const n = await ds.query(
      `SELECT count(*)::int n FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
        WHERE NOT t.tgisinternal AND ns.nspname = 'public'`,
    );
    expect(n[0].n).toBe(187);
  });
});
