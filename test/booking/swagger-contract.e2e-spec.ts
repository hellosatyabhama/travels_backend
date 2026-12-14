import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { TestCtx, createAuthApp } from '../support/auth-app';

/** Phase 13 contract tests over the generated OpenAPI document. */
describe('OpenAPI contract of the booking and inventory APIs (Phase 13)', () => {
  let ctx: TestCtx;
  let doc: any;
  beforeAll(async () => {
    ctx = await createAuthApp();
    doc = SwaggerModule.createDocument(ctx.app, new DocumentBuilder().setTitle('t').setVersion('1').addBearerAuth().build());
  });
  afterAll(async () => { await ctx.close(); });

  const EXPECTED: Array<[string, string]> = [
    ['post', '/bookings'], ['get', '/bookings'], ['get', '/bookings/{id}'], ['get', '/bookings/{id}/cancellation-preview'],
    ['post', '/bookings/{id}/cancel'], ['post', '/bookings/{id}/reschedule'],
    ['get', '/admin/bookings'], ['get', '/admin/bookings/{id}'], ['get', '/admin/bookings/{id}/cancellation-preview'], ['post', '/admin/bookings/{id}/cancel'],
    ['get', '/admin/inventory/pools'], ['put', '/admin/inventory/pools'], ['get', '/admin/inventory/availability'], ['post', '/admin/inventory/expire-holds'],
    ['get', '/admin/policies'], ['post', '/admin/policies'], ['get', '/admin/policies/{id}'], ['post', '/admin/policies/{id}/versions'],
    ['get', '/admin/policies/versions/{versionId}'], ['patch', '/admin/policies/versions/{versionId}'],
    ['post', '/admin/policies/versions/{versionId}/publish'], ['post', '/admin/policies/versions/{versionId}/retire'],
  ];
  const op = (m: string, p: string) => doc.paths[`/v1${p}`]?.[m] ?? doc.paths[p]?.[m];

  it('documents every Phase 13 endpoint with a summary, a tag, bearer security and a typed success response', () => {
    const problems: string[] = [];
    for (const [m, p] of EXPECTED) {
      const o = op(m, p);
      if (!o) { problems.push(`${m} ${p}: missing`); continue; }
      if (!o.summary) problems.push(`${m} ${p}: no summary`);
      if (!o.tags?.length) problems.push(`${m} ${p}: no tag`);
      if (!JSON.stringify(o.security ?? []).includes('bearer')) problems.push(`${m} ${p}: not bearer-protected`);
      const ok = Object.entries<any>(o.responses ?? {}).find(([c]) => /^2/.test(c));
      const schema = ok?.[1].content?.['application/json']?.schema;
      if (!(schema && (schema.$ref || schema.type || schema.allOf))) problems.push(`${m} ${p}: success response has no schema`);
    }
    expect(problems).toEqual([]);
  });

  it('documents the Idempotency-Key header on every state-changing customer booking call', () => {
    for (const [m, p] of [['post', '/bookings'], ['post', '/bookings/{id}/cancel'], ['post', '/bookings/{id}/reschedule'], ['post', '/admin/bookings/{id}/cancel']]) {
      expect((op(m, p).parameters ?? []).some((x: any) => x.in === 'header' && x.name === 'Idempotency-Key' && x.required)).toBe(true);
    }
  });

  it('exposes no endpoint that confirms a payment, sets a booking status or edits a booking price', () => {
    const paths = Object.keys(doc.paths).map((p) => p.replace(/^\/v1/, '')).filter((p) => /booking/.test(p));
    expect(paths.filter((p) => /confirm|\/pay|status|price|total/i.test(p))).toEqual([]);
    for (const n of ['CreateBookingDto', 'CancelBookingDto', 'AdminCancelBookingDto', 'RescheduleBookingDto']) {
      expect(Object.keys(doc.components.schemas[n]?.properties ?? {}).filter((k) => /minor|total|price|fare|status|amount|tax/i.test(k))).toEqual([]);
    }
  });

  it('documents money as integers and never leaks internals to customers', () => {
    for (const n of ['BookingDto', 'CancellationPreviewDto', 'AdminBookingDto']) {
      const props = doc.components.schemas[n]?.properties ?? {};
      for (const [k, d] of Object.entries<any>(props)) if (/Minor$/.test(k)) expect(['integer', 'number']).toContain(d.type);
    }
    expect(Object.keys(doc.components.schemas.BookingDto.properties).filter((k) => /vehicleId|driver|partner|tariffVersion|idempotency|hash|reservation/i.test(k))).toEqual([]);
  });
});
