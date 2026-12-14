import { createHmac } from 'node:crypto';
import { ProviderError } from './provider.types';
import { RazorpayProvider } from './razorpay.provider';

/**
 * Contract tests for the Razorpay adapter. They pin the request shapes and signature formats that were compared with the official
 * Razorpay API reference on 2026-12-14. A fake fetch is used: nothing here contacts the provider, and every value is synthetic.
 */
type Call = { url: string; method: string; headers: Record<string, string>; body: any };
const mk = (responder: (c: Call) => { status?: number; json: unknown } | Error) => {
  const calls: Call[] = [];
  const http = (async (url: string, init: any) => {
    const c: Call = { url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(c);
    const r = responder(c);
    if (r instanceof Error) throw r;
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: async () => r.json } as any;
  }) as unknown as typeof fetch;
  return { p: new RazorpayProvider('rzp_test_synthetic', 'synthetic_key_secret_0000', 'synthetic_webhook_secret_0000', 'test', 1000, http), calls };
};
const hmac = (k: string, m: string | Buffer) => createHmac('sha256', k).update(m).digest('hex');

describe('Razorpay adapter contract', () => {
  it('checkout signature is HMAC-SHA256(key_secret, order_id|payment_id) as hex', () => {
    const { p } = mk(() => ({ json: {} }));
    const sig = hmac('synthetic_key_secret_0000', 'order_SynTh1|pay_SynTh2');
    expect(sig).toBe('8227243cd893b9e1baf63f34fae6ed9502deaeb7a414a18fff5f4ab089878a1e');
    expect(p.verifyCheckoutSignature('order_SynTh1', 'pay_SynTh2', sig)).toBe(true);
    expect(p.verifyCheckoutSignature('order_SynTh1', 'pay_Other', sig)).toBe(false);
    expect(p.verifyCheckoutSignature('order_SynTh1', 'pay_SynTh2', sig.toUpperCase().slice(0, 63))).toBe(false);
    expect(p.verifyCheckoutSignature('order_SynTh1', 'pay_SynTh2', hmac('another_secret', 'order_SynTh1|pay_SynTh2'))).toBe(false);
  });

  it('webhook signature is HMAC-SHA256(webhook_secret, RAW body) and breaks if the body is re-serialised', () => {
    const { p } = mk(() => ({ json: {} }));
    const raw = Buffer.from('{"event":"payment.captured",  "payload":{}}');
    const sig = hmac('synthetic_webhook_secret_0000', raw);
    expect(p.verifyWebhookSignature(raw, sig)).toBe(true);
    expect(p.verifyWebhookSignature(Buffer.from(JSON.stringify(JSON.parse(raw.toString()))), sig)).toBe(false);
    expect(p.verifyWebhookSignature(raw, undefined)).toBe(false);
  });

  it('creates an order with an integer amount, currency, unique receipt <= 40 characters and Basic authorisation', async () => {
    const { p, calls } = mk(() => ({ json: { id: 'order_X1', amount: 12345, currency: 'INR', receipt: 'rcpt_1', status: 'created' } }));
    const o = await p.createOrder({ amountMinor: 12345n, currency: 'INR', receipt: 'rcpt_1' });
    expect(o).toMatchObject({ id: 'order_X1', amountMinor: 12345n, status: 'created' });
    expect(calls[0]).toMatchObject({ method: 'POST', url: 'https://api.razorpay.com/v1/orders', body: { amount: 12345, currency: 'INR', receipt: 'rcpt_1' } });
    expect(calls[0].headers.Authorization).toBe(`Basic ${Buffer.from('rzp_test_synthetic:synthetic_key_secret_0000').toString('base64')}`);
    await expect(p.createOrder({ amountMinor: 1n, currency: 'INR', receipt: 'r'.repeat(41) })).rejects.toMatchObject({ kind: 'rejected' });
  });

  it('a network failure on a mutating call is an UNKNOWN outcome, never a plain failure', async () => {
    const { p } = mk(() => new Error('socket hang up'));
    await expect(p.createOrder({ amountMinor: 1n, currency: 'INR', receipt: 'r1' })).rejects.toMatchObject({ kind: 'unknown' });
    await expect(p.fetchPayment('pay_Abc123')).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('a duplicate-receipt answer on order creation resolves to the EXISTING order through the receipt filter', async () => {
    const { p, calls } = mk((c) => c.method === 'POST'
      ? { status: 400, json: { error: { code: 'BAD_REQUEST_ERROR', description: 'Duplicate request. This request has already been processed.' } } }
      : { json: { entity: 'collection', count: 1, items: [{ id: 'order_Old', amount: 500, currency: 'INR', receipt: 'rcpt_dup', status: 'created' }] } });
    const o = await p.createOrder({ amountMinor: 500n, currency: 'INR', receipt: 'rcpt_dup' });
    expect(o.id).toBe('order_Old');
    expect(calls[1].url).toMatch(/\/orders\?receipt=rcpt_dup&from=\d+&count=100$/);
  });

  it('the receipt filter has "contains" semantics, so only an exact receipt match is accepted', async () => {
    const { p } = mk(() => ({ json: { items: [{ id: 'order_A', amount: 1, currency: 'INR', receipt: 'rcpt_1_extra', status: 'created' }] } }));
    expect(await p.findOrderByReceipt('rcpt_1', new Date(0))).toBeNull();
  });

  it('refund: POST /payments/:id/refund with amount, receipt and the X-Refund-Idempotency header', async () => {
    const { p, calls } = mk(() => ({ json: { id: 'rfnd_1', payment_id: 'pay_A1', amount: 700, currency: 'INR', status: 'pending', receipt: 'rf_1' } }));
    const r = await p.refund({ paymentId: 'pay_A1', amountMinor: 700n, receipt: 'rf_1', idempotencyKey: 'idem-key-0001' });
    expect(r).toMatchObject({ id: 'rfnd_1', status: 'pending', amountMinor: 700n });
    expect(calls[0]).toMatchObject({ method: 'POST', url: 'https://api.razorpay.com/v1/payments/pay_A1/refund', body: { amount: 700, receipt: 'rf_1' } });
    expect(calls[0].headers['X-Refund-Idempotency']).toBe('idem-key-0001');
  });

  it('refund idempotency key rules: at least 10 characters, letters digits - _ only', async () => {
    const { p, calls } = mk(() => ({ json: {} }));
    for (const k of ['short', 'has space 12345', 'bad/char-12345']) await expect(p.refund({ paymentId: 'pay_A1', amountMinor: 1n, receipt: 'r', idempotencyKey: k })).rejects.toMatchObject({ kind: 'rejected' });
    expect(calls).toHaveLength(0);
  });

  it('a 409 (first refund request still processing) and a 5xx are UNKNOWN outcomes that must not be retried blindly', async () => {
    for (const status of [409, 500, 429]) {
      const { p } = mk(() => ({ status, json: { error: { code: 'X' } } }));
      await expect(p.refund({ paymentId: 'pay_A1', amountMinor: 1n, receipt: 'r', idempotencyKey: 'idem-key-0001' })).rejects.toMatchObject({ kind: 'unknown' });
    }
  });

  it('a duplicate-receipt refund answer resolves to the existing refund; if none can be found the outcome stays UNKNOWN', async () => {
    const dup = { status: 400, json: { error: { code: 'BAD_REQUEST_ERROR', description: 'Duplicate receipt found for this refund request.' } } };
    const found = mk((c) => c.method === 'POST' ? dup : { json: { items: [{ id: 'rfnd_old', payment_id: 'pay_A1', amount: 9, currency: 'INR', status: 'processed', receipt: 'rf_9' }] } });
    expect((await found.p.refund({ paymentId: 'pay_A1', amountMinor: 9n, receipt: 'rf_9', idempotencyKey: 'idem-key-0009' })).id).toBe('rfnd_old');
    const none = mk((c) => c.method === 'POST' ? dup : { json: { items: [] } });
    await expect(none.p.refund({ paymentId: 'pay_A1', amountMinor: 9n, receipt: 'rf_9', idempotencyKey: 'idem-key-0009' })).rejects.toBeInstanceOf(ProviderError);
    await expect(none.p.refund({ paymentId: 'pay_A1', amountMinor: 9n, receipt: 'rf_9', idempotencyKey: 'idem-key-0009' })).rejects.toMatchObject({ kind: 'unknown' });
  });

  it('payment and refund statuses map to the documented vocabularies and unknown values are never treated as captured', async () => {
    const { p } = mk(() => ({ json: { id: 'pay_A1', order_id: 'order_X', amount: 100, currency: 'INR', status: 'mystery' } }));
    expect((await p.fetchPayment('pay_Abc123')).status).toBe('created');
    const { p: p2 } = mk(() => ({ json: { items: [{ id: 'r1', payment_id: 'pay_A1', amount: 1, status: 'processed' }, { id: 'r2', payment_id: 'pay_A1', amount: 1, status: 'weird' }] } }));
    expect((await p2.listRefunds({ from: new Date(0), to: new Date(), skip: 0, count: 10 })).map((r) => r.status)).toEqual(['processed', 'pending']);
  });

  it('amounts must be integers: a fractional or negative provider amount is refused, never rounded', async () => {
    const { p } = mk(() => ({ json: { id: 'pay_A1', order_id: 'o', amount: 10.5, currency: 'INR', status: 'captured' } }));
    await expect(p.fetchPayment('pay_Abc123')).rejects.toThrow();
  });

  it('webhook parsing: documented event names are understood, others are stored as unknown, the event id comes from X-Razorpay-Event-Id', () => {
    const { p } = mk(() => ({ json: {} }));
    const ev = (event: string, payload: unknown) => p.parseWebhook(Buffer.from(JSON.stringify({ event, payload })), 'evt_synthetic_1');
    expect(ev('payment.captured', { payment: { entity: { id: 'pay_A1', order_id: 'order_X', amount: 100, currency: 'INR', status: 'captured' } } })).toMatchObject({ type: 'payment.captured', eventId: 'evt_synthetic_1', paymentId: 'pay_A1' });
    expect(ev('refund.processed', { refund: { entity: { id: 'rfnd_1', payment_id: 'pay_A1', amount: 5, currency: 'INR', status: 'processed', receipt: 'rf_1' } } })).toMatchObject({ type: 'refund.processed', refundId: 'rfnd_1' });
    expect(ev('refund.speed_changed', {})).toMatchObject({ type: 'unknown' });
    expect(p.parseWebhook(Buffer.from('{"event":"payment.captured"}'), undefined)).toBeNull();
  });

  it('lists are bounded: payments and refunds use from, to, count, skip', async () => {
    const { p, calls } = mk(() => ({ json: { entity: 'collection', count: 0, items: [] } }));
    await p.listPayments({ from: new Date(1000_000), to: new Date(2000_000), skip: 0, count: 100 });
    await p.listRefunds({ from: new Date(1000_000), to: new Date(2000_000), skip: 100, count: 100 });
    expect(calls[0].url).toBe('https://api.razorpay.com/v1/payments?from=1000&to=2000&count=100&skip=0');
    expect(calls[1].url).toBe('https://api.razorpay.com/v1/refunds?from=1000&to=2000&count=100&skip=100');
  });
});
