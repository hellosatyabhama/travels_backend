export const CHANNELS = ['in_app', 'push', 'email', 'sms', 'whatsapp'] as const;
export type Channel = (typeof CHANNELS)[number];
export type ExternalChannel = Exclude<Channel, 'in_app'>;
export const EXTERNAL_CHANNELS: ExternalChannel[] = ['push', 'email', 'sms', 'whatsapp'];
export type Classification = 'transactional' | 'operational' | 'security' | 'safety' | 'marketing';
export const CLASSIFICATIONS: Classification[] = ['transactional', 'operational', 'security', 'safety', 'marketing'];

export type NotificationStatus =
  | 'pending' | 'scheduled' | 'queued' | 'processing' | 'sent' | 'delivered' | 'retry_scheduled' | 'failed' | 'delivery_unknown' | 'suppressed' | 'cancelled';

/** Navigation targets a client may open. A closed list: a notification can never carry an arbitrary URL. */
export const ACTION_SCREENS = ['booking', 'trip', 'ticket', 'assignment', 'refund', 'payment', 'document', 'account', 'safety'] as const;
export type ActionScreen = (typeof ACTION_SCREENS)[number];
export interface NotificationAction { screen: ActionScreen; id: string | null }
