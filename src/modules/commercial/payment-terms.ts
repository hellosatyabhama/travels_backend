import { ConfigService } from '@nestjs/config';
import { unprocessable } from './common';
import type { PaymentTerms } from './pure';

export { advanceDue } from './pure';
export type { PaymentTerms } from './pure';


/**
 * Reads PAYMENT_ADVANCE_MODE and its parameters. FAILS CLOSED: the default `unconfigured` (or a mode missing its parameter) refuses the
 * operation instead of quietly demanding nothing or everything.
 */
export function paymentTerms(config: ConfigService): PaymentTerms {
  const mode = String(config.get('PAYMENT_ADVANCE_MODE') ?? 'unconfigured');
  const notConfigured = () => unprocessable('PAYMENT_ADVANCE_NOT_CONFIGURED', 'quotations are not enabled: the advance-payment policy has not been configured');
  if (mode === 'full') return { mode, bps: null, fixedMinor: null };
  if (mode === 'percent') {
    const bps = Number(config.get('PAYMENT_ADVANCE_BPS'));
    if (!Number.isInteger(bps) || bps < 1 || bps > 10000) throw notConfigured();
    return { mode, bps, fixedMinor: null };
  }
  if (mode === 'fixed') {
    const f = Number(config.get('PAYMENT_ADVANCE_FIXED_MINOR'));
    if (!Number.isSafeInteger(f) || f < 1) throw notConfigured();
    return { mode, bps: null, fixedMinor: f };
  }
  throw notConfigured();
}
