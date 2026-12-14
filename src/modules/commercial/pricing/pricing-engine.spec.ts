import { calculateFare, inNightWindow, PricingError, roundDiv, type FareInput, type TariffParams } from './pricing-engine';

/** Synthetic numbers only: they are test fixtures, not tariffs. */
const base: TariffParams = {
  baseFareMinor: 10000n, perKmMinor: 1250n, perHourMinor: 0n, minimumBillingMinor: 0n, includedKm: null, includedHours: null, minKmPerDay: null,
  extraKmMinor: 0n, extraHourMinor: 0n, driverAllowancePerDayMinor: 0n, nightWindowStart: null, nightWindowEnd: null, nightChargeMinor: 0n,
  waitingFreeMinutes: 0, waitingPerMinuteMinor: 0n, tollHandling: 'payable_at_actual', parkingHandling: 'payable_at_actual', platformFeeMinor: 0n,
};
const pickup = new Date('2030-01-10T04:30:00Z'); // 10:00 IST
const input = (over: Partial<FareInput> = {}, t: Partial<TariffParams> = {}): FareInput => ({
  billingBasis: 'distance', tariff: { ...base, ...t }, distanceKmHundredths: 12050n, pickupAt: pickup, endAt: new Date(pickup.getTime() + 3 * 3600_000), days: 1,
  taxMode: 'none', taxRates: [], promotion: null, ...over,
});

describe('pricing engine', () => {
  it('rounds half-up and reconciles lines with totals', () => {
    const r = calculateFare(input()); // 120.50 km x 12.50 = 1506.25 -> 150625 paise exactly
    const distance = r.lines.find((l) => l.componentCode === 'distance_charge')!;
    expect(distance.amountMinor).toBe(150625n);
    expect(r.subtotalMinor).toBe(160625n);
    const counted = r.lines.filter((l) => l.countsTowardTotal).reduce((a, l) => a + l.amountMinor, 0n);
    expect(counted).toBe(r.totalMinor);
    expect(r.totalMinor).toBe(r.subtotalMinor - r.discountMinor + r.taxMinor);
  });
  it('never emits a non-positive quantity (the schema requires > 0), including informational lines', () => {
    const r = calculateFare(input({}, { tollHandling: 'included', waitingPerMinuteMinor: 10n, waitingFreeMinutes: 0, extraKmMinor: 5n, extraHourMinor: 5n }));
    expect(r.lines.length).toBeGreaterThan(0);
    for (const l of r.lines) expect(Number(l.quantity)).toBeGreaterThan(0);
  });
  it('rounds a half paisa up and a lower fraction down', () => {
    expect(roundDiv(5n, 2n)).toBe(3n);
    expect(roundDiv(4n, 3n)).toBe(1n);
    expect(roundDiv(7n, 3n)).toBe(2n);
    const r = calculateFare(input({ distanceKmHundredths: 1n }, { baseFareMinor: 0n, perKmMinor: 50n })); // 0.01 km x 0.50 = 0.005 paise -> 1 paise? 50*1/100 = 0.5 -> 1
    expect(r.lines.find((l) => l.componentCode === 'distance_charge')!.amountMinor).toBe(1n);
  });
  it('is deterministic', () => {
    expect(JSON.stringify(calculateFare(input(), ), (_, v) => (typeof v === 'bigint' ? v.toString() : v)))
      .toBe(JSON.stringify(calculateFare(input()), (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
  });
  it('charges only the distance beyond the included km and honours the daily minimum', () => {
    expect(calculateFare(input({}, { includedKm: 100 })).lines.find((l) => l.componentCode === 'distance_charge')!.quantity).toBe('20.50');
    const r = calculateFare(input({ distanceKmHundredths: 5000n, days: 2 }, { minKmPerDay: 100 }));
    expect(r.billableKmHundredths).toBe(20000n);
  });
  it('tops up to the minimum fare with a visible line', () => {
    const r = calculateFare(input({ distanceKmHundredths: 100n }, { minimumBillingMinor: 90000n }));
    expect(r.lines.find((l) => l.description === 'Minimum fare adjustment')).toBeDefined();
    expect(r.subtotalMinor).toBe(90000n);
  });
  it('adds the night charge once for a window that crosses midnight', () => {
    expect(inNightWindow(23 * 60, '22:00', '06:00')).toBe(true);
    expect(inNightWindow(5 * 60 + 59, '22:00', '06:00')).toBe(true);
    expect(inNightWindow(6 * 60, '22:00', '06:00')).toBe(false);
    const night = new Date('2030-01-10T17:00:00Z'); // 22:30 IST
    const r = calculateFare(input({ pickupAt: night, endAt: new Date(night.getTime() + 3600_000) }, { nightWindowStart: '22:00', nightWindowEnd: '06:00', nightChargeMinor: 20000n }));
    expect(r.lines.filter((l) => l.componentCode === 'night_charge')).toHaveLength(1);
  });
  it('never shows toll, parking or waiting as a guaranteed zero', () => {
    const r = calculateFare(input({}, { waitingPerMinuteMinor: 200n, waitingFreeMinutes: 15 }));
    for (const c of ['toll', 'parking', 'waiting_charge'] as const) {
      const l = r.lines.find((x) => x.componentCode === c)!;
      expect(l.chargeStatus).toBe('payable_at_actual');
      expect(l.countsTowardTotal).toBe(false);
    }
  });
  it('prices hourly packages and refuses a missing package', () => {
    const t = { baseFareMinor: 0n, perHourMinor: 30000n, extraKmMinor: 1500n };
    const r = calculateFare(input({ billingBasis: 'package', package: { name: 'P', includedHours: 4, includedKm: 40, includedDays: null }, distanceKmHundredths: 0n }, t));
    expect(r.subtotalMinor).toBe(120000n);
    expect(() => calculateFare(input({ billingBasis: 'package', package: null }, t))).toThrow(PricingError);
  });
  it('caps a discount by its maximum and by the subtotal', () => {
    const p = { id: 'p', code: 'X', discountType: 'percent' as const, discountBps: 5000, discountAmountMinor: null, maxDiscountMinor: 5000n, minBookingAmountMinor: 0n };
    expect(calculateFare(input({ promotion: p })).discountMinor).toBe(5000n);
    const flat = { ...p, discountType: 'flat' as const, discountBps: null, discountAmountMinor: 9_000_000n, maxDiscountMinor: null };
    const r = calculateFare(input({ promotion: flat }));
    expect(r.totalMinor).toBe(0n);
    expect(r.discountMinor).toBe(r.subtotalMinor);
  });
  it('refuses a promotion below its minimum', () => {
    const p = { id: 'p', code: 'X', discountType: 'flat' as const, discountBps: null, discountAmountMinor: 100n, maxDiscountMinor: null, minBookingAmountMinor: 99_999_999n };
    expect(() => calculateFare(input({ promotion: p }))).toThrow(/PROMOTION_MINIMUM_NOT_MET/);
  });
  it('applies exclusive tax to subtotal minus discount, one rounded line per rate', () => {
    const r = calculateFare(input({ taxMode: 'exclusive', taxRates: [{ id: 'b', code: 'B', name: 'B', rateBps: 250 }, { id: 'a', code: 'A', name: 'A', rateBps: 250 }] }));
    const tax = r.lines.filter((l) => l.lineKind === 'tax');
    expect(tax.map((l) => l.taxRateId)).toEqual(['a', 'b']);
    expect(r.taxMinor).toBe(tax.reduce((a, l) => a + l.amountMinor, 0n));
    expect(r.totalMinor).toBe(r.subtotalMinor + r.taxMinor);
  });
  it('fails closed on overflow and on an empty tariff', () => {
    expect(() => calculateFare(input({ distanceKmHundredths: 10n ** 15n }))).toThrow(/PRICE_OVERFLOW/);
    expect(() => calculateFare(input({ distanceKmHundredths: 0n }, { baseFareMinor: 0n }))).toThrow(/TARIFF_INCOMPLETE/);
  });
});
