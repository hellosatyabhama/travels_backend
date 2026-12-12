import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Parses `15m`, `30d`, `3600s`, `2h` or a bare number of seconds. */
export function parseDurationSeconds(value: string | number): number {
  if (typeof value === 'number') return value;
  const m = /^(\d+)\s*(s|m|h|d)?$/.exec(value.trim());
  if (!m) throw new Error(`Invalid duration "${value}"`);
  const n = Number(m[1]);
  return n * ({ s: 1, m: 60, h: 3600, d: 86400 } as Record<string, number>)[m[2] ?? 's'];
}

export interface RateLimitPolicy {
  limit: number;
  windowSeconds: number;
}

/**
 * Documented defaults (see docs/security/authentication-rate-limits.md). Each value is a deliberate
 * trade-off between brute-force cost and legitimate retry behaviour; override with AUTH_RATE_LIMITS
 * (JSON: {"login.identifier_ip": [10, 900]}).
 */
export const DEFAULT_RATE_LIMITS: Record<string, [number, number]> = {
  'register.ip': [10, 3600],
  'register.identifier': [5, 3600],
  'login.ip': [60, 900],
  'login.identifier_ip': [10, 900],
  'login.identifier': [60, 3600],
  'google.ip': [30, 900],
  'google.subject': [20, 900],
  'refresh.ip': [120, 900],
  'refresh.session': [30, 300],
  'email_verify_request.ip': [10, 3600],
  'email_verify_request.identifier': [3, 3600],
  'email_verify_confirm.ip': [30, 900],
  'email_change_request.user': [3, 3600],
  'email_change_request.ip': [10, 3600],
  'email_change_confirm.ip': [30, 900],
  'email_change_confirm.token': [10, 900],
  'forgot.ip': [10, 3600],
  'forgot.identifier': [3, 3600],
  'reset.ip': [20, 900],
  'reset.token': [10, 900],
  'change_password.user': [10, 900],
  'mfa_verify.ip': [60, 900],
  'mfa_verify.challenge': [5, 300],
  'mfa_verify.user': [20, 900],
  'recovery.user': [10, 3600],
  'step_up.user': [10, 900],
  'identity.user': [20, 900],
  'enrollment.user': [10, 900],
};

@Injectable()
export class AuthConfig {
  private readonly logger = new Logger(AuthConfig.name);
  readonly production: boolean;
  readonly issuer: string;
  readonly audience: string;
  readonly accessTtlSeconds: number;
  readonly refreshTtlSeconds: number;
  readonly refreshReuseGraceSeconds: number;
  readonly emailVerificationTtlSeconds: number;
  readonly emailChangeTtlSeconds: number;
  readonly passwordResetTtlSeconds: number;
  readonly mfaChallengeTtlSeconds: number;
  readonly mfaEnrollmentTtlSeconds: number;
  readonly stepUpWindowSeconds: number;
  readonly sessionActivityIntervalSeconds: number;
  readonly passwordMinLength: number;
  readonly passwordMaxLength: number;
  readonly defaultCallingCode: string;
  readonly requiredConsentDocTypes: string[];
  readonly emailLinkBaseUrl: string;
  readonly googleEnabled: boolean;
  readonly googleClientIds: { web?: string; android?: string; ios?: string };
  readonly emailPasswordEnabled: boolean;
  readonly mobilePasswordEnabled: boolean;
  readonly emailVerificationEnabled: boolean;
  readonly totpEnabled: boolean;
  readonly staffMfaRequired: boolean;
  readonly totpIssuer: string;
  readonly totpToleranceSeconds: number;
  readonly argon2: { memoryCost: number; timeCost: number; parallelism: number; maxConcurrency: number; maxQueue: number };
  readonly corsOrigins: string[];
  private readonly rateOverrides: Record<string, [number, number]>;

  constructor(private readonly config: ConfigService) {
    const get = <T>(k: string, d: T) => this.config.get<T>(k, d);
    this.production = get<string>('NODE_ENV', 'development') === 'production';
    this.issuer = get('JWT_ISSUER', 'sb-travels');
    this.audience = get('JWT_AUDIENCE', 'sb-travels-api');
    this.accessTtlSeconds = parseDurationSeconds(get('JWT_ACCESS_EXPIRY', '15m'));
    this.refreshTtlSeconds = parseDurationSeconds(get('JWT_REFRESH_EXPIRY', '30d'));
    this.refreshReuseGraceSeconds = get('AUTH_REFRESH_REUSE_GRACE_SECONDS', 10);
    this.emailVerificationTtlSeconds = get('AUTH_EMAIL_VERIFICATION_TTL_MINUTES', 60) * 60;
    this.emailChangeTtlSeconds = get('AUTH_EMAIL_CHANGE_TTL_MINUTES', 30) * 60;
    this.passwordResetTtlSeconds = get('AUTH_PASSWORD_RESET_TTL_MINUTES', 30) * 60;
    this.mfaChallengeTtlSeconds = get('AUTH_MFA_CHALLENGE_TTL_SECONDS', 300);
    this.mfaEnrollmentTtlSeconds = get('AUTH_MFA_ENROLLMENT_TTL_SECONDS', 900);
    this.stepUpWindowSeconds = get('AUTH_STEP_UP_WINDOW_SECONDS', 300);
    this.sessionActivityIntervalSeconds = get('AUTH_SESSION_ACTIVITY_INTERVAL_SECONDS', 300);
    this.passwordMinLength = get('AUTH_PASSWORD_MIN_LENGTH', 15);
    this.passwordMaxLength = get('AUTH_PASSWORD_MAX_LENGTH', 128);
    this.defaultCallingCode = get('AUTH_DEFAULT_CALLING_CODE', '+91');
    this.requiredConsentDocTypes = get('AUTH_REQUIRED_CONSENT_DOC_TYPES', '').split(',').map((s) => s.trim()).filter(Boolean);
    this.emailLinkBaseUrl = get('AUTH_EMAIL_LINK_BASE_URL', '').replace(/\/+$/, '');
    this.emailPasswordEnabled = get('AUTH_EMAIL_PASSWORD_ENABLED', true);
    this.mobilePasswordEnabled = get('AUTH_MOBILE_PASSWORD_ENABLED', true);
    this.emailVerificationEnabled = get('AUTH_EMAIL_VERIFICATION_ENABLED', true);
    this.totpEnabled = get('AUTH_TOTP_ENABLED', true);
    this.staffMfaRequired = get('AUTH_STAFF_MFA_REQUIRED', true);
    this.totpIssuer = get('MFA_TOTP_ISSUER', 'SB Travels');
    this.totpToleranceSeconds = get('MFA_TOTP_TOLERANCE_SECONDS', 30);
    const ids = {
      web: get('GOOGLE_CLIENT_ID_WEB', ''),
      android: get('GOOGLE_CLIENT_ID_ANDROID', ''),
      ios: get('GOOGLE_CLIENT_ID_IOS', ''),
    };
    this.googleClientIds = {
      ...(ids.web ? { web: ids.web } : {}),
      ...(ids.android ? { android: ids.android } : {}),
      ...(ids.ios ? { ios: ids.ios } : {}),
    };
    // Google stays disabled without at least one client id, whatever the flag says.
    this.googleEnabled = get('AUTH_GOOGLE_ENABLED', false) && Object.keys(this.googleClientIds).length > 0;
    this.argon2 = {
      memoryCost: get('ARGON2_MEMORY_KIB', 65536),
      timeCost: get('ARGON2_TIME_COST', 3),
      parallelism: get('ARGON2_PARALLELISM', 1),
      maxConcurrency: get('ARGON2_MAX_CONCURRENCY', 4),
      maxQueue: get('ARGON2_MAX_QUEUE', 64),
    };
    this.corsOrigins = get('CORS_ORIGINS', '').split(',').map((s) => s.trim()).filter(Boolean);
    this.rateOverrides = this.parseRates(get('AUTH_RATE_LIMITS', ''));
  }

  private parseRates(raw: string): Record<string, [number, number]> {
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const out: Record<string, [number, number]> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (!(k in DEFAULT_RATE_LIMITS)) throw new Error(`unknown policy ${k}`);
        if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => Number.isInteger(n) && n > 0)) throw new Error(`bad value for ${k}`);
        out[k] = [v[0] as number, v[1] as number];
      }
      return out;
    } catch (e) {
      this.logger.error(`AUTH_RATE_LIMITS ignored: ${(e as Error).message}`);
      if (this.production) throw e;
      return {};
    }
  }

  rateLimit(name: string): RateLimitPolicy {
    const [limit, windowSeconds] = this.rateOverrides[name] ?? DEFAULT_RATE_LIMITS[name];
    if (!limit) throw new Error(`Unknown rate limit policy ${name}`);
    return { limit, windowSeconds };
  }
}
