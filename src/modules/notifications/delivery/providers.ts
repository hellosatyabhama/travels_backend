import { createHash } from 'node:crypto';
import type { ExternalChannel } from '../core/types';
import type { ChannelProvider, DeliveryRequest, ProviderOutcome, ProviderStatus } from './provider.contract';

/** Default for every channel: never configured, never enabled, never called. Delivery workers treat it as "suppress", not "fail". */
export class DisabledProvider implements ChannelProvider {
  readonly name = 'none';
  constructor(readonly channel: ExternalChannel) {}
  status(): ProviderStatus { return { provider: this.name, channel: this.channel, configured: false, enabled: false }; }
  async send(): Promise<ProviderOutcome> { return { kind: 'permanent', code: 'PROVIDER_DISABLED' }; }
}

/**
 * Deterministic in-memory test double (rejected in production by env validation). Behaviour is selected by the RECIPIENT string so tests need no
 * hooks into the code under test: 'invalid' -> invalid_recipient, 'retry' -> retryable, 'permanent' -> permanent, 'unknown' -> unknown, 'ratelimit' -> retryable with
 * retryAfter, 'slow' -> never answers until aborted. Anything else is accepted with a deterministic reference. Sends nothing anywhere.
 */
export class MockProvider implements ChannelProvider {
  readonly name = 'mock';
  readonly sent: DeliveryRequest[] = [];
  /** per-notification scripted outcomes (consumed in order), for retry-sequence tests */
  readonly script = new Map<string, ProviderOutcome[]>();
  constructor(readonly channel: ExternalChannel) {}
  status(): ProviderStatus { return { provider: this.name, channel: this.channel, configured: true, enabled: true }; }
  async send(req: DeliveryRequest, signal: AbortSignal): Promise<ProviderOutcome> {
    const scripted = this.script.get(req.notificationId)?.shift();
    if (scripted) { if (scripted.kind === 'accepted') this.sent.push(req); return scripted; }
    const to = req.to.toLowerCase();
    if (to.includes('slow')) await new Promise<void>((_r, rej) => signal.addEventListener('abort', () => rej(new Error('aborted')), { once: true }));
    if (to.includes('invalid')) return { kind: 'invalid_recipient', code: 'MOCK_INVALID_RECIPIENT' };
    if (to.includes('ratelimit')) return { kind: 'retryable', code: 'MOCK_RATE_LIMITED', retryAfterMs: 1000 };
    if (to.includes('retry')) return { kind: 'retryable', code: 'MOCK_TEMPORARY' };
    if (to.includes('permanent')) return { kind: 'permanent', code: 'MOCK_REJECTED' };
    if (to.includes('unknown')) return { kind: 'unknown', code: 'MOCK_TIMEOUT_AFTER_SEND' };
    this.sent.push(req);
    return { kind: 'accepted', providerRef: `mock_${createHash('sha256').update(`${req.idempotencyKey}|${req.to}`).digest('hex').slice(0, 16)}` };
  }
}
