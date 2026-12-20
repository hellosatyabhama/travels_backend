import { validateKeyringInput } from '../infrastructure/sensitive/sensitive-keys';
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
  // Dedicated keyring for sensitive identifiers (PAN, document and licence numbers). Never reuse the JWT/MFA secrets.
  SENSITIVE_DATA_KEY: Joi.string().allow('').default(''),
  SENSITIVE_DATA_KEY_VERSION: Joi.number().integer().min(1).max(999999).default(1),
  SENSITIVE_DATA_PREVIOUS_KEYS: Joi.string().allow('').default(''),
  SENSITIVE_BLIND_INDEX_KEY: Joi.string().allow('').default(''),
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
  // Phase 11.2 document engine. Scanner default is 'none': documents then stay quarantined (never treated as clean).
  DOCUMENT_SCANNER_PROVIDER: Joi.string().valid('none', 'clamav', 'test').default('none'),
  DOCUMENT_MAX_FILE_BYTES: Joi.number().integer().min(1024).max(52428800).default(10485760),
  DOCUMENT_IMAGE_MIN_SIDE: Joi.number().integer().min(1).max(5000).default(100),
  DOCUMENT_IMAGE_MAX_SIDE: Joi.number().integer().min(100).max(30000).default(12000),
  DOCUMENT_IMAGE_MAX_PIXELS: Joi.number().integer().min(10000).max(100000000).default(40000000),
  DOCUMENT_IMAGE_MAX_CONCURRENT: Joi.number().integer().min(1).max(8).default(2),
  DOCUMENT_IMAGE_MAX_QUEUED: Joi.number().integer().min(0).max(100).default(8),
  VEHICLE_PHOTO_MAX_PER_VEHICLE: Joi.number().integer().min(1).max(50).default(12),
  VEHICLE_PHOTO_MAX_BYTES: Joi.number().integer().min(65536).max(20971520).default(5242880),
  VEHICLE_PHOTO_MIN_SIDE: Joi.number().integer().min(32).max(2000).default(200),
  VEHICLE_PHOTO_MAX_SIDE: Joi.number().integer().min(200).max(12000).default(6000),
  VEHICLE_PHOTO_MAX_PIXELS: Joi.number().integer().min(100000).max(80000000).default(24000000),
  CLAMAV_HOST: Joi.string().default('clamav'),
  CLAMAV_PORT: Joi.number().port().default(3310),
  DOCUMENT_SCAN_TIMEOUT_MS: Joi.number().integer().min(1000).max(600000).default(60000),
  DOCUMENT_SCAN_CONCURRENCY: Joi.number().integer().min(1).max(4).default(1),
  DOCUMENT_SCAN_MAX_ATTEMPTS: Joi.number().integer().min(1).max(50).default(8),
  DOCUMENT_SCAN_LEASE_SECONDS: Joi.number().integer().min(30).max(3600).default(300),
  DOCUMENT_SCAN_WORKER_ENABLED: Joi.boolean().default(true),
  DOCUMENT_SCAN_SWEEP_ENABLED: Joi.boolean().default(true),
  DOCUMENT_SCAN_SWEEP_INTERVAL_SECONDS: Joi.number().integer().min(10).max(3600).default(60),
  DOCUMENT_SCAN_SWEEP_BATCH: Joi.number().integer().min(1).max(500).default(50),
  FLEET_EXPIRY_SWEEP_ENABLED: Joi.boolean().default(false),
  FLEET_EXPIRY_SWEEP_INTERVAL_MINUTES: Joi.number().integer().min(5).max(1440).default(60),
  FLEET_EXPIRY_SWEEP_BATCH: Joi.number().integer().min(10).max(1000).default(100),
  DOCUMENT_ORPHAN_SWEEP_ENABLED: Joi.boolean().default(false),
  DOCUMENT_ORPHAN_INTERVAL_MINUTES: Joi.number().integer().min(15).max(10080).default(360),
  DOCUMENT_ORPHAN_GRACE_MINUTES: Joi.number().integer().min(60).max(43200).default(1440),
  DOCUMENT_ORPHAN_BATCH: Joi.number().integer().min(10).max(2000).default(200),
  DOCUMENT_ORPHAN_MODE: Joi.string().valid('report', 'delete').default('report'),

  // Phase 12 commercial configuration. Both values fail CLOSED: with the defaults no quotation can be created until the business sets them.
  PRICING_TAX_MODE: Joi.string().valid('unconfigured', 'none', 'exclusive').default('unconfigured'),
  QUOTE_VALIDITY_MINUTES: Joi.number().integer().min(5).max(10080).optional(),
  CATALOGUE_PLACE_SEARCH_MAX: Joi.number().integer().min(5).max(100).default(25),

  // Phase 13 booking configuration. Every value without a default fails CLOSED: the affected operation is refused until the business sets it.
  BOOKING_HOLD_MINUTES: Joi.number().integer().min(5).max(1440).optional(),
  PAYMENT_ADVANCE_MODE: Joi.string().valid('unconfigured', 'full', 'percent', 'fixed').default('unconfigured'),
  PAYMENT_ADVANCE_BPS: Joi.number().integer().min(1).max(10000).optional(),
  PAYMENT_ADVANCE_FIXED_MINOR: Joi.number().integer().min(1).max(1_000_000_000_000).optional(),
  BOOKING_HOLD_EXPIRY_ENABLED: Joi.boolean().default(false),
  BOOKING_HOLD_EXPIRY_INTERVAL_MINUTES: Joi.number().integer().min(1).max(60).default(5),
  BOOKING_HOLD_EXPIRY_BATCH: Joi.number().integer().min(1).max(1000).default(100),
  IDEMPOTENCY_TTL_HOURS: Joi.number().integer().min(1).max(168).default(24),
  // Phase 14 payments. The provider is OFF by default; nothing here is a production value. 'test' is a deterministic in-memory provider and is
  // refused in production. Live mode needs an explicit second switch AND a live key; a test key can never run in live mode and vice versa.
  QUEUE_PREFIX: Joi.string().pattern(/^[a-z0-9][a-z0-9-]{1,40}$/).default('sb-travels'),
  PAYMENT_PROVIDER: Joi.string().valid('none', 'razorpay', 'test').default('none'),
  PAYMENT_PROVIDER_MODE: Joi.string().valid('test', 'live').default('test'),
  PAYMENT_LIVE_ENABLED: Joi.boolean().default(false),
  RAZORPAY_KEY_ID: Joi.string().pattern(/^rzp_(test|live)_[A-Za-z0-9]{6,40}$/).optional(),
  RAZORPAY_KEY_SECRET: Joi.string().min(16).max(128).optional(),
  RAZORPAY_WEBHOOK_SECRET: Joi.string().min(16).max(256).optional(),
  PAYMENT_PROVIDER_TIMEOUT_MS: Joi.number().integer().min(1000).max(30000).default(8000),
  PAYMENT_ORDER_TTL_MINUTES: Joi.number().integer().min(5).max(1440).default(60),
  PAYMENT_WEBHOOK_MAX_BYTES: Joi.number().integer().min(4096).max(262144).default(65536),
  PAYMENT_WORKER_ENABLED: Joi.boolean().default(false),
  PAYMENT_WORKER_INTERVAL_MINUTES: Joi.number().integer().min(1).max(60).default(5),
  PAYMENT_WORKER_BATCH: Joi.number().integer().min(1).max(500).default(50),
  // Phase 15 dispatch and trips. No commercial default is invented: an unset acceptance window means offers never expire on their own.
  ASSIGNMENT_ACCEPT_WINDOW_MINUTES: Joi.number().integer().min(1).max(10080).optional(),
  ASSIGNMENT_EXPIRY_WORKER_ENABLED: Joi.boolean().default(false),
  DISPATCH_REQUIRE_FULL_PAYMENT: Joi.boolean().default(false),
  PICKUP_OTP_KEY: Joi.string().min(32).optional(),
  PICKUP_OTP_TTL_MINUTES: Joi.number().integer().min(1).max(1440).default(60),
  PICKUP_OTP_MAX_ATTEMPTS: Joi.number().integer().min(1).max(20).default(5),
  // ---- Phase 16 tracking. Everything is bounded; live collection is OFF unless TRACKING_ENABLED=true AND an approved location-consent notice is published.
  TRACKING_ENABLED: Joi.boolean().default(false),
  TRACKING_MAX_BATCH: Joi.number().integer().min(1).max(200).default(50),
  TRACKING_MAX_EVENT_AGE_SECONDS: Joi.number().integer().min(60).max(86400).default(21600),
  TRACKING_FUTURE_TOLERANCE_SECONDS: Joi.number().integer().min(0).max(300).default(30),
  TRACKING_STALE_AFTER_SECONDS: Joi.number().integer().min(5).max(3600).default(60),
  TRACKING_CACHE_TTL_SECONDS: Joi.number().integer().min(30).max(86400).default(300),
  TRACKING_INGEST_REQUESTS_PER_MINUTE: Joi.number().integer().min(1).max(600).default(60),
  TRACKING_LOW_ACCURACY_M: Joi.number().min(1).max(100000).default(100),
  TRACKING_MAX_PLAUSIBLE_SPEED_MPS: Joi.number().min(10).max(1000).default(70),
  TRACKING_SOCKET_MAX_CONNECTIONS_PER_USER: Joi.number().integer().min(1).max(20).default(3),
  TRACKING_SOCKET_MAX_SUBSCRIPTIONS: Joi.number().integer().min(1).max(50).default(5),
  TRACKING_SOCKET_SUBSCRIBES_PER_MINUTE: Joi.number().integer().min(1).max(120).default(10),
  TRACKING_SOCKET_REVALIDATE_SECONDS: Joi.number().integer().min(5).max(300).default(30),
  TRACKING_HISTORY_MAX_WINDOW_MINUTES: Joi.number().integer().min(1).max(10080).default(1440),
  TRACKING_HISTORY_MAX_POINTS: Joi.number().integer().min(1).max(5000).default(500),
  TRACKING_PARTITION_MIN_AHEAD_MONTHS: Joi.number().integer().min(0).max(12).default(1),
  TRACKING_PARTITION_MONTHS_AHEAD: Joi.number().integer().min(0).max(12).default(3).min(Joi.ref('TRACKING_PARTITION_MIN_AHEAD_MONTHS')),
  TRACKING_PARTITION_WORKER_ENABLED: Joi.boolean().default(false),
  TRACKING_PARTITION_CHECK_INTERVAL_MINUTES: Joi.number().integer().min(5).max(10080).default(1440),
  PAYMENT_RECONCILIATION_ENABLED: Joi.boolean().default(false),
  PAYMENT_RECONCILIATION_PAGE_SIZE: Joi.number().integer().min(10).max(100).default(100),
  PAYMENT_RECONCILIATION_MAX_PAGES: Joi.number().integer().min(1).max(200).default(20),
  DOCUMENT_RETENTION_DAYS: Joi.number().integer().min(1).max(36500).optional(),
  // Phase 18 finance. Every switch is OFF and every business parameter is UNSET by default: an unset parameter blocks the operation that needs it (no silent zero tax,
  // commission, hold or minimum). 'mock' is a deterministic test double and is rejected in production; there is no live payout provider.
  FINANCE_LEDGER_POSTING_ENABLED: Joi.boolean().default(false),
  FINANCE_INVOICING_ENABLED: Joi.boolean().default(false),
  /** Tax is shown at invoice level only (no per-line allocation). Until a tax adviser accepts that presentation (D-FIN-03) a taxed invoice cannot be issued. */
  FINANCE_INVOICE_LEVEL_TAX_ACCEPTED: Joi.boolean().default(false),
  FINANCE_EARNINGS_ENABLED: Joi.boolean().default(false),
  FINANCE_SETTLEMENT_ENABLED: Joi.boolean().default(false),
  FINANCE_SELF_PAYOUT_REQUESTS_ENABLED: Joi.boolean().default(false),
  FINANCE_ROUNDING_MODE: Joi.string().valid('half_up', 'floor', 'ceil').allow('').default(''),
  FINANCE_COMPENSATION_MODEL: Joi.string().valid('driver_direct', 'owner_beneficiary').allow('').default(''),
  FINANCE_COMMISSION_BASIS: Joi.string().valid('final_fare', 'final_fare_excluding_tax').allow('').default(''),
  FINANCE_EARNING_HOLD_HOURS: Joi.string().pattern(/^[0-9]{1,5}$/).allow('').default(''),
  FINANCE_MIN_PAYOUT_MINOR: Joi.string().pattern(/^[1-9][0-9]{0,14}$/).allow('').default(''),
  FINANCE_MAX_PAYOUT_MINOR: Joi.string().pattern(/^[1-9][0-9]{0,14}$/).allow('').default(''),
  PAYOUT_PROVIDER: Joi.string().valid('none', 'mock').default('none'),
  PAYOUT_PROCESSING_ENABLED: Joi.boolean().default(false),
  PAYOUT_WORKER_ENABLED: Joi.boolean().default(false),
  PAYOUT_RECONCILIATION_ENABLED: Joi.boolean().default(false),
  PAYOUT_LEASE_SECONDS: Joi.number().integer().min(30).max(900).default(120),
  PAYOUT_PROVIDER_TIMEOUT_MS: Joi.number().integer().min(1000).max(120000).default(15000),
  PAYOUT_MAX_ATTEMPTS: Joi.number().integer().min(1).max(10).default(3),
  PAYOUT_WORKER_INTERVAL_SECONDS: Joi.number().integer().min(5).max(3600).default(30),
  // Phase 17 notifications. EVERYTHING external is OFF by default: with these defaults the app starts, creates no notification and contacts no provider.
  // 'mock' providers are deterministic test doubles (rejected in production). Workers and the orchestrator are separate switches from the providers.
  NOTIFICATION_ORCHESTRATOR_ENABLED: Joi.boolean().default(false),
  NOTIFICATION_EVENTS_SINCE: Joi.string().isoDate().allow('').default(''),
  NOTIFICATION_SCAN_LAG_SECONDS: Joi.number().integer().min(300).max(604800).default(3600),
  NOTIFICATION_ORCHESTRATOR_BATCH: Joi.number().integer().min(1).max(200).default(20),
  NOTIFICATION_EVENT_MAX_ATTEMPTS: Joi.number().integer().min(1).max(20).default(6),
  NOTIFICATION_SOCKET_ENABLED: Joi.boolean().default(false),
  NOTIFICATION_SOCKET_MAX_CONNECTIONS_PER_USER: Joi.number().integer().min(1).max(20).default(5),
  NOTIFICATION_SOCKET_REVALIDATE_SECONDS: Joi.number().integer().min(5).max(600).default(30),
  NOTIFICATION_PUSH_PROVIDER: Joi.string().valid('none', 'mock').default('none'),
  NOTIFICATION_EMAIL_PROVIDER: Joi.string().valid('none', 'smtp', 'mock').default('none'),
  NOTIFICATION_SMS_PROVIDER: Joi.string().valid('none', 'mock').default('none'),
  NOTIFICATION_WHATSAPP_PROVIDER: Joi.string().valid('none', 'mock').default('none'),
  NOTIFICATION_PUSH_WORKER_ENABLED: Joi.boolean().default(false),
  NOTIFICATION_EMAIL_WORKER_ENABLED: Joi.boolean().default(false),
  NOTIFICATION_SMS_WORKER_ENABLED: Joi.boolean().default(false),
  NOTIFICATION_WHATSAPP_WORKER_ENABLED: Joi.boolean().default(false),
  NOTIFICATION_RECOVERY_WORKER_ENABLED: Joi.boolean().default(false),
  NOTIFICATION_RECOVERY_INTERVAL_SECONDS: Joi.number().integer().min(10).max(3600).default(60),
  NOTIFICATION_EXTERNAL_DEFAULT_ALLOW: Joi.boolean().default(false),
  NOTIFICATION_MAX_ATTEMPTS: Joi.number().integer().min(1).max(10).default(5),
  NOTIFICATION_BACKOFF_BASE_MS: Joi.number().integer().min(1000).max(600000).default(30000),
  NOTIFICATION_BACKOFF_MAX_MS: Joi.number().integer().min(1000).max(86400000).default(3600000),
  NOTIFICATION_LEASE_SECONDS: Joi.number().integer().min(30).max(900).default(120),
  NOTIFICATION_PROVIDER_TIMEOUT_MS: Joi.number().integer().min(1000).max(60000).default(15000),
  NOTIFICATION_WORKER_CONCURRENCY: Joi.number().integer().min(1).max(50).default(5),
  NOTIFICATION_ADMIN_RETRY_MAX: Joi.number().integer().min(1).max(10).default(3),
  TRUST_PROXY: Joi.string().allow('').default(''),
  DEFAULT_CURRENCY: Joi.string().length(3).uppercase().default('INR'),
  BUSINESS_TIMEZONE: Joi.string().default('Asia/Kolkata'),
})
  .custom((v, helpers) => {
    if (v.AUTH_GOOGLE_ENABLED && !(v.GOOGLE_CLIENT_ID_WEB || v.GOOGLE_CLIENT_ID_ANDROID || v.GOOGLE_CLIENT_ID_IOS)) {
      return helpers.message({ custom: 'AUTH_GOOGLE_ENABLED requires at least one GOOGLE_CLIENT_ID_*' });
    }
    if (v.NODE_ENV === 'production' && v.PAYMENT_PROVIDER === 'test') {
      return helpers.message({ custom: 'PAYMENT_PROVIDER=test is not allowed in production' });
    }
    if (v.PAYMENT_PROVIDER === 'razorpay') {
      if (!(v.RAZORPAY_KEY_ID && v.RAZORPAY_KEY_SECRET && v.RAZORPAY_WEBHOOK_SECRET)) {
        return helpers.message({ custom: 'RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET are required when PAYMENT_PROVIDER=razorpay' });
      }
      const live = String(v.RAZORPAY_KEY_ID).startsWith('rzp_live_');
      if (live !== (v.PAYMENT_PROVIDER_MODE === 'live')) {
        return helpers.message({ custom: 'RAZORPAY_KEY_ID does not match PAYMENT_PROVIDER_MODE (a live key needs mode live and a test key needs mode test)' });
      }
      if (v.PAYMENT_PROVIDER_MODE === 'live' && v.PAYMENT_LIVE_ENABLED !== true) {
        return helpers.message({ custom: 'live payments need PAYMENT_LIVE_ENABLED=true as an explicit second switch' });
      }
    }
    if (v.NODE_ENV === 'production' && ['NOTIFICATION_PUSH_PROVIDER', 'NOTIFICATION_EMAIL_PROVIDER', 'NOTIFICATION_SMS_PROVIDER', 'NOTIFICATION_WHATSAPP_PROVIDER'].some((k) => v[k] === 'mock')) {
      return helpers.message({ custom: 'NOTIFICATION_*_PROVIDER=mock is a test double and cannot be used in production' });
    }
    if (v.NODE_ENV === 'production' && v.PAYOUT_PROVIDER === 'mock') {
      return helpers.message({ custom: 'PAYOUT_PROVIDER=mock is a test double and cannot be used in production' });
    }
    if (v.PAYOUT_LEASE_SECONDS * 1000 < v.PAYOUT_PROVIDER_TIMEOUT_MS + 10000) {
      return helpers.message({ custom: 'PAYOUT_LEASE_SECONDS must exceed PAYOUT_PROVIDER_TIMEOUT_MS by at least 10 seconds, or a claim could expire while the provider call is still running' });
    }
    if ((v.PAYOUT_PROCESSING_ENABLED || v.PAYOUT_WORKER_ENABLED) && v.PAYOUT_PROVIDER === 'none') {
      return helpers.message({ custom: 'PAYOUT_PROCESSING_ENABLED / PAYOUT_WORKER_ENABLED need a payout provider; PAYOUT_PROVIDER=none never sends anything' });
    }
    if (Boolean(v.FINANCE_MIN_PAYOUT_MINOR) !== Boolean(v.FINANCE_MAX_PAYOUT_MINOR)) {
      return helpers.message({ custom: 'FINANCE_MIN_PAYOUT_MINOR and FINANCE_MAX_PAYOUT_MINOR must be set together (an unset limit is never treated as unlimited; leave both empty to keep payouts blocked)' });
    }
    if (v.FINANCE_MIN_PAYOUT_MINOR && v.FINANCE_MAX_PAYOUT_MINOR && BigInt(v.FINANCE_MAX_PAYOUT_MINOR) < BigInt(v.FINANCE_MIN_PAYOUT_MINOR)) {
      return helpers.message({ custom: 'FINANCE_MAX_PAYOUT_MINOR must not be below FINANCE_MIN_PAYOUT_MINOR' });
    }
    if (v.NOTIFICATION_LEASE_SECONDS * 1000 < v.NOTIFICATION_PROVIDER_TIMEOUT_MS + 10000) {
      return helpers.message({ custom: 'NOTIFICATION_LEASE_SECONDS must exceed NOTIFICATION_PROVIDER_TIMEOUT_MS by at least 10 seconds, or a claim could expire while the provider call is still running' });
    }
    if (v.NOTIFICATION_EMAIL_PROVIDER === 'smtp' && !(v.SMTP_HOST && v.SMTP_FROM)) {
      return helpers.message({ custom: 'NOTIFICATION_EMAIL_PROVIDER=smtp requires SMTP_HOST and SMTP_FROM' });
    }
    if (v.NOTIFICATION_BACKOFF_MAX_MS < v.NOTIFICATION_BACKOFF_BASE_MS) {
      return helpers.message({ custom: 'NOTIFICATION_BACKOFF_MAX_MS must be >= NOTIFICATION_BACKOFF_BASE_MS' });
    }
    if (v.NODE_ENV === 'production' && v.DOCUMENT_SCANNER_PROVIDER === 'test') {
      return helpers.message({ custom: "DOCUMENT_SCANNER_PROVIDER=test is a test double and cannot be used in production" });
    }
    if (v.NODE_ENV === 'production' && v.AUTH_TOTP_ENABLED && String(v.MFA_ENCRYPTION_KEY).length < 32) {
      return helpers.message({ custom: 'MFA_ENCRYPTION_KEY (>= 32 chars) is required in production when TOTP is enabled' });
    }
    const keyProblems = validateKeyringInput({ key: v.SENSITIVE_DATA_KEY, version: v.SENSITIVE_DATA_KEY_VERSION, previous: v.SENSITIVE_DATA_PREVIOUS_KEYS, blindIndexKey: v.SENSITIVE_BLIND_INDEX_KEY, forbidden: [v.JWT_SECRET, v.MFA_ENCRYPTION_KEY] });
    if (keyProblems.length) return helpers.message({ custom: keyProblems[0] });
    if (v.NODE_ENV === 'production' && !(v.SENSITIVE_DATA_KEY && v.SENSITIVE_BLIND_INDEX_KEY)) {
      return helpers.message({ custom: 'SENSITIVE_DATA_KEY and SENSITIVE_BLIND_INDEX_KEY are required in production (generate with: npm run sensitive:keygen)' });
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
