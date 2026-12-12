// @generated-by db-gen — do not edit by hand
export const UserSessionPlatform = {
  ANDROID: 'android',
  IOS: 'ios',
  WEB: 'web',
  OTHER: 'other',
} as const;
export type UserSessionPlatform = (typeof UserSessionPlatform)[keyof typeof UserSessionPlatform];

export const UserSessionAuthMethod = {
  GOOGLE: 'google',
  EMAIL_PASSWORD: 'email_password',
  MOBILE_PASSWORD: 'mobile_password',
} as const;
export type UserSessionAuthMethod = (typeof UserSessionAuthMethod)[keyof typeof UserSessionAuthMethod];

export const UserSessionRevokedReason = {
  LOGOUT: 'logout',
  LOGOUT_ALL: 'logout_all',
  PASSWORD_CHANGED: 'password_changed',
  REUSE_DETECTED: 'reuse_detected',
  ADMIN_REVOKED: 'admin_revoked',
  EXPIRED: 'expired',
  MFA_RESET: 'mfa_reset',
  EMAIL_CHANGED: 'email_changed',
} as const;
export type UserSessionRevokedReason = (typeof UserSessionRevokedReason)[keyof typeof UserSessionRevokedReason];
