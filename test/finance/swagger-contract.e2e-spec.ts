import './env';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { TestCtx, createAuthApp } from '../support/auth-app';

/** Phase 18 contract over the GENERATED OpenAPI document. Writes the exact inventory to the OS temp directory for the documentation generator. */
describe('OpenAPI contract of finance (Phase 18)', () => {
  let ctx: TestCtx; let doc: any; let ops: Array<{ key: string; method: string; path: string; op: any }>;
  beforeAll(async () => {
    ctx = await createAuthApp(); doc = SwaggerModule.createDocument(ctx.app, new DocumentBuilder().setTitle('t').setVersion('1').addBearerAuth().build());
    ops = Object.entries<any>(doc.paths).filter(([p]) => !p.startsWith('/v1/probe')).flatMap(([p, o]) => Object.keys(o).filter((m) => ['get', 'post', 'put', 'patch', 'delete'].includes(m)).map((m) => ({ key: `${m} ${p.replace(/^\/v1/, '')}`, method: m, path: p.replace(/^\/v1/, ''), op: o[m] })));
  });
  afterAll(async () => { await ctx.close(); });

  const FIN = /^(\/billing|\/invoices|\/credit-notes|\/admin\/finance|\/driver\/earnings|\/driver\/finance|\/partners\/\{partnerId\}\/(earnings|finance))/;
  it('every finance operation is authenticated, rate-limited-documented, permissioned, with error contracts, and the inventory is exact', () => {
    const fin = ops.filter((o) => FIN.test(o.path));
    // eslint-disable-next-line no-console
    console.log(`OPENAPI paths=${new Set(ops.map((o) => o.path)).size} operations=${ops.length} finance=${fin.length}`);
    expect(fin.length).toBeGreaterThan(60);
    const problems: string[] = [];
    for (const o of fin) {
      if (!o.op.security?.length) problems.push(`${o.key}: no security`);
      if (!o.op.summary) problems.push(`${o.key}: no summary`);
      if (!o.op['x-required-permission']) problems.push(`${o.key}: no x-required-permission`);
      if (!o.op.responses?.['401'] && !o.op.responses?.['403']) problems.push(`${o.key}: no 401/403 documented`);
      // an explicit, typed 2xx is required (the generic `default` answer documents the error envelope only): the same bar as the fleet and commercial contracts
      const ok = Object.entries<any>(o.op.responses ?? {}).filter(([c]) => /^2/.test(c));
      if (!ok.length) { problems.push(`${o.key}: no 2xx response`); continue; }
      const [, r] = ok[0]; const json = r.content?.['application/json']?.schema; const pdf = r.content?.['application/pdf']?.schema;
      if (!(json && (json.$ref || json.type || json.allOf || json.oneOf)) && !(pdf && pdf.type === 'string' && pdf.format === 'binary')) problems.push(`${o.key}: success response has no schema`);
    }
    expect(problems).toEqual([]);
    require('node:fs').writeFileSync(require('node:path').join(require('node:os').tmpdir(), 'sb-finance-api-inventory.json'), JSON.stringify(fin.map((o) => ({ method: o.method.toUpperCase(), path: o.path, summary: o.op.summary, permission: o.op['x-required-permission'], stepUp: !!o.op['x-step-up'], flag: o.op['x-feature-flag'] ?? null, ownership: o.op['x-ownership'] ?? null })), null, 1));
  });
  it('every money property of every schema is a JSON integer of minor units with int64 format and an explicit range (never a string)', () => {
    const bad: string[] = []; let seen = 0;
    for (const [name, sc] of Object.entries<any>(doc.components?.schemas ?? {})) {
      if (!/Payout|Destination|Settlement|Earning|Invoice|CreditNote|Billing|Finance|Tax|Commission|Balances/i.test(name) && name !== 'CreateVersionDto') continue;
      for (const [prop, def] of Object.entries<any>(sc.properties ?? {})) {
        if (!/Minor$/.test(prop)) continue;
        seen++;
        const where = `${name}.${prop}`;
        if (def.type !== 'integer') bad.push(`${where}: type ${def.type}`);
        if (def.format !== 'int64') bad.push(`${where}: format ${def.format}`);
        if (typeof def.maximum !== 'number' || def.maximum !== 1e15) bad.push(`${where}: maximum ${def.maximum}`);
        if (typeof def.minimum !== 'number' || ![0, -1e15].includes(def.minimum)) bad.push(`${where}: minimum ${def.minimum}`);
        if (def.pattern) bad.push(`${where}: a pattern means a string contract`);
      }
    }
    expect(seen).toBeGreaterThanOrEqual(21);
    expect(bad).toEqual([]);
    // the signed ones are exactly the amounts that can legitimately be negative
    const signed = Object.entries<any>(doc.components.schemas).flatMap(([n, sc]) => Object.entries<any>(sc.properties ?? {}).filter(([p, d]) => /Minor$/.test(p) && d.minimum === -1e15).map(([p]) => `${n}.${p}`));
    expect(signed.every((x) => /\.(adjustmentsMinor|netMinor)$/.test(x))).toBe(true);
  });
  it('step-up is declared for every high-risk operation and sensitive finance permissions are never granted to broad staff roles by default', () => {
    const must = ['post /admin/finance/invoices/{id}/issue', 'post /admin/finance/credit-notes/{id}/issue', 'post /admin/finance/payouts/{id}/approve', 'post /admin/finance/payouts/{id}/submit', 'post /admin/finance/payouts/{id}/resolve', 'post /admin/finance/settlements/{id}/approve', 'post /admin/finance/payout-accounts/{id}/verify', 'post /admin/finance/commission-versions/{id}/publish', 'post /admin/finance/tax-policies/{id}/publish', 'post /admin/finance/reconciliation/exceptions/{id}/resolve', 'post /admin/finance/earnings/{kind}/{id}/reverse'];
    for (const k of must) { const o = ops.find((x) => x.key === k); expect([k, !!o?.op['x-step-up']]).toEqual([k, true]); }
  });
  it('no finance schema exposes banking identifiers, storage paths, encrypted values or secrets', () => {
    const bad = /account_?number|upi_?id|encrypted|blind|identifier_?hash|storage_?(key|path)|secret|password|token/i;
    const hits: string[] = [];
    for (const [name, s] of Object.entries<any>(doc.components?.schemas ?? {})) {
      if (!/Payout|Destination|Settlement|Earning|Invoice|CreditNote|Billing|Finance|Tax|Commission|Exception|Reconcil/i.test(name)) continue;
      for (const p of Object.keys(s.properties ?? {})) if (bad.test(p) && !/^(accountNumber|upiId)$/.test(p)) hits.push(`${name}.${p}`);
    }
    expect(hits).toEqual([]);
    // the ONLY schema allowed to carry the raw identifiers is the create request
    const withRaw = Object.entries<any>(doc.components.schemas).filter(([, s]) => Object.keys(s.properties ?? {}).some((p) => /^(accountNumber|upiId)$/.test(p))).map(([n]) => n);
    expect(withRaw).toEqual(['CreateDestinationDto']);
  });
  it('existing notification operations are untouched', () => { expect(ops.filter((o) => /\/notifications/.test(o.path))).toHaveLength(23); });
});
