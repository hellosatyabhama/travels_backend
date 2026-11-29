// @generated-by db-gen — do not edit by hand
export const BookingCancellationReasonCode = {
  CUSTOMER_REQUEST: 'customer_request',
  OPS_UNABLE_TO_FULFIL: 'ops_unable_to_fulfil',
  DRIVER_UNAVAILABLE: 'driver_unavailable',
  PAYMENT_FAILED: 'payment_failed',
  NO_SHOW: 'no_show',
  DUPLICATE: 'duplicate',
  OTHER: 'other',
} as const;
export type BookingCancellationReasonCode = (typeof BookingCancellationReasonCode)[keyof typeof BookingCancellationReasonCode];

export const BookingCancellationCancelledByType = {
  CUSTOMER: 'customer',
  STAFF: 'staff',
  SYSTEM: 'system',
} as const;
export type BookingCancellationCancelledByType = (typeof BookingCancellationCancelledByType)[keyof typeof BookingCancellationCancelledByType];

export const BookingCancellationRefundEligibility = {
  FULL: 'full',
  PARTIAL: 'partial',
  NONE: 'none',
} as const;
export type BookingCancellationRefundEligibility = (typeof BookingCancellationRefundEligibility)[keyof typeof BookingCancellationRefundEligibility];

export const BookingCancellationStatus = {
  REQUESTED: 'requested',
  APPROVED: 'approved',
  COMPLETED: 'completed',
  REJECTED: 'rejected',
} as const;
export type BookingCancellationStatus = (typeof BookingCancellationStatus)[keyof typeof BookingCancellationStatus];

export const CancellationChargeChargeType = {
  POLICY_FEE: 'policy_fee',
  PLATFORM_FEE_RETAINED: 'platform_fee_retained',
  DRIVER_COMPENSATION: 'driver_compensation',
  TAX: 'tax',
} as const;
export type CancellationChargeChargeType = (typeof CancellationChargeChargeType)[keyof typeof CancellationChargeChargeType];
