// @generated-by db-gen — do not edit by hand
export const BookingChangeRequestRequestedByType = {
  CUSTOMER: 'customer',
  STAFF: 'staff',
} as const;
export type BookingChangeRequestRequestedByType = (typeof BookingChangeRequestRequestedByType)[keyof typeof BookingChangeRequestRequestedByType];

export const BookingChangeRequestChangeType = {
  RESCHEDULE: 'reschedule',
  PICKUP_CHANGE: 'pickup_change',
  DROP_CHANGE: 'drop_change',
  CATEGORY_CHANGE: 'category_change',
  ADD_STOP: 'add_stop',
  MULTIPLE: 'multiple',
} as const;
export type BookingChangeRequestChangeType = (typeof BookingChangeRequestChangeType)[keyof typeof BookingChangeRequestChangeType];

export const BookingChangeRequestStatus = {
  QUOTED: 'quoted',
  PENDING_PAYMENT: 'pending_payment',
  PENDING_APPROVAL: 'pending_approval',
  APPROVED: 'approved',
  APPLIED: 'applied',
  REJECTED: 'rejected',
  FAILED: 'failed',
  EXPIRED: 'expired',
  CANCELLED: 'cancelled',
} as const;
export type BookingChangeRequestStatus = (typeof BookingChangeRequestStatus)[keyof typeof BookingChangeRequestStatus];

export const BookingChangeItemItemType = {
  PICKUP_AT: 'pickup_at',
  PICKUP_LOCATION: 'pickup_location',
  DROP_LOCATION: 'drop_location',
  VEHICLE_CATEGORY: 'vehicle_category',
  STOP_ADDED: 'stop_added',
  STOP_REMOVED: 'stop_removed',
  PASSENGER_COUNT: 'passenger_count',
  OTHER: 'other',
} as const;
export type BookingChangeItemItemType = (typeof BookingChangeItemItemType)[keyof typeof BookingChangeItemItemType];

export const BookingChangeHistoryActorType = {
  CUSTOMER: 'customer',
  STAFF: 'staff',
  SYSTEM: 'system',
} as const;
export type BookingChangeHistoryActorType = (typeof BookingChangeHistoryActorType)[keyof typeof BookingChangeHistoryActorType];

export const BookingAdjustmentAdjustmentType = {
  FARE_DIFFERENCE: 'fare_difference',
  DISCOUNT: 'discount',
  GOODWILL: 'goodwill',
  PENALTY: 'penalty',
  CORRECTION: 'correction',
} as const;
export type BookingAdjustmentAdjustmentType = (typeof BookingAdjustmentAdjustmentType)[keyof typeof BookingAdjustmentAdjustmentType];
