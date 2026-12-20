import { allocate, divRound, financialYearOf, MoneyError, percentOf, sumMinor, toMinor, toNonNegativeMinor } from './money';
import { splitTax, validateComponents } from '../billing/billing.service';
import { commissionOf, resolveBeneficiary } from '../earnings/earnings.service';
import { DisabledPayoutProvider, MockPayoutProvider } from '../payouts/provider/payout-provider';

describe('financial arithmetic (integer minor units)', () => {
  it('parses only safe integers and refuses floats, scientific notation and oversized values', () => {
    expect(toMinor('123')).toBe(123n); expect(toMinor(5)).toBe(5n); expect(toMinor(7n)).toBe(7n);
    for (const bad of [1.5, '1.5', '1e3', 'abc', null, undefined, NaN, Number.MAX_SAFE_INTEGER + 2, '9999999999999999999']) expect(() => toMinor(bad)).toThrow(MoneyError);
    expect(() => toNonNegativeMinor(-1)).toThrow(MoneyError); expect(() => toNonNegativeMinor('1000000000000001')).toThrow(/too large/);
  });
  it('rounds explicitly and symmetrically, with no default mode', () => {
    expect(divRound(5n, 2n, 'half_up')).toBe(3n); expect(divRound(5n, 2n, 'floor')).toBe(2n); expect(divRound(5n, 2n, 'ceil')).toBe(3n);
    expect(divRound(-5n, 2n, 'half_up')).toBe(-3n); expect(divRound(-5n, 2n, 'floor')).toBe(-3n); expect(divRound(-5n, 2n, 'ceil')).toBe(-2n);
    expect(divRound(4n, 3n, 'half_up')).toBe(1n); expect(divRound(10n, 5n, 'floor')).toBe(2n);
    expect(percentOf(105000n, 1000, 'half_up')).toBe(10500n); expect(percentOf(1n, 5000, 'half_up')).toBe(1n); expect(percentOf(1n, 4999, 'half_up')).toBe(0n);
    expect(() => percentOf(1n, 10001, 'half_up')).toThrow(MoneyError); expect(() => divRound(1n, 0n, 'floor')).toThrow(MoneyError);
  });
  it('is exact beyond the safe-integer range', () => {
    const big = 900_000_000_000_000n; expect(percentOf(big, 3333, 'floor')).toBe((big * 3333n) / 10000n); expect(sumMinor([big, big])).toBe(1_800_000_000_000_000n);
  });
  it('allocation always adds up to the total, whatever the split', () => {
    for (const total of [0n, 1n, 2n, 3n, 100n, 105000n, 999_999_999_999n]) for (const shares of [[10000], [5000, 5000], [3333, 3333, 3334], [1, 9999], [2500, 2500, 2500, 2500]]) {
      const parts = allocate(total, shares); expect(sumMinor(parts)).toBe(total); expect(parts.every((p) => p >= 0n)).toBe(true);
    }
    expect(() => allocate(10n, [5000, 4000])).toThrow(MoneyError); expect(() => allocate(10n, [])).toThrow(MoneyError); expect(() => allocate(10n, [-1, 10001])).toThrow(MoneyError);
  });
  it('derives the financial year (April-March, India time) at the boundary', () => {
    expect(financialYearOf(new Date('2026-03-31T18:29:59Z'))).toBe('2025-26'); // 23:59:59 IST on 31 March
    expect(financialYearOf(new Date('2026-03-31T18:30:00Z'))).toBe('2026-27'); // 00:00 IST on 1 April
    expect(financialYearOf(new Date('2026-12-17T00:00:00Z'))).toBe('2026-27');
  });
});

describe('tax policy components (no rates, no applicability inside the system)', () => {
  const ok = [{ type: 'cgst', shareBps: 5000, rateBps: 250 }, { type: 'sgst', shareBps: 5000, rateBps: 250 }];
  it('accepts shares that add up and splits the booking\'s frozen tax exactly', () => {
    const c = validateComponents('split_booking_tax', ok);
    const parts = splitTax(5001n, 100001n, c); expect(sumMinor(parts.map((p) => p.taxMinor))).toBe(5001n); expect(sumMinor(parts.map((p) => p.taxableMinor))).toBe(100001n);
  });
  it('refuses missing components, bad shares, duplicate and unknown types, and components on a no-tax policy', () => {
    expect(() => validateComponents('split_booking_tax', [])).toThrow(/TAX_COMPONENTS_INVALID/);
    expect(() => validateComponents('split_booking_tax', [{ type: 'cgst', shareBps: 6000, rateBps: 250 }])).toThrow(/TAX_SHARES_INVALID/);
    expect(() => validateComponents('split_booking_tax', [{ type: 'cgst', shareBps: 5000, rateBps: 1 }, { type: 'cgst', shareBps: 5000, rateBps: 1 }])).toThrow(/unique/);
    expect(() => validateComponents('split_booking_tax', [{ type: 'vat', shareBps: 10000, rateBps: 1 }])).toThrow(/TAX_COMPONENTS_INVALID/);
    expect(() => validateComponents('split_booking_tax', [{ type: 'cgst', shareBps: 10000, rateBps: 1.5 }])).toThrow(/TAX_COMPONENTS_INVALID/);
    expect(() => validateComponents('no_tax_approved', ok)).toThrow(/TAX_COMPONENTS_NOT_ALLOWED/);
    expect(validateComponents('no_tax_approved', undefined)).toEqual([]);
  });
});

describe('beneficiary and commission', () => {
  it('chooses exactly one beneficiary', () => {
    expect(resolveBeneficiary('driver_direct', { driverId: 'd', vehicleFleetPartnerId: 'p' })).toEqual({ type: 'driver', driverId: 'd' });
    expect(resolveBeneficiary('owner_beneficiary', { driverId: 'd', vehicleFleetPartnerId: 'p' })).toEqual({ type: 'fleet_partner', fleetPartnerId: 'p' });
    expect(resolveBeneficiary('owner_beneficiary', { driverId: 'd', vehicleFleetPartnerId: null })).toEqual({ type: 'driver', driverId: 'd' });
  });
  it('commission is a rounded percentage plus a flat fee and never exceeds the gross', () => {
    expect(commissionOf(105000n, { commissionBps: 1000, flatFeeMinor: 0n }, 'half_up')).toBe(10500n);
    expect(commissionOf(105000n, { commissionBps: 1000, flatFeeMinor: 500n }, 'half_up')).toBe(11000n);
    expect(commissionOf(100n, { commissionBps: 10000, flatFeeMinor: 50n }, 'half_up')).toBe(100n);
    expect(commissionOf(999n, { commissionBps: 333, flatFeeMinor: 0n }, 'floor')).toBe(33n); expect(commissionOf(999n, { commissionBps: 333, flatFeeMinor: 0n }, 'ceil')).toBe(34n);
  });
});

describe('payout providers', () => {
  const req = (key: string) => ({ payoutReference: 'PO-1', idempotencyKey: key, amountMinor: 100n, currency: 'INR', destination: { type: 'upi' as const, holderName: 'T', upiId: 'a@b' } as any });
  it('the disabled provider can never send', async () => {
    const p = new DisabledPayoutProvider(); expect(p.isAvailable()).toBe(false);
    const r = await p.initiate(); expect(r.outcome).not.toBe('succeeded');
  });
  it('the mock provider is idempotent per key and scriptable', async () => {
    const m = new MockPayoutProvider();
    const a = await m.initiate(req('k1')); const b = await m.initiate(req('k1'));
    expect(a.outcome).toBe('succeeded'); expect(b.outcome).toBe('succeeded'); expect((a as any).providerReference).toBe((b as any).providerReference);
    m.script('k2', 'timeout_after_accept'); expect((await m.initiate(req('k2'))).outcome).toBe('unknown');
    expect(await m.status('k2')).toMatchObject({ found: true, outcome: 'succeeded' }); expect(await m.status('never')).toEqual({ found: false });
    m.script('k3', 'retryable'); expect((await m.initiate(req('k3'))).outcome).toBe('retryable');
    m.script('k4', 'fail'); expect((await m.initiate(req('k4'))).outcome).toBe('failed');
  });
});
