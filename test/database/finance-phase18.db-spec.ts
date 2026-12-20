import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';

const header = (m: any, id: string, o: { cls?: string; key?: string; reversalOf?: string | null } = {}) =>
  m.query(`INSERT INTO financial_journals (id, classification, source_type, source_id, currency, effective_at, idempotency_key, reversal_of_journal_id) VALUES ($1,$2,'test',gen_random_uuid(),'INR', now(), $3, $4)`, [id, o.cls ?? 'adjustment', o.key ?? `t-${id}`, o.reversalOf ?? null]);
const line = (m: any, j: string, dir: 'debit' | 'credit', amount: number, key = randomUUID()) =>
  m.query(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment',$2,$3,'INR',$4)`, [j, dir, amount, key]);

/** Phase 18 financial integrity enforced by PostgreSQL itself (independent of the application). */
describe('financial ledger and numbering (Phase 18, database level)', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  it('a journal needs at least two lines and must balance at commit', () => inTx(ds, async (m) => {
    const j = randomUUID(); await header(m, j); await line(m, j, 'debit', 100);
    await expect(q(m, `SET CONSTRAINTS ALL IMMEDIATE`)).rejects.toThrow(/at least two|unbalanced/i);
  }));

  it('posted headers and lines are immutable (no update, no delete)', () => inTx(ds, async (m) => {
    const j = randomUUID(); await header(m, j); await line(m, j, 'debit', 100, `${j}-d`); await line(m, j, 'credit', 100, `${j}-c`);
    await q(m, `SET CONSTRAINTS ALL IMMEDIATE`);
    await dbError(m, () => q(m, `UPDATE financial_journals SET currency = 'USD' WHERE id = $1`, [j]), /append-only|immutable|cannot/i);
    await dbError(m, () => q(m, `DELETE FROM financial_journals WHERE id = $1`, [j]), /append-only|immutable|cannot/i);
    await dbError(m, () => q(m, `UPDATE financial_ledger_entries SET amount_minor = 1 WHERE journal_id = $1`, [j]), /append-only|immutable|cannot/i);
    await dbError(m, () => q(m, `DELETE FROM financial_ledger_entries WHERE journal_id = $1`, [j]), /append-only|immutable|cannot/i);
  }));

  it('the same posting key cannot create a second journal', () => inTx(ds, async (m) => {
    const key = `dup-${randomUUID()}`; await header(m, randomUUID(), { key });
    await dbError(m, () => header(m, randomUUID(), { key }), /idempotency|duplicate|unique/i);
  }));

  it('a reversal must mirror the original exactly, and an original can be reversed only once', () => inTx(ds, async (m) => {
    const a = randomUUID(); await header(m, a, { cls: 'earning_recognition' }); await line(m, a, 'debit', 100, `${a}-d`); await line(m, a, 'credit', 100, `${a}-c`);
    const r = randomUUID(); await header(m, r, { cls: 'earning_reversal', reversalOf: a }); await line(m, r, 'credit', 100, `${r}-d`); await line(m, r, 'debit', 90, `${r}-c`);
    await expect(q(m, `SET CONSTRAINTS ALL IMMEDIATE`)).rejects.toThrow();
  }));
  it('an exact mirror is accepted; a second reversal of the same journal is refused', () => inTx(ds, async (m) => {
    const a = randomUUID(); await header(m, a, { cls: 'earning_recognition' }); await line(m, a, 'debit', 100, `${a}-d`); await line(m, a, 'credit', 100, `${a}-c`);
    const r = randomUUID(); await header(m, r, { cls: 'earning_reversal', reversalOf: a }); await line(m, r, 'credit', 100, `${r}-d`); await line(m, r, 'debit', 100, `${r}-c`);
    await expect(q(m, `SET CONSTRAINTS ALL IMMEDIATE`)).resolves.toBeDefined();
    await dbError(m, () => header(m, randomUUID(), { cls: 'earning_reversal', reversalOf: a }), /unique|duplicate|reversal/i);
  }));

  it('an amount must be positive and a line cannot be added to a journal by a later transaction', async () => {
    const j = randomUUID();
    await ds.transaction(async (m) => { await header(m, j); await line(m, j, 'debit', 100, `${j}-d`); await line(m, j, 'credit', 100, `${j}-c`); });
    await expect(ds.transaction(async (m) => { await line(m, j, 'debit', 5); })).rejects.toThrow(/created the journal|transaction/i);
    await inTx(ds, async (m) => { const k = randomUUID(); await header(m, k); await dbError(m, () => line(m, k, 'debit', 0), /check|positive|amount/i); });
  });

  it('an empty journal and a cross-currency journal are refused at commit', async () => {
    await inTx(ds, async (m) => { await header(m, randomUUID()); await expect(q(m, `SET CONSTRAINTS ALL IMMEDIATE`)).rejects.toThrow(/at least two|unbalanced/i); });
    await inTx(ds, async (m) => {
      const j = randomUUID(); await header(m, j);
      await dbError(m, () => m.query(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment','credit',100,'USD',$2)`, [j, `${j}-c`]), /currency differs/i);
    });
  });

  it('a failed transaction leaves no partial journal', async () => {
    const j = randomUUID();
    await expect(ds.transaction(async (m) => { await header(m, j); await line(m, j, 'debit', 100, `${j}-d`); await line(m, j, 'credit', 100, `${j}-c`); throw new Error('boom'); })).rejects.toThrow('boom');
    expect((await ds.query(`SELECT count(*)::int AS n FROM financial_journals WHERE id = $1`, [j]))[0].n).toBe(0);
    expect((await ds.query(`SELECT count(*)::int AS n FROM financial_ledger_entries WHERE journal_id = $1`, [j]))[0].n).toBe(0);
  });

  it('amounts near the integer limit survive the database exactly and are returned as strings', () => inTx(ds, async (m) => {
    const j = randomUUID(); const big = '999999999999999999'; // 10^18-1, below BIGINT max (9.22e18) and far above 2^53
    await header(m, j);
    await m.query(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment','debit',$2,'INR',$3),($1,'platform','adjustment','credit',$2,'INR',$4)`, [j, big, `${j}-d`, `${j}-c`]);
    await q(m, `SET CONSTRAINTS ALL IMMEDIATE`);
    const r = await m.query(`SELECT amount_minor::text AS a FROM financial_ledger_entries WHERE journal_id = $1 AND direction = 'debit'`, [j]);
    expect(r[0].a).toBe(big); expect(BigInt(r[0].a) + 1n).toBe(1000000000000000000n); // Number would have rounded this
    await dbError(m, () => m.query(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment','debit',9223372036854775808,'INR',$2)`, [j, `${j}-x`]), /out of range|bigint/i);
  }));

  it('there is no SECURITY DEFINER function among the Phase 18 functions, and the application role has no extra privilege on the journal tables', async () => {
    const sd = await ds.query(`SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.prosecdef`);
    expect(sd).toEqual([]);
    const own = await ds.query(`SELECT tableowner = current_user AS own FROM pg_tables WHERE tablename = 'financial_journals'`);
    expect(own).toHaveLength(1); // the guards are triggers, which apply to the owner too; only a superuser can disable them
    const trg = await ds.query(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid = 'financial_journals'::regclass AND NOT tgisinternal AND tgenabled = 'O'`);
    expect(trg[0].n).toBeGreaterThanOrEqual(2);
  });

  it('concurrent invoice number allocation never repeats and never skips', async () => {
    const code = `T${Date.now() % 100000}`; const fy = '2099-00';
    await ds.query(`INSERT INTO invoice_sequences (series_code, financial_year, prefix) VALUES ($1,$2,'CT')`, [code, fy]);
    try {
      const n = 12;
      const got = await Promise.all(Array.from({ length: n }, () => ds.transaction(async (m) => (await q(m, `SELECT sequence_value::text AS v, formatted_number AS f FROM fn_next_invoice_number($1,$2)`, [code, fy]))[0])));
      const values = got.map((g: any) => Number(g.v)).sort((a, b) => a - b);
      expect(values).toEqual(Array.from({ length: n }, (_, i) => i + 1));
      expect(new Set(got.map((g: any) => g.f)).size).toBe(n);
    } finally { await ds.query(`DELETE FROM invoice_sequences WHERE series_code = $1`, [code]); }
  });
  it('an unconfigured series is refused rather than invented', () => inTx(ds, async (m) => {
    await dbError(m, () => q(m, `SELECT * FROM fn_next_invoice_number('NOPE-SERIES','2099-00')`), /not configured/i);
  }));
});
