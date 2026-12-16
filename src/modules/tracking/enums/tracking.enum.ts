// @generated-by db-gen — do not edit by hand
export const TrackingSessionStatus = {
  ACTIVE: 'active',
  PAUSED: 'paused',
  ENDED: 'ended',
} as const;
export type TrackingSessionStatus = (typeof TrackingSessionStatus)[keyof typeof TrackingSessionStatus];

export const TrackingSessionEndedReason = {
  PRIVACY_STOP: 'privacy_stop',
  CONSENT_WITHDRAWN: 'consent_withdrawn',
  TRIP_COMPLETED: 'trip_completed',
  TRIP_CANCELLED: 'trip_cancelled',
  TRIP_INTERRUPTED: 'trip_interrupted',
  TRIP_NO_SHOW: 'trip_no_show',
  ASSIGNMENT_WITHDRAWN: 'assignment_withdrawn',
  ASSIGNMENT_REPLACED: 'assignment_replaced',
  BOOKING_CANCELLED: 'booking_cancelled',
  BOOKING_RESCHEDULED: 'booking_rescheduled',
  SESSION_REVOKED: 'session_revoked',
  OPERATOR_CLOSED: 'operator_closed',
} as const;
export type TrackingSessionEndedReason = (typeof TrackingSessionEndedReason)[keyof typeof TrackingSessionEndedReason];

export const DriverLocationSource = {
  GPS: 'gps',
  FUSED: 'fused',
  NETWORK: 'network',
  UNKNOWN: 'unknown',
} as const;
export type DriverLocationSource = (typeof DriverLocationSource)[keyof typeof DriverLocationSource];
