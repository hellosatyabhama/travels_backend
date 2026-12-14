/**
 * Provider-neutral payment contract. Provider specifics (URLs, field names, signature formats) live ONLY in the adapters; the rest of the
 * application sees these types. Amounts are integer paise (bigint); an adapter must refuse a provider amount that is not a safe integer.
 */
export type ProviderPaymentStatus = 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
export type ProviderRefundStatus = 'pending' | 'processed' | 'failed';

export interface ProviderOrder { id: string; amountMinor: bigint; currency: string; receipt: string | null; status: 'created' | 'attempted' | 'paid' }
export interface ProviderPayment {
  id: string; orderId: string | null; amountMinor: bigint; currency: string; status: ProviderPaymentStatus; method: string | null;
  amountRefundedMinor: bigint; feeMinor: bigint; errorCode: string | null; createdAt: Date | null;
}
export interface ProviderRefund { id: string; paymentId: string; amountMinor: bigint; currency: string; status: ProviderRefundStatus; receipt: string | null; createdAt: Date | null }

/** rejected = the provider definitely refused (safe to treat as not done); unknown = outcome unknown (never retry blindly); unavailable = a read failed; unsupported = capability absent. */
export type ProviderErrorKind = 'rejected' | 'unknown' | 'unavailable' | 'unsupported' | 'disabled';
export class ProviderError extends Error {
  constructor(readonly kind: ProviderErrorKind, readonly code: string, message?: string) { super(message ?? code); this.name = 'ProviderError'; }
}

export type WebhookEventType = 'payment.authorized' | 'payment.captured' | 'payment.failed' | 'order.paid' | 'refund.created' | 'refund.processed' | 'refund.failed' | 'unknown';
export interface ProviderWebhookEvent {
  eventId: string; type: WebhookEventType; providerEventType: string;
  paymentId: string | null; orderId: string | null; refundId: string | null; refundReceipt: string | null;
  amountMinor: bigint | null; currency: string | null; paymentStatus: string | null; refundStatus: string | null; method: string | null; feeMinor: bigint | null; errorCode: string | null;
}

export interface ProviderCapabilities { createOrder: boolean; findOrderByReceipt: boolean; fetchPayment: boolean; capture: boolean; refund: boolean; refundIdempotency: boolean; listPayments: boolean; listRefunds: boolean }

export interface PaymentProvider {
  readonly name: string;
  readonly mode: 'test' | 'live';
  readonly capabilities: ProviderCapabilities;
  /** The PUBLIC key id the mobile SDK needs. Never the secret. */
  publicKeyId(): string | null;
  createOrder(i: { amountMinor: bigint; currency: string; receipt: string; notes?: Record<string, string> }): Promise<ProviderOrder>;
  findOrderByReceipt(receipt: string, since: Date): Promise<ProviderOrder | null>;
  fetchPayment(paymentId: string): Promise<ProviderPayment>;
  verifyCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean;
  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean;
  parseWebhook(rawBody: Buffer, eventIdHeader: string | undefined): ProviderWebhookEvent | null;
  refund(i: { paymentId: string; amountMinor: bigint; receipt: string; idempotencyKey: string; notes?: Record<string, string> }): Promise<ProviderRefund>;
  findRefund(paymentId: string, receipt: string): Promise<ProviderRefund | null>;
  listPayments(i: { from: Date; to: Date; skip: number; count: number }): Promise<ProviderPayment[]>;
  listRefunds(i: { from: Date; to: Date; skip: number; count: number }): Promise<ProviderRefund[]>;
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
