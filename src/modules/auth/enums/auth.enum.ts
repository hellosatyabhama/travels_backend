// @generated-by db-gen — do not edit by hand
export const UserMfaStatus = {
  PENDING: 'pending',
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;
export type UserMfaStatus = (typeof UserMfaStatus)[keyof typeof UserMfaStatus];

export const AuthenticationEventEventType = {
  LOGIN_SUCCEEDED: 'login_succeeded',
  LOGIN_FAILED: 'login_failed',
  LOGOUT: 'logout',
  TOKEN_REFRESHED: 'token_refreshed',
  REFRESH_REUSE_DETECTED: 'refresh_reuse_detected',
  PASSWORD_CHANGED: 'password_changed',
  PASSWORD_RESET_REQUESTED: 'password_reset_requested',
  PASSWORD_RESET_COMPLETED: 'password_reset_completed',
  EMAIL_VERIFIED: 'email_verified',
  MFA_ENROLLED: 'mfa_enrolled',
  MFA_VERIFIED: 'mfa_verified',
  MFA_FAILED: 'mfa_failed',
  MFA_RESET: 'mfa_reset',
  RECOVERY_CODE_USED: 'recovery_code_used',
  SESSION_REVOKED: 'session_revoked',
  ACCOUNT_LOCKED: 'account_locked',
  ACCOUNT_LINKED: 'account_linked',
  ACCOUNT_UNLINKED: 'account_unlinked',
  CONTACT_CLAIM_RELEASED: 'contact_claim_released',
  CONTACT_VERIFIED: 'contact_verified',
  STEP_UP_SUCCEEDED: 'step_up_succeeded',
  STEP_UP_FAILED: 'step_up_failed',
  REGISTRATION_COMPLETED: 'registration_completed',
  GOOGLE_AUTHENTICATED: 'google_authenticated',
  EMAIL_VERIFICATION_REQUESTED: 'email_verification_requested',
  PASSWORD_SET: 'password_set',
  RECOVERY_CODES_REGENERATED: 'recovery_codes_regenerated',
  ACCOUNT_PROVISIONED: 'account_provisioned',
  AUTHORIZATION_DENIED: 'authorization_denied',
  ROLE_CHANGED: 'role_changed',
  EMAIL_CHANGE_REQUESTED: 'email_change_requested',
  EMAIL_CHANGED: 'email_changed',
} as const;
export type AuthenticationEventEventType = (typeof AuthenticationEventEventType)[keyof typeof AuthenticationEventEventType];

export const AuthenticationEventAuthMethod = {
  GOOGLE: 'google',
  EMAIL_PASSWORD: 'email_password',
  MOBILE_PASSWORD: 'mobile_password',
  TOTP: 'totp',
  RECOVERY_CODE: 'recovery_code',
} as const;
export type AuthenticationEventAuthMethod = (typeof AuthenticationEventAuthMethod)[keyof typeof AuthenticationEventAuthMethod];
