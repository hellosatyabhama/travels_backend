// @generated-by db-gen — do not edit by hand
export const UserAccountType = {
  CUSTOMER: 'customer',
  DRIVER: 'driver',
  STAFF: 'staff',
  FLEET_PARTNER: 'fleet_partner',
} as const;
export type UserAccountType = (typeof UserAccountType)[keyof typeof UserAccountType];

export const UserStatus = {
  PENDING: 'pending',
  ACTIVE: 'active',
  SUSPENDED: 'suspended',
  DISABLED: 'disabled',
  CONTACT_REQUIRED: 'contact_required',
  DELETED: 'deleted',
} as const;
export type UserStatus = (typeof UserStatus)[keyof typeof UserStatus];

export const UserMobileVerificationMethod = {
  SMS_OTP: 'sms_otp',
  ADMIN_VERIFIED: 'admin_verified',
} as const;
export type UserMobileVerificationMethod = (typeof UserMobileVerificationMethod)[keyof typeof UserMobileVerificationMethod];

export const UserProvisioningSource = {
  SELF_REGISTRATION: 'self_registration',
  GOOGLE: 'google',
  ADMIN_PROVISIONED: 'admin_provisioned',
  SYSTEM_BOOTSTRAP: 'system_bootstrap',
} as const;
export type UserProvisioningSource = (typeof UserProvisioningSource)[keyof typeof UserProvisioningSource];

export const AuthIdentityProvider = {
  GOOGLE: 'google',
  EMAIL_PASSWORD: 'email_password',
  MOBILE_PASSWORD: 'mobile_password',
} as const;
export type AuthIdentityProvider = (typeof AuthIdentityProvider)[keyof typeof AuthIdentityProvider];

export const AuthIdentityStatus = {
  PENDING: 'pending',
  ACTIVE: 'active',
  REVOKED: 'revoked',
} as const;
export type AuthIdentityStatus = (typeof AuthIdentityStatus)[keyof typeof AuthIdentityStatus];
