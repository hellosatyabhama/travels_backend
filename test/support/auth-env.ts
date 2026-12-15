import { existsSync } from 'node:fs';

/**
 * Environment for Phase 9 e2e suites. Runs before any application module is imported
 * (ConfigModule validates at import time). Isolated database, cheap Argon2, no live providers.
 */
if (existsSync('.env') && !process.env.DB_HOST) process.loadEnvFile('.env');

process.env.NODE_ENV = 'test';
process.env.DB_DATABASE = process.env.E2E_DB_DATABASE ?? 'sb_travels_test_auth';
process.env.ARGON2_MEMORY_KIB = '4096';
process.env.ARGON2_TIME_COST = '2';
process.env.ARGON2_PARALLELISM = '1';
process.env.AUTH_GOOGLE_ENABLED = 'true';
process.env.GOOGLE_CLIENT_ID_WEB = 'test-web-client.apps.example.test';
process.env.GOOGLE_CLIENT_ID_ANDROID = 'test-android-client.apps.example.test';
process.env.MFA_ENCRYPTION_KEY = 'test-only-mfa-key-0123456789abcdefghijklmnop';
process.env.MFA_ENCRYPTION_KEY_VERSION = '1';
// Isolated, per-process random test keys for the sensitive-identifier keyring (never a fixed value, never reused outside tests).
process.env.SENSITIVE_DATA_KEY = require('node:crypto').randomBytes(32).toString('base64url');
process.env.SENSITIVE_BLIND_INDEX_KEY = require('node:crypto').randomBytes(32).toString('base64url');
process.env.AUTH_REFRESH_REUSE_GRACE_SECONDS = '2';
process.env.CORS_ORIGINS = 'https://admin.example.test';
process.env.OUTBOX_DISPATCH_ENABLED = 'false';
process.env.AUTH_MAIL_WORKER_ENABLED = 'false';
// Document engine: deterministic test scanner (rejected in production), scans are driven explicitly by the tests.
process.env.DOCUMENT_SCANNER_PROVIDER = 'test';
process.env.DOCUMENT_SCAN_WORKER_ENABLED = 'false';
process.env.DOCUMENT_SCAN_SWEEP_ENABLED = 'false';
process.env.DOCUMENT_SCAN_TIMEOUT_MS = '1000';
process.env.AUTH_EMAIL_LINK_BASE_URL = 'https://app.example.test';
// Per-IP route limits are isolated by unique X-Forwarded-For per test; identifier-level limits are relaxed here and
// exercised explicitly in the rate-limit suite through a config override.
const relaxed: Record<string, [number, number]> = {};
for (const k of [
  'register.ip', 'register.identifier', 'login.ip', 'login.identifier_ip', 'login.identifier', 'google.ip', 'google.subject', 'refresh.ip', 'refresh.session',
  'email_verify_request.ip', 'email_verify_request.identifier', 'email_verify_confirm.ip', 'forgot.ip', 'forgot.identifier', 'reset.ip', 'reset.token',
  'change_password.user', 'mfa_verify.ip', 'mfa_verify.challenge', 'mfa_verify.user', 'recovery.user', 'step_up.user', 'identity.user', 'enrollment.user',
]) relaxed[k] = [100000, 3600];
process.env.AUTH_RATE_LIMITS = JSON.stringify(relaxed);
process.env.PAYMENT_PROVIDER = 'test';

// Automated tests use their own queue namespace so a stray process on the shared Redis can never consume their jobs.
process.env.QUEUE_PREFIX = 'sb-travels-e2e';
process.env.PICKUP_OTP_KEY = 'test-only-pickup-otp-key-0123456789abcdef0123456789';
