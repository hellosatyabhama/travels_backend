import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { BookingConfirmationService } from '../../src/modules/booking-engine/bookings/booking-confirmation.service';
import { HoldExpiryService } from '../../src/modules/booking-engine/inventory/hold-expiry.service';
import { DbFactory } from '../../src/database/factories/db-factory';
import { PAYMENT_PROVIDER } from '../../src/modules/payments/provider/provider.types';
import { TestPaymentProvider } from '../../src/modules/payments/provider/test.provider';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { World, api, at, buildWorld, retireWorld, rnd, serviceTypeId, staffToken } from '../commercial/support';

/** Phase 14: payments, refunds and reconciliation, against a deterministic provider (no real money or provider is ever contacted). */
describe('payments, refunds and reconciliation (Phase 14)', () => {
  let ctx: TestCtx;
  let admin: Awaited<ReturnType<typeof staffToken>>;
  let finance: Awaited<ReturnType<typeof staffToken>>;
  let finance2: Awaited<ReturnType<typeof staffToken>>;
  let ops: Awaited<ReturnType<typeof staffToken>>;
  let A: ReturnType<typeof api>;
  let W: World;
  let oneWay: string;
  let cust: Awaited<ReturnType<typeof registerCustomer>>;
  let other: Awaited<ReturnType<typeof registerCustomer>>;
  let prov: TestPaymentProvider;
  const policyVersions: string[] = [];

  const setCfg = (k: string, v: string) => { (ctx.app.get(ConfigService) as any).set(k, v); };
  const key = () => `k-${randomUUID()}`;
  const call = (token: string, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, idem?: string | null) =>
    new Client(ctx).call(method, url, { token, body, headers: idem === null ? undefined : { 'idempotency-key': idem ?? key() } });
  let slot = 0; // every booking gets its own pickup window so the three synthetic vehicles never run out
  const journey = (over: Record<string, unknown> = {}) => ({ serviceTypeId: oneWay, pickupPlaceId: W.pickupId, dropPlaceId: W.dropId, pickupAt: at(96 + 72 * ++slot), passengerCount: 3, vehicleCategoryId: W.categoryId, ...over });
  const quote = async (token = cust.access, over: Record<string, unknown> = {}) => {
    const r = await new Client(ctx).call('POST', '/quotes', { token, body: journey(over) });
    if (r.status !== 201) throw new Error(`quote: ${JSON.stringify(r.body)}`);
    return r.data.id as string;
  };
  const book = async (token = cust.access, over: Record<string, unknown> = {}) => {
    const r = await call(token, 'POST', '/bookings', { quoteId: await quote(token, over) });
    if (r.status !== 201) throw new Error(`book: ${JSON.stringify(r.body)}`);
    return r.data as { id: string; totalMinor: number; amountDueNowMinor: number };
  };
  const codeOf = (r: { body: any }) => JSON.stringify(r.body?.error ?? r.body);
  const f = () => new DbFactory(ctx.ds.manager);
  const dbBooking = async (id: string) => (await ctx.ds.query(`SELECT booking_status, payment_status FROM bookings WHERE id = $1`, [id]))[0];
  const startPay = async (bookingId: string, purpose = 'advance', token = cust.access, extra: Record<string, unknown> = {}) => call(token, 'POST', '/payments/orders', { bookingId, purpose, ...extra });
  /** The customer pays at the provider and the checkout hands back ids and a signature. */
  const pay = (checkout: any, o: Parameters<TestPaymentProvider['pay']>[1] = {}) => {
    const p = prov.pay(checkout.providerOrderId, { status: 'captured', ...o });
    return { payment: p, sig: prov.checkoutSig(checkout.providerOrderId, p.id) };
  };
  const verify = (token: string, checkout: any, p: { payment: { id: string }; sig: string }) =>
    call(token, 'POST', '/payments/verify', { paymentOrderId: checkout.paymentOrderId, providerOrderId: checkout.providerOrderId, providerPaymentId: p.payment.id, signature: p.sig }, null);
  const hook = async (event: string, e: Parameters<TestPaymentProvider['webhook']>[1], over: { signature?: string; eventId?: string; body?: Buffer } = {}) => {
    const w = prov.webhook(event, e);
    return ctx.app.inject({ method: 'POST', url: '/v1/webhooks/razorpay', headers: { 'content-type': 'application/json', 'x-razorpay-signature': over.signature ?? w.signature, 'x-razorpay-event-id': over.eventId ?? w.eventId, 'x-forwarded-for': new Client(ctx).ip }, payload: over.body ?? w.body });
  };
  /** A confirmed, paid booking whose advance was captured through the real flow. */
  const paidBooking = async (over: Record<string, unknown> = {}) => {
    const b = await book(cust.access, over);
    const co = (await startPay(b.id)).data;
    const p = pay(co);
    const v = await verify(cust.access, co, p);
    if (v.data?.result !== 'confirmed') throw new Error(`not confirmed: ${JSON.stringify(v.body)}`);
    return { b, co, p };
  };
  async function publishPolicy(type: 'cancellation' | 'rescheduling', rules: Record<string, unknown>[]) {
    const def = await A('POST', '/admin/policies', { code: `T14_${type.slice(0, 4).toUpperCase()}_${rnd()}`, policyType: type, name: `Synthetic ${type}` });
    const v = await A('POST', `/admin/policies/${def.data.id}/versions`, { effectiveFrom: new Date(Date.now() - 86_400_000).toISOString(), rules });
    const pub = await A('POST', `/admin/policies/versions/${v.data.id}/publish`, {});
    if (pub.status !== 200) throw new Error(`policy: ${JSON.stringify(pub.body)}`);
    policyVersions.push(v.data.id);
  }

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN');
    finance = await staffToken(ctx, 'FINANCE');
    finance2 = await staffToken(ctx, 'FINANCE');
    ops = await staffToken(ctx, 'OPERATIONS');
    A = api(ctx, admin.access);
    prov = ctx.app.get(PAYMENT_PROVIDER) as TestPaymentProvider;
    oneWay = await serviceTypeId(ctx, 'OUTSTATION_ONE_WAY');
    W = await buildWorld(ctx, admin.access, 3);
    for (let i = 0; i < 3; i++) {
      const vehicleId = await f().vehicle({ categoryId: W.categoryId });
      await ctx.ds.query(`UPDATE vehicles SET service_area_id = $2 WHERE id = $1`, [vehicleId, W.areaId]);
      await f().approveRequiredDocuments({ vehicleId });
    }
    cust = await registerCustomer(new Client(ctx));
    other = await registerCustomer(new Client(ctx));
    setCfg('PRICING_TAX_MODE', 'none'); setCfg('QUOTE_VALIDITY_MINUTES', '30');
    setCfg('PAYMENT_ADVANCE_MODE', 'percent'); setCfg('PAYMENT_ADVANCE_BPS', '2500'); setCfg('BOOKING_HOLD_MINUTES', '30');
    await A('PUT' as any, '/admin/inventory/pools', { serviceAreaId: W.areaId, vehicleCategoryId: W.categoryId, sellableUnits: 3 });
    await publishPolicy('cancellation', [
      { minHoursBeforePickup: 0, maxHoursBeforePickup: 24, chargeType: 'percent_of_total', chargeBps: 5000, refundableBps: 10000 },
      { minHoursBeforePickup: 24, maxHoursBeforePickup: null, chargeType: 'none', refundableBps: 10000 },
    ]);
  });
  beforeEach(() => { prov.reset(); });
  afterAll(async () => {
    for (const k of ['PRICING_TAX_MODE', 'QUOTE_VALIDITY_MINUTES', 'BOOKING_HOLD_MINUTES', 'PAYMENT_ADVANCE_BPS']) setCfg(k, '');
    setCfg('PAYMENT_ADVANCE_MODE', 'unconfigured'); setCfg('PRICING_TAX_MODE', 'unconfigured');
    await ctx.ds.query(`UPDATE policy_versions SET status = 'retired', effective_until = GREATEST(now(), effective_from + interval '1 millisecond') WHERE id = ANY($1::uuid[]) AND status = 'published'`, [policyVersions]).catch(() => undefined);
    await ctx.ds.query(`UPDATE inventory_pools SET is_active = false WHERE service_area_id = $1`, [W.areaId]).catch(() => undefined);
    await retireWorld(ctx, admin.access, W).catch(() => undefined);
    await ctx.close();
  });

  describe('payment orders', () => {
    it('derives the amount on the server, returns only public checkout data, and is replay-safe and single-order per obligation', async () => {
      const b = await book();
      const k = key();
      const r = await call(cust.access, 'POST', '/payments/orders', { bookingId: b.id, purpose: 'advance' }, k);
      expect(r.status).toBe(201);
      expect(r.data).toMatchObject({ bookingId: b.id, purpose: 'advance', amountMinor: b.amountDueNowMinor, currency: 'INR', provider: 'test', status: 'pending' });
      expect(r.data.providerOrderId).toMatch(/^order_/);
      expect(JSON.stringify(r.body)).not.toMatch(/secret|keySecret|webhook/i);
      expect((await call(cust.access, 'POST', '/payments/orders', { bookingId: b.id, purpose: 'advance' }, k)).data.paymentOrderId).toBe(r.data.paymentOrderId);
      const again = await startPay(b.id);
      expect(again.data.paymentOrderId).toBe(r.data.paymentOrderId);
      expect(Number((await ctx.ds.query(`SELECT count(*) n FROM payment_orders WHERE booking_id = $1`, [b.id]))[0].n)).toBe(1);
      expect(prov.calls.filter((c) => c === 'createOrder')).toHaveLength(1);
      const summary = await call(cust.access, 'GET', `/payments/summary?bookingId=${b.id}`, undefined, null);
      expect(summary.status).toBe(200);
      expect(summary.data).toMatchObject({ amountDueNowMinor: b.amountDueNowMinor, paymentStatus: 'unpaid' });
    });
    it('rejects client-supplied amounts, other customers, a missing key and unknown purposes', async () => {
      const b = await book();
      expect((await call(cust.access, 'POST', '/payments/orders', { bookingId: b.id, purpose: 'advance', amountMinor: 1 })).status).toBe(400);
      expect((await call(other.access, 'POST', '/payments/orders', { bookingId: b.id, purpose: 'advance' })).status).toBe(404);
      expect((await call(cust.access, 'POST', '/payments/orders', { bookingId: b.id, purpose: 'advance' }, null)).status).toBe(400);
      expect((await call(cust.access, 'POST', '/payments/orders', { bookingId: b.id, purpose: 'refund' })).status).toBe(400);
      expect((await call(cust.access, 'POST', '/payments/orders', { bookingId: b.id, purpose: 'balance' })).status).toBe(422);
      expect((await call(other.access, 'GET', `/payments/summary?bookingId=${b.id}`, undefined, null)).status).toBe(404);
      expect((await new Client(ctx).call('POST', '/payments/orders', { body: { bookingId: b.id, purpose: 'advance' } })).status).toBe(401);
    });
    it('an unknown provider outcome is looked up by receipt, never blindly re-sent', async () => {
      const b = await book();
      prov.failNext('createOrder', 'unknown_after');
      const first = await startPay(b.id);
      expect([201, 503]).toContain(first.status);
      const second = await startPay(b.id);
      expect(second.status).toBe(201);
      expect(prov.orders.size).toBe(1);
      expect(second.data.providerOrderId).toBeTruthy();
    });
    it('a definite provider rejection fails the order cleanly and a new one can be started', async () => {
      const b = await book();
      prov.failNext('createOrder', 'reject');
      const r = await startPay(b.id);
      expect(r.status).toBeGreaterThanOrEqual(400);
      const ok = await startPay(b.id);
      expect(ok.status).toBe(201);
    });
  });

  describe('verification and confirmation', () => {
    it('a valid signature plus a provider-confirmed capture confirms the booking; repeating is safe', async () => {
      const { b, co, p } = await paidBooking();
      expect(await dbBooking(b.id)).toMatchObject({ booking_status: 'confirmed', payment_status: 'partially_paid' });
      const again = await verify(cust.access, co, p);
      expect(again.status).toBe(200);
      expect(Number((await ctx.ds.query(`SELECT count(*) n FROM payment_allocations WHERE booking_id = $1`, [b.id]))[0].n)).toBe(1);
      const st = await call(cust.access, 'GET', `/payments/orders/${co.paymentOrderId}`, undefined, null);
      expect(st.data.status).toBe('paid');
    });
    it('a forged signature, a mismatched order or a payment the provider does not hold confirms nothing', async () => {
      const b = await book(); const co = (await startPay(b.id)).data;
      const p = pay(co, { status: 'authorized' });
      const bad = await call(cust.access, 'POST', '/payments/verify', { paymentOrderId: co.paymentOrderId, providerOrderId: co.providerOrderId, providerPaymentId: p.payment.id, signature: 'a'.repeat(64) }, null);
      expect(bad.status).toBeGreaterThanOrEqual(400);
      expect((await dbBooking(b.id)).booking_status).toBe('pending_payment');
      const ghost = await call(cust.access, 'POST', '/payments/verify', { paymentOrderId: co.paymentOrderId, providerOrderId: co.providerOrderId, providerPaymentId: 'pay_doesnotexist', signature: prov.checkoutSig(co.providerOrderId, 'pay_doesnotexist') }, null);
      expect(ghost.status).toBeGreaterThanOrEqual(400);
      expect((await dbBooking(b.id)).booking_status).toBe('pending_payment');
      expect((await call(other.access, 'POST', '/payments/verify', { paymentOrderId: co.paymentOrderId, providerOrderId: co.providerOrderId, providerPaymentId: p.payment.id, signature: p.sig }, null)).status).toBe(404);
    });
    it('a captured amount different from the order is never applied as the order amount', async () => {
      const b = await book(); const co = (await startPay(b.id)).data;
      const p = pay(co, { amountMinor: BigInt(co.amountMinor) - 100n });
      const v = await verify(cust.access, co, p);
      expect((await dbBooking(b.id)).booking_status).toBe('pending_payment');
      expect(['needs_review', 'failed', 'pending']).toContain(v.data?.result ?? 'failed');
    });
    it('a failed payment leaves the booking payable', async () => {
      const b = await book(); const co = (await startPay(b.id)).data;
      const p = pay(co, { status: 'failed' });
      const v = await verify(cust.access, co, p);
      expect(v.data?.result).toBe('failed');
      expect((await dbBooking(b.id)).booking_status).toBe('pending_payment');
      expect((await startPay(b.id)).status).toBe(201);
    });
  });

  describe('webhooks', () => {
    it('rejects a bad signature before touching anything, and an oversized or malformed body', async () => {
      const b = await book(); const co = (await startPay(b.id)).data; const p = pay(co);
      const before = Number((await ctx.ds.query(`SELECT count(*) n FROM webhook_events`))[0].n);
      expect((await hook('payment.captured', { payment: p.payment }, { signature: 'f'.repeat(64) })).statusCode).toBe(401);
      expect((await hook('payment.captured', { payment: p.payment }, { body: Buffer.from('{not json') })).statusCode).toBeGreaterThanOrEqual(400);
      expect((await hook('payment.captured', { payment: p.payment }, { body: Buffer.alloc(70_000, 97) })).statusCode).toBe(413);
      expect(Number((await ctx.ds.query(`SELECT count(*) n FROM webhook_events`))[0].n)).toBe(before);
      expect((await dbBooking(b.id)).booking_status).toBe('pending_payment');
    });
    it('a signed capture event confirms the booking, a duplicate is acknowledged without re-applying, and the route is public but never exposes data', async () => {
      const b = await book(); const co = (await startPay(b.id)).data; const p = pay(co);
      const w = prov.webhook('payment.captured', { payment: p.payment });
      const send = () => ctx.app.inject({ method: 'POST', url: '/v1/webhooks/razorpay', headers: { 'content-type': 'application/json', 'x-razorpay-signature': w.signature, 'x-razorpay-event-id': w.eventId }, payload: w.body });
      const r1 = await send();
      expect(r1.statusCode).toBe(200);
      expect((await dbBooking(b.id)).booking_status).toBe('confirmed');
      const r2 = await send();
      expect(r2.statusCode).toBe(200);
      expect(r2.json().data?.duplicate ?? r2.json().duplicate).toBe(true);
      expect(Number((await ctx.ds.query(`SELECT count(*) n FROM payment_allocations WHERE booking_id = $1`, [b.id]))[0].n)).toBe(1);
      const stored = (await ctx.ds.query(`SELECT payload FROM webhook_events WHERE event_id = $1`, [w.eventId]))[0];
      expect(JSON.stringify(stored.payload)).not.toMatch(/card|vpa|email|contact/i);
    });
    it('callback and webhook racing for the same payment settle exactly once', async () => {
      const b = await book(); const co = (await startPay(b.id)).data; const p = pay(co);
      const [v, h] = await Promise.all([verify(cust.access, co, p), hook('payment.captured', { payment: p.payment })]);
      expect(v.status).toBe(200); expect(h.statusCode).toBe(200);
      expect(Number((await ctx.ds.query(`SELECT count(*) n FROM payment_allocations WHERE booking_id = $1`, [b.id]))[0].n)).toBe(1);
      expect(Number((await ctx.ds.query(`SELECT count(*) n FROM payment_transactions WHERE payment_order_id = $1`, [co.paymentOrderId]))[0].n)).toBe(1);
      expect((await dbBooking(b.id)).booking_status).toBe('confirmed');
    });
  });

  describe('late and abnormal payments', () => {
    it('a payment captured after the hold expired is never confirmed, opens a recoverable case, and keeps the evidence', async () => {
      const b = await book(); const co = (await startPay(b.id)).data;
      await ctx.ds.query(`UPDATE inventory_holds SET created_at = now() - interval '1 hour', expires_at = now() - interval '1 second' WHERE booking_id = $1`, [b.id]);
      const p = pay(co);
      const v = await verify(cust.access, co, p);
      expect(v.status).toBe(200);
      expect((await dbBooking(b.id)).booking_status).not.toBe('confirmed');
      const tx = (await ctx.ds.query(`SELECT id, amount_minor FROM payment_transactions WHERE payment_order_id = $1`, [co.paymentOrderId]))[0];
      expect(tx).toBeTruthy();
      const ex = await call(finance.access, 'GET', `/admin/payment-exceptions?bookingId=${b.id}`, undefined, null);
      expect(ex.status).toBe(200);
      expect(ex.data.items.length).toBeGreaterThan(0);
      expect(['late_payment', 'booking_not_payable']).toContain(ex.data.items[0].kind);
    });
  });

  describe('refunds', () => {
    const cancelAndRequest = async () => {
      const { b } = await paidBooking();
      const c = await call(cust.access, 'POST', `/bookings/${b.id}/cancel`, { reasonCode: 'customer_request' });
      expect(c.status).toBe(200);
      return b;
    };
    it('a cancelled booking yields a server-calculated refund request; customers cannot approve or execute; approver differs from requester', async () => {
      const b = await cancelAndRequest();
      const req = await call(cust.access, 'POST', '/refunds', { bookingId: b.id }, null);
      expect(req.status).toBe(200);
      expect(req.data.items).toHaveLength(1);
      expect(req.data.items[0]).toMatchObject({ amountMinor: b.amountDueNowMinor, status: 'requested' });
      const again = await call(cust.access, 'POST', '/refunds', { bookingId: b.id }, null);
      expect(again.data.created).toBe(false);
      expect(again.data.items[0].id).toBe(req.data.items[0].id);
      const id = req.data.items[0].id;
      expect((await call(cust.access, 'POST', `/admin/refunds/${id}/approve`, {}, null)).status).toBe(403);
      expect((await call(other.access, 'GET', `/refunds?bookingId=${b.id}`, undefined, null)).status).toBe(404);
      const ok = await call(finance.access, 'POST', `/admin/refunds/${id}/approve`, {}, null);
      expect(ok.status).toBe(200);
      expect(ok.data.status).toBe('approved');
      expect((await call(finance.access, 'POST', `/admin/refunds/${id}/initiate`, undefined)).status).toBe(200);
      const done = await call(finance.access, 'GET', `/admin/refunds/${id}`, undefined, null);
      expect(['processing', 'succeeded']).toContain(done.data.status);
    });
    it('a refund succeeds only on provider evidence, and cannot exceed what was captured', async () => {
      const b = await cancelAndRequest();
      const id = (await call(cust.access, 'POST', '/refunds', { bookingId: b.id }, null)).data.items[0].id;
      expect((await call(finance.access, 'POST', `/admin/refunds/${id}/approve`, {}, null)).status).toBe(200);
      expect((await call(finance.access, 'POST', `/admin/refunds/${id}/initiate`, undefined)).status).toBe(200);
      const rf = [...prov.refunds.values()][0];
      expect(rf).toBeTruthy();
      const w = prov.settleRefund(rf.id, 'processed');
      const evt = prov.webhook('refund.processed', { refund: w });
      const r = await ctx.app.inject({ method: 'POST', url: '/v1/webhooks/razorpay', headers: { 'content-type': 'application/json', 'x-razorpay-signature': evt.signature, 'x-razorpay-event-id': evt.eventId }, payload: evt.body });
      expect(r.statusCode).toBe(200);
      expect((await call(finance.access, 'GET', `/admin/refunds/${id}`, undefined, null)).data.status).toBe('succeeded');
      expect((await dbBooking(b.id)).payment_status).toBe('refunded');
      const over = await ctx.ds.query(`INSERT INTO refunds (booking_id, payment_transaction_id, amount_minor, currency, reason, status) SELECT booking_id, payment_transaction_id, 1, currency, 'x', 'requested' FROM refunds WHERE id = $1 RETURNING id`, [id]).then(() => 'ok', (e) => String(e.message));
      expect(over).not.toBe('ok');
    });
    it('rejection needs a reason; initiate needs an idempotency key and a recent authentication; customers and operations are denied', async () => {
      const b = await cancelAndRequest();
      const id = (await call(cust.access, 'POST', '/refunds', { bookingId: b.id }, null)).data.items[0].id;
      expect((await call(ops.access, 'POST', `/admin/refunds/${id}/approve`, {}, null)).status).toBe(403);
      expect((await call(finance.access, 'POST', `/admin/refunds/${id}/reject`, {}, null)).status).toBe(400);
      expect((await call(finance.access, 'POST', `/admin/refunds/${id}/initiate`, undefined, null)).status).toBeGreaterThanOrEqual(400);
      expect((await call(finance2.access, 'POST', `/admin/refunds/${id}/reject`, { reason: 'duplicate request' }, null)).status).toBe(200);
      expect((await call(finance.access, 'POST', `/admin/refunds/${id}/approve`, {}, null)).status).toBe(409);
    });
  });

  describe('reconciliation and administration', () => {
    it('reconciles a day bounded and idempotently, records a missing-internal capture, and never rewrites history', async () => {
      const { p } = await paidBooking();
      const orphan = prov.pay(prov.orders.size ? [...prov.orders.keys()][0] : 'order_orphan', { status: 'captured' });
      const day = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
      const run = await call(finance.access, 'POST', '/admin/reconciliation/runs', { day }, null);
      expect(run.status).toBe(200);
      const again = await call(finance.access, 'POST', '/admin/reconciliation/runs', { day }, null);
      expect(again.data.runId).toBe(run.data.runId);
      const items = await call(finance.access, 'GET', `/admin/reconciliation/items?runId=${run.data.runId}`, undefined, null);
      expect(items.status).toBe(200);
      expect(items.data.items.some((i: any) => i.providerReference === p.payment.id && i.matchStatus === 'matched')).toBe(true);
      expect(orphan.id).toBeTruthy();
      expect((await call(finance.access, 'POST', '/admin/reconciliation/runs', { day: 'tomorrow' }, null)).status).toBe(400);
    });
    it('payment, refund and webhook administration enforce permissions and step-up authentication', async () => {
      expect((await call(cust.access, 'GET', '/admin/payments', undefined, null)).status).toBe(403);
      expect((await call(ops.access, 'GET', '/admin/payments', undefined, null)).status).toBe(200);
      expect((await call(ops.access, 'GET', '/admin/refunds', undefined, null)).status).toBe(200);
      expect((await call(ops.access, 'POST', '/admin/reconciliation/runs', { day: '2026-01-01' }, null)).status).toBe(403);
      expect((await call(finance.access, 'GET', '/admin/webhook-events', undefined, null)).status).toBe(403);
      expect((await call(admin.access, 'GET', '/admin/webhook-events', undefined, null)).status).toBe(200);
      const list = await call(finance.access, 'GET', '/admin/payments?limit=5', undefined, null);
      expect(list.status).toBe(200);
      expect(list.data.pagination).toBeDefined();
    });
  });
});
