import type { UserAccountType, UserStatus } from '../users/enums/users.enum';

export interface ClientContext {
  ip: string | null;
  userAgent: string | null;
  requestId: string;
}

export type TokenPurpose = 'access' | 'mfa_challenge' | 'mfa_enrollment';
export type AuthenticationMethodRef = 'pwd' | 'google' | 'totp' | 'recovery_code';

/** What the guards attach to the request after a token has been verified and the session looked up. */
export interface AuthPrincipal {
  userId: string;
  sessionId: string | null;
  tokenId: string;
  purpose: TokenPurpose;
  accountType: UserAccountType;
  status: UserStatus;
  amr: AuthenticationMethodRef[];
  /** true when a second factor was verified for this session */
  mfa: boolean;
  session: {
    createdAt: Date;
    expiresAt: Date;
    stepUpVerifiedAt: Date | null;
    mfaVerifiedAt: Date | null;
    platform: string;
    deviceId: string | null;
  } | null;
}

export interface TokenPair {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  tokenType: 'Bearer';
}

export interface DeviceInfo {
  deviceId?: string | null;
  deviceName?: string | null;
  platform: 'android' | 'ios' | 'web' | 'other';
}

export const STAFF_ROLE_CODES = ['SUPER_ADMIN', 'ADMIN', 'OPERATIONS', 'DISPATCHER', 'FINANCE', 'SUPPORT'] as const;
