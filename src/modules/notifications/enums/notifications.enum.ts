// @generated-by db-gen — do not edit by hand
export const NotificationTemplateChannel = {
  IN_APP: 'in_app',
  EMAIL: 'email',
  PUSH: 'push',
  SMS: 'sms',
  WHATSAPP: 'whatsapp',
} as const;
export type NotificationTemplateChannel = (typeof NotificationTemplateChannel)[keyof typeof NotificationTemplateChannel];

export const NotificationTemplateStatus = {
  ACTIVE: 'active',
  INACTIVE: 'inactive',
} as const;
export type NotificationTemplateStatus = (typeof NotificationTemplateStatus)[keyof typeof NotificationTemplateStatus];

export const NotificationTemplateVersionStatus = {
  DRAFT: 'draft',
  PUBLISHED: 'published',
  RETIRED: 'retired',
} as const;
export type NotificationTemplateVersionStatus = (typeof NotificationTemplateVersionStatus)[keyof typeof NotificationTemplateVersionStatus];

export const NotificationChannel = {
  IN_APP: 'in_app',
  EMAIL: 'email',
  PUSH: 'push',
  SMS: 'sms',
  WHATSAPP: 'whatsapp',
} as const;
export type NotificationChannel = (typeof NotificationChannel)[keyof typeof NotificationChannel];

export const NotificationStatus = {
  PENDING: 'pending',
  SCHEDULED: 'scheduled',
  QUEUED: 'queued',
  PROCESSING: 'processing',
  SENT: 'sent',
  DELIVERED: 'delivered',
  RETRY_SCHEDULED: 'retry_scheduled',
  FAILED: 'failed',
  DELIVERY_UNKNOWN: 'delivery_unknown',
  SUPPRESSED: 'suppressed',
  CANCELLED: 'cancelled',
} as const;
export type NotificationStatus = (typeof NotificationStatus)[keyof typeof NotificationStatus];

export const NotificationClassification = {
  TRANSACTIONAL: 'transactional',
  OPERATIONAL: 'operational',
  SECURITY: 'security',
  SAFETY: 'safety',
  MARKETING: 'marketing',
} as const;
export type NotificationClassification = (typeof NotificationClassification)[keyof typeof NotificationClassification];

export const NotificationDeliveryAttemptStatus = {
  QUEUED: 'queued',
  ACCEPTED: 'accepted',
  SENT: 'sent',
  DELIVERED: 'delivered',
  FAILED: 'failed',
  BOUNCED: 'bounced',
  UNKNOWN: 'unknown',
} as const;
export type NotificationDeliveryAttemptStatus = (typeof NotificationDeliveryAttemptStatus)[keyof typeof NotificationDeliveryAttemptStatus];

export const NotificationPreferenceChannel = {
  IN_APP: 'in_app',
  EMAIL: 'email',
  PUSH: 'push',
  SMS: 'sms',
  WHATSAPP: 'whatsapp',
} as const;
export type NotificationPreferenceChannel = (typeof NotificationPreferenceChannel)[keyof typeof NotificationPreferenceChannel];

export const DeviceTokenPlatform = {
  ANDROID: 'android',
  IOS: 'ios',
  WEB: 'web',
} as const;
export type DeviceTokenPlatform = (typeof DeviceTokenPlatform)[keyof typeof DeviceTokenPlatform];

export const DeviceTokenProvider = {
  FCM: 'fcm',
  APNS: 'apns',
  WEBPUSH: 'webpush',
} as const;
export type DeviceTokenProvider = (typeof DeviceTokenProvider)[keyof typeof DeviceTokenProvider];

export const NotificationEventLedgerOutcome = {
  PROCESSED: 'processed',
  SKIPPED: 'skipped',
  RETRY: 'retry',
  FAILED: 'failed',
} as const;
export type NotificationEventLedgerOutcome = (typeof NotificationEventLedgerOutcome)[keyof typeof NotificationEventLedgerOutcome];

export const NotificationEventEventType = {
  CREATED: 'created',
  QUEUED: 'queued',
  SENT: 'sent',
  DELIVERED: 'delivered',
  OPENED: 'opened',
  CLICKED: 'clicked',
  FAILED: 'failed',
  READ: 'read',
  BOUNCED: 'bounced',
} as const;
export type NotificationEventEventType = (typeof NotificationEventEventType)[keyof typeof NotificationEventEventType];
