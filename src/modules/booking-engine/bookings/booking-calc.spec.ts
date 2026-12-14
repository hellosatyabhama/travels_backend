import { computeCancellation, computeReschedule, hoursBefore, pickTier, type FrozenRule } from './booking-calc';

const cancel: FrozenRule[] = [
  { minHoursBeforePickup: 0, maxHoursBeforePickup: 24, chargeType: 'percent_of_paid', chargeBps: 5000, refundableBps: 10000 },
  { minHoursBeforePickup: 24, maxHoursBeforePickup: 72, chargeType: 'flat', chargeAmountMinor: 20000, refundableBps: 10000 },
  { minHoursBeforePickup: 72, maxHoursBeforePickup: null, chargeType: 'none', refundableBps: 10000 },
];
const resched: FrozenRule[] = [
  { minHoursBeforePickup: 0, maxHoursBeforePickup: 12, isAllowed: false, feeType: 'none' },
  { minHoursBeforePickup: 12, maxHoursBeforePickup: 48, isAllowed: true, feeType: 'percent_of_total', feeBps: 1050, maxReschedules: 2 },
  { minHoursBeforePickup: 48, maxHoursBeforePickup: null, isAllowed: true, feeType: 'none' },
];

describe('policy tiers', () => {
  it('uses half-open tiers: the boundary belongs to the upper tier', () => {
    expect(pickTier(cancel, 23.999)?.minHoursBeforePickup).toBe(0);
    expect(pickTier(cancel, 24)?.minHoursBeforePickup).toBe(24);
    expect(pickTier(cancel, 72)?.minHoursBeforePickup).toBe(72);
    expect(pickTier(cancel, 10_000)?.minHoursBeforePickup).toBe(72);
  });
  it('treats a passed pickup as the first tier and finds no tier in an incomplete policy', () => {
    expect(pickTier(cancel, -5)?.minHoursBeforePickup).toBe(0);
    expect(pickTier([{ minHoursBeforePickup: 10, maxHoursBeforePickup: null }], 3)).toBeNull();
  });
  it('measures hours before pickup as a fraction', () => {
    expect(hoursBefore(new Date('2030-01-02T00:00:00Z'), new Date('2030-01-01T12:00:00Z'))).toBe(12);
    expect(hoursBefore(new Date('2030-01-01T00:00:00Z'), new Date('2030-01-01T00:30:00Z'))).toBe(-0.5);
  });
});

describe('cancellation calculation (integer paise, half-up)', () => {
  it('charges nothing on an unpaid booking whatever the tier', () => {
    for (const h of [1, 30, 100]) expect(computeCancellation(cancel, h, 105000n, 0n)).toMatchObject({ chargeMinor: 0n, refundableMinor: 0n, refundEligibility: 'none' });
  });
  it('applies a percentage of what was paid and refunds the rest', () => {
    const r = computeCancellation(cancel, 5, 105000n, 33333n);
    expect(r.chargeMinor).toBe(16667n); // 33333 x 50% = 16666.5 -> half-up
    expect(r.refundableMinor).toBe(16666n);
    expect(r.chargeMinor + r.refundableMinor).toBe(33333n);
    expect(r.refundEligibility).toBe('partial');
  });
  it('never charges more than was paid and refunds in full when no charge applies', () => {
    expect(computeCancellation(cancel, 30, 105000n, 5000n)).toMatchObject({ chargeMinor: 5000n, refundableMinor: 0n, refundEligibility: 'none' });
    expect(computeCancellation(cancel, 100, 105000n, 52500n)).toMatchObject({ chargeMinor: 0n, refundableMinor: 52500n, refundEligibility: 'full' });
  });
  it('is exact for large amounts (no floating point)', () => {
    const big = 999_999_999_999n;
    const r = computeCancellation([{ minHoursBeforePickup: 0, maxHoursBeforePickup: null, chargeType: 'percent_of_total', chargeBps: 3333, refundableBps: 10000 }], 1, big, big);
    expect(r.chargeMinor).toBe((big * 3333n + 5000n) / 10000n);
    expect(r.chargeMinor + r.refundableMinor).toBe(big);
  });
  it('shares refundableBps of the remainder', () => {
    const r = computeCancellation([{ minHoursBeforePickup: 0, maxHoursBeforePickup: null, chargeType: 'none', refundableBps: 5000 }], 1, 1000n, 1001n);
    expect(r.refundableMinor).toBe(501n); // 1001 x 50% = 500.5 -> 501
    expect(r.refundEligibility).toBe('partial');
  });
  it('returns nothing for an incomplete policy', () => {
    expect(computeCancellation([{ minHoursBeforePickup: 5, maxHoursBeforePickup: null, chargeType: 'none', refundableBps: 10000 }], 1, 1000n, 1000n).refundEligibility).toBe('none');
  });
});

describe('rescheduling calculation', () => {
  it('refuses inside a tier that does not allow it and when no tier matches', () => {
    expect(computeReschedule(resched, 6, 100000n).allowed).toBe(false);
    expect(computeReschedule([{ minHoursBeforePickup: 10, maxHoursBeforePickup: null, isAllowed: true, feeType: 'none' }], 2, 100n).allowed).toBe(false);
  });
  it('computes a percentage fee half-up and reports the change limit', () => {
    const r = computeReschedule(resched, 20, 99999n);
    expect(r).toMatchObject({ allowed: true, feeMinor: 10500n, maxReschedules: 2 }); // 99999 x 10.5% = 10499.895 -> 10500
  });
  it('is free in a tier without a fee', () => {
    expect(computeReschedule(resched, 100, 99999n)).toMatchObject({ allowed: true, feeMinor: 0n, maxReschedules: null });
  });
});
