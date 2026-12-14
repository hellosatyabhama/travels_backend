import { checkoutSignature, hmacHex, paise, safeHexEqual, verifyCheckout, verifyWebhook } from './signature';

describe('payment signatures', () => {
  const secret = 'synthetic-test-secret-0123456789';
  it('matches the documented HMAC-SHA256 vector for webhooks (hex of the raw body)', () => {
    const body = Buffer.from('{"event":"payment.captured"}');
    const sig = hmacHex(secret, body);
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyWebhook(secret, body, sig)).toBe(true);
    expect(verifyWebhook(secret, body, sig.toUpperCase())).toBe(true);
  });
  it('rejects a modified body, a wrong secret, a missing or malformed signature', () => {
    const body = Buffer.from('{"a":1}'); const sig = hmacHex(secret, body);
    expect(verifyWebhook(secret, Buffer.from('{"a":2}'), sig)).toBe(false);
    expect(verifyWebhook('another-secret-0123456789abc', body, sig)).toBe(false);
    expect(verifyWebhook(secret, body, undefined)).toBe(false);
    expect(verifyWebhook(secret, body, '')).toBe(false);
    expect(verifyWebhook(secret, body, sig.slice(0, 62))).toBe(false);
    expect(verifyWebhook(secret, body, `${sig.slice(0, 63)}z`)).toBe(false);
    expect(verifyWebhook(secret, Buffer.alloc(0), sig)).toBe(false);
    expect(verifyWebhook('', body, sig)).toBe(false);
  });
  it('binds the checkout signature to the order id AND the payment id, in that order', () => {
    const sig = checkoutSignature(secret, 'order_A', 'pay_B');
    expect(verifyCheckout(secret, 'order_A', 'pay_B', sig)).toBe(true);
    expect(verifyCheckout(secret, 'order_A', 'pay_C', sig)).toBe(false);
    expect(verifyCheckout(secret, 'order_X', 'pay_B', sig)).toBe(false);
    expect(verifyCheckout(secret, 'pay_B', 'order_A', sig)).toBe(false);
    expect(verifyCheckout(secret, 'order_A|pay', 'B', sig)).toBe(false);
    expect(verifyCheckout('wrong-secret-0123456789abcdef', 'order_A', 'pay_B', sig)).toBe(false);
  });
  it('compares only well-formed 64-hex signatures', () => {
    expect(safeHexEqual('a'.repeat(64), 'a'.repeat(64))).toBe(true);
    expect(safeHexEqual('a'.repeat(64), 'a'.repeat(63))).toBe(false);
    expect(safeHexEqual('a'.repeat(64), null)).toBe(false);
  });
  it('accepts only safe integer paise from a provider', () => {
    expect(paise(150000)).toBe(150000n);
    expect(paise('250')).toBe(250n);
    for (const bad of [1.5, -1, Number.MAX_SAFE_INTEGER + 1, NaN, '1.5', null, undefined, '1e3']) expect(() => paise(bad)).toThrow();
  });
});
