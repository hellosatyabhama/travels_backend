import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, basename } from 'node:path';
import type { MigrationSpec, TableSpec } from './types';
import { MIGRATIONS } from './spec';

const MARKER = '@generated-by db-gen';
const CHECK = process.argv.includes('--check');
/** Files this run wants on disk (path -> content). In --check mode nothing is written. */
const planned = new Map<string, string>();
const plannedRemovals = new Set<string>();
function emit(path: string, content: string) {
  planned.set(path, content);
  if (!CHECK) writeFileSync(path, content);
}
function remove(path: string) {
  plannedRemovals.add(path);
  if (!CHECK && existsSync(path)) rmSync(path);
}
const isGenerated = (path: string) => existsSync(path) && readFileSync(path, 'utf8').includes(MARKER);

const ROOT = join(__dirname, '..', '..');
const SRC = join(ROOT, 'src');

const EXTERNAL: Record<string, { module: string; cls: string; file: string }> = {
  outbox_events: { module: 'infrastructure/outbox', cls: 'OutboxEvent', file: 'outbox-event' },
};
const moduleDir = (m: string) => (m.startsWith('infrastructure/') ? join(SRC, m) : join(SRC, 'modules', m));
const enumFileBase = (m: string) => basename(m);

// ───────────────────────── helpers ─────────────────────────
const pascal = (s: string) =>
  s.split(/[_\-\s]+/).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join('');
const camel = (s: string) => {
  const p = pascal(s);
  return p[0].toLowerCase() + p.slice(1);
};
const kebab = (s: string) => s.replace(/_/g, '-');

function singular(word: string): string {
  if (/ies$/.test(word)) return word.slice(0, -3) + 'y';
  if (/(ss|us|is)$/.test(word)) return word;
  if (/(sses|xes|ches|shes)$/.test(word)) return word.slice(0, -2);
  if (/s$/.test(word)) return word.slice(0, -1);
  return word;
}
function clsName(t: TableSpec): string {
  if (t.cls) return t.cls;
  const parts = t.name.split('_');
  parts[parts.length - 1] = singular(parts[parts.length - 1]);
  return pascal(parts.join('_'));
}

function ident(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error('unsafe SQL identifier: ' + name);
  if (name.length <= 63) return name;
  const h = createHash('sha1').update(name).digest('hex').slice(0, 8);
  return name.slice(0, 54) + '_' + h;
}

interface Col {
  name: string;
  type: string; // raw dsl type
  sqlType: string;
  tsType: string;
  nullable: boolean;
  pk: boolean;
  def?: string;
  gen?: string;
  fk?: { table: string; col: string; onDelete: string; late: boolean };
  inVals?: string[];
  nn?: boolean;
  pos?: boolean;
  uq?: boolean;
  ix?: boolean;
  sec?: boolean;
  extraChecks: string[];
}

function mapType(t: string): { sql: string; ts: string; def?: string; checks?: (c: string) => string[] } {
  const m = t.match(/^(varchar|char|numeric)\((.+)\)$/);
  if (m) {
    return { sql: `${m[1].toUpperCase()}(${m[2]})`, ts: m[1] === 'numeric' ? 'string' : 'string' };
  }
  if (t.startsWith('geo:')) {
    const kind = t.slice(4);
    return {
      sql: `geometry(${kind},4326)`,
      ts: 'GeoJson',
      checks: (c) => [
        kind === 'Point'
          ? `ST_X(${c}) BETWEEN -180 AND 180 AND ST_Y(${c}) BETWEEN -90 AND 90`
          : `ST_IsValid(${c})`,
      ],
    };
  }
  switch (t) {
    case 'uuid': return { sql: 'UUID', ts: 'string' };
    case 'text': return { sql: 'TEXT', ts: 'string' };
    case 'citext': return { sql: 'CITEXT', ts: 'string' };
    case 'int': return { sql: 'INTEGER', ts: 'number' };
    case 'smallint': return { sql: 'SMALLINT', ts: 'number' };
    case 'bigint': return { sql: 'BIGINT', ts: 'bigint' };
    case 'double': return { sql: 'DOUBLE PRECISION', ts: 'number' };
    case 'boolean': return { sql: 'BOOLEAN', ts: 'boolean' };
    case 'timestamptz': return { sql: 'TIMESTAMPTZ', ts: 'Date' };
    case 'date': return { sql: 'DATE', ts: 'string' };
    case 'time': return { sql: 'TIME', ts: 'string' };
    case 'jsonb': return { sql: 'JSONB', ts: 'Record<string, unknown>' };
    case 'inet': return { sql: 'INET', ts: 'string' };
    case 'bytea': return { sql: 'BYTEA', ts: 'Buffer' };
    case 'text[]': return { sql: 'TEXT[]', ts: 'string[]' };
    case 'uuid[]': return { sql: 'UUID[]', ts: 'string[]' };
    case 'int4range': return { sql: 'INT4RANGE', ts: 'string' };
    case 'tstzrange': return { sql: 'TSTZRANGE', ts: 'string' };
    case 'daterange': return { sql: 'DATERANGE', ts: 'string' };
    case 'ccy':
      return { sql: 'CHAR(3)', ts: 'string', def: `'INR'`, checks: (c) => [`${c} ~ '^[A-Z]{3}$'`] };
    case 'money': return { sql: 'BIGINT', ts: 'bigint', checks: (c) => [`${c} >= 0`] };
    case 'smoney': return { sql: 'BIGINT', ts: 'bigint' };
    case 'bps': return { sql: 'INTEGER', ts: 'number', checks: (c) => [`${c} BETWEEN 0 AND 10000`] };
    case 'phone':
      return { sql: 'VARCHAR(16)', ts: 'string', checks: (c) => [`${c} ~ '^\\+[1-9][0-9]{7,14}$'`] };
    case 'sha256':
      return { sql: 'CHAR(64)', ts: 'string', checks: (c) => [`${c} ~ '^[0-9a-f]{64}$'`] };
    default:
      throw new Error(`Unknown DSL type: ${t}`);
  }
}

function parseCol(line: string, table: string): Col {
  const tokens = line.trim().split(/\s+/);
  const [name, type, ...flags] = tokens;
  const mt = mapType(type);
  const c: Col = {
    name,
    type,
    sqlType: mt.sql,
    tsType: mt.ts,
    nullable: false,
    pk: false,
    def: mt.def,
    extraChecks: mt.checks ? mt.checks(name) : [],
  };
  if (flags.includes('pos') && type === 'money') c.extraChecks = c.extraChecks.filter((e) => e !== `${name} >= 0`);
  for (const f of flags) {
    if (f === 'null') c.nullable = true;
    else if (f === 'pk') c.pk = true;
    else if (f === 'nn') c.nn = true;
    else if (f === 'pos') c.pos = true;
    else if (f === 'uq') c.uq = true;
    else if (f === 'ix') c.ix = true;
    else if (f === 'sec') c.sec = true;
    else if (f.startsWith('d=')) c.def = f.slice(2).replace(/~/g, ' ');
    else if (f.startsWith('gen=')) c.gen = f.slice(4).replace(/~/g, ' ');
    else if (f.startsWith('in=')) c.inVals = f.slice(3).split('|');
    else if (f.startsWith('fk=') || f.startsWith('lfk=')) {
      const late = f.startsWith('lfk=');
      const body = f.slice(late ? 4 : 3);
      const [ref, od = 'restrict'] = body.split(':');
      const [tbl, col = 'id'] = ref.split('.');
      const map: Record<string, string> = { cascade: 'CASCADE', restrict: 'RESTRICT', setnull: 'SET NULL' };
      if (!map[od]) throw new Error(`${table}.${name}: bad on-delete ${od}`);
      if (od === 'setnull' && !c.nullable && !flags.includes('null')) {
        throw new Error(`${table}.${name}: setnull requires null`);
      }
      c.fk = { table: tbl, col, onDelete: map[od], late };
    } else throw new Error(`${table}.${name}: unknown flag ${f}`);
  }
  return c;
}

interface ParsedTable {
  spec: TableSpec;
  cls: string;
  cols: Col[];
  pkCols: string[];
}

function expandTable(spec: TableSpec): ParsedTable {
  const std = spec.std ?? 'cu';
  const lines = [...spec.cols];
  const cols: Col[] = [];
  if (!spec.noId) {
    cols.push(parseCol('id uuid pk d=gen_random_uuid()', spec.name));
  }
  for (const l of lines) cols.push(parseCol(l, spec.name));
  if (std.includes('c')) cols.push(parseCol('created_at timestamptz d=now()', spec.name));
  if (std.includes('u')) cols.push(parseCol('updated_at timestamptz d=now()', spec.name));
  if (std.includes('d')) cols.push(parseCol('deleted_at timestamptz null', spec.name));
  if (std.includes('v')) cols.push(parseCol('version int d=1', spec.name));
  const seen = new Set<string>();
  for (const c of cols) {
    if (seen.has(c.name)) throw new Error(`duplicate column ${spec.name}.${c.name}`);
    seen.add(c.name);
  }
  const pkCols = cols.filter((c) => c.pk).map((c) => c.name);
  if (!pkCols.length) throw new Error(`${spec.name}: no primary key`);
  return { spec, cls: clsName(spec), cols, pkCols };
}

// ───────────────────────── SQL ─────────────────────────
const sqlIdentCheck = (s: string) => {
  if (s.includes('`') || s.includes('${')) throw new Error('forbidden chars in SQL: ' + s);
  return s;
};

function colDdl(c: Col): string {
  let s = `${c.name} ${c.sqlType}`;
  if (c.gen) s += ` GENERATED ALWAYS AS (${c.gen}) STORED`;
  if (!c.nullable && !c.gen) s += ' NOT NULL';
  if (c.def !== undefined && !c.gen) s += ` DEFAULT ${c.def}`;
  return s;
}

function tableChecks(p: ParsedTable): string[] {
  const out: string[] = [];
  const t = p.spec.name;
  for (const c of p.cols) {
    if (c.inVals) {
      out.push(`CONSTRAINT ${ident(`ck_${t}_${c.name}`)} CHECK (${c.name} IN (${c.inVals.map((v) => `'${v}'`).join(', ')}))`);
    }
    if (c.nn) out.push(`CONSTRAINT ${ident(`ck_${t}_${c.name}_nonneg`)} CHECK (${c.name} >= 0)`);
    if (c.pos) out.push(`CONSTRAINT ${ident(`ck_${t}_${c.name}_pos`)} CHECK (${c.name} > 0)`);
    c.extraChecks.forEach((e, i) => out.push(`CONSTRAINT ${ident(`ck_${t}_${c.name}_fmt${i ? i : ''}`)} CHECK (${e})`));
  }
  for (const k of p.spec.ck ?? []) {
    const idx = k.indexOf(':');
    out.push(`CONSTRAINT ${ident(`ck_${t}_${k.slice(0, idx).trim()}`)} CHECK (${k.slice(idx + 1).trim()})`);
  }
  for (const k of p.spec.ex ?? []) {
    const idx = k.indexOf(':');
    out.push(`CONSTRAINT ${ident(`ex_${t}_${k.slice(0, idx).trim()}`)} EXCLUDE ${k.slice(idx + 1).trim()}`);
  }
  return out;
}

function indexStatements(p: ParsedTable): string[] {
  const t = p.spec.name;
  const out: string[] = [];
  for (const c of p.cols) {
    if (c.uq) out.push(`CREATE UNIQUE INDEX ${ident(`uq_${t}_${c.name}`)} ON ${t} (${c.name})`);
    if (c.ix) out.push(`CREATE INDEX ${ident(`ix_${t}_${c.name}`)} ON ${t} (${c.name})`);
  }
  for (const raw of p.spec.ix ?? []) {
    let s = raw;
    let unique = false;
    let using = '';
    if (s.startsWith('u:')) { unique = true; s = s.slice(2); }
    const um = s.match(/^(gist|gin):/);
    if (um) { using = ` USING ${um[1]}`; s = s.slice(um[0].length); }
    const idx = s.indexOf(':');
    const name = s.slice(0, idx).trim();
    let rest = s.slice(idx + 1).trim();
    let where = '';
    const wi = rest.lastIndexOf(' | ');
    if (wi >= 0) { where = ` WHERE ${rest.slice(wi + 3).trim()}`; rest = rest.slice(0, wi).trim(); }
    const prefix = unique ? 'uq' : um?.[1] === 'gist' ? 'gx' : um?.[1] === 'gin' ? 'gn' : 'ix';
    out.push(`CREATE${unique ? ' UNIQUE' : ''} INDEX ${ident(`${prefix}_${t}_${name}`)} ON ${t}${using} (${rest})${where}`);
  }
  for (const c of p.cols) {
    if (c.fk && !c.pk) {
      // FK columns used in joins: index unless already the leading column of an explicit index
      const covered = (p.spec.ix ?? []).some((r) => ixColumns(r).startsWith(c.name)) || c.uq || c.ix;
      if (!covered && !p.pkCols.includes(c.name)) {
        out.push(`CREATE INDEX ${ident(`ix_${t}_${c.name}_fk`)} ON ${t} (${c.name})`);
      }
    }
  }
  return out;
}

function ixColumns(raw: string): string {
  let s = raw;
  if (s.startsWith('u:')) s = s.slice(2);
  const um = s.match(/^(gist|gin):/);
  if (um) s = s.slice(um[0].length);
  return s.slice(s.indexOf(':') + 1).trim().replace(/^\(/, '');
}

function fkDdl(table: string, c: Col): string {
  return `CONSTRAINT ${ident(`fk_${table}_${c.name}`)} FOREIGN KEY (${c.name}) REFERENCES ${c.fk!.table} (${c.fk!.col}) ON DELETE ${c.fk!.onDelete}`;
}

// ───────────────────────── entity ─────────────────────────
interface Registry {
  [table: string]: { module: string; cls: string; file: string };
}

function entitySource(p: ParsedTable, reg: Registry, enumNames: Map<string, string>): string {
  const t = p.spec.name;
  const typeormImports = new Set<string>(['Entity']);
  const relImports = new Map<string, string>(); // cls -> import path
  const enumImports = new Set<string>();
  let usesBigint = false;
  let usesGeo = false;
  const props: string[] = [];
  const propNames = new Set(p.cols.map((c) => camel(c.name)));
  const std = p.spec.std ?? 'cu';

  for (const c of p.cols) {
    const prop = camel(c.name);
    const nullSuffix = c.nullable ? ' | null' : '';
    const opts: string[] = [`name: '${c.name}'`];
    let decorator: string;
    let tsType = c.tsType;

    if (c.inVals) {
      const en = enumNames.get(`${t}.${c.name}`)!;
      enumImports.add(en);
      tsType = en;
    }

    const base = c.type;
    const m = base.match(/^(varchar|char|numeric)\((.+)\)$/);
    let ormType = '';
    if (m) {
      ormType = m[1];
      if (m[1] === 'numeric') {
        const [pr, sc] = m[2].split(',');
        opts.push(`type: 'numeric'`, `precision: ${pr}`, `scale: ${sc ?? 0}`);
      } else {
        opts.push(`type: '${m[1]}'`, `length: ${m[2]}`);
      }
    } else if (base.startsWith('geo:')) {
      usesGeo = true;
      opts.push(`spatialFeatureType: '${base.slice(4)}'`, 'srid: 4326');
    } else {
      const typeMap: Record<string, string> = {
        uuid: 'uuid', text: 'text', citext: 'citext', int: 'integer', smallint: 'smallint',
        bigint: 'bigint', double: 'double precision', boolean: 'boolean', timestamptz: 'timestamptz',
        date: 'date', time: 'time', jsonb: 'jsonb', inet: 'inet', bytea: 'bytea', 'text[]': 'text',
        'uuid[]': 'uuid', int4range: 'int4range', tstzrange: 'tstzrange', daterange: 'daterange', ccy: 'char', money: 'bigint',
        smoney: 'bigint', bps: 'integer', phone: 'varchar', sha256: 'char',
      };
      opts.push(`type: '${typeMap[base]}'`);
      if (base === 'ccy') opts.push('length: 3');
      if (base === 'phone') opts.push('length: 16');
      if (base === 'sha256') opts.push('length: 64');
      if (base.endsWith('[]')) opts.push('array: true');
    }
    if (c.sqlType === 'BIGINT') {
      usesBigint = true;
      opts.push('transformer: bigintTransformer');
    }
    if (c.nullable) opts.push('nullable: true');
    if (c.sec) opts.push('select: false');
    if (c.gen) opts.push('insert: false', 'update: false');
    if (c.tsType === 'Buffer') { /* no import needed */ }

    if (c.pk && !p.spec.noId && c.name === 'id') {
      typeormImports.add('PrimaryGeneratedColumn');
      decorator = `@PrimaryGeneratedColumn('uuid', { name: 'id' })`;
    } else if (c.pk) {
      typeormImports.add('PrimaryColumn');
      decorator = `@PrimaryColumn({ ${opts.join(', ')} })`;
    } else if (c.name === 'created_at' && std.includes('c')) {
      typeormImports.add('CreateDateColumn');
      decorator = `@CreateDateColumn({ name: 'created_at', type: 'timestamptz' })`;
    } else if (c.name === 'updated_at' && std.includes('u')) {
      typeormImports.add('UpdateDateColumn');
      decorator = `@UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })`;
    } else if (c.name === 'deleted_at' && std.includes('d')) {
      typeormImports.add('DeleteDateColumn');
      decorator = `@DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })`;
    } else if (c.name === 'version' && std.includes('v')) {
      typeormImports.add('VersionColumn');
      decorator = `@VersionColumn({ name: 'version' })`;
    } else {
      typeormImports.add('Column');
      decorator = base.startsWith('geo:')
        ? `@Column('geometry', { ${opts.join(', ')} })`
        : `@Column({ ${opts.join(', ')} })`;
    }
    const tsFull = `${tsType}${c.nullable && !(c.name === 'deleted_at') ? ' | null' : ''}`;
    const deletedNull = c.name === 'deleted_at' ? ' | null' : '';
    props.push(`  ${decorator}\n  ${prop}: ${tsFull}${deletedNull};`);
    void nullSuffix;

    if (c.fk) {
      const target = reg[c.fk.table];
      if (!target && c.fk.late) continue;
      if (!target) throw new Error(`${t}.${c.name}: FK target ${c.fk.table} unknown`);
      typeormImports.add('ManyToOne');
      typeormImports.add('JoinColumn');
      let rel = camel(c.name.replace(/_id$/, ''));
      if (propNames.has(rel)) rel += 'Ref';
      propNames.add(rel);
      if (target.cls !== p.cls) {
        const fromDir = join(moduleDir(p.spec.module), 'entities');
        const toFile = join(moduleDir(target.module), 'entities', `${target.file}.entity`);
        let path = relative(fromDir, toFile).split(String.fromCharCode(92)).join('/');
        if (!path.startsWith('.')) path = './' + path;
        relImports.set(target.cls, path);
      }
      const odMap: Record<string, string> = { CASCADE: 'CASCADE', RESTRICT: 'RESTRICT', 'SET NULL': 'SET NULL' };
      props.push(
        `  @ManyToOne(() => ${target.cls}, { onDelete: '${odMap[c.fk.onDelete]}', nullable: ${c.nullable} })\n` +
        `  @JoinColumn({ name: '${c.name}', foreignKeyConstraintName: '${ident(`fk_${t}_${c.name}`)}' })\n` +
        `  ${rel}: Relation<${target.cls}>${c.nullable ? ' | null' : ''};`,
      );
    }
  }

  const lines: string[] = [];
  lines.push(`import { ${[...typeormImports].sort().join(', ')} } from 'typeorm';`);
  lines.push(`import type { Relation } from 'typeorm';`);
  if (usesBigint) lines.push(`import { bigintTransformer } from '../../../database/transformers/bigint.transformer';`);
  if (usesGeo) lines.push(`import type { GeoJson } from '../../../database/types/geo-json';`);
  if (enumImports.size) {
    lines.push(`import type { ${[...enumImports].sort().join(', ')} } from '../enums/${enumFileBase(p.spec.module)}.enum';`);
  }
  for (const [cls, path] of [...relImports].sort()) lines.push(`import { ${cls} } from '${path}';`);
  lines.push('');
  lines.push(`/** ${p.spec.desc} */`);
  lines.push(`@Entity('${t}')`);
  lines.push(`export class ${p.cls} {`);
  lines.push(props.join('\n\n'));
  lines.push('}');
  lines.push('');
  return lines.join('\n');
}

// ───────────────────────── main ─────────────────────────
function main() {
  const parsed: { mig: MigrationSpec; tables: ParsedTable[] }[] = MIGRATIONS.map((mig) => ({
    mig,
    tables: mig.tables.map(expandTable),
  }));

  // registry + enum names
  const reg: Registry = { ...EXTERNAL };
  const clsSeen = new Set<string>();
  const enumNames = new Map<string, string>();
  const enumsByModule = new Map<string, string[]>();
  for (const { tables } of parsed) {
    for (const p of tables) {
      if (reg[p.spec.name]) throw new Error(`duplicate table ${p.spec.name}`);
      if (clsSeen.has(p.cls)) throw new Error(`duplicate class ${p.cls} (${p.spec.name}); set cls`);
      clsSeen.add(p.cls);
      reg[p.spec.name] = { module: p.spec.module, cls: p.cls, file: kebab(singularFile(p)) };
      for (const c of p.cols) {
        if (c.inVals) {
          const en = `${p.cls}${pascal(c.name)}`;
          enumNames.set(`${p.spec.name}.${c.name}`, en);
          const body =
            `export const ${en} = {\n` +
            c.inVals.map((v) => `  ${enumKey(v)}: '${v}',`).join('\n') +
            `\n} as const;\nexport type ${en} = (typeof ${en})[keyof typeof ${en}];\n`;
          if (!enumsByModule.has(p.spec.module)) enumsByModule.set(p.spec.module, []);
          enumsByModule.get(p.spec.module)!.push(body);
        }
      }
    }
  }

  // clean generated outputs of previous runs (only generated markers)
  const migDir = join(SRC, 'database', 'migrations');
  for (const f of readdirSync(migDir)) {
    const full = join(migDir, f);
    const frozenFile = MIGRATIONS.some((m) => m.frozen && f === `${m.ts}-${m.name}.ts`);
    if (!frozenFile && isGenerated(full)) remove(full);
  }

  const created = new Set<string>(Object.keys(EXTERNAL));
  const lateFks: { table: string; col: Col }[] = [];
  const modulesTouched = new Map<string, string[]>();

  for (const { mig, tables } of parsed) {
    const up: string[] = [];
    const down: string[] = [];
    const deferred: string[] = [];
    for (const s of mig.pre ?? []) up.push(sqlIdentCheck(s));
    const migTables = new Set(tables.map((x) => x.spec.name));
    const createdInMig = new Set<string>();

    for (const p of tables) {
      const t = p.spec.name;
      const defs = p.cols.map(colDdl);
      defs.push(`CONSTRAINT ${ident(`pk_${t}`)} PRIMARY KEY (${p.pkCols.join(', ')})`);
      for (const c of p.cols) {
        if (!c.fk) continue;
        if (c.fk.late) { lateFks.push({ table: t, col: c }); continue; }
        const target = c.fk.table;
        const ok = created.has(target) || createdInMig.has(target) || target === t;
        if (ok) defs.push(fkDdl(t, c));
        else if (migTables.has(target)) deferred.push(`ALTER TABLE ${t} ADD ${fkDdl(t, c)}`);
        else throw new Error(`${t}.${c.name}: FK target ${target} not created before this migration (use lfk)`);
      }
      defs.push(...tableChecks(p));
      const partition = p.spec.partitionBy ? ` PARTITION BY ${p.spec.partitionBy}` : '';
      up.push(sqlIdentCheck(`CREATE TABLE ${t} (\n  ${defs.join(',\n  ')}\n)${partition}`));
      createdInMig.add(t);
      for (const s of indexStatements(p)) up.push(sqlIdentCheck(s));
      if ((p.spec.std ?? 'cu').includes('u')) {
        up.push(`CREATE TRIGGER ${ident(`trg_${t}_updated_at`)} BEFORE UPDATE ON ${t} FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()`);
      }
      if (p.spec.appendOnly) {
        up.push(`CREATE TRIGGER ${ident(`trg_${t}_append_only`)} BEFORE UPDATE OR DELETE ON ${t} FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()`);
      }
      if (p.spec.noDelete) {
        up.push(`CREATE TRIGGER ${ident(`trg_${t}_no_delete`)} BEFORE DELETE ON ${t} FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()`);
      }
      for (const s of p.spec.sql ?? []) up.push(sqlIdentCheck(s));
      up.push(sqlIdentCheck(`COMMENT ON TABLE ${t} IS '${p.spec.kind.toUpperCase()}: ${p.spec.desc.replace(/'/g, "''")}'`));
    }
    up.push(...deferred);
    if (mig.final) {
      for (const { table, col } of lateFks) {
        if (!reg[col.fk!.table]) continue;
        up.push(`ALTER TABLE ${table} ADD ${fkDdl(table, col)}`);
        down.unshift(`ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${ident(`fk_${table}_${col.name}`)}`);
      }
    }
    for (const s of mig.post ?? []) up.push(sqlIdentCheck(s));
    for (const p of [...tables].reverse()) down.push(`DROP TABLE IF EXISTS ${p.spec.name} CASCADE`);
    for (const s of mig.downPost ?? []) down.push(s);
    for (const p of tables) {
      created.add(p.spec.name);
    }
    if (!mig.frozen) writeMigration(mig, up, down);
  }
  void lateFks;
  void modulesTouched;

  // entities + enums + module registration
  const byModule = new Map<string, ParsedTable[]>();
  for (const { tables } of parsed) {
    for (const p of tables) {
      if (!byModule.has(p.spec.module)) byModule.set(p.spec.module, []);
      byModule.get(p.spec.module)!.push(p);
    }
  }
  for (const [module, tbls] of byModule) {
    const entDir = join(moduleDir(module), 'entities');
    const enumDir = join(moduleDir(module), 'enums');
    if (!existsSync(moduleDir(module))) throw new Error(`module dir missing: ${module}`);
    mkdirSync(entDir, { recursive: true });
    mkdirSync(enumDir, { recursive: true });
    for (const f of readdirSync(entDir)) if (isGenerated(join(entDir, f))) remove(join(entDir, f));
    for (const p of tbls) {
      emit(join(entDir, `${reg[p.spec.name].file}.entity.ts`), `// ${MARKER} - do not edit by hand\n` + entitySource(p, reg, enumNames));
    }
    const enumBody = enumsByModule.get(module);
    if (enumBody) {
      emit(join(enumDir, `${enumFileBase(module)}.enum.ts`), `// @generated-by db-gen — do not edit by hand\n` + enumBody.join('\n'));
    } else {
      // a module can import its enum file only if one exists
      const f = join(enumDir, `${enumFileBase(module)}.enum.ts`);
      if (isGenerated(f)) remove(f);
    }
    emit(
      join(entDir, 'index.ts'),
      `// @generated-by db-gen — do not edit by hand\n` +
        tbls.map((p) => `export { ${p.cls} } from './${reg[p.spec.name].file}.entity';`).join('\n') + '\n',
    );
    if (!module.startsWith('infrastructure/')) patchModule(module, tbls.map((p) => p.cls));
  }

  console.log(`generated ${parsed.length} migrations, ${[...byModule.values()].flat().length} entities`);
}

function singularFile(p: ParsedTable): string {
  const parts = p.spec.name.split('_');
  parts[parts.length - 1] = singular(parts[parts.length - 1]);
  return parts.join('_');
}
function enumKey(v: string): string {
  const k = v.replace(/[^A-Za-z0-9]+/g, '_').toUpperCase();
  return /^[0-9]/.test(k) ? `V_${k}` : k;
}

function writeMigration(mig: MigrationSpec, up: string[], down: string[]) {
  const cls = `${mig.name}${mig.ts}`;
  const BS = String.fromCharCode(92);
  const esc = (s: string) => s.split(BS).join(BS + BS).split('`').join(BS + '`').split('${').join(BS + '${');
  const q = (s: string) => `    await queryRunner.query(\`\n${esc(s).split('\n').map((l) => '      ' + l).join('\n')}\n    \`);`;
  const src =
    `// @generated-by db-gen — source: scripts/db-gen/spec (batch ${mig.batch})\n` +
    `import { MigrationInterface, QueryRunner } from 'typeorm';\n\n` +
    `export class ${cls} implements MigrationInterface {\n` +
    `  name = '${cls}';\n\n` +
    `  async up(queryRunner: QueryRunner): Promise<void> {\n${up.map(q).join('\n')}\n  }\n\n` +
    `  async down(queryRunner: QueryRunner): Promise<void> {\n${down.map(q).join('\n')}\n  }\n}\n`;
  emit(join(SRC, 'database', 'migrations', `${mig.ts}-${mig.name}.ts`), src);
}

function patchModule(module: string, classes: string[]) {
  const file = join(SRC, 'modules', module, `${module}.module.ts`);
  if (!existsSync(file)) throw new Error(`module file missing ${file}`);
  let src = readFileSync(file, 'utf8').split(String.fromCharCode(13)).join('');
  // Hand-maintained modules (Phase 9 AuthModule wires many providers) opt out of rewriting. The generator still
  // verifies that every generated entity is registered, so adding a table cannot silently skip the module.
  if (src.includes('// @db-gen:manual')) {
    const registered = /TypeOrmModule\.forFeature\(\[([^\]]*)\]\)/.exec(src)?.[1] ?? '';
    const missing = classes.filter((c) => !new RegExp(`\\b${c}\\b`).test(registered));
    if (missing.length) throw new Error(`${file}: manual module is missing generated entities: ${missing.join(', ')}`);
    emit(file, src);
    return;
  }
  src = src.replace(/\n?\/\/ @db-gen:begin[\s\S]*?\/\/ @db-gen:end\n?/g, '\n');
  src = src.replace(/^import \{ TypeOrmModule \} from '@nestjs\/typeorm';\n/m, '');
  src = src.replace(/^import \{[^}]*\} from '\.\/entities';\n/m, '');
  src = src.replace(/@Module\(\{\n(\s*)imports: \[TypeOrmModule\.forFeature\(\[[^\]]*\]\)\],\n\s*exports: \[TypeOrmModule\],\n/, '@Module({\n');
  const imp =
    `import { TypeOrmModule } from '@nestjs/typeorm';\nimport { ${classes.join(', ')} } from './entities';\n`;
  src = src.replace(/(import \{ Module \} from '@nestjs\/common';\n)/, `$1${imp}`);
  src = src.replace(
    '@Module({\n',
    `@Module({\n  imports: [TypeOrmModule.forFeature([${classes.join(', ')}])],\n  exports: [TypeOrmModule],\n`,
  );
  emit(file, src);
}

function finishCheck() {
  if (!CHECK) return;
  const cr = String.fromCharCode(13);
  const diffs: string[] = [];
  for (const [path, content] of planned) {
    const cur = existsSync(path) ? readFileSync(path, 'utf8').split(cr).join('') : null;
    if (cur !== content.split(cr).join('')) diffs.push(`${cur === null ? 'missing' : 'differs'}: ${relative(ROOT, path)}`);
  }
  for (const path of plannedRemovals) if (existsSync(path) && !planned.has(path)) diffs.push(`stale: ${relative(ROOT, path)}`);
  if (diffs.length) {
    console.error('generator output differs from committed files:\n' + diffs.join('\n'));
    process.exit(1);
  }
  console.log(`generator check ok (${planned.size} files deterministic and up to date)`);
}

export { expandTable, tableChecks, indexStatements, colDdl, fkDdl, ident, main };
if (require.main === module) {
  main();
  finishCheck();
}
