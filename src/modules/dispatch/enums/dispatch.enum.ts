// @generated-by db-gen — do not edit by hand
export const DispatchRequestStatus = {
  OPEN: 'open',
  ASSIGNED: 'assigned',
  CANCELLED: 'cancelled',
  ESCALATED: 'escalated',
} as const;
export type DispatchRequestStatus = (typeof DispatchRequestStatus)[keyof typeof DispatchRequestStatus];

export const DispatchAttemptOutcome = {
  OFFERED: 'offered',
  ACCEPTED: 'accepted',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
  WITHDRAWN: 'withdrawn',
  FAILED: 'failed',
} as const;
export type DispatchAttemptOutcome = (typeof DispatchAttemptOutcome)[keyof typeof DispatchAttemptOutcome];
