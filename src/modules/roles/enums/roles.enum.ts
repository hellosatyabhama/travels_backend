// @generated-by db-gen — do not edit by hand
export const RoleScope = {
  PLATFORM: 'platform',
  PARTNER: 'partner',
} as const;
export type RoleScope = (typeof RoleScope)[keyof typeof RoleScope];

export const RoleAccountType = {
  CUSTOMER: 'customer',
  DRIVER: 'driver',
  STAFF: 'staff',
  FLEET_PARTNER: 'fleet_partner',
} as const;
export type RoleAccountType = (typeof RoleAccountType)[keyof typeof RoleAccountType];
