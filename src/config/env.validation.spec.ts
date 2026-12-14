import { envValidationSchema as schema } from './env.validation';

const base = {
  DB_HOST: 'h', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_DATABASE: 'd', REDIS_HOST: 'r', JWT_SECRET: 'x'.repeat(32),
};

const prod = {
  ...base, NODE_ENV: 'production', JWT_PRIVATE_KEY: 'private-pem', JWT_PUBLIC_KEY: 'public-pem', JWT_KEY_ID: 'k1',
  SMTP_HOST: 'smtp.example.test', SMTP_FROM: 'no-reply@example.test', AUTH_EMAIL_LINK_BASE_URL: 'https://app.example.test',
  SENSITIVE_DATA_KEY: 'A'.repeat(43), SENSITIVE_BLIND_INDEX_KEY: 'B'.repeat(43),
};

describe('env validation (authentication)', () => {
  it('applies safe defaults: Google off, staff MFA on, no credentials required', () => {
    const { error, value } = schema.validate(base);
    expect(error).toBeUndefined();
    expect(value).toMatchObject({
      AUTH_GOOGLE_ENABLED: false, AUTH_EMAIL_PASSWORD_ENABLED: true, AUTH_MOBILE_PASSWORD_ENABLED: true,
      AUTH_EMAIL_VERIFICATION_ENABLED: true, AUTH_SMS_OTP_ENABLED: false, AUTH_TOTP_ENABLED: true,
      AUTH_STAFF_MFA_REQUIRED: true, DEFAULT_CURRENCY: 'INR', BUSINESS_TIMEZONE: 'Asia/Kolkata',
    });
  });

  it('refuses Google sign-in without a client id', () => {
    expect(schema.validate({ ...base, AUTH_GOOGLE_ENABLED: 'true' }).error?.message).toMatch(/GOOGLE_CLIENT_ID/);
    expect(schema.validate({ ...base, AUTH_GOOGLE_ENABLED: 'true', GOOGLE_CLIENT_ID_WEB: 'id' }).error).toBeUndefined();
  });

  it('requires an MFA encryption key in production when TOTP is enabled', () => {
    expect(schema.validate({ ...prod }).error?.message).toMatch(/MFA_ENCRYPTION_KEY/);
    expect(schema.validate({ ...prod, MFA_ENCRYPTION_KEY: 'k'.repeat(32) }).error).toBeUndefined();
    expect(schema.validate({ ...prod, AUTH_TOTP_ENABLED: 'false' }).error).toBeUndefined();
  });

  it('production fails closed without JWT signing keys, SMTP or a link base URL', () => {
    const { JWT_PRIVATE_KEY: _a, ...noPrivate } = prod;
    expect(schema.validate({ ...noPrivate, MFA_ENCRYPTION_KEY: 'k'.repeat(32) }).error).toBeDefined();
    const { SMTP_HOST: _b, ...noSmtp } = prod;
    expect(schema.validate({ ...noSmtp, MFA_ENCRYPTION_KEY: 'k'.repeat(32) }).error).toBeDefined();
  });

  it('keeps SMS OTP disabled and enforces the 15 character password floor', () => {
    expect(schema.validate({ ...base, AUTH_SMS_OTP_ENABLED: 'true' }).error).toBeDefined();
    expect(schema.validate({ ...base, AUTH_PASSWORD_MIN_LENGTH: '12' }).error).toBeDefined();
    expect(schema.validate({ ...base, AUTH_PASSWORD_MIN_LENGTH: '15' }).error).toBeUndefined();
  });

  it('requires JWT key halves together', () => {
    expect(schema.validate({ ...base, JWT_PRIVATE_KEY: 'only-private' }).error).toBeDefined();
  });
});

describe('env validation (payments, Phase 14)', () => {
  const rz = { RAZORPAY_KEY_ID: 'rzp_test_AbCdEf123456', RAZORPAY_KEY_SECRET: 'k'.repeat(24), RAZORPAY_WEBHOOK_SECRET: 'w'.repeat(24) };

  it('defaults to no provider, test mode, live disabled, worker and reconciliation off', () => {
    const { error, value } = schema.validate(base);
    expect(error).toBeUndefined();
    expect(value).toMatchObject({ PAYMENT_PROVIDER: 'none', PAYMENT_PROVIDER_MODE: 'test', PAYMENT_LIVE_ENABLED: false, PAYMENT_WORKER_ENABLED: false, PAYMENT_RECONCILIATION_ENABLED: false });
  });
  it('refuses the deterministic test provider in production', () => {
    expect(schema.validate({ ...prod, MFA_ENCRYPTION_KEY: 'M'.repeat(43), PAYMENT_PROVIDER: 'test' }).error?.message).toMatch(/not allowed in production/);
    expect(schema.validate({ ...base, PAYMENT_PROVIDER: 'test' }).error).toBeUndefined();
  });
  it('requires all three credentials for the Razorpay adapter and never accepts a malformed key id', () => {
    expect(schema.validate({ ...base, PAYMENT_PROVIDER: 'razorpay' }).error?.message).toMatch(/RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET/);
    expect(schema.validate({ ...base, PAYMENT_PROVIDER: 'razorpay', ...rz, RAZORPAY_WEBHOOK_SECRET: undefined }).error).toBeDefined();
    expect(schema.validate({ ...base, PAYMENT_PROVIDER: 'razorpay', ...rz, RAZORPAY_KEY_ID: 'not-a-key' }).error).toBeDefined();
    expect(schema.validate({ ...base, PAYMENT_PROVIDER: 'razorpay', ...rz }).error).toBeUndefined();
  });
  it('keeps test keys and live mode apart, and live mode needs an explicit switch', () => {
    expect(schema.validate({ ...base, PAYMENT_PROVIDER: 'razorpay', ...rz, PAYMENT_PROVIDER_MODE: 'live' }).error?.message).toMatch(/does not match PAYMENT_PROVIDER_MODE/);
    const live = { ...rz, RAZORPAY_KEY_ID: 'rzp_live_AbCdEf123456', PAYMENT_PROVIDER: 'razorpay', PAYMENT_PROVIDER_MODE: 'live' };
    expect(schema.validate({ ...base, ...live }).error?.message).toMatch(/PAYMENT_LIVE_ENABLED/);
    expect(schema.validate({ ...base, ...live, PAYMENT_LIVE_ENABLED: 'true' }).error).toBeUndefined();
    expect(schema.validate({ ...base, PAYMENT_PROVIDER: 'razorpay', ...rz, PAYMENT_PROVIDER_MODE: 'test', RAZORPAY_KEY_ID: 'rzp_live_AbCdEf123456' }).error?.message).toMatch(/does not match/);
  });
  it('bounds the webhook body and provider timeout', () => {
    expect(schema.validate({ ...base, PAYMENT_PROVIDER_TIMEOUT_MS: 10 }).error).toBeDefined();
    expect(schema.validate({ ...base, PAYMENT_WEBHOOK_MAX_BYTES: 10_000_000 }).error).toBeDefined();
  });
});
