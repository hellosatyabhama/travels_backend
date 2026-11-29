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
    return v;
  }, 'authentication configuration')
  .unknown(true);
