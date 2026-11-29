// @generated-by db-gen — do not edit by hand
export const TariffPlanStatus = {
  DRAFT: 'draft',
  ACTIVE: 'active',
  ARCHIVED: 'archived',
} as const;
export type TariffPlanStatus = (typeof TariffPlanStatus)[keyof typeof TariffPlanStatus];

export const TariffVersionStatus = {
  DRAFT: 'draft',
  PUBLISHED: 'published',
  RETIRED: 'retired',
} as const;
export type TariffVersionStatus = (typeof TariffVersionStatus)[keyof typeof TariffVersionStatus];

export const TariffVersionTollHandling = {
  INCLUDED: 'included',
  ESTIMATED: 'estimated',
  PAYABLE_AT_ACTUAL: 'payable_at_actual',
} as const;
export type TariffVersionTollHandling = (typeof TariffVersionTollHandling)[keyof typeof TariffVersionTollHandling];

export const TariffVersionParkingHandling = {
  INCLUDED: 'included',
  ESTIMATED: 'estimated',
  PAYABLE_AT_ACTUAL: 'payable_at_actual',
} as const;
export type TariffVersionParkingHandling = (typeof TariffVersionParkingHandling)[keyof typeof TariffVersionParkingHandling];

export const TariffVersionDistanceBasis = {
  PICKUP_TO_DROP: 'pickup_to_drop',
  GARAGE_TO_GARAGE: 'garage_to_garage',
} as const;
export type TariffVersionDistanceBasis = (typeof TariffVersionDistanceBasis)[keyof typeof TariffVersionDistanceBasis];

export const TariffRuleRuleType = {
  PEAK_PERIOD: 'peak_period',
  TIME_OF_DAY: 'time_of_day',
  DATE_RANGE: 'date_range',
  WEEKEND: 'weekend',
  DISTANCE_SLAB: 'distance_slab',
  DURATION_SLAB: 'duration_slab',
  MINIMUM_FARE: 'minimum_fare',
  OTHER: 'other',
} as const;
export type TariffRuleRuleType = (typeof TariffRuleRuleType)[keyof typeof TariffRuleRuleType];

export const TariffRuleAdjustmentType = {
  FLAT: 'flat',
  PERCENT: 'percent',
} as const;
export type TariffRuleAdjustmentType = (typeof TariffRuleAdjustmentType)[keyof typeof TariffRuleAdjustmentType];
