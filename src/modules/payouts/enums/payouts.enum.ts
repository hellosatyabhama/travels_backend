// @generated-by db-gen — do not edit by hand
export const PayoutAccountAccountType = {
  BANK: 'bank',
  UPI: 'upi',
} as const;
export type PayoutAccountAccountType = (typeof PayoutAccountAccountType)[keyof typeof PayoutAccountAccountType];

export const PayoutAccountStatus = {
  PENDING_VERIFICATION: 'pending_verification',
  VERIFIED: 'verified',
  DISABLED: 'disabled',
} as const;
export type PayoutAccountStatus = (typeof PayoutAccountStatus)[keyof typeof PayoutAccountStatus];

export const PayoutStatus = {
  DRAFT: 'draft',
  UNDER_REVIEW: 'under_review',
  APPROVED: 'approved',
  SUBMITTED: 'submitted',
  PROCESSING: 'processing',
  PROCESSING_UNKNOWN: 'processing_unknown',
  RECONCILIATION_REQUIRED: 'reconciliation_required',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  REJECTED: 'rejected',
} as const;
export type PayoutStatus = (typeof PayoutStatus)[keyof typeof PayoutStatus];

export const PayoutItemStatus = {
  INCLUDED: 'included',
  RELEASED: 'released',
} as const;
export type PayoutItemStatus = (typeof PayoutItemStatus)[keyof typeof PayoutItemStatus];

export const PayoutTransactionDirection = {
  OUTBOUND: 'outbound',
} as const;
export type PayoutTransactionDirection = (typeof PayoutTransactionDirection)[keyof typeof PayoutTransactionDirection];

export const PayoutTransactionStatus = {
  PENDING: 'pending',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  REVERSED: 'reversed',
} as const;
export type PayoutTransactionStatus = (typeof PayoutTransactionStatus)[keyof typeof PayoutTransactionStatus];

export const SettlementStatus = {
  DRAFT: 'draft',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
  PAID: 'paid',
} as const;
export type SettlementStatus = (typeof SettlementStatus)[keyof typeof SettlementStatus];

export const SettlementItemStatus = {
  ACTIVE: 'active',
  RELEASED: 'released',
} as const;
export type SettlementItemStatus = (typeof SettlementItemStatus)[keyof typeof SettlementItemStatus];
