import Joi from 'joi';

export const envValidationSchema = Joi.object({
  OUTBOX_DISPATCH_ENABLED: Joi.boolean().default(false),
  RATE_LIMIT_MAX: Joi.number().integer().positive().default(120),
  RATE_LIMIT_WINDOW_SECONDS: Joi.number().integer().positive().default(60),
  NODE_ENV: Joi.string()
    .valid('development', 'test', 'production')
    .default('development'),
  PORT: Joi.number().port().default(3000),
  API_PREFIX: Joi.string().default('v1'),
  APP_NAME: Joi.string().default('SB Travels'),
  TZ: Joi.string().default('Asia/Kolkata'),

  DB_HOST: Joi.string().required(),
  DB_PORT: Joi.number().port().default(5433),
  DB_USERNAME: Joi.string().required(),
  DB_PASSWORD: Joi.string().required(),
  DB_DATABASE: Joi.string().required(),

  REDIS_HOST: Joi.string().required(),
  REDIS_PORT: Joi.number().port().default(6380),

  JWT_SECRET: Joi.string().min(32).required(),
  JWT_ACCESS_EXPIRY: Joi.string().default('15m'),
  JWT_REFRESH_EXPIRY: Joi.string().default('30d'),

  CORS_ORIGINS: Joi.string().allow('').default(''),
  SWAGGER_ENABLED: Joi.boolean().default(false),
  STORAGE_PATH: Joi.string().default('./storage'),
  MAX_FILE_SIZE: Joi.number().integer().positive().default(10485760),
  LOG_LEVEL: Joi.string()
    .valid('fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent')
    .default('info'),
  // ── Authentication (Phase 9 consumes these; Phase 8 only validates them) ──
  AUTH_GOOGLE_ENABLED: Joi.boolean().default(false),
  AUTH_EMAIL_PASSWORD_ENABLED: Joi.boolean().default(true),
  AUTH_MOBILE_PASSWORD_ENABLED: Joi.boolean().default(true),
  AUTH_EMAIL_VERIFICATION_ENABLED: Joi.boolean().default(true),
  AUTH_SMS_OTP_ENABLED: Joi.boolean().default(false),
  AUTH_TOTP_ENABLED: Joi.boolean().default(true),
  AUTH_STAFF_MFA_REQUIRED: Joi.boolean().default(true),
  GOOGLE_CLIENT_ID_WEB: Joi.string().allow('').default(''),
  GOOGLE_CLIENT_ID_ANDROID: Joi.string().allow('').default(''),
  GOOGLE_CLIENT_ID_IOS: Joi.string().allow('').default(''),
  // Google sign-in cannot be enabled without at least one client id.
  MFA_ENCRYPTION_KEY_VERSION: Joi.number().integer().positive().default(1),
  MFA_ENCRYPTION_KEY: Joi.string().min(32).allow('').default(''),
  SMTP_HOST: Joi.string().allow('').default(''),
  SMTP_PORT: Joi.number().port().default(587),
  SMTP_USERNAME: Joi.string().allow('').default(''),
  SMTP_PASSWORD: Joi.string().allow('').default(''),
  SMTP_FROM: Joi.string().allow('').default(''),
  // ── Phase 9 authentication ──
  JWT_ISSUER: Joi.string().default('sb-travels'),
  JWT_AUDIENCE: Joi.string().default('sb-travels-api'),
  JWT_KEY_ID: Joi.string().allow('').default(''),
  JWT_PRIVATE_KEY: Joi.string().allow('').default(''),
  JWT_PUBLIC_KEY: Joi.string().allow('').default(''),
  JWT_PREVIOUS_PUBLIC_KEYS: Joi.string().allow('').default(''),
  AUTH_REFRESH_REUSE_GRACE_SECONDS: Joi.number().integer().min(0).max(60).default(10),
  AUTH_EMAIL_VERIFICATION_TTL_MINUTES: Joi.number().integer().min(5).max(1440).default(60),
  AUTH_EMAIL_CHANGE_TTL_MINUTES: Joi.number().integer().min(5).max(240).default(30),
  AUTH_PASSWORD_RESET_TTL_MINUTES: Joi.number().integer().min(5).max(240).default(30),
  AUTH_MFA_CHALLENGE_TTL_SECONDS: Joi.number().integer().min(60).max(900).default(300),
  AUTH_MFA_ENROLLMENT_TTL_SECONDS: Joi.number().integer().min(300).max(3600).default(900),
  AUTH_STEP_UP_WINDOW_SECONDS: Joi.number().integer().min(60).max(1800).default(300),
  AUTH_SESSION_ACTIVITY_INTERVAL_SECONDS: Joi.number().integer().min(30).max(3600).default(300),
  AUTH_PASSWORD_MIN_LENGTH: Joi.number().integer().min(15).max(64).default(15),
  AUTH_PASSWORD_MAX_LENGTH: Joi.number().integer().min(64).max(1024).default(128),
  AUTH_DEFAULT_CALLING_CODE: Joi.string().pattern(/^\+[1-9][0-9]{0,3}$/).default('+91'),
  AUTH_REQUIRED_CONSENT_DOC_TYPES: Joi.string().allow('').default(''),
  AUTH_EMAIL_LINK_BASE_URL: Joi.string().allow('').default(''),
  AUTH_RATE_LIMITS: Joi.string().allow('').default(''),
  ARGON2_MEMORY_KIB: Joi.number().integer().min(4096).max(1048576).default(65536),
  ARGON2_TIME_COST: Joi.number().integer().min(2).max(10).default(3),
  ARGON2_PARALLELISM: Joi.number().integer().min(1).max(8).default(1),
  ARGON2_MAX_CONCURRENCY: Joi.number().integer().min(1).max(64).default(4),
  ARGON2_MAX_QUEUE: Joi.number().integer().min(1).max(1000).default(64),
  MFA_ENCRYPTION_PREVIOUS_KEYS: Joi.string().allow('').default(''),
  MFA_TOTP_ISSUER: Joi.string().default('SB Travels'),
  MFA_TOTP_TOLERANCE_SECONDS: Joi.number().integer().min(0).max(60).default(30),
  SMTP_SECURE: Joi.boolean().default(false),
  SMTP_REQUIRE_TLS: Joi.boolean().default(true),
  AUTH_MAIL_WORKER_ENABLED: Joi.boolean().default(true),
  PROFILE_PICTURE_CLEANUP_ENABLED: Joi.boolean().default(false),
  PROFILE_PICTURE_CLEANUP_INTERVAL_MINUTES: Joi.number().integer().min(5).max(1440).default(60),
  PROFILE_PICTURE_CLEANUP_GRACE_MINUTES: Joi.number().integer().min(10).max(43200).default(1440),
  PROFILE_PICTURE_CLEANUP_BATCH_SIZE: Joi.number().integer().min(10).max(1000).default(100),
  PROFILE_PICTURE_CLEANUP_MAX_BATCHES: Joi.number().integer().min(1).max(50).default(5),
  PROFILE_PICTURE_CLEANUP_REPAIR_DANGLING: Joi.boolean().default(false),
  TRUST_PROXY: Joi.string().allow('').default(''),
  DEFAULT_CURRENCY: Joi.string().length(3).uppercase().default('INR'),
  BUSINESS_TIMEZONE: Joi.string().default('Asia/Kolkata'),
})
  .custom((v, helpers) => {
    if (v.AUTH_GOOGLE_ENABLED && !(v.GOOGLE_CLIENT_ID_WEB || v.GOOGLE_CLIENT_ID_ANDROID || v.GOOGLE_CLIENT_ID_IOS)) {
      return helpers.message({ custom: 'AUTH_GOOGLE_ENABLED requires at least one GOOGLE_CLIENT_ID_*' });
    }
    if (v.NODE_ENV === 'production' && v.AUTH_TOTP_ENABLED && String(v.MFA_ENCRYPTION_KEY).length < 32) {
      return helpers.message({ custom: 'MFA_ENCRYPTION_KEY (>= 32 chars) is required in production when TOTP is enabled' });
    }
    if (v.AUTH_SMS_OTP_ENABLED) {
      return helpers.message({ custom: 'AUTH_SMS_OTP_ENABLED must remain false: SMS OTP is disabled by decision' });
    }
    if (Boolean(v.JWT_PRIVATE_KEY) !== Boolean(v.JWT_PUBLIC_KEY)) {
      return helpers.message({ custom: 'JWT_PRIVATE_KEY and JWT_PUBLIC_KEY must be set together' });
    }
    if (v.NODE_ENV === 'production') {
      if (!v.JWT_PRIVATE_KEY || !v.JWT_KEY_ID) {
        return helpers.message({ custom: 'JWT_PRIVATE_KEY, JWT_PUBLIC_KEY and JWT_KEY_ID are required in production' });
      }
      if (v.AUTH_EMAIL_LINK_BASE_URL && !/^https:\/\/[^/\s]+/i.test(v.AUTH_EMAIL_LINK_BASE_URL)) {
        return helpers.message({ custom: 'AUTH_EMAIL_LINK_BASE_URL must be an https URL in production' });
      }
      if (v.AUTH_EMAIL_VERIFICATION_ENABLED && !(v.SMTP_HOST && v.SMTP_FROM && v.AUTH_EMAIL_LINK_BASE_URL)) {
        return helpers.message({ custom: 'SMTP_HOST, SMTP_FROM and AUTH_EMAIL_LINK_BASE_URL are required in production when email verification is enabled' });
      }
    }
    return v;
  }, 'authentication configuration')
  .unknown(true);
