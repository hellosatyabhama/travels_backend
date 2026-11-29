// @generated-by db-gen — do not edit by hand
export const ServiceTypeTripType = {
  ONE_WAY: 'one_way',
  ROUND_TRIP: 'round_trip',
  HOURLY_RENTAL: 'hourly_rental',
  MULTI_DAY: 'multi_day',
  AIRPORT_TRANSFER: 'airport_transfer',
} as const;
export type ServiceTypeTripType = (typeof ServiceTypeTripType)[keyof typeof ServiceTypeTripType];

export const ServiceTypeBillingBasis = {
  DISTANCE: 'distance',
  HOURLY: 'hourly',
  PACKAGE: 'package',
  MULTI_DAY: 'multi_day',
} as const;
export type ServiceTypeBillingBasis = (typeof ServiceTypeBillingBasis)[keyof typeof ServiceTypeBillingBasis];

export const ServiceTypeStatus = {
  ACTIVE: 'active',
  INACTIVE: 'inactive',
} as const;
export type ServiceTypeStatus = (typeof ServiceTypeStatus)[keyof typeof ServiceTypeStatus];
