import { envValidationSchema as schema } from './env.validation';

const base = {
  DB_HOST: 'h', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_DATABASE: 'd', REDIS_HOST: 'r', JWT_SECRET: 'x'.repeat(32),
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
    expect(schema.validate({ ...base, NODE_ENV: 'production' }).error?.message).toMatch(/MFA_ENCRYPTION_KEY/);
    expect(schema.validate({ ...base, NODE_ENV: 'production', MFA_ENCRYPTION_KEY: 'k'.repeat(32) }).error).toBeUndefined();
    expect(schema.validate({ ...base, NODE_ENV: 'production', AUTH_TOTP_ENABLED: 'false' }).error).toBeUndefined();
  });
});
