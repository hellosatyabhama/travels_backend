/**
 * Generates database documentation from the LIVE schema (pg_catalog) plus the
 * generator specs (descriptions, module ownership). Counts are computed, never
 * hand-written. Run: npm run db:docs  (against the local/dev or test database).
 */
import 'reflect-metadata';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import dataSource from '../../src/database/data-source';
import { MIGRATIONS } from '../db-gen/spec';

const OUT = join(process.cwd(), 'docs', 'database');

const DOMAINS: Record<string, { title: string; modules: string[] }> = {
  identity: { title: 'Identity and access', modules: ['users', 'auth', 'roles', 'sessions'] },
  customers: { title: 'Customers, addresses and consent', modules: ['customers', 'addresses', 'consent'] },
  catalogue: { title: 'Geography and catalogue', modules: ['service-areas', 'places', 'routes', 'vehicle-categories', 'packages', 'catalogue'] },
  fleet: { title: 'Fleet, drivers and vehicles', modules: ['fleet', 'vehicles', 'drivers', 'documents', 'availability'] },
  pricing: { title: 'Pricing, tariffs, promotions and policies', modules: ['tariffs', 'pricing', 'promotions', 'policies'] },
  quotations: { title: 'Search and quotations', modules: ['searches', 'quotes'] },
  bookings: { title: 'Bookings, changes and cancellations', modules: ['bookings', 'booking-changes', 'cancellations'] },
  inventory: { title: 'Inventory and availability', modules: ['inventory'] },
  payments: { title: 'Payments, refunds and reconciliation', modules: ['payments', 'refunds', 'reconciliation', 'webhooks'] },
  trips: { title: 'Dispatch, trips and tracking', modules: ['dispatch', 'assignments', 'trips', 'tracking'] },
  billing: { title: 'Billing, earnings and payouts', modules: ['billing', 'invoices', 'earnings', 'payouts'] },
  support: { title: 'Support, safety and reviews', modules: ['support', 'safety', 'reviews'] },
  notifications: { title: 'Notifications', modules: ['notifications'] },
  administration: { title: 'Administration, audit, CMS and settings', modules: ['audit', 'settings', 'cms', 'enquiries', 'admin', 'uploads'] },
};

const specByTable = new Map<string, { module: string; desc: string; kind: string }>();
for (const m of MIGRATIONS) for (const t of m.tables) specByTable.set(t.name, { module: t.module, desc: t.desc, kind: t.kind });

const esc = (s: unknown) => String(s ?? '').split('|').join('\\|').split('\n').join(' ');
const domainOf = (table: string) => {
  const mod = specByTable.get(table)?.module;
  return Object.entries(DOMAINS).find(([, d]) => mod && d.modules.includes(mod))?.[0] ?? 'platform';
};
function group<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(r);
  }
  return m;
}

async function main() {
  await dataSource.initialize();
  const q = (sql: string) => dataSource.query(sql);
  mkdirSync(join(OUT, 'domains'), { recursive: true });

  const tables: any[] = await q(`
    SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND NOT c.relispartition AND c.relname <> 'spatial_ref_sys'
     ORDER BY c.relname`);
  const cols: any[] = await q(`
    SELECT table_name, column_name, ordinal_position, udt_name, is_nullable, column_default, character_maximum_length, is_generated
      FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`);
  const cons: any[] = await q(`
    SELECT conrelid::regclass::text AS tbl, conname, contype, pg_get_constraintdef(oid) AS def, confrelid::regclass::text AS ref
      FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`);
  const idx: any[] = await q(`SELECT tablename AS tbl, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2`);
  const trg: any[] = await q(`
    SELECT tgrelid::regclass::text AS tbl, tgname FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE NOT tgisinternal AND ns.nspname = 'public' AND tgrelid::regclass::text NOT LIKE 'driver_locations_%' ORDER BY 1, 2`);
  const fns: any[] = await q(`SELECT proname, pg_get_function_arguments(oid) AS args FROM pg_proc WHERE proname LIKE 'fn\\_%' ORDER BY 1`);
  const migs: any[] = await q(`SELECT name FROM schema_migrations ORDER BY timestamp`);

  const tableNames = new Set(tables.map((t) => t.name));
  const colsBy = group(cols, (c) => c.table_name);
  const consBy = group(cons, (c) => c.tbl);
  const trgBy = group(trg, (t) => t.tbl);
  const mainCons = cons.filter((c) => !c.tbl.startsWith('driver_locations_'));
  const mainIdx = idx.filter((i) => !i.tbl.startsWith('driver_locations_'));

  const stats = {
    tables: tables.length,
    columns: cols.filter((c) => tableNames.has(c.table_name)).length,
    primaryKeys: mainCons.filter((c) => c.contype === 'p').length,
    foreignKeys: mainCons.filter((c) => c.contype === 'f').length,
    uniqueConstraints: mainCons.filter((c) => c.contype === 'u').length,
    uniqueIndexes: mainIdx.filter((i) => i.indexdef.startsWith('CREATE UNIQUE INDEX') && !i.indexname.startsWith('pk_') && !i.indexname.endsWith('_pkey')).length,
    checks: mainCons.filter((c) => c.contype === 'c').length,
    exclusions: mainCons.filter((c) => c.contype === 'x').length,
    indexes: mainIdx.length,
    spatialIndexes: mainIdx.filter((i) => / USING gist /.test(i.indexdef) && /location|boundary|geometry|geography|path|route/i.test(i.indexdef)).length,
    triggers: trg.length,
    functions: fns.length,
    migrations: migs.length,
    domains: Object.keys(DOMAINS).length,
  };

  const byDomain = group(tables, (t) => domainOf(t.name));
  const describe = (name: string) =>
    specByTable.get(name)?.desc ??
    (name === 'outbox_events' ? 'Transactional outbox (pre-existing infrastructure)' : name === 'schema_migrations' ? 'TypeORM migration history' : '');

  // entity inventory
  let inv = `# Entity inventory\n\n_Generated from the live schema by \`npm run db:docs\`. ${stats.tables} tables._\n\n| Table | Domain | Kind | Columns | FKs | Description |\n|---|---|---|---|---|---|\n`;
  for (const t of tables) {
    const fks = (consBy.get(t.name) ?? []).filter((c) => c.contype === 'f').length;
    inv += `| \`${t.name}\` | ${domainOf(t.name)} | ${specByTable.get(t.name)?.kind ?? 'infrastructure'} | ${colsBy.get(t.name)?.length ?? 0} | ${fks} | ${esc(describe(t.name))} |\n`;
  }
  writeFileSync(join(OUT, 'entity-inventory.md'), inv);

  // data dictionary
  let dd = `# Data dictionary\n\n_Generated from the live schema. Money columns are \`bigint\` minor units (paise)._\n`;
  for (const t of tables) {
    dd += `\n## \`${t.name}\`\n\n${esc(describe(t.name))}\n\n| Column | Type | Null | Default | Notes |\n|---|---|---|---|---|\n`;
    const fkCols = new Map<string, string>();
    const pk = new Set<string>();
    for (const c of consBy.get(t.name) ?? []) {
      if (c.contype === 'f') {
        const m = /FOREIGN KEY \((\w+)\)/.exec(c.def);
        if (m) fkCols.set(m[1], `FK to ${c.ref}`);
      }
      if (c.contype === 'p') for (const m of c.def.matchAll(/\b(\w+)\b/g)) pk.add(m[1]);
    }
    for (const c of colsBy.get(t.name) ?? []) {
      const notes = [pk.has(c.column_name) ? 'PK' : '', fkCols.get(c.column_name) ?? '', c.is_generated === 'ALWAYS' ? 'generated' : ''].filter(Boolean).join('; ');
      const len = c.character_maximum_length ? `(${c.character_maximum_length})` : '';
      dd += `| ${c.column_name} | ${c.udt_name}${len} | ${c.is_nullable === 'YES' ? 'yes' : 'no'} | ${esc(c.column_default)} | ${notes} |\n`;
    }
    const kinds: Record<string, string> = { c: 'check', x: 'exclusion', u: 'unique' };
    const extra = (consBy.get(t.name) ?? []).filter((c) => kinds[c.contype]);
    if (extra.length) dd += `\n**Constraints**\n\n${extra.map((c) => `- \`${c.conname}\` (${kinds[c.contype]}): \`${esc(c.def)}\``).join('\n')}\n`;
    const tr = trgBy.get(t.name) ?? [];
    if (tr.length) dd += `\n**Triggers:** ${tr.map((x) => `\`${x.tgname}\``).join(', ')}\n`;
  }
  writeFileSync(join(OUT, 'data-dictionary.md'), dd);

  // ERDs
  const erd = (names: string[]) => {
    const set = new Set(names);
    let out = '```mermaid\nerDiagram\n';
    for (const n of names) {
      out += `  ${n} {\n`;
      for (const c of (colsBy.get(n) ?? []).slice(0, 8)) out += `    ${String(c.udt_name).replace(/[^a-z0-9_]/gi, '_')} ${c.column_name}\n`;
      out += '  }\n';
    }
    for (const n of names) {
      for (const c of consBy.get(n) ?? []) {
        if (c.contype === 'f' && c.ref && set.has(c.ref)) out += `  ${c.ref} ||--o{ ${n} : "${/FOREIGN KEY \((\w+)\)/.exec(c.def)?.[1] ?? ''}"\n`;
      }
    }
    return out + '```\n';
  };

  for (const [key, d] of Object.entries(DOMAINS)) {
    const names = (byDomain.get(key) ?? []).map((t) => t.name);
    const set = new Set(names);
    let md = `# ${d.title}\n\n_Generated: ${names.length} tables. See the [data dictionary](../data-dictionary.md) for every column._\n\n## ERD\n\n${erd(names)}\n## Tables\n\n| Table | Kind | Purpose |\n|---|---|---|\n`;
    for (const n of names) md += `| \`${n}\` | ${specByTable.get(n)?.kind} | ${esc(describe(n))} |\n`;
    const ext = new Set<string>();
    for (const n of names) for (const c of consBy.get(n) ?? []) if (c.contype === 'f' && c.ref && !set.has(c.ref)) ext.add(`\`${n}\` references \`${c.ref}\``);
    md += `\n## Cross-domain references\n\n${ext.size ? [...ext].sort().map((e) => `- ${e}`).join('\n') : '_None._'}\n\n## Database-enforced invariants\n\n`;
    const lines: string[] = [];
    for (const n of names) {
      for (const c of consBy.get(n) ?? []) if (c.contype === 'x') lines.push(`- \`${n}\`: exclusion \`${c.conname}\``);
      for (const t of trgBy.get(n) ?? []) if (!t.tgname.includes('updated_at')) lines.push(`- \`${n}\`: trigger \`${t.tgname}\``);
    }
    md += lines.length ? lines.join('\n') + '\n' : '_Standard keys, checks and indexes only._\n';
    writeFileSync(join(OUT, 'domains', `${key}.md`), md);
  }

  const dep = new Set<string>();
  for (const t of tables) {
    for (const c of consBy.get(t.name) ?? []) {
      if (c.contype !== 'f' || !c.ref || c.ref === t.name) continue;
      const a = domainOf(t.name);
      const b = domainOf(c.ref);
      if (a !== b) dep.add(`  ${a} --> ${b}`);
    }
  }
  const master = `# Master ERD\n\n_Generated from the live schema: ${stats.tables} tables, ${stats.foreignKeys} foreign keys. Column lists are abbreviated; each domain document has its own diagram._\n\n## Domain dependency overview\n\n\`\`\`mermaid\nflowchart LR\n${[...dep].sort().join('\n')}\n\`\`\`\n\n## Per-domain diagrams\n\n${Object.entries(DOMAINS).map(([k, d]) => `- [${d.title}](domains/${k}.md)`).join('\n')}\n`;
  writeFileSync(join(OUT, 'master-erd.md'), master);

  let ix = `# Indexing strategy\n\n_Generated counts: ${stats.indexes} indexes (${stats.uniqueIndexes} unique, ${stats.spatialIndexes} spatial GiST)._\n\n## Principles\n\n- Every foreign key column leads at least one index (enforced by a database test).\n- Natural-key uniqueness uses partial unique indexes scoped to live rows (\`WHERE deleted_at IS NULL\`) so soft-deleted identifiers can be reused.\n- Time-range overlap prevention uses GiST exclusion constraints, never application locks.\n- Spatial columns are \`geometry(...,4326)\` with a GiST index, plus a functional GiST index on \`(col::geography)\` for metre-accurate distance queries.\n- Partial indexes serve hot queue and expiry scans (for example active holds by \`expires_at\`).\n\n## All indexes\n\n| Table | Index | Definition |\n|---|---|---|\n`;
  for (const i of mainIdx) ix += `| ${i.tbl} | \`${i.indexname}\` | \`${esc(i.indexdef.replace(/^CREATE (UNIQUE )?INDEX \S+ ON public\./, '$1'))}\` |\n`;
  writeFileSync(join(OUT, 'indexing-strategy.md'), ix);

  let ci = `# Constraints and invariants\n\n_Generated counts: ${stats.primaryKeys} primary keys, ${stats.foreignKeys} foreign keys, ${stats.checks} checks, ${stats.exclusions} exclusion constraints, ${stats.triggers} triggers, ${stats.functions} functions._\n\n## Exclusion constraints\n\n`;
  ci += mainCons.filter((c) => c.contype === 'x').map((c) => `- \`${c.tbl}.${c.conname}\`: \`${esc(c.def)}\``).join('\n');
  ci += `\n\n## Triggers\n\n| Table | Trigger |\n|---|---|\n${trg.map((t) => `| ${t.tbl} | \`${t.tgname}\` |`).join('\n')}`;
  ci += `\n\n## Functions\n\n${fns.map((f) => `- \`${f.proname}(${f.args})\``).join('\n')}\n`;
  writeFileSync(join(OUT, 'constraints-and-invariants.md'), ci);

  writeFileSync(join(OUT, 'schema-stats.json'), JSON.stringify({ ...stats, migrationsApplied: migs.map((m) => m.name) }, null, 2) + '\n');
  console.log('docs generated', JSON.stringify(stats));
  await dataSource.destroy();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
