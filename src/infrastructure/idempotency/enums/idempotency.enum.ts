// @generated-by db-gen — do not edit by hand
export const IdempotencyRecordStatus = {
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  FAILED: 'failed',
} as const;
export type IdempotencyRecordStatus = (typeof IdempotencyRecordStatus)[keyof typeof IdempotencyRecordStatus];
