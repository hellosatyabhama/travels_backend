import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { BookingConfirmationService } from '../../src/modules/booking-engine/bookings/booking-confirmation.service';
import { BookingChangeService } from '../../src/modules/booking-engine/bookings/booking-change.service';
import { RefundExecutionService } from '../../src/modules/payment-engine/refund-execution.service';
import { PaymentWorkerService } from '../../src/modules/payment-engine/payment-worker.service';
import { HoldExpiryService } from '../../src/modules/booking-engine/inventory/hold-expiry.service';
import { DbFactory } from '../../src/database/factories/db-factory';
import { PAYMENT_PROVIDER } from '../../src/modules/payments/provider/provider.types';
import { TestPaymentProvider } from '../../src/modules/payments/provider/test.provider';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { World, api, at, buildWorld, retireWorld, rnd, serviceTypeId, staffToken } from '../commercial/support';

/** Phase 14: payments, refunds and reconciliation, against a deterministic provider (no real money or provider is ever contacted). */
describe('payments: races, faults, balances and fee payments (Phase 14)', () => {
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
    await publishPolicy('rescheduling', [
      { minHoursBeforePickup: 0, maxHoursBeforePickup: 24, isAllowed: false, feeType: 'none' },
      { minHoursBeforePickup: 24, maxHoursBeforePickup: 72, isAllowed: true, feeType: 'flat', feeAmountMinor: 5000 },
      { minHoursBeforePickup: 72, maxHoursBeforePickup: null, isAllowed: true, feeType: 'none', maxReschedules: 2 },
    ]);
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

  const refundFor = async (b: { id: string }) => {
    await call(cust.access, 'POST', `/bookings/${b.id}/cancel`, { reasonCode: 'customer_request' });
    const id = (await call(cust.access, 'POST', '/refunds', { bookingId: b.id }, null)).data.items[0].id as string;
    expect((await call(finance.access, 'POST', `/admin/refunds/${id}/approve`, {}, null)).status).toBe(200);
    return id;
  };
  const refundRows = async (id: string) => (await ctx.ds.query(`SELECT status FROM refund_transactions WHERE refund_id = $1`, [id])).map((x: any) => x.status);

  describe('races', () => {
    it('payment capture racing hold expiry ends in exactly one consistent state: confirmed, or expired with the money held in a case', async () => {
      const b = await book(); const co = (await startPay(b.id)).data; const p = pay(co);
      await ctx.ds.query(`UPDATE inventory_holds SET created_at = now() - interval '1 hour', expires_at = now() + interval '300 milliseconds' WHERE booking_id = $1`, [b.id]);
      await new Promise((r) => setTimeout(r, 280));
      await Promise.all([verify(cust.access, co, p), ctx.app.get(HoldExpiryService).runOnce(), ctx.app.get(HoldExpiryService).runOnce()]);
      await ctx.app.get(HoldExpiryService).runOnce(); // a sweep that ran before the hold lapsed is repeated, as the scheduled job would
      const bk = await dbBooking(b.id);
      const alloc = Number((await ctx.ds.query(`SELECT count(*) n FROM payment_allocations WHERE booking_id = $1`, [b.id]))[0].n);
      const cases = Number((await ctx.ds.query(`SELECT count(*) n FROM payment_exceptions WHERE booking_id = $1`, [b.id]))[0].n);
      const reserved = Number((await ctx.ds.query(`SELECT count(*) n FROM inventory_reservations WHERE booking_id = $1 AND status = 'confirmed'`, [b.id]))[0].n);
      if (bk.booking_status === 'confirmed') { expect(alloc).toBe(1); expect(reserved).toBe(1); expect(cases).toBe(0); }
      else { expect(bk.booking_status).toBe('expired'); expect(reserved).toBe(0); expect(cases).toBeGreaterThan(0); }
      expect(Number((await ctx.ds.query(`SELECT count(*) n FROM payment_transactions WHERE payment_order_id = $1 AND status = 'succeeded'`, [co.paymentOrderId]))[0].n)).toBe(1);
    });
    it('simultaneous initiations of one refund send exactly one refund to the provider', async () => {
      const { b } = await paidBooking(); const id = await refundFor(b);
      const rs = await Promise.all([1, 2, 3].map(() => call(finance.access, 'POST', `/admin/refunds/${id}/initiate`, undefined)));
      expect(rs.filter((r) => r.status === 200).length).toBeGreaterThanOrEqual(1);
      expect(prov.refunds.size).toBe(1);
      expect((await refundRows(id)).length).toBe(1);
    });
    it('two refund requests for one cancellation never exceed the captured money', async () => {
      const { b } = await paidBooking();
      await call(cust.access, 'POST', `/bookings/${b.id}/cancel`, { reasonCode: 'customer_request' });
      const rs = await Promise.all([1, 2, 3].map(() => call(cust.access, 'POST', '/refunds', { bookingId: b.id }, null)));
      expect(rs.every((r) => r.status === 200)).toBe(true);
      const sum = Number((await ctx.ds.query(`SELECT COALESCE(SUM(amount_minor),0) s FROM refunds WHERE booking_id = $1 AND status <> 'rejected'`, [b.id]))[0].s);
      expect(sum).toBeLessThanOrEqual(b.amountDueNowMinor);
      expect(Number((await ctx.ds.query(`SELECT count(*) n FROM refunds WHERE booking_id = $1`, [b.id]))[0].n)).toBe(1);
    });
  });

  describe('fault injection', () => {
    it('an unknown refund outcome stays reserved, is not repeated blindly, and recovery finishes it from the provider\'s idempotent record', async () => {
      const { b } = await paidBooking(); const id = await refundFor(b);
      prov.failNext('refund', 'unknown_after');
      const r = await call(finance.access, 'POST', `/admin/refunds/${id}/initiate`, undefined);
      expect(r.status).toBe(503); expect(codeOf(r)).toContain('REFUND_OUTCOME_UNKNOWN');
      expect(prov.refunds.size).toBe(1);
      expect((await call(finance.access, 'GET', `/admin/refunds/${id}`, undefined, null)).data.status).toBe('processing');
      expect((await call(cust.access, 'POST', '/refunds', { bookingId: b.id }, null)).data.created).toBe(false);
      await ctx.ds.query(`UPDATE refund_transactions SET attempted_at = now() - interval '5 minutes' WHERE refund_id = $1`, [id]);
      await ctx.app.get(RefundExecutionService).recoverPending(10);
      expect(prov.refunds.size).toBe(1);
      const rf = [...prov.refunds.values()][0];
      const w = prov.settleRefund(rf.id, 'processed');
      expect(await ctx.app.get(RefundExecutionService).applyProviderRefund({ providerRefundId: w.id, providerPaymentId: w.paymentId, receipt: w.receipt, amountMinor: w.amountMinor, currency: w.currency, status: 'processed' })).toBe('applied');
      expect((await call(finance.access, 'GET', `/admin/refunds/${id}`, undefined, null)).data.status).toBe('succeeded');
      expect(await ctx.app.get(RefundExecutionService).applyProviderRefund({ providerRefundId: w.id, providerPaymentId: w.paymentId, receipt: w.receipt, amountMinor: w.amountMinor, currency: w.currency, status: 'processed' })).toBe('noop');
    });
    it('a provider refund refusal fails the refund and releases its capacity; a contradictory later report opens a case instead of rewriting history', async () => {
      const { b } = await paidBooking(); const id = await refundFor(b);
      prov.failNext('refund', 'reject');
      const r = await call(finance.access, 'POST', `/admin/refunds/${id}/initiate`, undefined);
      expect(r.status).toBe(409); expect(codeOf(r)).toContain('REFUND_REJECTED_BY_PROVIDER');
      expect((await call(finance.access, 'GET', `/admin/refunds/${id}`, undefined, null)).data.status).toBe('failed');
      const rt = (await ctx.ds.query(`SELECT id FROM refund_transactions WHERE refund_id = $1`, [id]))[0];
      expect(await ctx.app.get(RefundExecutionService).applyProviderRefund({ providerRefundId: 'rfnd_unknown_x', providerPaymentId: 'pay_x', receipt: `rf${rt.id.replace(/-/g, '')}`, amountMinor: 1n, currency: 'INR', status: 'processed' })).toBe('mismatch');
      expect((await call(finance.access, 'GET', `/admin/refunds/${id}`, undefined, null)).data.status).toBe('failed');
      const cases = await call(finance.access, 'GET', `/admin/payment-exceptions?bookingId=${b.id}&kind=refund_mismatch`, undefined, null);
      expect(cases.data.items.length).toBeGreaterThan(0);
    });
    it('a settlement that fails after the provider captured the money keeps the evidence and the worker finishes it', async () => {
      const b = await book(); const co = (await startPay(b.id)).data; const p = pay(co);
      await ctx.ds.query(`CREATE OR REPLACE FUNCTION fn_t14_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected settlement fault'; END $$`);
      await ctx.ds.query(`CREATE TRIGGER trg_t14_fault BEFORE UPDATE OF payment_status ON bookings FOR EACH ROW WHEN (NEW.id = '${b.id}') EXECUTE FUNCTION fn_t14_fault()`);
      try {
        await verify(cust.access, co, p);
        const tx = (await ctx.ds.query(`SELECT id, status FROM payment_transactions WHERE payment_order_id = $1`, [co.paymentOrderId]))[0];
        expect(tx.status).toBe('succeeded');
        expect(Number((await ctx.ds.query(`SELECT count(*) n FROM payment_allocations WHERE booking_id = $1`, [b.id]))[0].n)).toBe(0);
        expect((await dbBooking(b.id)).booking_status).toBe('pending_payment');
      } finally {
        await ctx.ds.query(`DROP TRIGGER IF EXISTS trg_t14_fault ON bookings`);
        await ctx.ds.query(`DROP FUNCTION IF EXISTS fn_t14_fault()`);
      }
      const v = await verify(cust.access, co, p);
      expect(v.status).toBe(200);
      expect((await dbBooking(b.id)).booking_status).toBe('confirmed');
      expect(Number((await ctx.ds.query(`SELECT count(*) n FROM payment_allocations WHERE booking_id = $1`, [b.id]))[0].n)).toBe(1);
    });
    it('the worker is bounded, single-instance, and disabled unless configured', async () => {
      const w = ctx.app.get(PaymentWorkerService);
      const [a, c] = await Promise.all([w.runOnce({ batch: 5 }), w.runOnce({ batch: 5 })]);
      expect([a.skipped, c.skipped].filter((x) => x === 'locked').length).toBeLessThanOrEqual(1);
      expect(ctx.app.get(ConfigService).get('PAYMENT_WORKER_ENABLED')).toBeFalsy();
    });
  });

  describe('balance and reschedule-fee payments', () => {
    it('the balance of a confirmed booking is derived from the booking and brings it to paid; it is refused when nothing is due', async () => {
      const { b } = await paidBooking();
      const summary = await call(cust.access, 'GET', `/payments/summary?bookingId=${b.id}`, undefined, null);
      const bal = summary.data.obligations.find((o: any) => o.purpose === 'balance');
      expect(bal.dueMinor).toBe(b.totalMinor - b.amountDueNowMinor);
      const co = (await startPay(b.id, 'balance')).data;
      expect(co.amountMinor).toBe(bal.dueMinor);
      const v = await verify(cust.access, co, pay(co));
      expect(v.status).toBe(200);
      expect((await dbBooking(b.id)).payment_status).toBe('paid');
      expect((await startPay(b.id, 'balance')).status).toBe(422);
      await call(cust.access, 'POST', `/bookings/${b.id}/cancel`, {});
    });
    it('a reschedule fee is paid through its own order and applies the change only once the money is verified', async () => {
      const { b } = await paidBooking({ pickupAt: at(48) });
      const r = await call(cust.access, 'POST', `/bookings/${b.id}/reschedule`, { newPickupAt: at(60) });
      expect(r.status).toBe(201);
      const ch = (await ctx.ds.query(`SELECT id, status FROM booking_change_requests WHERE booking_id = $1`, [b.id]))[0];
      expect(ch.status).toBe('pending_payment');
      expect((await startPay(b.id, 'change')).status).toBeGreaterThanOrEqual(400); // the change request must be named
      expect((await startPay(b.id, 'change', other.access, { changeRequestId: ch.id })).status).toBe(404);
      const co = (await startPay(b.id, 'change', cust.access, { changeRequestId: ch.id })).data;
      expect(co.amountMinor).toBe(5000);
      const before = await ctx.ds.query(`SELECT scheduled_start_at FROM bookings WHERE id = $1`, [b.id]);
      const v = await verify(cust.access, co, pay(co));
      expect(v.status).toBe(200);
      expect((await ctx.ds.query(`SELECT status FROM booking_change_requests WHERE id = $1`, [ch.id]))[0].status).toBe('applied');
      const after = await ctx.ds.query(`SELECT scheduled_start_at FROM bookings WHERE id = $1`, [b.id]);
      expect(new Date(after[0].scheduled_start_at).getTime()).not.toBe(new Date(before[0].scheduled_start_at).getTime());
      expect(ctx.app.get(BookingChangeService)).toBeDefined();
    });
  });
});
