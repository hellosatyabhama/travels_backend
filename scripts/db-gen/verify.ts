/**
 * Spec-to-database verification.
 *
 * scripts/db-gen/spec describes the FINAL intended schema. Applied migrations are frozen
 * and later hand-written forward migrations (HardenSchema, AuthReadiness, ...) bring the
 * database to that state. This script proves the two agree, by comparing what the spec
 * would create with the live catalog of the database named by --database (default:
 * the isolated test database, never development):
 *
 *   tables, columns (name + nullability), primary/foreign/check/exclusion constraint names,
 *   index names, spec-declared trigger names, and the normalised body of every fn_* function.
 *
 * Run through the DB suite: test/database/spec-consistency.db-spec.ts (npm run test:db).
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { MIGRATIONS } from './spec';
import { colDdl, expandTable, fkDdl, indexStatements, tableChecks } from './generate';

export interface SchemaDiff {
  kind: string;
  detail: string;
}

const norm = (s: string) => s.split(/\s+/).join(' ').trim();
const names = (sqls: string[], re: RegExp) => sqls.flatMap((s) => [...s.matchAll(re)].map((m) => m[1]));

export function expectedFromSpec() {
  const tables = new Map<string, { columns: Map<string, boolean>; constraints: Set<string>; indexes: Set<string>; triggers: Set<string> }>();
  const functions = new Map<string, string>();
  const lateFks: { table: string; sql: string }[] = [];

  for (const mig of MIGRATIONS) {
    for (const src of [...(mig.pre ?? []), ...(mig.post ?? [])]) {
      const fn = /CREATE (?:OR REPLACE )?FUNCTION (fn_\w+)\([\s\S]*?\$\$([\s\S]*?)\$\$/.exec(src);
      if (fn) functions.set(fn[1], norm(fn[2]));
    }
    for (const spec of mig.tables) {
      for (const src of spec.sql ?? []) {
        const fn = /CREATE (?:OR REPLACE )?FUNCTION (fn_\w+)\([\s\S]*?\$\$([\s\S]*?)\$\$/.exec(src);
        if (fn) functions.set(fn[1], norm(fn[2]));
      }
    }
    for (const spec of mig.tables) {
      const p = expandTable(spec);
      const t = spec.name;
      const columns = new Map<string, boolean>(p.cols.map((c) => [c.name, !colDdl(c).includes(' NOT NULL') && !p.pkCols.includes(c.name)]));
      const constraints = new Set<string>([`pk_${t}`]);
      for (const c of p.cols) {
        if (!c.fk) continue;
        const ddl = fkDdl(t, c);
        const n = /CONSTRAINT (\w+)/.exec(ddl)![1];
        constraints.add(n);
        if (c.fk.late) lateFks.push({ table: t, sql: ddl });
      }
      for (const n of names(tableChecks(p), /CONSTRAINT (\w+)/g)) constraints.add(n);
      const indexes = new Set<string>(names(indexStatements(p), /INDEX (\w+) ON/g));
      indexes.add(`pk_${t}`);
      const triggers = new Set<string>();
      if ((spec.std ?? 'cu').includes('u')) triggers.add(`trg_${t}_updated_at`);
      if (spec.appendOnly) triggers.add(`trg_${t}_append_only`);
      if (spec.noDelete) triggers.add(`trg_${t}_no_delete`);
      for (const s of spec.sql ?? []) for (const n of names([s], /CREATE (?:CONSTRAINT )?TRIGGER (\w+)/g)) triggers.add(n);
      // constraints added by hand-written DDL in the spec (for example composite foreign keys the column DSL cannot express)
      for (const s of spec.sql ?? []) for (const n of names([s], /ADD CONSTRAINT (\w+)/g)) constraints.add(n);
      tables.set(t, { columns, constraints, indexes, triggers });
    }
    for (const src of mig.post ?? []) {
      for (const n of names([src], /CREATE (?:CONSTRAINT )?TRIGGER (\w+)[\s\S]*? ON (\w+)/g)) void n;
      const m = /CREATE (?:CONSTRAINT )?TRIGGER (\w+)[\s\S]*? ON (\w+)/.exec(src);
      if (m && tables.has(m[2])) tables.get(m[2])!.triggers.add(m[1]);
    }
  }
  return { tables, functions };
}

export async function diffAgainst(ds: DataSource): Promise<SchemaDiff[]> {
  const diffs: SchemaDiff[] = [];
  const { tables, functions } = expectedFromSpec();
  const rows = (sql: string) => ds.query(sql) as Promise<any[]>;

  const liveTables = new Set<string>(
    (await rows(`SELECT c.relname FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p') AND NOT c.relispartition`)).map((r) => r.relname),
  );
  const ignored = new Set(['outbox_events', 'schema_migrations', 'spatial_ref_sys']);
  for (const t of tables.keys()) if (!liveTables.has(t)) diffs.push({ kind: 'table missing in database', detail: t });
  for (const t of liveTables) if (!tables.has(t) && !ignored.has(t)) diffs.push({ kind: 'table missing in spec', detail: t });

  const cols = await rows(`SELECT table_name, column_name, is_nullable FROM information_schema.columns WHERE table_schema='public'`);
  const cons = await rows(`SELECT conrelid::regclass::text AS tbl, conname FROM pg_constraint WHERE connamespace='public'::regnamespace AND contype <> 't' AND conrelid::regclass::text NOT LIKE 'driver_locations_%'`);
  const idx = await rows(`SELECT tablename AS tbl, indexname FROM pg_indexes WHERE schemaname='public' AND tablename NOT LIKE 'driver_locations_%'`);
  const trg = await rows(`SELECT tgrelid::regclass::text AS tbl, tgname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE NOT tgisinternal AND c.relnamespace='public'::regnamespace AND tgrelid::regclass::text NOT LIKE 'driver_locations_%'`);

  for (const [t, exp] of tables) {
    if (!liveTables.has(t)) continue;
    const liveCols = new Map<string, boolean>(cols.filter((c) => c.table_name === t).map((c) => [c.column_name, c.is_nullable === 'YES']));
    for (const [c, nullable] of exp.columns) {
      if (!liveCols.has(c)) diffs.push({ kind: 'column missing in database', detail: `${t}.${c}` });
      else if (liveCols.get(c) !== nullable && !(nullable === false && liveCols.get(c) === false)) {
        if (liveCols.get(c) !== nullable) diffs.push({ kind: 'nullability differs', detail: `${t}.${c} spec=${nullable ? 'null' : 'not null'}` });
      }
    }
    for (const c of liveCols.keys()) if (!exp.columns.has(c)) diffs.push({ kind: 'column missing in spec', detail: `${t}.${c}` });

    const liveCons = new Set(cons.filter((c) => c.tbl === t && !c.conname.endsWith('_not_null')).map((c) => c.conname));
    for (const n of exp.constraints) if (!liveCons.has(n)) diffs.push({ kind: 'constraint missing in database', detail: `${t}.${n}` });
    for (const n of liveCons) if (!exp.constraints.has(n)) diffs.push({ kind: 'constraint missing in spec', detail: `${t}.${n}` });

    const liveIdx = new Set(idx.filter((i) => i.tbl === t).map((i) => i.indexname));
    for (const n of exp.indexes) if (!liveIdx.has(n) && !exp.constraints.has(n)) diffs.push({ kind: 'index missing in database', detail: `${t}.${n}` });
    for (const n of liveIdx) if (!exp.indexes.has(n) && !exp.constraints.has(n)) diffs.push({ kind: 'index missing in spec', detail: `${t}.${n}` });

    const liveTrg = new Set(trg.filter((x) => x.tbl === t).map((x) => x.tgname));
    for (const n of exp.triggers) if (!liveTrg.has(n)) diffs.push({ kind: 'trigger missing in database', detail: `${t}.${n}` });
    for (const n of liveTrg) if (!exp.triggers.has(n)) diffs.push({ kind: 'trigger missing in spec', detail: `${t}.${n}` });
  }

  const liveFns = new Map<string, string>(
    (await rows(`SELECT proname, prosrc FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'fn\\_%'`)).map((r) => [r.proname, norm(r.prosrc)]),
  );
  for (const [n, body] of functions) {
    if (!liveFns.has(n)) diffs.push({ kind: 'function missing in database', detail: n });
    else if (liveFns.get(n) !== body) diffs.push({ kind: 'function body differs from spec', detail: n });
  }
  for (const n of liveFns.keys()) if (!functions.has(n)) diffs.push({ kind: 'function missing in spec', detail: n });
  return diffs;
}
