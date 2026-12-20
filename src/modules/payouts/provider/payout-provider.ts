import { Injectable } from '@nestjs/common';
import { FinanceConfig } from '../../finance/finance.config';

export interface PayoutRequest {
  payoutReference: string;
  /** Stable for the life of the payout: the provider must treat a repeat as the SAME instruction (this is what makes an ambiguous outcome recoverable). */
  idempotencyKey: string;
  amountMinor: bigint; currency: string;
  destination: { type: 'bank' | 'upi'; holderName: string; bankName: string | null; ifsc: string | null; identifier: string };
}
/**
 * Normalised provider answer. `unknown` is the answer for EVERYTHING that might have reached the provider (timeout, connection reset, 5xx after send):
 * it is never retried automatically. `retryable` is reserved for failures where the request provably was not accepted (for example a local rate limit).
 */
export type PayoutOutcome =
  | { outcome: 'succeeded'; providerReference: string; utr?: string }
  | { outcome: 'accepted'; providerReference: string }
  | { outcome: 'failed'; code: string }
  | { outcome: 'retryable'; code: string }
  | { outcome: 'unknown'; code: string };
export type PayoutStatusResult = { found: false } | { found: true; outcome: 'succeeded' | 'accepted' | 'failed'; providerReference: string; utr?: string; code?: string };

export interface PayoutProvider {
  readonly name: string;
  /** false = never called: the processor refuses to claim any payout. */
  isAvailable(): boolean;
  initiate(req: PayoutRequest, signal: AbortSignal): Promise<PayoutOutcome>;
  status(idempotencyKey: string, signal: AbortSignal): Promise<PayoutStatusResult>;
}

/** The default. Sends nothing, ever. */
export class DisabledPayoutProvider implements PayoutProvider {
  readonly name = 'none';
  isAvailable() { return false; }
  async initiate(): Promise<PayoutOutcome> { return { outcome: 'retryable', code: 'PROVIDER_DISABLED' }; }
  async status(): Promise<PayoutStatusResult> { return { found: false }; }
}

export type MockScript = 'succeed' | 'accept' | 'fail' | 'retryable' | 'timeout_after_accept' | 'timeout_before_accept';

/**
 * Deterministic test double (refused in production by environment validation). It behaves like an idempotent provider: the first call for an idempotency key
 * decides the outcome and every repeat returns it. Nothing leaves the process.
 */
export class MockPayoutProvider implements PayoutProvider {
  readonly name = 'mock';
  readonly calls: PayoutRequest[] = [];
  private readonly scripts = new Map<string, MockScript>();
  private readonly accepted = new Map<string, { providerReference: string; final: 'succeeded' | 'accepted' | 'failed'; code?: string }>();
  private seq = 0;
  isAvailable() { return true; }
  script(idempotencyKey: string, s: MockScript) { this.scripts.set(idempotencyKey, s); }
  /** Moves an accepted payout to a final state, as a later callback or status poll would. */
  settle(idempotencyKey: string, final: 'succeeded' | 'failed') { const a = this.accepted.get(idempotencyKey); if (a) a.final = final; }
  reset() { this.calls.length = 0; this.scripts.clear(); this.accepted.clear(); this.seq = 0; }
  async initiate(req: PayoutRequest): Promise<PayoutOutcome> {
    this.calls.push(req);
    const prior = this.accepted.get(req.idempotencyKey);
    if (prior) return prior.final === 'failed' ? { outcome: 'failed', code: prior.code ?? 'MOCK_FAILED' } : prior.final === 'succeeded' ? { outcome: 'succeeded', providerReference: prior.providerReference, utr: `UTR${prior.providerReference}` } : { outcome: 'accepted', providerReference: prior.providerReference };
    const s = this.scripts.get(req.idempotencyKey) ?? 'succeed';
    if (s === 'retryable') return { outcome: 'retryable', code: 'MOCK_RATE_LIMITED' };
    if (s === 'timeout_before_accept') return { outcome: 'unknown', code: 'MOCK_TIMEOUT' };
    const ref = `MOCK-${++this.seq}-${req.payoutReference}`;
    if (s === 'fail') { this.accepted.set(req.idempotencyKey, { providerReference: ref, final: 'failed', code: 'MOCK_REJECTED' }); return { outcome: 'failed', code: 'MOCK_REJECTED' }; }
    if (s === 'accept') { this.accepted.set(req.idempotencyKey, { providerReference: ref, final: 'accepted' }); return { outcome: 'accepted', providerReference: ref }; }
    this.accepted.set(req.idempotencyKey, { providerReference: ref, final: 'succeeded' });
    if (s === 'timeout_after_accept') return { outcome: 'unknown', code: 'MOCK_TIMEOUT_AFTER_ACCEPT' }; // the provider has it; the answer was lost
    return { outcome: 'succeeded', providerReference: ref, utr: `UTR${ref}` };
  }
  async status(idempotencyKey: string): Promise<PayoutStatusResult> {
    const a = this.accepted.get(idempotencyKey);
    if (!a) return { found: false };
    return { found: true, outcome: a.final, providerReference: a.providerReference, utr: a.final === 'succeeded' ? `UTR${a.providerReference}` : undefined, code: a.code };
  }
}

/** Chooses the provider from configuration. There is NO live provider: anything but 'mock' is the disabled one. */
@Injectable()
export class PayoutProviderRegistry {
  private readonly disabled = new DisabledPayoutProvider();
  readonly mock = new MockPayoutProvider();
  constructor(private readonly cfg: FinanceConfig) {}
  current(): PayoutProvider { return this.cfg.payoutProvider === 'mock' ? this.mock : this.disabled; }
  /** Safe summary for the admin status endpoint: no credential exists to expose. */
  status() { const p = this.current(); return { provider: p.name, configured: p.isAvailable(), live: false, processingEnabled: this.cfg.payoutProcessingEnabled, workerEnabled: this.cfg.payoutWorkerEnabled, reconciliationEnabled: this.cfg.payoutReconciliationEnabled }; }
}

/** Runs a provider call with a hard timeout. A timeout or any thrown error is `unknown`: the request may have been delivered. */
export async function callWithTimeout<T>(ms: number, fn: (s: AbortSignal) => Promise<T>, onError: () => T): Promise<T> {
  const ac = new AbortController(); let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([fn(ac.signal), new Promise<T>((resolve) => { timer = setTimeout(() => { ac.abort(); resolve(onError()); }, ms); })]);
  } catch { return onError(); } finally { if (timer) clearTimeout(timer); }
}
