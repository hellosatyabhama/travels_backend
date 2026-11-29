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
