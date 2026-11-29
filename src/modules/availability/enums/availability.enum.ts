// @generated-by db-gen — do not edit by hand
export const AvailabilityBlockKind = {
  HOLD: 'hold',
  BOOKED: 'booked',
  BUFFER: 'buffer',
  MAINTENANCE: 'maintenance',
  OPERATOR_BLOCK: 'operator_block',
  LEAVE: 'leave',
  TEMPORARY_UNAVAILABILITY: 'temporary_unavailability',
} as const;
export type AvailabilityBlockKind = (typeof AvailabilityBlockKind)[keyof typeof AvailabilityBlockKind];

export const AvailabilityBlockStatus = {
  ACTIVE: 'active',
  RELEASED: 'released',
  EXPIRED: 'expired',
} as const;
export type AvailabilityBlockStatus = (typeof AvailabilityBlockStatus)[keyof typeof AvailabilityBlockStatus];
