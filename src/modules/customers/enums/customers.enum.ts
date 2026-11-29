// @generated-by db-gen — do not edit by hand
export const CustomerProfileProfileStatus = {
  ACTIVE: 'active',
  RESTRICTED: 'restricted',
  CLOSED: 'closed',
} as const;
export type CustomerProfileProfileStatus = (typeof CustomerProfileProfileStatus)[keyof typeof CustomerProfileProfileStatus];

export const CustomerPreferenceDefaultTripType = {
  ONE_WAY: 'one_way',
  ROUND_TRIP: 'round_trip',
  HOURLY_RENTAL: 'hourly_rental',
  MULTI_DAY: 'multi_day',
  AIRPORT_TRANSFER: 'airport_transfer',
} as const;
export type CustomerPreferenceDefaultTripType = (typeof CustomerPreferenceDefaultTripType)[keyof typeof CustomerPreferenceDefaultTripType];

export const AccountDeletionRequestStatus = {
  REQUESTED: 'requested',
  SCHEDULED: 'scheduled',
  COMPLETED: 'completed',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
} as const;
export type AccountDeletionRequestStatus = (typeof AccountDeletionRequestStatus)[keyof typeof AccountDeletionRequestStatus];
