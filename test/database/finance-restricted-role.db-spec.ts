import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { createTestDataSource, recreateDatabase } from './support/test-db';
import { DataSource } from 'typeorm';

/**
 * Phase 18 closure (C08): the financial integrity controls against a RESTRICTED application role, in an isolated disposable database. The role is created here, owns nothing and
 * has only the privileges an application runtime needs (DML on tables, sequences, EXECUTE on functions). Nothing outside this disposable database is touched except the
 * throw-away role, which is dropped afterwards. A superuser or table owner can disable triggers; production must therefore run the application as a non-owner role like this one.
 */
const NAME = 'sb_travels_test_role'; const ROLE = 'sb_test_fin_restricted'; const PASSWORD = `pw_${randomUUID()}`;

describe('financial controls against a restricted application role (C08)', () => {
  let owner: DataSource; let app: Client;
  const denied = async (sql: string, re: RegExp, p: unknown[] = []) => { await app.query(sql, p).then(() => { throw new Error(`NOT REFUSED: ${sql.slice(0, 90)}`); }, (e: Error) => { if (/^NOT REFUSED/.test(e.message)) throw e; expect(e.message).toMatch(re); }); };
  const header = (id: string, o: { cls?: string; key?: string; reversalOf?: string | null } = {}) =>
    app.query(`INSERT INTO financial_journals (id, classification, source_type, source_id, currency, effective_at, idempotency_key, reversal_of_journal_id) VALUES ($1,$2,'test',gen_random_uuid(),'INR', now(), $3, $4)`, [id, o.cls ?? 'adjustment', o.key ?? randomUUID(), o.reversalOf ?? null]);
  const line = (j: string, dir: 'debit' | 'credit', amount: number) =>
    app.query(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment',$2,$3,'INR',$4)`, [j, dir, amount, randomUUID()]);
  const post = async (cls = 'adjustment', amount = 100, reversalOf: string | null = null, dirs: ['debit' | 'credit', 'debit' | 'credit'] = ['debit', 'credit']) => {
    const j = randomUUID(); await app.query('BEGIN'); await header(j, { cls, reversalOf }); await line(j, dirs[0], amount); await line(j, dirs[1], amount); await app.query('COMMIT'); return j;
  };

  beforeAll(async () => {
    await recreateDatabase(NAME); owner = await createTestDataSource(NAME);
    await owner.runMigrations({ transaction: 'all' });
    await owner.query(`DROP ROLE IF EXISTS ${ROLE}`);
    await owner.query(`CREATE ROLE ${ROLE} LOGIN PASSWORD '${PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
    await owner.query(`REVOKE ALL ON SCHEMA public FROM PUBLIC`);
    await owner.query(`GRANT CONNECT ON DATABASE "${NAME}" TO ${ROLE}`);
    await owner.query(`GRANT USAGE ON SCHEMA public TO ${ROLE}`);
    await owner.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${ROLE}`);
    await owner.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${ROLE}`);
    await owner.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${ROLE}`);
    app = new Client({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT ?? 5433), user: ROLE, password: PASSWORD, database: NAME }); await app.connect();
  }, 300_000);
  afterAll(async () => {
    await app?.end();
    await owner.query(`DROP OWNED BY ${ROLE}`).catch(() => undefined); await owner.query(`DROP ROLE IF EXISTS ${ROLE}`).catch(() => undefined);
    await owner.destroy(); await recreateDatabase(NAME);
  });

  it('the role is a plain application role: not superuser, owns no table, cannot bypass row security', async () => {
    const r = (await app.query(`SELECT rolsuper, rolcreaterole, rolcreatedb, rolbypassrls FROM pg_roles WHERE rolname = current_user`)).rows[0];
    expect(r).toEqual({ rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolbypassrls: false });
    expect((await app.query(`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user`)).rows[0].n).toBe(0);
  });

  it('legitimate financial operations work: balanced posting, mirror reversal, exception, reads', async () => {
    const a = await post('earning_recognition', 250);
    const r = await post('earning_reversal', 250, a, ['credit', 'debit']); // exact mirror
    expect((await app.query(`SELECT count(*)::int AS n FROM financial_ledger_entries WHERE journal_id = ANY($1)`, [[a, r]])).rows[0].n).toBe(4);
    expect((await app.query(`SELECT sum(CASE WHEN direction='debit' THEN amount_minor ELSE -amount_minor END)::int AS bal FROM financial_ledger_entries WHERE journal_id = ANY($1)`, [[a, r]])).rows[0].bal).toBe(0);
    await app.query(`INSERT INTO financial_exceptions (exception_type, severity, status, summary, dedupe_key) VALUES ('missing_invoice_sequence','blocking','open','probe',$1)`, [`probe-${randomUUID()}`]);
  });

  it('prohibited ledger changes are refused for the restricted role: unbalanced, empty, duplicate, non-mirror, edits, deletes', async () => {
    await app.query('BEGIN'); const j = randomUUID(); await header(j); await line(j, 'debit', 100);
    await expect(app.query(`SET CONSTRAINTS ALL IMMEDIATE`)).rejects.toThrow(/at least two|unbalanced/i); await app.query('ROLLBACK');
    await app.query('BEGIN'); await header(randomUUID()); await expect(app.query(`SET CONSTRAINTS ALL IMMEDIATE`)).rejects.toThrow(/at least two|unbalanced|empty/i); await app.query('ROLLBACK');
    const key = `dup-${randomUUID()}`; { const k = randomUUID(); await app.query('BEGIN'); await header(k, { key }); await line(k, 'debit', 5); await line(k, 'credit', 5); await app.query('COMMIT'); }
    await denied(`INSERT INTO financial_journals (classification, source_type, source_id, currency, effective_at, idempotency_key) VALUES ('adjustment','test',gen_random_uuid(),'INR', now(), $1)`, /duplicate|unique|idempotency/i, [key]);
    const a = await post('earning_recognition', 100);
    await app.query('BEGIN'); const r = randomUUID(); await header(r, { cls: 'earning_reversal', reversalOf: a }); await line(r, 'credit', 100); await line(r, 'debit', 90);
    await expect(app.query(`SET CONSTRAINTS ALL IMMEDIATE`)).rejects.toThrow(); await app.query('ROLLBACK');
    await post('earning_reversal', 100, a, ['credit', 'debit']);
    await denied(`INSERT INTO financial_journals (classification, source_type, source_id, currency, effective_at, idempotency_key, reversal_of_journal_id) VALUES ('earning_reversal','test',gen_random_uuid(),'INR', now(), $1, $2)`, /.+/, [randomUUID(), a]); // second reversal
    await denied(`UPDATE financial_ledger_entries SET amount_minor = 1 WHERE journal_id = $1`, /append-only|immutable|cannot/i, [a]);
    await denied(`DELETE FROM financial_ledger_entries WHERE journal_id = $1`, /append-only|immutable|cannot/i, [a]);
    await denied(`UPDATE financial_journals SET currency = 'USD' WHERE id = $1`, /append-only|immutable|cannot/i, [a]);
    await denied(`DELETE FROM financial_journals WHERE id = $1`, /append-only|immutable|cannot/i, [a]);
    await denied(`INSERT INTO financial_ledger_entries (journal_id, account_type, entry_type, direction, amount_minor, currency, dedupe_key) VALUES ($1,'platform','adjustment','debit',1,'INR',$2)`, /.+/, [a, randomUUID()]); // late line
  });

  it('truncation, trigger disabling, trigger removal, schema changes and privilege escalation are refused', async () => {
    for (const t of ['financial_ledger_entries', 'financial_journals', 'payouts', 'settlements', 'invoices', 'driver_earnings']) await denied(`TRUNCATE ${t} CASCADE`, /permission denied/i);
    for (const t of ['financial_ledger_entries', 'financial_journals', 'payouts']) {
      await denied(`ALTER TABLE ${t} DISABLE TRIGGER ALL`, /must be owner|permission denied/i);
      await denied(`ALTER TABLE ${t} DISABLE TRIGGER USER`, /must be owner|permission denied/i);
    }
    const trg = (await app.query(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'financial_ledger_entries'::regclass AND NOT tgisinternal LIMIT 1`)).rows[0].tgname;
    await denied(`DROP TRIGGER ${trg} ON financial_ledger_entries`, /must be owner|permission denied/i);
    await denied(`CREATE TABLE public.sneaky (id int)`, /permission denied/i);
    await denied(`ALTER TABLE payouts ADD COLUMN sneaky int`, /must be owner|permission denied/i);
    await denied(`ALTER TABLE financial_ledger_entries DROP CONSTRAINT IF EXISTS ck_nothing`, /must be owner|permission denied/i);
    await denied(`DROP TABLE financial_ledger_entries`, /must be owner|permission denied/i);
    await denied(`CREATE OR REPLACE FUNCTION fn_guard_ledger_line() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$`, /must be owner|permission denied/i);
    await denied(`ALTER FUNCTION fn_guard_ledger_line() SECURITY DEFINER`, /must be owner|permission denied/i);
    await denied(`SET session_replication_role = replica`, /permission denied/i);
    await app.query(`GRANT ALL ON financial_ledger_entries TO PUBLIC`); // PostgreSQL only warns when the grantor has no grant option: assert that nothing was granted
    for (const priv of ['TRUNCATE', 'TRIGGER', 'REFERENCES']) expect((await app.query(`SELECT has_table_privilege(current_user, 'financial_ledger_entries', '${priv}') AS p`)).rows[0].p).toBe(false);
    expect((await app.query(`SELECT has_table_privilege('public', 'financial_ledger_entries', 'DELETE') AS p`)).rows[0].p).toBe(false);
    await denied(`ALTER ROLE ${ROLE} SUPERUSER`, /permission denied|must be/i);
    await denied(`CREATE EXTENSION IF NOT EXISTS file_fdw`, /permission denied|must be/i);
  });

  it('the controls hold after every refused attempt: the ledger still balances and nothing was altered', async () => {
    expect((await app.query(`SELECT count(*)::int AS n FROM financial_journals j WHERE (SELECT count(*) FROM financial_ledger_entries l WHERE l.journal_id = j.id) < 2 AND EXISTS (SELECT 1 FROM financial_ledger_entries l WHERE l.journal_id = j.id)`)).rows[0].n).toBe(0);
    expect((await app.query(`SELECT count(*)::int AS n FROM (SELECT journal_id FROM financial_ledger_entries GROUP BY journal_id HAVING sum(CASE WHEN direction='debit' THEN amount_minor ELSE -amount_minor END) <> 0) x`)).rows[0].n).toBe(0);
  });
});
