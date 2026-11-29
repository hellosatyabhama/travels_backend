// @generated-by db-gen — do not edit by hand
export const BookingGuaranteeType = {
  CATEGORY: 'category',
  VEHICLE: 'vehicle',
} as const;
export type BookingGuaranteeType = (typeof BookingGuaranteeType)[keyof typeof BookingGuaranteeType];

export const BookingBookingSource = {
  CUSTOMER_APP: 'customer_app',
  CUSTOMER_WEB: 'customer_web',
  ADMIN: 'admin',
  ENQUIRY_CONVERSION: 'enquiry_conversion',
} as const;
export type BookingBookingSource = (typeof BookingBookingSource)[keyof typeof BookingBookingSource];

export const BookingBookingStatus = {
  DRAFT: 'draft',
  PENDING_PAYMENT: 'pending_payment',
  AWAITING_CONFIRMATION: 'awaiting_confirmation',
  CONFIRMED: 'confirmed',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
  NO_SHOW: 'no_show',
} as const;
export type BookingBookingStatus = (typeof BookingBookingStatus)[keyof typeof BookingBookingStatus];

export const BookingPaymentStatus = {
  UNPAID: 'unpaid',
  PARTIALLY_PAID: 'partially_paid',
  PAID: 'paid',
  REFUND_PENDING: 'refund_pending',
  PARTIALLY_REFUNDED: 'partially_refunded',
  REFUNDED: 'refunded',
} as const;
export type BookingPaymentStatus = (typeof BookingPaymentStatus)[keyof typeof BookingPaymentStatus];

export const BookingPassengerAgeGroup = {
  ADULT: 'adult',
  CHILD: 'child',
  INFANT: 'infant',
} as const;
export type BookingPassengerAgeGroup = (typeof BookingPassengerAgeGroup)[keyof typeof BookingPassengerAgeGroup];

export const BookingContactContactRole = {
  LEAD_PASSENGER: 'lead_passenger',
  PICKUP_CONTACT: 'pickup_contact',
  DROP_CONTACT: 'drop_contact',
  BILLING: 'billing',
} as const;
export type BookingContactContactRole = (typeof BookingContactContactRole)[keyof typeof BookingContactContactRole];

export const BookingStopStopType = {
  PICKUP: 'pickup',
  STOP: 'stop',
  DROP: 'drop',
  RETURN_PICKUP: 'return_pickup',
} as const;
export type BookingStopStopType = (typeof BookingStopStopType)[keyof typeof BookingStopStopType];

export const BookingFareComponentLineKind = {
  CHARGE: 'charge',
  DISCOUNT: 'discount',
  TAX: 'tax',
} as const;
export type BookingFareComponentLineKind = (typeof BookingFareComponentLineKind)[keyof typeof BookingFareComponentLineKind];

export const BookingFareComponentChargeStatus = {
  INCLUDED: 'included',
  ESTIMATED: 'estimated',
  PAYABLE_AT_ACTUAL: 'payable_at_actual',
} as const;
export type BookingFareComponentChargeStatus = (typeof BookingFareComponentChargeStatus)[keyof typeof BookingFareComponentChargeStatus];

export const BookingStatusHistoryActorType = {
  CUSTOMER: 'customer',
  DRIVER: 'driver',
  STAFF: 'staff',
  SYSTEM: 'system',
} as const;
export type BookingStatusHistoryActorType = (typeof BookingStatusHistoryActorType)[keyof typeof BookingStatusHistoryActorType];

export const BookingPolicySnapshotPolicyType = {
  CANCELLATION: 'cancellation',
  RESCHEDULING: 'rescheduling',
  NO_SHOW: 'no_show',
} as const;
export type BookingPolicySnapshotPolicyType = (typeof BookingPolicySnapshotPolicyType)[keyof typeof BookingPolicySnapshotPolicyType];

export const BookingRequirementRequirementType = {
  CHILD_SEAT: 'child_seat',
  WHEELCHAIR: 'wheelchair',
  EXTRA_LUGGAGE: 'extra_luggage',
  PET: 'pet',
  LANGUAGE: 'language',
  OTHER: 'other',
} as const;
export type BookingRequirementRequirementType = (typeof BookingRequirementRequirementType)[keyof typeof BookingRequirementRequirementType];

export const BookingNoteVisibility = {
  INTERNAL: 'internal',
  CUSTOMER_VISIBLE: 'customer_visible',
} as const;
export type BookingNoteVisibility = (typeof BookingNoteVisibility)[keyof typeof BookingNoteVisibility];
