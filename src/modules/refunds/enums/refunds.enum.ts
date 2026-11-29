// @generated-by db-gen — do not edit by hand
export const RefundStatus = {
  REQUESTED: 'requested',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  PROCESSING: 'processing',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
} as const;
export type RefundStatus = (typeof RefundStatus)[keyof typeof RefundStatus];

export const RefundTransactionDirection = {
  OUTBOUND: 'outbound',
} as const;
export type RefundTransactionDirection = (typeof RefundTransactionDirection)[keyof typeof RefundTransactionDirection];

export const RefundTransactionStatus = {
  PENDING: 'pending',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
} as const;
export type RefundTransactionStatus = (typeof RefundTransactionStatus)[keyof typeof RefundTransactionStatus];

export const RefundStatusHistoryActorType = {
  CUSTOMER: 'customer',
  DRIVER: 'driver',
  STAFF: 'staff',
  SYSTEM: 'system',
  PROVIDER: 'provider',
} as const;
export type RefundStatusHistoryActorType = (typeof RefundStatusHistoryActorType)[keyof typeof RefundStatusHistoryActorType];
