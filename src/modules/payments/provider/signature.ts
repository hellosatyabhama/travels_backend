import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * HMAC-SHA256 helpers. Pure (no Nest imports) so they are unit-tested directly.
 *  - checkout signature: HMAC_SHA256(key_secret, `${order_id}|${payment_id}`), hex  (Razorpay checkout contract)
 *  - webhook signature : HMAC_SHA256(webhook_secret, raw request body), hex          (Razorpay webhook contract, header X-Razorpay-Signature)
 * Comparison is constant-time and strict: only 64 lowercase/uppercase hex characters are accepted; anything else is rejected before comparing.
 */
const HEX64 = /^[0-9a-fA-F]{64}$/;

export function hmacHex(secret: string, message: string | Buffer): string {
  return createHmac('sha256', secret).update(message).digest('hex');
}

export function safeHexEqual(expectedHex: string, presented: string | undefined | null): boolean {
  if (typeof presented !== 'string' || !HEX64.test(presented) || !HEX64.test(expectedHex)) return false;
  return timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(presented, 'hex'));
}

export function checkoutSignature(secret: string, orderId: string, paymentId: string): string { return hmacHex(secret, `${orderId}|${paymentId}`); }
export function verifyCheckout(secret: string, orderId: string, paymentId: string, signature: string | undefined): boolean {
  if (!orderId || !paymentId || orderId.includes('|') || paymentId.includes('|')) return false;
  return safeHexEqual(checkoutSignature(secret, orderId, paymentId), signature);
}
export function verifyWebhook(secret: string, rawBody: Buffer, signature: string | undefined): boolean {
  if (!secret || !rawBody?.length) return false;
  return safeHexEqual(hmacHex(secret, rawBody), signature);
}

/** A provider amount must be a non-negative safe integer number of paise; anything else is refused, never rounded. */
export function paise(v: unknown): bigint {
  if (typeof v === 'string' && /^\d{1,15}$/.test(v)) return BigInt(v);
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw new Error('provider amount is not a safe integer number of paise');
  return BigInt(v);
}
