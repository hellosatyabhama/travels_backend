import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MAX_MINOR, RoundingMode, ROUNDING_MODES } from './money';

export type CompensationModel = 'driver_direct' | 'owner_beneficiary';
export type CommissionBasis = 'final_fare' | 'final_fare_excluding_tax';

/**
 * Phase 18 configuration. EVERY switch is off and EVERY business parameter is unset by default: an unset policy parameter is a BLOCKED state, never a
 * silent zero (no tax, no commission, no minimum, no hold). Validation of the values lives in src/config/env.validation.ts.
 */
@Injectable()
export class FinanceConfig {
  constructor(private readonly c: ConfigService) {}
  private b(key: string): boolean { const v = this.c.get(key); return v === true || v === 'true'; }
  private s(key: string): string | null { const v = this.c.get(key); return typeof v === 'string' && v.trim() ? v.trim() : null; }
  private n(key: string, d: number): number { const v = Number(this.c.get(key)); return Number.isFinite(v) && this.c.get(key) !== '' && this.c.get(key) != null ? v : d; }

  get ledgerPostingEnabled() { return this.b('FINANCE_LEDGER_POSTING_ENABLED'); }
  get invoicingEnabled() { return this.b('FINANCE_INVOICING_ENABLED'); }
  get invoiceLevelTaxAccepted() { return this.b('FINANCE_INVOICE_LEVEL_TAX_ACCEPTED'); }
  get earningsEnabled() { return this.b('FINANCE_EARNINGS_ENABLED'); }
  get settlementEnabled() { return this.b('FINANCE_SETTLEMENT_ENABLED'); }
  get selfPayoutRequestsEnabled() { return this.b('FINANCE_SELF_PAYOUT_REQUESTS_ENABLED'); }
  get payoutProvider(): 'none' | 'mock' { return this.s('PAYOUT_PROVIDER') === 'mock' ? 'mock' : 'none'; }
  get payoutProcessingEnabled() { return this.b('PAYOUT_PROCESSING_ENABLED'); }
  get payoutWorkerEnabled() { return this.b('PAYOUT_WORKER_ENABLED'); }
  get payoutReconciliationEnabled() { return this.b('PAYOUT_RECONCILIATION_ENABLED'); }
  get payoutLeaseSeconds() { return this.n('PAYOUT_LEASE_SECONDS', 120); }
  get payoutProviderTimeoutMs() { return this.n('PAYOUT_PROVIDER_TIMEOUT_MS', 15000); }
  get payoutMaxAttempts() { return this.n('PAYOUT_MAX_ATTEMPTS', 3); }
  get payoutWorkerIntervalSeconds() { return this.n('PAYOUT_WORKER_INTERVAL_SECONDS', 30); }

  /** Policy parameters: null = not approved/configured = the dependent operation is blocked. */
  get roundingMode(): RoundingMode | null { const v = this.s('FINANCE_ROUNDING_MODE'); return v && (ROUNDING_MODES as readonly string[]).includes(v) ? (v as RoundingMode) : null; }
  get compensationModel(): CompensationModel | null { const v = this.s('FINANCE_COMPENSATION_MODEL'); return v === 'driver_direct' || v === 'owner_beneficiary' ? v : null; }
  get commissionBasis(): CommissionBasis | null { const v = this.s('FINANCE_COMMISSION_BASIS'); return v === 'final_fare' || v === 'final_fare_excluding_tax' ? v : null; }
  get earningHoldHours(): number | null { const v = this.s('FINANCE_EARNING_HOLD_HOURS'); return v && /^[0-9]{1,5}$/.test(v) ? Number(v) : null; }
  /**
   * Payout limits are MANDATORY (D-FIN-17/28): there is no default and an unset maximum is never "unlimited". Both must be set, each a positive integer number of paise
   * (digits only, no sign, no decimals, no leading zero, below MAX_MINOR) and min <= max. Anything else is a blocked state for every operation that creates or moves money out
   * (settlement generation, payout creation, submission, processing). Read-only operations never call this.
   */
  payoutLimits(): { ok: true; min: bigint; max: bigint } | { ok: false; code: 'PAYOUT_LIMITS_UNCONFIGURED' | 'PAYOUT_LIMITS_INVALID'; message: string } {
    const min = this.s('FINANCE_MIN_PAYOUT_MINOR'); const max = this.s('FINANCE_MAX_PAYOUT_MINOR');
    const missing = [min ? null : 'FINANCE_MIN_PAYOUT_MINOR', max ? null : 'FINANCE_MAX_PAYOUT_MINOR'].filter(Boolean);
    if (missing.length) return { ok: false, code: 'PAYOUT_LIMITS_UNCONFIGURED', message: `${missing.join(' and ')} must be configured: payout limits are mandatory and an unset limit is never treated as unlimited (D-FIN-17/28)` };
    const valid = (v: string) => /^[1-9][0-9]{0,15}$/.test(v) && BigInt(v) < MAX_MINOR;
    if (!valid(min!) || !valid(max!)) return { ok: false, code: 'PAYOUT_LIMITS_INVALID', message: 'payout limits must be positive whole numbers of paise (digits only, no sign or decimals) below the supported maximum' };
    if (BigInt(max!) < BigInt(min!)) return { ok: false, code: 'PAYOUT_LIMITS_INVALID', message: 'FINANCE_MAX_PAYOUT_MINOR must not be below FINANCE_MIN_PAYOUT_MINOR' };
    return { ok: true, min: BigInt(min!), max: BigInt(max!) };
  }
}
