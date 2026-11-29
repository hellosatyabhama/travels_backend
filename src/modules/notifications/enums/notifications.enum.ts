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
  SENT: 'sent',
  DELIVERED: 'delivered',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
} as const;
export type NotificationStatus = (typeof NotificationStatus)[keyof typeof NotificationStatus];

export const NotificationDeliveryAttemptStatus = {
  QUEUED: 'queued',
  SENT: 'sent',
  DELIVERED: 'delivered',
  FAILED: 'failed',
  BOUNCED: 'bounced',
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
