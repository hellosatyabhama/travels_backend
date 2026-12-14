import { Buffer } from 'node:buffer';
import { PaymentProvider, ProviderCapabilities, ProviderError, ProviderOrder, ProviderPayment, ProviderRefund, ProviderWebhookEvent, WebhookEventType } from './provider.types';
import { paise, verifyCheckout, verifyWebhook } from './signature';

const BASE = 'https://api.razorpay.com/v1';
const EVENTS: Record<string, WebhookEventType> = {
  'payment.authorized': 'payment.authorized', 'payment.captured': 'payment.captured', 'payment.failed': 'payment.failed', 'order.paid': 'order.paid',
  'refund.created': 'refund.created', 'refund.processed': 'refund.processed', 'refund.failed': 'refund.failed',
};

/**
 * Razorpay adapter. Every operation below was compared with the official Razorpay API reference on 2026-12-14 (see docs/payments/razorpay-contract-verification.md):
 *  - POST /v1/orders {amount (integer, smallest unit), currency, receipt (unique, max 40 characters), notes}; order status created | attempted | paid.
 *  - GET /v1/orders?receipt&from&to&count&skip (count <= 100): lookup by receipt (the filter has "contains" semantics, so the match is re-checked exactly).
 *  - Checkout signature = HMAC_SHA256(key_secret, order_id + "|" + payment_id), hex. The order id is taken from OUR order, not from the checkout response.
 *  - Webhook signature = HMAC_SHA256(webhook_secret, RAW body), hex, header X-Razorpay-Signature; X-Razorpay-Event-Id is unique per event and unchanged on replay.
 *  - GET /v1/payments/:id; payment status created | authorized | captured | refunded | failed; refunds only for captured payments.
 *  - POST /v1/payments/:id/refund {amount, receipt, notes} with header X-Refund-Idempotency (>= 10 characters of letters, digits, '-', '_'; same key needs the same body;
 *    409 while the first request is still processing). The receipt is itself an idempotency key: a repeat is a 400 "duplicate receipt". Refund status pending | processed | failed.
 *  - GET /v1/payments?from&to&count&skip, GET /v1/refunds?from&to&count&skip, GET /v1/payments/:id/refunds?count&skip (all count <= 100).
 * NOT supported on purpose: capturing authorized payments (the merchant account must use automatic capture; an authorized payment never confirms a booking),
 * instant refunds, partial/instalment payments, subscriptions, payment links. Webhook events refund.speed_changed and others are stored and ignored.
 * Nothing here has run against the real provider (live verification is deferred). The key secret is used only to build the Basic authorisation header and
 * to compute signatures; it is never logged or returned.
 */
export class RazorpayProvider implements PaymentProvider {
  readonly name = 'razorpay';
  readonly capabilities: ProviderCapabilities = { createOrder: true, findOrderByReceipt: true, fetchPayment: true, capture: false, refund: true, refundIdempotency: true, listPayments: true, listRefunds: true };

  constructor(private readonly keyId: string, private readonly keySecret: string, private readonly webhookSecret: string, readonly mode: 'test' | 'live', private readonly timeoutMs: number, private readonly http: typeof fetch = fetch) {}

  publicKeyId(): string { return this.keyId; }

  private async call(method: 'GET' | 'POST', path: string, body: unknown, mutating: boolean, headers: Record<string, string> = {}): Promise<any> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.http(`${BASE}${path}`, {
        method, signal: ctl.signal,
        headers: { Authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`, 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      // The request may or may not have reached the provider: for a mutating call the outcome is UNKNOWN and must never be retried blindly.
      throw new ProviderError(mutating ? 'unknown' : 'unavailable', 'PROVIDER_NETWORK');
    } finally { clearTimeout(t); }
    let json: any = null;
    try { json = await res.json(); } catch { json = null; }
    if (res.ok) return json;
    if (res.status >= 500 || res.status === 429 || res.status === 409) throw new ProviderError(mutating ? 'unknown' : 'unavailable', `PROVIDER_HTTP_${res.status}`);
    // Razorpay reports a repeated receipt / request as a 400 whose description says so. That is NOT a refusal of the business operation: the
    // earlier request exists, so callers look it up (see createOrder / refund) instead of treating it as failed.
    if (/duplicate (receipt|request)/i.test(String(json?.error?.description ?? ''))) throw new ProviderError('rejected', 'DUPLICATE_REQUEST');
    throw new ProviderError('rejected', String(json?.error?.code ?? `PROVIDER_HTTP_${res.status}`).slice(0, 64));
  }

  private order(o: any): ProviderOrder { return { id: String(o.id), amountMinor: paise(o.amount), currency: String(o.currency), receipt: o.receipt ?? null, status: o.status === 'paid' ? 'paid' : o.status === 'attempted' ? 'attempted' : 'created' }; }
  private payment(p: any): ProviderPayment {
    return {
      id: String(p.id), orderId: p.order_id ?? null, amountMinor: paise(p.amount), currency: String(p.currency),
      status: (['created', 'authorized', 'captured', 'refunded', 'failed'].includes(p.status) ? p.status : 'created'), method: p.method ?? null,
      amountRefundedMinor: paise(p.amount_refunded ?? 0), feeMinor: paise(p.fee ?? 0), errorCode: p.error_code ?? null, createdAt: p.created_at ? new Date(Number(p.created_at) * 1000) : null,
    };
  }
  private refundOf(r: any): ProviderRefund {
    return { id: String(r.id), paymentId: String(r.payment_id), amountMinor: paise(r.amount), currency: String(r.currency ?? 'INR'), status: r.status === 'processed' ? 'processed' : r.status === 'failed' ? 'failed' : 'pending', receipt: r.receipt ?? null, createdAt: r.created_at ? new Date(Number(r.created_at) * 1000) : null };
  }

  async createOrder(i: { amountMinor: bigint; currency: string; receipt: string; notes?: Record<string, string> }): Promise<ProviderOrder> {
    if (i.receipt.length > 40) throw new ProviderError('rejected', 'RECEIPT_TOO_LONG');
    if (i.amountMinor > BigInt(Number.MAX_SAFE_INTEGER)) throw new ProviderError('rejected', 'AMOUNT_NOT_REPRESENTABLE');
    try {
      return this.order(await this.call('POST', '/orders', { amount: Number(i.amountMinor), currency: i.currency, receipt: i.receipt, notes: i.notes ?? {} }, true));
    } catch (e) {
      if (e instanceof ProviderError && e.code === 'DUPLICATE_REQUEST') {
        const existing = await this.findOrderByReceipt(i.receipt, new Date(Date.now() - 7 * 86_400_000));
        if (existing) return existing; // the earlier attempt reached the provider
        throw new ProviderError('unknown', 'DUPLICATE_RECEIPT_NOT_FOUND');
      }
      throw e;
    }
  }
  async findOrderByReceipt(receipt: string, since: Date): Promise<ProviderOrder | null> {
    // Documented filter: GET /v1/orders?receipt=...&from=...&count (count <= 100). The match is exact on our side too ("contains" semantics).
    const r = await this.call('GET', `/orders?receipt=${encodeURIComponent(receipt)}&from=${Math.floor(since.getTime() / 1000)}&count=100`, undefined, false);
    const hit = (r?.items ?? []).find((o: any) => o.receipt === receipt);
    return hit ? this.order(hit) : null;
  }
  async fetchPayment(id: string): Promise<ProviderPayment> {
    if (!/^pay_[A-Za-z0-9]{6,40}$/.test(id)) throw new ProviderError('rejected', 'INVALID_PAYMENT_ID');
    return this.payment(await this.call('GET', `/payments/${id}`, undefined, false));
  }
  verifyCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean { return verifyCheckout(this.keySecret, orderId, paymentId, signature); }
  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean { return verifyWebhook(this.webhookSecret, rawBody, signature); }

  parseWebhook(rawBody: Buffer, eventIdHeader: string | undefined): ProviderWebhookEvent | null {
    let j: any;
    try { j = JSON.parse(rawBody.toString('utf8')); } catch { return null; }
    if (!j || typeof j.event !== 'string' || !eventIdHeader || !/^[A-Za-z0-9_.:-]{6,128}$/.test(eventIdHeader)) return null;
    const pay = j.payload?.payment?.entity; const ref = j.payload?.refund?.entity; const ord = j.payload?.order?.entity;
    try {
      return {
        eventId: eventIdHeader, type: EVENTS[j.event] ?? 'unknown', providerEventType: j.event.slice(0, 64),
        paymentId: pay?.id ?? ref?.payment_id ?? null, orderId: pay?.order_id ?? ord?.id ?? null, refundId: ref?.id ?? null, refundReceipt: ref?.receipt ?? null,
        amountMinor: ref ? paise(ref.amount) : pay ? paise(pay.amount) : ord ? paise(ord.amount_paid ?? ord.amount) : null,
        currency: ref?.currency ?? pay?.currency ?? ord?.currency ?? null, paymentStatus: pay?.status ?? null, refundStatus: ref?.status ?? null,
        method: pay?.method ?? null, feeMinor: pay?.fee != null ? paise(pay.fee) : null, errorCode: pay?.error_code ?? null,
      };
    } catch { return null; }
  }

  async refund(i: { paymentId: string; amountMinor: bigint; receipt: string; idempotencyKey: string; notes?: Record<string, string> }): Promise<ProviderRefund> {
    if (i.idempotencyKey.length < 10 || !/^[A-Za-z0-9_-]+$/.test(i.idempotencyKey)) throw new ProviderError('rejected', 'INVALID_IDEMPOTENCY_KEY');
    if (i.amountMinor > BigInt(Number.MAX_SAFE_INTEGER)) throw new ProviderError('rejected', 'AMOUNT_NOT_REPRESENTABLE');
    try {
      return this.refundOf(await this.call('POST', `/payments/${i.paymentId}/refund`, { amount: Number(i.amountMinor), receipt: i.receipt, notes: i.notes ?? {} }, true, { 'X-Refund-Idempotency': i.idempotencyKey }));
    } catch (e) {
      if (e instanceof ProviderError && e.code === 'DUPLICATE_REQUEST') {
        const existing = await this.findRefund(i.paymentId, i.receipt);
        if (existing) return existing; // the receipt is an idempotency key: the earlier request created this refund
        throw new ProviderError('unknown', 'DUPLICATE_RECEIPT_NOT_FOUND');
      }
      throw e;
    }
  }
  async findRefund(paymentId: string, receipt: string): Promise<ProviderRefund | null> {
    const r = await this.call('GET', `/payments/${paymentId}/refunds?count=100`, undefined, false);
    const hit = (r?.items ?? []).find((x: any) => x.receipt === receipt);
    return hit ? this.refundOf(hit) : null;
  }
  async listPayments(i: { from: Date; to: Date; skip: number; count: number }): Promise<ProviderPayment[]> {
    const r = await this.call('GET', `/payments?from=${Math.floor(i.from.getTime() / 1000)}&to=${Math.floor(i.to.getTime() / 1000)}&count=${i.count}&skip=${i.skip}`, undefined, false);
    return (r?.items ?? []).map((p: any) => this.payment(p));
  }
  async listRefunds(i: { from: Date; to: Date; skip: number; count: number }): Promise<ProviderRefund[]> {
    const r = await this.call('GET', `/refunds?from=${Math.floor(i.from.getTime() / 1000)}&to=${Math.floor(i.to.getTime() / 1000)}&count=${i.count}&skip=${i.skip}`, undefined, false);
    return (r?.items ?? []).map((x: any) => this.refundOf(x));
  }
}
