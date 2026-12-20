/**
 * Imported FIRST by every finance e2e suite (the application validates its environment at import time). The payout provider is the in-memory mock: nothing is ever sent.
 * Business parameters that are unset in production are set here to clearly fictional TEST values so the flows can run; the suites flip them through ConfigService to prove the blocked states.
 */
process.env.FINANCE_LEDGER_POSTING_ENABLED = 'true';
process.env.FINANCE_INVOICING_ENABLED = 'true';
process.env.FINANCE_INVOICE_LEVEL_TAX_ACCEPTED = 'true';
process.env.FINANCE_EARNINGS_ENABLED = 'true';
process.env.FINANCE_SETTLEMENT_ENABLED = 'true';
process.env.FINANCE_SELF_PAYOUT_REQUESTS_ENABLED = 'true';
process.env.FINANCE_ROUNDING_MODE = 'half_up';
process.env.FINANCE_COMPENSATION_MODEL = 'driver_direct';
process.env.FINANCE_COMMISSION_BASIS = 'final_fare';
process.env.FINANCE_EARNING_HOLD_HOURS = '0';
process.env.FINANCE_MIN_PAYOUT_MINOR = '100'; // fictional TEST limits (production leaves them unset = payouts blocked)
process.env.FINANCE_MAX_PAYOUT_MINOR = '100000000';
process.env.PAYOUT_PROVIDER = 'mock';
process.env.PAYOUT_PROCESSING_ENABLED = 'true';
process.env.PAYOUT_WORKER_ENABLED = 'false';
process.env.PAYOUT_RECONCILIATION_ENABLED = 'false';
process.env.PAYOUT_LEASE_SECONDS = '30';
process.env.PAYOUT_PROVIDER_TIMEOUT_MS = '1000';
process.env.QUEUE_PREFIX = 'sb-travels-e2e-fin';
