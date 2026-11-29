// @generated-by db-gen — do not edit by hand
export const PaymentOrderPurpose = {
  ADVANCE: 'advance',
  FULL: 'full',
  BALANCE: 'balance',
  CHANGE: 'change',
  CANCELLATION_CHARGE: 'cancellation_charge',
} as const;
export type PaymentOrderPurpose = (typeof PaymentOrderPurpose)[keyof typeof PaymentOrderPurpose];

export const PaymentOrderStatus = {
  CREATED: 'created',
  PENDING: 'pending',
  PARTIALLY_PAID: 'partially_paid',
  PAID: 'paid',
  FAILED: 'failed',
  EXPIRED: 'expired',
  CANCELLED: 'cancelled',
} as const;
export type PaymentOrderStatus = (typeof PaymentOrderStatus)[keyof typeof PaymentOrderStatus];

export const PaymentAttemptMethod = {
  UPI: 'upi',
  CARD: 'card',
  NETBANKING: 'netbanking',
  WALLET: 'wallet',
  CASH: 'cash',
  BANK_TRANSFER: 'bank_transfer',
  OTHER: 'other',
} as const;
export type PaymentAttemptMethod = (typeof PaymentAttemptMethod)[keyof typeof PaymentAttemptMethod];

export const PaymentAttemptStatus = {
  INITIATED: 'initiated',
  PENDING: 'pending',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  EXPIRED: 'expired',
  CANCELLED: 'cancelled',
} as const;
export type PaymentAttemptStatus = (typeof PaymentAttemptStatus)[keyof typeof PaymentAttemptStatus];

export const PaymentTransactionDirection = {
  INBOUND: 'inbound',
  OUTBOUND: 'outbound',
} as const;
export type PaymentTransactionDirection = (typeof PaymentTransactionDirection)[keyof typeof PaymentTransactionDirection];

export const PaymentTransactionTransactionType = {
  AUTHORIZATION: 'authorization',
  CAPTURE: 'capture',
  VOID: 'void',
  CHARGEBACK: 'chargeback',
  SETTLEMENT: 'settlement',
} as const;
export type PaymentTransactionTransactionType = (typeof PaymentTransactionTransactionType)[keyof typeof PaymentTransactionTransactionType];

export const PaymentTransactionStatus = {
  PENDING: 'pending',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  REVERSED: 'reversed',
} as const;
export type PaymentTransactionStatus = (typeof PaymentTransactionStatus)[keyof typeof PaymentTransactionStatus];

export const PaymentAllocationAllocationType = {
  ADVANCE: 'advance',
  BALANCE: 'balance',
  FULL: 'full',
  CHANGE: 'change',
  CANCELLATION_CHARGE: 'cancellation_charge',
} as const;
export type PaymentAllocationAllocationType = (typeof PaymentAllocationAllocationType)[keyof typeof PaymentAllocationAllocationType];

export const PaymentStatusHistoryActorType = {
  CUSTOMER: 'customer',
  DRIVER: 'driver',
  STAFF: 'staff',
  SYSTEM: 'system',
  PROVIDER: 'provider',
} as const;
export type PaymentStatusHistoryActorType = (typeof PaymentStatusHistoryActorType)[keyof typeof PaymentStatusHistoryActorType];
