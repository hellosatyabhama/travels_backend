import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { TestCtx, createAuthApp } from '../support/auth-app';

/**
 * Phase 12 contract tests over the generated OpenAPI document: every catalogue, pricing and quotation route is documented with a typed success
 * response and bearer security, money is always an integer, and no request schema lets a client dictate a price or a distance.
 */
describe('OpenAPI contract of the commercial APIs (Phase 12)', () => {
  let ctx: TestCtx;
  let doc: any;
  beforeAll(async () => {
    ctx = await createAuthApp();
    doc = SwaggerModule.createDocument(ctx.app, new DocumentBuilder().setTitle('t').setVersion('1').addBearerAuth().build());
  });
  afterAll(async () => { await ctx.close(); });

  const EXPECTED: Array<[string, string]> = [
    ['get', '/admin/service-types'], ['get', '/admin/service-types/{id}'], ['post', '/admin/service-types'],
    ['patch', '/admin/service-types/{id}'], ['post', '/admin/service-types/{id}/activate'], ['post', '/admin/service-types/{id}/deactivate'],
    ['get', '/admin/states'], ['post', '/admin/states'], ['get', '/admin/cities'],
    ['post', '/admin/cities'], ['patch', '/admin/cities/{id}'], ['get', '/admin/service-areas'],
    ['get', '/admin/service-areas/{id}'], ['post', '/admin/service-areas'], ['patch', '/admin/service-areas/{id}'],
    ['post', '/admin/service-areas/{id}/activate'], ['post', '/admin/service-areas/{id}/deactivate'], ['get', '/admin/places'],
    ['get', '/admin/places/{id}'], ['post', '/admin/places'], ['patch', '/admin/places/{id}'],
    ['get', '/admin/routes'], ['get', '/admin/routes/{id}'], ['post', '/admin/routes'],
    ['patch', '/admin/routes/{id}'], ['post', '/admin/routes/{id}/activate'], ['post', '/admin/routes/{id}/deactivate'],
    ['get', '/admin/packages'], ['get', '/admin/packages/{id}'], ['post', '/admin/packages'],
    ['patch', '/admin/packages/{id}'], ['post', '/admin/packages/{id}/activate'], ['post', '/admin/packages/{id}/deactivate'],
    ['get', '/admin/tariff-plans'], ['get', '/admin/tariff-plans/{id}'], ['post', '/admin/tariff-plans'],
    ['patch', '/admin/tariff-plans/{id}'], ['post', '/admin/tariff-plans/{id}/activate'], ['post', '/admin/tariff-plans/{id}/archive'],
    ['get', '/admin/tariff-plans/{id}/versions'], ['post', '/admin/tariff-plans/{id}/versions'], ['get', '/admin/tariff-versions/{id}'],
    ['patch', '/admin/tariff-versions/{id}'], ['post', '/admin/tariff-versions/{id}/publish'], ['post', '/admin/tariff-versions/{id}/retire'],
    ['get', '/admin/tax-rates'], ['post', '/admin/tax-rates'], ['post', '/admin/tax-rates/{id}/activate'],
    ['post', '/admin/tax-rates/{id}/retire'], ['get', '/admin/promotions'], ['get', '/admin/promotions/{id}'],
    ['post', '/admin/promotions'], ['patch', '/admin/promotions/{id}'], ['post', '/admin/promotions/{id}/activate'],
    ['post', '/admin/promotions/{id}/pause'], ['post', '/admin/promotions/{id}/expire'], ['get', '/admin/quotes'],
    ['get', '/admin/quotes/{id}'], ['get', '/catalogue/service-types'], ['get', '/catalogue/places'],
    ['get', '/catalogue/packages'], ['get', '/catalogue/vehicle-categories'], ['post', '/search'],
    ['post', '/quotes/estimate'], ['post', '/quotes'], ['get', '/quotes'],
    ['get', '/quotes/{id}'],
  ];
  const ops = (): Array<{ method: string; path: string; op: any }> =>
    Object.entries<any>(doc.paths).flatMap(([path, item]) => Object.entries<any>(item).filter(([m]) => ['get', 'post', 'put', 'patch', 'delete'].includes(m)).map(([method, op]) => ({ method, path: path.replace(/^\/v1/, ''), op })));
  const isCommercial = (p: string) => EXPECTED.some(([, e]) => e === p);

  it('documents every Phase 12 endpoint', () => {
    const have = new Set(ops().map((o) => `${o.method} ${o.path}`));
    expect(EXPECTED.filter(([m, p]) => !have.has(`${m} ${p}`)).map(([m, p]) => `${m} ${p}`)).toEqual([]);
  });

  it('gives every commercial operation a summary, a tag, bearer security and a typed success response', () => {
    const mine = ops().filter((o) => EXPECTED.some(([m, p]) => m === o.method && p === o.path));
    expect(mine.length).toBe(EXPECTED.length);
    const problems: string[] = [];
    for (const { method, path, op } of mine) {
      const id = `${method} ${path}`;
      if (!op.summary) problems.push(`${id}: no summary`);
      if (!op.tags?.length) problems.push(`${id}: no tag`);
      if (!JSON.stringify(op.security ?? []).includes('bearer')) problems.push(`${id}: no bearer security`);
      const ok = Object.entries<any>(op.responses ?? {}).filter(([c]) => /^2/.test(c));
      if (!ok.length) { problems.push(`${id}: no 2xx response`); continue; }
      const schema = ok[0][1].content?.['application/json']?.schema;
      if (!(schema && (schema.$ref || schema.type || schema.allOf || schema.oneOf))) problems.push(`${id}: success response has no schema`);
    }
    expect(problems).toEqual([]);
  });

  it('exposes no unauthenticated commercial route', () => {
    expect(ops().filter((o) => isCommercial(o.path) && !JSON.stringify(o.op.security ?? []).includes('bearer')).map((o) => `${o.method} ${o.path}`)).toEqual([]);
  });

  // MaintenanceRecordDto.costMinor was documented as `object`; corrected in Phase 13 (type: number, nullable), so no known gap remains.
  const KNOWN_PHASE11_DOC_GAP = new Set<string>();

  it('documents every money property as an integer number of paise, never a decimal', () => {
    const bad: string[] = [];
    for (const [name, s] of Object.entries<any>(doc.components?.schemas ?? {})) {
      for (const [prop, def] of Object.entries<any>(s.properties ?? {})) {
        if (KNOWN_PHASE11_DOC_GAP.has(`${name}.${prop}`)) continue;
        if (/Minor$/.test(prop) && !['integer', 'number'].includes(def.type)) bad.push(`${name}.${prop}: ${def.type}`);
        if (/Minor$/.test(prop) && def.type === 'number' && def.format && /float|double/.test(def.format)) bad.push(`${name}.${prop}: ${def.format}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('lets no request schema dictate a price, a total, a distance or a tax amount', () => {
    for (const n of ['JourneyDto', 'EstimateDto', 'CreateQuoteDto']) {
      const props = Object.keys(doc.components.schemas[n]?.properties ?? {});
      expect(props.length).toBeGreaterThan(0);
      expect(props.filter((p) => /minor$|distance|duration|total|subtotal|discount|tax|fare|price/i.test(p))).toEqual([]);
    }
  });

  it('keeps tariff internals out of every customer-facing schema', () => {
    for (const n of ['SearchResultDto', 'SearchItemDto', 'FareDto', 'FareLineDto', 'QuoteDto', 'CategoryCardDto']) {
      const props = Object.keys(doc.components.schemas[n]?.properties ?? {});
      expect(props.length).toBeGreaterThan(0);
      expect(props.filter((p) => /contentHash|tariffVersion|tariffPlan|priority|publishedBy|vehicleId|registration|partner|driver/i.test(p))).toEqual([]);
    }
  });
});
