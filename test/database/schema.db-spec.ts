import { DataSource } from 'typeorm';
import { createTestDataSource, recreateDatabase, ROLLBACK_DB_NAME } from './support/test-db';

const UDT: Record<string, string> = {
  varchar: 'varchar', char: 'bpchar', integer: 'int4', smallint: 'int2', bigint: 'int8',
  'double precision': 'float8', boolean: 'bool', numeric: 'numeric', timestamptz: 'timestamptz',
};

describe('schema consistency and migration correctness', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  it('has no pending migrations and every migration is recorded', async () => {
    expect(await ds.showMigrations()).toBe(false);
    const rows = await ds.query(`SELECT name FROM schema_migrations ORDER BY timestamp`);
    expect(rows.length).toBe(ds.migrations.length);
    expect(rows[0].name).toBe('CreateOutboxEvents1795960800000');
  });

  it('every entity table exists and every mapped column matches name, type and nullability', async () => {
    const problems: string[] = [];
    for (const meta of ds.entityMetadatas) {
      const cols = await ds.query(
        `SELECT column_name, udt_name, is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`,
        [meta.tableName],
      );
      if (!cols.length) { problems.push(`missing table ${meta.tableName}`); continue; }
      const byName = new Map<string, any>(cols.map((c: any) => [c.column_name, c]));
      for (const col of meta.columns) {
        const db = byName.get(col.databaseName);
        if (!db) { problems.push(`${meta.tableName}.${col.databaseName} missing in DB`); continue; }
        if ((db.is_nullable === 'YES') !== col.isNullable && !col.isPrimary && col.isInsert) {
          problems.push(`${meta.tableName}.${col.databaseName} nullability entity=${col.isNullable} db=${db.is_nullable}`);
        }
        const t = String(col.type);
        let expected = UDT[t] ?? t;
        if (col.isArray) expected = `_${expected === 'text' ? 'text' : expected}`;
        if (db.udt_name !== expected) problems.push(`${meta.tableName}.${col.databaseName} type entity=${expected} db=${db.udt_name}`);
      }
      // every NOT NULL non-default DB column should be mapped by the entity
      const mapped = new Set(meta.columns.map((c) => c.databaseName));
      for (const c of cols) if (!mapped.has(c.column_name)) problems.push(`${meta.tableName}.${c.column_name} exists in DB but not in entity`);
    }
    expect(problems).toEqual([]);
  });

  it('every application table has an entity (no orphan tables)', async () => {
    const tables = await ds.query(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND NOT c.relispartition`,
    );
    const entityTables = new Set(ds.entityMetadatas.map((m) => m.tableName));
    const orphans = tables.map((t: any) => t.relname).filter((t: string) => !entityTables.has(t) && !['schema_migrations', 'spatial_ref_sys'].includes(t));
    expect(orphans).toEqual([]);
  });

  it('entity relations map to existing foreign keys with identical delete behaviour', async () => {
    const fks: any[] = await ds.query(
      `SELECT conname, confdeltype FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`,
    );
    const byName = new Map(fks.map((f) => [f.conname, f.confdeltype]));
    const map: Record<string, string> = { RESTRICT: 'r', CASCADE: 'c', 'SET NULL': 'n', 'NO ACTION': 'a' };
    const problems: string[] = [];
    let checked = 0;
    for (const meta of ds.entityMetadatas) {
      for (const fk of meta.foreignKeys) {
        checked++;
        const dbType = byName.get(fk.name!);
        if (!dbType) problems.push(`${meta.tableName}: FK ${fk.name} missing`);
        else if (dbType !== map[fk.onDelete ?? 'NO ACTION']) problems.push(`${fk.name}: delete behaviour entity=${fk.onDelete} db=${dbType}`);
      }
    }
    expect(checked).toBeGreaterThan(300);
    expect(problems).toEqual([]);
  });

  it('primary keys match entity metadata', async () => {
    const problems: string[] = [];
    for (const meta of ds.entityMetadatas) {
      const rows = await ds.query(
        `SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
          WHERE i.indrelid = $1::regclass AND i.indisprimary`,
        [meta.tableName],
      );
      const db = rows.map((r: any) => r.attname).sort();
      const ent = meta.primaryColumns.map((c) => c.databaseName).sort();
      if (JSON.stringify(db) !== JSON.stringify(ent)) problems.push(`${meta.tableName}: db=${db} entity=${ent}`);
    }
    expect(problems).toEqual([]);
  });

  it('follows naming conventions for tables, columns and constraints', async () => {
    const bad = await ds.query(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND (column_name !~ '^[a-z][a-z0-9_]*$')`,
    );
    expect(bad).toEqual([]);
    const cons: any[] = await ds.query(
      `SELECT conname, contype, conrelid::regclass::text AS tbl FROM pg_constraint
        WHERE connamespace = 'public'::regnamespace AND conrelid::regclass::text NOT LIKE 'driver_locations_%'
          AND conrelid::regclass::text NOT IN ('outbox_events', 'schema_migrations', 'spatial_ref_sys')`,
    );
    const prefix: Record<string, string> = { p: 'pk_', f: 'fk_', c: 'ck_', x: 'ex_' };
    const offenders = cons.filter((c) => prefix[c.contype] && !c.conname.startsWith(prefix[c.contype]) && !c.conname.endsWith('_not_null'));
    expect(offenders).toEqual([]);
    const idx: any[] = await ds.query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname !~ '^pk_'
          AND tablename NOT LIKE 'driver_locations_%' AND tablename NOT IN ('outbox_events','spatial_ref_sys','schema_migrations')
          AND indexname !~ '^(ix|uq|gx|gn)_' AND indexname !~ '^ex_' AND indexname !~ '^uq_' `,
    );
    // exclusion constraints create their own backing indexes named after the constraint (ex_)
    expect(idx).toEqual([]);
  });

  it('money is never floating point and all instants are timestamptz', async () => {
    const floats = await ds.query(
      `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public'
        AND data_type IN ('real','double precision') AND column_name ~ '(amount|fare|price|fee|total|minor|charge)'`,
    );
    expect(floats).toEqual([]);
    const minor = await ds.query(
      `SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema='public'
        AND column_name LIKE '%\\_minor' AND data_type <> 'bigint'`,
    );
    expect(minor).toEqual([]);
    const naive = await ds.query(
      `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public'
        AND data_type = 'timestamp without time zone' AND table_name NOT IN ('schema_migrations')`,
    );
    expect(naive).toEqual([]);
  });

  it('every foreign key column is covered by an index (join performance)', async () => {
    const rows = await ds.query(
      `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
         FROM pg_constraint c
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
        WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
          AND c.conrelid::regclass::text NOT LIKE 'driver_locations_%'
          AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1])`,
    );
    expect(rows).toEqual([]);
  });

  it('critical constraint kinds exist (exclusion, partial unique, gist spatial)', async () => {
    const ex = await ds.query(`SELECT conname FROM pg_constraint WHERE contype='x' AND connamespace='public'::regnamespace`);
    const names = ex.map((r: any) => r.conname);
    expect(names).toEqual(expect.arrayContaining([
      'ex_availability_blocks_no_overlap', 'ex_booking_assignments_driver_no_overlap',
      'ex_booking_assignments_vehicle_no_overlap', 'ex_tariff_versions_no_overlap_published',
    ]));
    const gist = await ds.query(`SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public' AND indexdef ILIKE '%USING gist%' AND indexdef ILIKE '%location%' OR indexdef ILIKE '%boundary%'`);
    expect(gist[0].n).toBeGreaterThan(5);
  });
});

describe('migration rollback and reapplication on a disposable database', () => {
  it('reverts every domain migration and re-applies them cleanly (outbox untouched)', async () => {
    await recreateDatabase(ROLLBACK_DB_NAME);
    const rb = await createTestDataSource(ROLLBACK_DB_NAME);
    try {
      await rb.runMigrations({ transaction: 'all' });
      await rb.query(`INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload) VALUES ('t','t','1','{}')`);
      const total = (await rb.query(`SELECT count(*)::int n FROM schema_migrations`))[0].n;
      for (let i = 0; i < total - 1; i++) await rb.undoLastMigration({ transaction: 'each' });
      const left = await rb.query(
        `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name NOT IN ('spatial_ref_sys') ORDER BY 1`,
      );
      expect(left.map((r: any) => r.table_name)).toEqual(['outbox_events', 'schema_migrations']);
      expect((await rb.query(`SELECT count(*)::int n FROM outbox_events`))[0].n).toBe(1);
      const fns = await rb.query(`SELECT proname FROM pg_proc WHERE proname LIKE 'fn\\_%'`);
      expect(fns).toEqual([]);
      await rb.runMigrations({ transaction: 'all' });
      expect(await rb.showMigrations()).toBe(false);
    } finally {
      await rb.destroy();
      await recreateDatabase(ROLLBACK_DB_NAME);
    }
  }, 300_000); // reverting and re-applying every migration: about 60 s alone at 45 migrations, twice that under load. Bounded, assertions unchanged.
});
