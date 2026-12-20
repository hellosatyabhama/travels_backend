import { ConfigService } from '@nestjs/config';
import { envValidationSchema as schema } from '../../config/env.validation';
import { FinanceConfig } from './finance.config';
import { requirePayoutLimits } from './finance-support';

const cfg = (o: Record<string, string>) => new FinanceConfig(new ConfigService(o));
const base = { DB_HOST: 'h', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_DATABASE: 'd', REDIS_HOST: 'r', JWT_SECRET: 'x'.repeat(32) };
const code = (o: Record<string, string>) => { try { requirePayoutLimits(cfg(o)); return 'OK'; } catch (e: any) { return e.getResponse().code as string; } };

describe('mandatory payout limits (D-FIN-17/28)', () => {
  it('missing or partially configured limits block, and an unset maximum is never unlimited', () => {
    expect(code({})).toBe('PAYOUT_LIMITS_UNCONFIGURED');
    expect(code({ FINANCE_MIN_PAYOUT_MINOR: '', FINANCE_MAX_PAYOUT_MINOR: '' })).toBe('PAYOUT_LIMITS_UNCONFIGURED');
    expect(code({ FINANCE_MIN_PAYOUT_MINOR: '100' })).toBe('PAYOUT_LIMITS_UNCONFIGURED');
    expect(code({ FINANCE_MAX_PAYOUT_MINOR: '100000' })).toBe('PAYOUT_LIMITS_UNCONFIGURED');
    expect(code({ FINANCE_MIN_PAYOUT_MINOR: '   ', FINANCE_MAX_PAYOUT_MINOR: '100000' })).toBe('PAYOUT_LIMITS_UNCONFIGURED');
  });
  it('invalid values block: negative, zero, decimals, exponent, text, leading zero, out of range, min above max', () => {
    for (const bad of ['-1', '0', '1.5', '1e3', 'abc', '007', '1000000000000000', '99999999999999999999']) {
      expect(code({ FINANCE_MIN_PAYOUT_MINOR: bad, FINANCE_MAX_PAYOUT_MINOR: '100000' })).toBe('PAYOUT_LIMITS_INVALID');
      expect(code({ FINANCE_MIN_PAYOUT_MINOR: '100', FINANCE_MAX_PAYOUT_MINOR: bad })).toBe('PAYOUT_LIMITS_INVALID');
    }
    expect(code({ FINANCE_MIN_PAYOUT_MINOR: '500', FINANCE_MAX_PAYOUT_MINOR: '499' })).toBe('PAYOUT_LIMITS_INVALID');
  });
  it('valid limits are returned as exact integers (min may equal max)', () => {
    expect(cfg({ FINANCE_MIN_PAYOUT_MINOR: '100', FINANCE_MAX_PAYOUT_MINOR: '500000' }).payoutLimits()).toEqual({ ok: true, min: 100n, max: 500000n });
    expect(code({ FINANCE_MIN_PAYOUT_MINOR: '250', FINANCE_MAX_PAYOUT_MINOR: '250' })).toBe('OK');
    expect(cfg({ FINANCE_MIN_PAYOUT_MINOR: '1', FINANCE_MAX_PAYOUT_MINOR: '999999999999999' }).payoutLimits()).toMatchObject({ ok: true, max: 999999999999999n });
  });
  it('startup validation: unset is allowed (payouts stay blocked), partial / zero / negative / decimal / inverted values are refused', () => {
    expect(schema.validate(base).error).toBeUndefined();
    expect(schema.validate({ ...base, FINANCE_MIN_PAYOUT_MINOR: '100', FINANCE_MAX_PAYOUT_MINOR: '5000' }).error).toBeUndefined();
    expect(schema.validate({ ...base, FINANCE_MIN_PAYOUT_MINOR: '100' }).error?.message).toMatch(/set together/);
    expect(schema.validate({ ...base, FINANCE_MAX_PAYOUT_MINOR: '100' }).error?.message).toMatch(/set together/);
    for (const bad of ['0', '-5', '1.5', '1e3', 'x']) expect(schema.validate({ ...base, FINANCE_MIN_PAYOUT_MINOR: bad, FINANCE_MAX_PAYOUT_MINOR: '5000' }).error).toBeDefined();
    expect(schema.validate({ ...base, FINANCE_MIN_PAYOUT_MINOR: '500', FINANCE_MAX_PAYOUT_MINOR: '100' }).error?.message).toMatch(/must not be below/);
  });
});
