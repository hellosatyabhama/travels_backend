// @generated-by db-gen — do not edit by hand
export const SupportCategoryDefaultPriority = {
  LOW: 'low',
  NORMAL: 'normal',
  HIGH: 'high',
  URGENT: 'urgent',
} as const;
export type SupportCategoryDefaultPriority = (typeof SupportCategoryDefaultPriority)[keyof typeof SupportCategoryDefaultPriority];

export const SupportCategoryStatus = {
  ACTIVE: 'active',
  INACTIVE: 'inactive',
} as const;
export type SupportCategoryStatus = (typeof SupportCategoryStatus)[keyof typeof SupportCategoryStatus];

export const SupportTicketRequesterType = {
  CUSTOMER: 'customer',
  DRIVER: 'driver',
  FLEET_PARTNER: 'fleet_partner',
} as const;
export type SupportTicketRequesterType = (typeof SupportTicketRequesterType)[keyof typeof SupportTicketRequesterType];

export const SupportTicketPriority = {
  LOW: 'low',
  NORMAL: 'normal',
  HIGH: 'high',
  URGENT: 'urgent',
} as const;
export type SupportTicketPriority = (typeof SupportTicketPriority)[keyof typeof SupportTicketPriority];

export const SupportTicketStatus = {
  OPEN: 'open',
  IN_PROGRESS: 'in_progress',
  PENDING_CUSTOMER: 'pending_customer',
  ESCALATED: 'escalated',
  RESOLVED: 'resolved',
  CLOSED: 'closed',
} as const;
export type SupportTicketStatus = (typeof SupportTicketStatus)[keyof typeof SupportTicketStatus];
