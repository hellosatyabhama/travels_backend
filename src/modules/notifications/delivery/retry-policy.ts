import type { ProviderOutcome } from './provider.contract';

export type Disposition =
  | { action: 'sent'; providerRef: string | null }
  | { action: 'retry'; delayMs: number; code: string }
  | { action: 'fail'; code: string }
  | { action: 'invalid_recipient'; code: string }
  | { action: 'unknown'; code: string };

export interface RetryConfig { maxAttempts: number; baseMs: number; maxMs: number }

/** Exponential backoff: base * 2^(attempt-1), capped, with +-20 % jitter so a recovered provider is not hit by a synchronised herd. `rand` is injectable for tests. */
export function backoffMs(attempt: number, cfg: RetryConfig, rand: () => number = Math.random): number {
  const raw = Math.min(cfg.maxMs, cfg.baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.max(0, Math.round(raw * (0.8 + 0.4 * rand())));
}

/** Decides what happens to a notification after an attempt. `attempt` is 1-based and already counted. */
export function dispose(outcome: ProviderOutcome, attempt: number, cfg: RetryConfig, rand: () => number = Math.random): Disposition {
  switch (outcome.kind) {
    case 'accepted': return { action: 'sent', providerRef: outcome.providerRef };
    case 'invalid_recipient': return { action: 'invalid_recipient', code: outcome.code };
    case 'permanent': return { action: 'fail', code: outcome.code };
    case 'unknown': return { action: 'unknown', code: outcome.code }; // never auto-retried: the message may already have been delivered
    case 'retryable':
      if (attempt >= cfg.maxAttempts) return { action: 'fail', code: `${outcome.code}_EXHAUSTED` };
      return { action: 'retry', delayMs: Math.min(cfg.maxMs, Math.max(outcome.retryAfterMs ?? 0, backoffMs(attempt, cfg, rand))), code: outcome.code };
  }
}

/** Maps an SMTP / network error to an outcome. Conservative: an error AFTER the message body was sent is "unknown", never "retryable". */
export function classifySmtpError(e: unknown): ProviderOutcome {
  const err = e as { code?: string; responseCode?: number; command?: string } | null;
  const rc = err?.responseCode;
  if (typeof rc === 'number') {
    if (rc >= 500) return /^RCPT/i.test(err?.command ?? '') ? { kind: 'invalid_recipient', code: `SMTP_${rc}` } : { kind: 'permanent', code: `SMTP_${rc}` };
    if (rc === 421 || rc === 450 || rc === 451 || rc === 452) return { kind: 'retryable', code: `SMTP_${rc}` };
    if (rc >= 400) return { kind: 'retryable', code: `SMTP_${rc}` };
  }
  const code = err?.code ?? '';
  const afterData = /^(DATA|\.)/i.test(err?.command ?? '');
  if (['ETIMEDOUT', 'ESOCKET', 'ECONNRESET', 'EPIPE'].includes(code)) return afterData ? { kind: 'unknown', code: `SMTP_${code}` } : { kind: 'retryable', code: `SMTP_${code}` };
  if (['ECONNECTION', 'ECONNREFUSED', 'EDNS', 'ENOTFOUND', 'EAI_AGAIN'].includes(code)) return { kind: 'retryable', code: `SMTP_${code}` };
  if (['EAUTH', 'ETLS', 'ECERT', 'EENVELOPE', 'EMESSAGE'].includes(code)) return { kind: 'permanent', code: `SMTP_${code}` };
  return { kind: 'unknown', code: 'SMTP_UNCLASSIFIED' }; // unknown error: do not guess, and do not leak its text
}
