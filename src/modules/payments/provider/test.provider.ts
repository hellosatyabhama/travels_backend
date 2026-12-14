import { randomBytes } from 'node:crypto';
import { PaymentProvider, ProviderCapabilities, ProviderError, ProviderOrder, ProviderPayment, ProviderRefund, ProviderWebhookEvent } from './provider.types';
import { checkoutSignature, hmacHex, verifyCheckout, verifyWebhook } from './signature';

type Fault = 'reject' | 'unknown_before' | 'unknown_after';
const id = (p: string) => `${p}_${randomBytes(8).toString('hex')}`;

/**
 * Deterministic in-memory provider for automated tests ONLY: environment validation refuses PAYMENT_PROVIDER=test in production. It speaks the
 * same signature formats as the real adapter (so the real verification code is exercised with synthetic signed payloads) and lets tests
 * simulate customer payments, provider-side state changes and faults (including the nasty "request succeeded but the reply was lost").
 * It holds no secret that works anywhere else.
 */
export class TestPaymentProvider implements PaymentProvider {
  readonly name = 'test';
  readonly mode = 'test' as const;
  readonly capabilities: ProviderCapabilities = { createOrder: true, findOrderByReceipt: true, fetchPayment: true, capture: false, refund: true, refundIdempotency: true, listPayments: true, listRefunds: true };
  readonly keySecret = 'synthetic-test-key-secret-000000';
  readonly webhookSecret = 'synthetic-test-webhook-secret-0000';
  orders = new Map<string, ProviderOrder>();
  payments = new Map<string, ProviderPayment>();
  refunds = new Map<string, ProviderRefund>();
  private idem = new Map<string, ProviderRefund>();
  private faults = new Map<string, Fault>();
  calls: string[] = [];

  reset(): void { this.orders.clear(); this.payments.clear(); this.refunds.clear(); this.idem.clear(); this.faults.clear(); this.calls = []; }
  failNext(op: 'createOrder' | 'refund' | 'fetchPayment', f: Fault): void { this.faults.set(op, f); }
  private fault(op: string): Fault | undefined { const f = this.faults.get(op); this.faults.delete(op); return f; }

  publicKeyId(): string { return 'rzp_test_syntheticKey01'; }

  async createOrder(i: { amountMinor: bigint; currency: string; receipt: string }): Promise<ProviderOrder> {
    this.calls.push('createOrder');
    const f = this.fault('createOrder');
    if (f === 'reject') throw new ProviderError('rejected', 'BAD_REQUEST_ERROR');
    if (f === 'unknown_before') throw new ProviderError('unknown', 'PROVIDER_NETWORK');
    const existing = [...this.orders.values()].find((o) => o.receipt === i.receipt);
    if (existing) throw new ProviderError('rejected', 'RECEIPT_NOT_UNIQUE');
    const o: ProviderOrder = { id: id('order'), amountMinor: i.amountMinor, currency: i.currency, receipt: i.receipt, status: 'created' };
    this.orders.set(o.id, o);
    if (f === 'unknown_after') throw new ProviderError('unknown', 'PROVIDER_NETWORK');
    return o;
  }
  async findOrderByReceipt(receipt: string): Promise<ProviderOrder | null> { this.calls.push('findOrderByReceipt'); return [...this.orders.values()].find((o) => o.receipt === receipt) ?? null; }
  async fetchPayment(pid: string): Promise<ProviderPayment> {
    this.calls.push('fetchPayment');
    const f = this.fault('fetchPayment');
    if (f) throw new ProviderError('unavailable', 'PROVIDER_NETWORK');
    const p = this.payments.get(pid);
    if (!p) throw new ProviderError('rejected', 'BAD_REQUEST_ERROR');
    return p;
  }
  verifyCheckoutSignature(o: string, p: string, s: string): boolean { return verifyCheckout(this.keySecret, o, p, s); }
  verifyWebhookSignature(raw: Buffer, s: string | undefined): boolean { return verifyWebhook(this.webhookSecret, raw, s); }
  parseWebhook(raw: Buffer, eventIdHeader: string | undefined): ProviderWebhookEvent | null {
    let j: any; try { j = JSON.parse(raw.toString('utf8')); } catch { return null; }
    if (!j || typeof j.event !== 'string' || !eventIdHeader) return null;
    const known = ['payment.authorized', 'payment.captured', 'payment.failed', 'order.paid', 'refund.created', 'refund.processed', 'refund.failed'];
    const pay = j.payload?.payment?.entity; const ref = j.payload?.refund?.entity;
    return {
      eventId: eventIdHeader, type: known.includes(j.event) ? j.event : 'unknown', providerEventType: j.event,
      paymentId: pay?.id ?? ref?.payment_id ?? null, orderId: pay?.order_id ?? null, refundId: ref?.id ?? null, refundReceipt: ref?.receipt ?? null,
      amountMinor: ref ? BigInt(ref.amount) : pay ? BigInt(pay.amount) : null, currency: ref?.currency ?? pay?.currency ?? null,
      paymentStatus: pay?.status ?? null, refundStatus: ref?.status ?? null, method: pay?.method ?? null, feeMinor: pay?.fee != null ? BigInt(pay.fee) : null, errorCode: pay?.error_code ?? null,
    };
  }
  async refund(i: { paymentId: string; amountMinor: bigint; receipt: string; idempotencyKey: string }): Promise<ProviderRefund> {
    this.calls.push('refund');
    const f = this.fault('refund');
    if (f === 'reject') throw new ProviderError('rejected', 'BAD_REQUEST_ERROR');
    if (f === 'unknown_before') throw new ProviderError('unknown', 'PROVIDER_NETWORK');
    const prior = this.idem.get(i.idempotencyKey);
    if (prior) return prior;
    const p = this.payments.get(i.paymentId);
    if (!p || p.status !== 'captured' && p.status !== 'refunded') throw new ProviderError('rejected', 'BAD_REQUEST_ERROR');
    const already = [...this.refunds.values()].filter((r) => r.paymentId === i.paymentId && r.status !== 'failed').reduce((a, r) => a + r.amountMinor, 0n);
    if (already + i.amountMinor > p.amountMinor) throw new ProviderError('rejected', 'BAD_REQUEST_ERROR');
    const r: ProviderRefund = { id: id('rfnd'), paymentId: i.paymentId, amountMinor: i.amountMinor, currency: p.currency, status: 'pending', receipt: i.receipt, createdAt: new Date() };
    this.refunds.set(r.id, r); this.idem.set(i.idempotencyKey, r);
    if (f === 'unknown_after') throw new ProviderError('unknown', 'PROVIDER_NETWORK');
    return r;
  }
  async findRefund(paymentId: string, receipt: string): Promise<ProviderRefund | null> { this.calls.push('findRefund'); return [...this.refunds.values()].find((r) => r.paymentId === paymentId && r.receipt === receipt) ?? null; }
  async listPayments(i: { skip: number; count: number }): Promise<ProviderPayment[]> { return [...this.payments.values()].slice(i.skip, i.skip + i.count); }
  async listRefunds(i: { skip: number; count: number }): Promise<ProviderRefund[]> { return [...this.refunds.values()].slice(i.skip, i.skip + i.count); }

  // ---- test controls (not part of the provider contract) ----
  /** The customer pays an order in the provider's checkout. */
  pay(orderId: string, o: { status?: 'authorized' | 'captured' | 'failed'; amountMinor?: bigint; currency?: string; method?: string; feeMinor?: bigint } = {}): ProviderPayment {
    const ord = this.orders.get(orderId); if (!ord) throw new Error('unknown order');
    const p: ProviderPayment = { id: id('pay'), orderId, amountMinor: o.amountMinor ?? ord.amountMinor, currency: o.currency ?? ord.currency, status: o.status ?? 'captured', method: o.method ?? 'upi', amountRefundedMinor: 0n, feeMinor: o.feeMinor ?? 0n, errorCode: o.status === 'failed' ? 'BAD_REQUEST_ERROR' : null, createdAt: new Date() };
    this.payments.set(p.id, p);
    if (p.status === 'captured') this.orders.set(orderId, { ...ord, status: 'paid' });
    return p;
  }
  settleRefund(refundId: string, status: 'processed' | 'failed'): ProviderRefund {
    const r = this.refunds.get(refundId)!; const n = { ...r, status }; this.refunds.set(refundId, n);
    const p = this.payments.get(r.paymentId)!;
    if (status === 'processed') this.payments.set(p.id, { ...p, amountRefundedMinor: p.amountRefundedMinor + r.amountMinor, status: p.amountRefundedMinor + r.amountMinor >= p.amountMinor ? 'refunded' : p.status });
    return n;
  }
  checkoutSig(orderId: string, paymentId: string): string { return checkoutSignature(this.keySecret, orderId, paymentId); }
  /** A signed webhook delivery for a payment or refund (the same bytes are signed and sent). */
  webhook(event: string, e: { payment?: ProviderPayment; refund?: ProviderRefund }): { body: Buffer; signature: string; eventId: string } {
    const payload: any = {};
    if (e.payment) payload.payment = { entity: { id: e.payment.id, order_id: e.payment.orderId, amount: Number(e.payment.amountMinor), currency: e.payment.currency, status: e.payment.status, method: e.payment.method, fee: Number(e.payment.feeMinor), error_code: e.payment.errorCode } };
    if (e.refund) payload.refund = { entity: { id: e.refund.id, payment_id: e.refund.paymentId, amount: Number(e.refund.amountMinor), currency: e.refund.currency, status: e.refund.status, receipt: e.refund.receipt } };
    const body = Buffer.from(JSON.stringify({ entity: 'event', event, payload, created_at: Math.floor(Date.now() / 1000) }));
    return { body, signature: hmacHex(this.webhookSecret, body), eventId: id('evt') };
  }
}
