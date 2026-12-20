// @generated-by db-gen — do not edit by hand
export const PaymentReconciliationStatus = {
  OPEN: 'open',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  HAS_DISCREPANCIES: 'has_discrepancies',
} as const;
export type PaymentReconciliationStatus = (typeof PaymentReconciliationStatus)[keyof typeof PaymentReconciliationStatus];

export const ReconciliationItemMatchStatus = {
  MATCHED: 'matched',
  AMOUNT_MISMATCH: 'amount_mismatch',
  MISSING_INTERNAL: 'missing_internal',
  MISSING_PROVIDER: 'missing_provider',
  RESOLVED: 'resolved',
} as const;
export type ReconciliationItemMatchStatus = (typeof ReconciliationItemMatchStatus)[keyof typeof ReconciliationItemMatchStatus];

export const FinancialReconciliationRunRunType = {
  LEDGER: 'ledger',
  EARNINGS: 'earnings',
  INVOICES: 'invoices',
  SETTLEMENTS: 'settlements',
  PAYOUTS: 'payouts',
  ALL: 'all',
} as const;
export type FinancialReconciliationRunRunType = (typeof FinancialReconciliationRunRunType)[keyof typeof FinancialReconciliationRunRunType];

export const FinancialReconciliationRunStatus = {
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
} as const;
export type FinancialReconciliationRunStatus = (typeof FinancialReconciliationRunStatus)[keyof typeof FinancialReconciliationRunStatus];

export const FinancialExceptionExceptionType = {
  MISSING_COMMISSION_POLICY: 'missing_commission_policy',
  MISSING_TAX_CONFIGURATION: 'missing_tax_configuration',
  MISSING_INVOICE_SEQUENCE: 'missing_invoice_sequence',
  COMPENSATION_MODEL_UNCONFIGURED: 'compensation_model_unconfigured',
  ROUNDING_POLICY_UNCONFIGURED: 'rounding_policy_unconfigured',
  BENEFICIARY_UNRESOLVED: 'beneficiary_unresolved',
  AMOUNT_MISMATCH: 'amount_mismatch',
  CURRENCY_MISMATCH: 'currency_mismatch',
  UNBALANCED_JOURNAL: 'unbalanced_journal',
  DUPLICATE_RECORD: 'duplicate_record',
  ORPHANED_RESERVATION: 'orphaned_reservation',
  UNKNOWN_PROVIDER_OUTCOME: 'unknown_provider_outcome',
  PROVIDER_MISMATCH: 'provider_mismatch',
  POST_SETTLEMENT_REFUND: 'post_settlement_refund',
  INVALID_TRANSITION: 'invalid_transition',
  OTHER: 'other',
} as const;
export type FinancialExceptionExceptionType = (typeof FinancialExceptionExceptionType)[keyof typeof FinancialExceptionExceptionType];

export const FinancialExceptionSeverity = {
  WARNING: 'warning',
  BLOCKING: 'blocking',
} as const;
export type FinancialExceptionSeverity = (typeof FinancialExceptionSeverity)[keyof typeof FinancialExceptionSeverity];

export const FinancialExceptionStatus = {
  OPEN: 'open',
  UNDER_REVIEW: 'under_review',
  RESOLVED: 'resolved',
  DISMISSED: 'dismissed',
} as const;
export type FinancialExceptionStatus = (typeof FinancialExceptionStatus)[keyof typeof FinancialExceptionStatus];
