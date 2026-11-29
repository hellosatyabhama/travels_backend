// @generated-by db-gen — do not edit by hand
export const FleetPartnerPartnerType = {
  INDIVIDUAL: 'individual',
  BUSINESS: 'business',
} as const;
export type FleetPartnerPartnerType = (typeof FleetPartnerPartnerType)[keyof typeof FleetPartnerPartnerType];

export const FleetPartnerOperationalStatus = {
  INACTIVE: 'inactive',
  ACTIVE: 'active',
  SUSPENDED: 'suspended',
} as const;
export type FleetPartnerOperationalStatus = (typeof FleetPartnerOperationalStatus)[keyof typeof FleetPartnerOperationalStatus];

export const FleetPartnerApprovalStatus = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  SUSPENDED: 'suspended',
} as const;
export type FleetPartnerApprovalStatus = (typeof FleetPartnerApprovalStatus)[keyof typeof FleetPartnerApprovalStatus];

export const FleetPartnerUserMembershipRole = {
  OWNER: 'owner',
  MANAGER: 'manager',
  STAFF: 'staff',
} as const;
export type FleetPartnerUserMembershipRole = (typeof FleetPartnerUserMembershipRole)[keyof typeof FleetPartnerUserMembershipRole];

export const FleetPartnerAddressAddressType = {
  REGISTERED: 'registered',
  OPERATING: 'operating',
  BILLING: 'billing',
} as const;
export type FleetPartnerAddressAddressType = (typeof FleetPartnerAddressAddressType)[keyof typeof FleetPartnerAddressAddressType];
