import type { ExternalChannel } from '../core/types';

/**
 * Provider-independent delivery contract. Business code never sees a provider: it sees a notification row. Adapters translate to/from this shape and
 * NEVER throw for a provider outcome: every outcome is one of the kinds below, so the retry policy is decided in one place.
 *
 *  accepted           the provider took responsibility (NOT proof of delivery to the person)
 *  retryable          temporary failure, nothing was accepted (rate limit, 5xx, connection refused before send)
 *  permanent          will never succeed for this notification (bad template, rejected content, auth/config error)
 *  invalid_recipient  the address/token is unusable (caller deactivates the token / flags the contact); permanent for this recipient
 *  unknown            the provider may have received it (timeout/reset after the request was sent). NEVER blindly retried.
 */
export type ProviderOutcome =
  | { kind: 'accepted'; providerRef: string | null }
  | { kind: 'retryable'; code: string; retryAfterMs?: number }
  | { kind: 'permanent'; code: string }
  | { kind: 'invalid_recipient'; code: string }
  | { kind: 'unknown'; code: string };

export interface DeliveryRequest {
  /** stable id: the notification id. Passed to providers that support idempotency keys. */
  idempotencyKey: string;
  notificationId: string;
  /** resolved server-side at send time (never from an event payload) */
  to: string;
  title: string | null;
  body: string;
  html: string | null;
  /** push: minimal, allow-listed data only */
  data?: Record<string, string>;
  providerTemplateRef?: string | null;
  locale: string;
}

export interface ProviderStatus { provider: string; channel: ExternalChannel; configured: boolean; enabled: boolean }

export interface ChannelProvider {
  readonly channel: ExternalChannel;
  readonly name: string;
  status(): ProviderStatus;
  send(req: DeliveryRequest, signal: AbortSignal): Promise<ProviderOutcome>;
}
