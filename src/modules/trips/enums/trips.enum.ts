// @generated-by db-gen — do not edit by hand
export const TripTripStatus = {
  SCHEDULED: 'scheduled',
  DRIVER_ASSIGNED: 'driver_assigned',
  DRIVER_ACCEPTED: 'driver_accepted',
  DRIVER_EN_ROUTE: 'driver_en_route',
  DRIVER_ARRIVED: 'driver_arrived',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  INTERRUPTED: 'interrupted',
  NO_SHOW: 'no_show',
} as const;
export type TripTripStatus = (typeof TripTripStatus)[keyof typeof TripTripStatus];

export const TripStopStopType = {
  PICKUP: 'pickup',
  STOP: 'stop',
  DROP: 'drop',
  RETURN_PICKUP: 'return_pickup',
} as const;
export type TripStopStopType = (typeof TripStopStopType)[keyof typeof TripStopStopType];

export const TripEventEventType = {
  ASSIGNED: 'assigned',
  ACCEPTED: 'accepted',
  EN_ROUTE: 'en_route',
  ARRIVED: 'arrived',
  STARTED: 'started',
  STOP_ARRIVED: 'stop_arrived',
  STOP_DEPARTED: 'stop_departed',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  INTERRUPTED: 'interrupted',
  NO_SHOW: 'no_show',
  PIN_FAILED: 'pin_failed',
  WAITING_STARTED: 'waiting_started',
  WAITING_ENDED: 'waiting_ended',
} as const;
export type TripEventEventType = (typeof TripEventEventType)[keyof typeof TripEventEventType];

export const TripEventOutcome = {
  APPLIED: 'applied',
  DUPLICATE: 'duplicate',
  REJECTED: 'rejected',
  PARKED: 'parked',
} as const;
export type TripEventOutcome = (typeof TripEventOutcome)[keyof typeof TripEventOutcome];

export const TripStatusHistoryActorType = {
  CUSTOMER: 'customer',
  DRIVER: 'driver',
  STAFF: 'staff',
  SYSTEM: 'system',
  PROVIDER: 'provider',
} as const;
export type TripStatusHistoryActorType = (typeof TripStatusHistoryActorType)[keyof typeof TripStatusHistoryActorType];

export const TripExpenseExpenseType = {
  TOLL: 'toll',
  PARKING: 'parking',
  PERMIT: 'permit',
  WAITING: 'waiting',
  EXTRA_KM: 'extra_km',
  EXTRA_HOUR: 'extra_hour',
  NIGHT: 'night',
  OTHER: 'other',
} as const;
export type TripExpenseExpenseType = (typeof TripExpenseExpenseType)[keyof typeof TripExpenseExpenseType];

export const TripExpenseStatus = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
} as const;
export type TripExpenseStatus = (typeof TripExpenseStatus)[keyof typeof TripExpenseStatus];
