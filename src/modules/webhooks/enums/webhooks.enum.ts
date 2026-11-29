// @generated-by db-gen — do not edit by hand
export const WebhookEventProcessingStatus = {
  RECEIVED: 'received',
  PROCESSING: 'processing',
  PROCESSED: 'processed',
  IGNORED: 'ignored',
  FAILED: 'failed',
  PARKED: 'parked',
} as const;
export type WebhookEventProcessingStatus = (typeof WebhookEventProcessingStatus)[keyof typeof WebhookEventProcessingStatus];
