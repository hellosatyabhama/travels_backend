// @generated-by db-gen — do not edit by hand
export const TrackingSessionStatus = {
  ACTIVE: 'active',
  PAUSED: 'paused',
  ENDED: 'ended',
} as const;
export type TrackingSessionStatus = (typeof TrackingSessionStatus)[keyof typeof TrackingSessionStatus];
