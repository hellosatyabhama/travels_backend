import { ConfigService } from '@nestjs/config';
import { PickupCodeService } from '../../src/modules/trips/pickup-code.service';

const KEY = 'unit-test-only-pickup-key-0123456789abcdef0123456789';
const svc = (env: Record<string, string | undefined> = { PICKUP_OTP_KEY: KEY }) => new PickupCodeService({ get: (k: string) => env[k] } as unknown as ConfigService);
const T1 = '11111111-1111-4111-8111-111111111111'; const T2 = '22222222-2222-4222-8222-222222222222';

describe('PickupCodeService (Phase 15.6)', () => {
  it('derives a 6-digit code deterministically and differently per trip and generation', () => {
    const s = svc();
    expect(s.codeFor(T1, 1)).toMatch(/^\d{6}$/);
    expect(s.codeFor(T1, 1)).toBe(s.codeFor(T1, 1));
    const seen = new Set(Array.from({ length: 200 }, (_, g) => s.codeFor(T1, g)));
    expect(seen.size).toBeGreaterThan(150); // a bounded 6-digit space collides rarely, never systematically
    expect(new Set([s.codeFor(T1, 1), s.codeFor(T2, 1), s.codeFor(T1, 2)]).size).toBeGreaterThanOrEqual(2);
  });
  it('depends on the key: another key derives other codes', () => {
    expect(svc().codeFor(T1, 1) === svc({ PICKUP_OTP_KEY: 'a-completely-different-pickup-key-0123456789abcdef' }).codeFor(T1, 1)).toBe(false);
  });
  it('verifies in constant time against a stored hex verifier and binds the code to trip and generation', () => {
    const s = svc();
    const h = (s as any).verifier(T1, 3, s.codeFor(T1, 3)) as string;
    expect(h).toMatch(/^[0-9a-f]{64}$/); expect(h).not.toContain(s.codeFor(T1, 3));
    expect(s.matches(T1, 3, h, s.codeFor(T1, 3))).toBe(true);
    expect(s.matches(T1, 3, h, '000000') && s.codeFor(T1, 3) !== '000000').toBe(false);
    expect(s.matches(T2, 3, h, s.codeFor(T1, 3))).toBe(false); // another trip
    expect(s.matches(T1, 4, h, s.codeFor(T1, 3))).toBe(false); // an older generation
    expect(s.matches(T1, 3, 'not-hex', s.codeFor(T1, 3))).toBe(false);
  });
  it('fails closed without a key of at least 32 characters', () => {
    for (const env of [{}, { PICKUP_OTP_KEY: 'short' }]) expect(() => svc(env).codeFor(T1, 1)).toThrow(/PICKUP_VERIFICATION_NOT_CONFIGURED/);
  });
  it('uses configurable limits with safe technical defaults', () => {
    expect([svc().ttlMinutes(), svc().maxAttempts()]).toEqual([60, 5]);
    const s = svc({ PICKUP_OTP_KEY: KEY, PICKUP_OTP_TTL_MINUTES: '15', PICKUP_OTP_MAX_ATTEMPTS: '3' });
    expect([s.ttlMinutes(), s.maxAttempts()]).toEqual([15, 3]);
  });
});
