import { envValidationSchema as schema } from './env.validation';

const base = { DB_HOST: 'h', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_DATABASE: 'd', REDIS_HOST: 'r', JWT_SECRET: 'x'.repeat(32) };

describe('env validation (dispatch, trips and pickup verification)', () => {
  it('defaults are safe: no acceptance window, no expiry worker, advance-only dispatch, no pickup key', () => {
    const { error, value } = schema.validate(base);
    expect(error).toBeUndefined();
    expect(value).toMatchObject({ ASSIGNMENT_EXPIRY_WORKER_ENABLED: false, DISPATCH_REQUIRE_FULL_PAYMENT: false, PICKUP_OTP_TTL_MINUTES: 60, PICKUP_OTP_MAX_ATTEMPTS: 5 });
    expect(value.ASSIGNMENT_ACCEPT_WINDOW_MINUTES).toBeUndefined(); // no commercial default (DX-01)
    expect(value.PICKUP_OTP_KEY).toBeUndefined();
  });
  it('refuses a pickup key shorter than 32 characters at start-up, and accepts a long one or none', () => {
    expect(schema.validate({ ...base, PICKUP_OTP_KEY: 'short' }).error).toBeDefined();
    expect(schema.validate({ ...base, PICKUP_OTP_KEY: 'k'.repeat(31) }).error).toBeDefined();
    expect(schema.validate({ ...base, PICKUP_OTP_KEY: 'k'.repeat(32) }).error).toBeUndefined();
    expect(schema.validate({ ...base }).error).toBeUndefined(); // absent: the service fails closed at run time instead
  });
  it('bounds the numeric settings', () => {
    for (const bad of [{ PICKUP_OTP_TTL_MINUTES: 0 }, { PICKUP_OTP_TTL_MINUTES: 1441 }, { PICKUP_OTP_MAX_ATTEMPTS: 0 }, { PICKUP_OTP_MAX_ATTEMPTS: 21 }, { ASSIGNMENT_ACCEPT_WINDOW_MINUTES: 0 }, { ASSIGNMENT_ACCEPT_WINDOW_MINUTES: 10081 }, { ASSIGNMENT_ACCEPT_WINDOW_MINUTES: 1.5 }]) {
      expect(schema.validate({ ...base, ...bad }).error).toBeDefined();
    }
    expect(schema.validate({ ...base, PICKUP_OTP_TTL_MINUTES: 15, PICKUP_OTP_MAX_ATTEMPTS: 3, ASSIGNMENT_ACCEPT_WINDOW_MINUTES: 30, ASSIGNMENT_EXPIRY_WORKER_ENABLED: 'true' }).error).toBeUndefined();
  });
});
