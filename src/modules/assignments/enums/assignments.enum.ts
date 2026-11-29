// @generated-by db-gen — do not edit by hand
export const BookingAssignmentStatus = {
  OFFERED: 'offered',
  ACCEPTED: 'accepted',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
  WITHDRAWN: 'withdrawn',
  COMPLETED: 'completed',
  REPLACED: 'replaced',
} as const;
export type BookingAssignmentStatus = (typeof BookingAssignmentStatus)[keyof typeof BookingAssignmentStatus];

export const AssignmentStatusHistoryActorType = {
  CUSTOMER: 'customer',
  DRIVER: 'driver',
  STAFF: 'staff',
  SYSTEM: 'system',
  PROVIDER: 'provider',
} as const;
export type AssignmentStatusHistoryActorType = (typeof AssignmentStatusHistoryActorType)[keyof typeof AssignmentStatusHistoryActorType];
