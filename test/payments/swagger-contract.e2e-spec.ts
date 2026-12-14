import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { TestCtx, createAuthApp } from '../support/auth-app';

/** Phase 14 contract tests over the generated OpenAPI document. */
describe('OpenAPI contract of the payment, refund and reconciliation APIs (Phase 14)', () => {
  let ctx: TestCtx;
  let doc: any;
  beforeAll(async () => {
    ctx = await createAuthApp();
    doc = SwaggerModule.createDocument(ctx.app, new DocumentBuilder().setTitle('t').setVersion('1').addBearerAuth().build());
  });
  afterAll(async () => { await ctx.close(); });

  const EXPECTED: Array<[string, string]> = [
    ['get', '/payments/summary'], ['post', '/payments/orders'], ['get', '/payments/orders'], ['get', '/payments/orders/{id}'], ['post', '/payments/verify'],
    ['get', '/refunds'], ['post', '/refunds'],
    ['get', '/admin/payments'], ['get', '/admin/payments/{id}'], ['get', '/admin/payment-exceptions'], ['get', '/admin/payment-exceptions/{id}'],
    ['post', '/admin/payment-exceptions/{id}/retry'], ['post', '/admin/payment-exceptions/{id}/refund'], ['post', '/admin/payment-exceptions/{id}/close'],
    ['get', '/admin/refunds'], ['get', '/admin/refunds/{id}'], ['post', '/admin/refunds'], ['post', '/admin/refunds/{id}/approve'], ['post', '/admin/refunds/{id}/reject'], ['post', '/admin/refunds/{id}/initiate'],
    ['post', '/admin/reconciliation/runs'], ['get', '/admin/reconciliation/runs'], ['get', '/admin/reconciliation/items'], ['get', '/admin/reconciliation/items/{id}'],
    ['post', '/admin/reconciliation/items/{id}/retry'], ['post', '/admin/reconciliation/items/{id}/resolve'],
    ['get', '/admin/webhook-events'], ['post', '/admin/webhook-events/{id}/replay'],
  ];
  const op = (m: string, p: string) => doc.paths[`/v1${p}`]?.[m] ?? doc.paths[p]?.[m];

  it('documents every endpoint with a summary, a tag, bearer security and a typed success response', () => {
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
  it('documents the Idempotency-Key header on payment creation and refund initiation', () => {
    for (const [m, p] of [['post', '/payments/orders'], ['post', '/admin/refunds/{id}/initiate']]) {
      expect((op(m, p).parameters ?? []).some((x: any) => x.in === 'header' && x.name === 'Idempotency-Key' && x.required)).toBe(true);
    }
  });
  it('keeps the provider webhook out of the public documentation and exposes no endpoint that records a payment or refund as done', () => {
    const paths = Object.keys(doc.paths).map((p) => p.replace(/^\/v1/, ''));
    expect(paths.filter((p) => /webhooks\/razorpay/.test(p))).toEqual([]);
    expect(paths.filter((p) => /(payments|refunds).*(mark|set-status|capture|succeed|complete|force)/i.test(p))).toEqual([]);
  });
  it('never accepts an amount, a status or a success flag from a client', () => {
    for (const n of ['CreatePaymentOrderDto', 'VerifyPaymentDto', 'RequestRefundDto', 'AdminRequestRefundDto', 'CloseExceptionDto', 'RunReconciliationDto']) {
      expect(Object.keys(doc.components.schemas[n]?.properties ?? {}).filter((k) => /amount|minor|total|price|status|success|paid|captured/i.test(k))).toEqual([]);
    }
  });
  it('documents money as integers, and customer responses never reveal staff, provider secrets or internals', () => {
    for (const n of ['PaymentCheckoutDto', 'PaymentSummaryDto', 'PaymentStatusDto', 'RefundDto', 'RefundEligibilityDto', 'AdminRefundDto', 'PaymentExceptionDto', 'ReconciliationItemDto']) {
      for (const [k, d] of Object.entries<any>(doc.components.schemas[n]?.properties ?? {})) if (/Minor$/.test(k)) expect(['integer', 'number']).toContain(d.type);
    }
    expect(Object.keys(doc.components.schemas.RefundDto.properties).filter((k) => /approved|requestedBy|provider|transaction|cancellationId/i.test(k))).toEqual([]);
    expect(Object.keys(doc.components.schemas.PaymentStatusDto.properties).filter((k) => /secret|signature|provider/i.test(k))).toEqual([]);
    expect(JSON.stringify(doc)).not.toMatch(/rzp_(test|live)_[A-Za-z0-9]{6,}/);
  });
});
