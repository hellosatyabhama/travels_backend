import { MAX_MINOR_BIG, istMinutes } from '../pure';

/**
 * Central, deterministic fare calculation (Phase 12). Pure: no database, no clock, no I/O; the same input always gives the same
 * output, in the same line order. It creates no payment, hold, booking, assignment or invoice.
 *
 * Money: every amount is a `bigint` number of paise. Each derived amount is rounded HALF-UP to a whole paisa on its own, and totals
 * are the sums of the rounded lines, so the lines always reconcile exactly with the totals (the database re-checks this at commit).
 *
 * Rules (engineering defaults, documented in docs/commercial/pricing-architecture.md):
 *  - distance / multi_day: base fare + distance charge on the km beyond `includedKm` (billable km = configured route legs, raised to
 *    `minKmPerDay x days` when set) + driver allowance per calendar day (Asia/Kolkata)
 *  - hourly / package: base fare + per-hour rate x package hours + allowance per day; extra km / extra hour are shown as payable at actual
 *  - night charge once when the pickup or the estimated end falls in the configured window
 *  - minimum billing tops up base + distance + hourly with a visible "minimum fare adjustment" line
 *  - waiting, toll and parking never appear as guaranteed zero: they are shown with their real status (included / payable at actual)
 *  - promotion discount is capped by its maximum and by the subtotal, so a payable amount can never go negative
 *  - tax lines come only from the rates the caller passes (mode `exclusive`) and apply to subtotal minus discount
 */
export const ENGINE_VERSION = 1;

export type BillingBasis = 'distance' | 'hourly' | 'package' | 'multi_day';
export type ChargeStatus = 'included' | 'estimated' | 'payable_at_actual';
export type Handling = 'included' | 'estimated' | 'payable_at_actual';

export interface TariffParams {
  baseFareMinor: bigint;
  perKmMinor: bigint;
  perHourMinor: bigint;
  minimumBillingMinor: bigint;
  includedKm: number | null;
  includedHours: number | null;
  minKmPerDay: number | null;
  extraKmMinor: bigint;
  extraHourMinor: bigint;
  driverAllowancePerDayMinor: bigint;
  nightWindowStart: string | null; // 'HH:MM[:SS]'
  nightWindowEnd: string | null;
  nightChargeMinor: bigint;
  waitingFreeMinutes: number;
  waitingPerMinuteMinor: bigint;
  tollHandling: Handling;
  parkingHandling: Handling;
  platformFeeMinor: bigint;
}
export interface PackageParams { name: string; includedHours: number | null; includedKm: number | null; includedDays: number | null }
export interface PromotionParams {
  id: string; code: string; discountType: 'percent' | 'flat'; discountBps: number | null; discountAmountMinor: bigint | null;
  maxDiscountMinor: bigint | null; minBookingAmountMinor: bigint;
}
export interface TaxRateParams { id: string; code: string; name: string; rateBps: number }

export interface FareInput {
  billingBasis: BillingBasis;
  tariff: TariffParams;
  package?: PackageParams | null;
  /** Sum of the configured route legs, in hundredths of a kilometre (0 when the service has no route). */
  distanceKmHundredths: bigint;
  pickupAt: Date;
  endAt: Date;
  /** Calendar days (Asia/Kolkata, inclusive) the journey spans; at least 1. */
  days: number;
  taxMode: 'none' | 'exclusive';
  taxRates: TaxRateParams[];
  promotion?: PromotionParams | null;
}

export type ComponentCode = 'base_fare' | 'distance_charge' | 'hourly_charge' | 'extra_km_charge' | 'extra_hour_charge' | 'driver_allowance'
  | 'night_charge' | 'waiting_charge' | 'toll' | 'parking' | 'surcharge' | 'platform_fee' | 'tax' | 'promo_discount';

export interface FareLine {
  componentCode: ComponentCode;
  lineKind: 'charge' | 'discount' | 'tax';
  chargeStatus: ChargeStatus;
  countsTowardTotal: boolean;
  description: string;
  /** Decimal string (up to 3 places). */
  quantity: string;
  unitAmountMinor: bigint;
  amountMinor: bigint;
  taxRateId?: string;
  taxRateBps?: number;
}
export interface FareResult {
  currency: 'INR';
  lines: FareLine[];
  subtotalMinor: bigint;
  discountMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
  billableKmHundredths: bigint;
  days: number;
  engineVersion: number;
}

export class PricingError extends Error {
  constructor(readonly code: string, message: string) { super(`${code}: ${message}`); this.name = 'PricingError'; }
}

/** Half-up integer division for non-negative operands. */
export function roundDiv(num: bigint, den: bigint): bigint {
  if (num < 0n || den <= 0n) throw new PricingError('PRICE_INVALID', 'negative amount or non-positive divisor');
  return (num * 2n + den) / (den * 2n);
}
const guard = (v: bigint): bigint => {
  if (v < 0n) throw new PricingError('PRICE_INVALID', 'a calculated amount is negative');
  if (v > MAX_MINOR_BIG) throw new PricingError('PRICE_OVERFLOW', 'a calculated amount exceeds the supported range');
  return v;
};
const hundredths = (h: bigint): string => `${h / 100n}.${String(h % 100n).padStart(2, '0')}`;
const timeToMinutes = (t: string): number => { const [h, m] = t.split(':'); return Number(h) * 60 + Number(m); };

/** Start inclusive, end exclusive; a window whose start is after its end crosses midnight. */
export function inNightWindow(minutesOfDay: number, start: string, end: string): boolean {
  const s = timeToMinutes(start); const e = timeToMinutes(end);
  if (s === e) return false;
  return s < e ? minutesOfDay >= s && minutesOfDay < e : minutesOfDay >= s || minutesOfDay < e;
}

export function calculateFare(input: FareInput): FareResult {
  const t = input.tariff;
  const lines: FareLine[] = [];
  const charge = (componentCode: ComponentCode, description: string, quantity: string, unit: bigint, amount: bigint, status: ChargeStatus = 'included', counts = true) =>
    lines.push({ componentCode, lineKind: 'charge', chargeStatus: status, countsTowardTotal: counts, description, quantity, unitAmountMinor: unit, amountMinor: guard(amount) });
  const days = BigInt(Math.max(1, input.days));
  const byPackage = input.billingBasis === 'hourly' || input.billingBasis === 'package';
  let billableKm = 0n;
  let fareSum = 0n; // base + distance + hourly, the amount the minimum fare is measured against

  if (t.baseFareMinor > 0n) { charge('base_fare', 'Base fare', '1', t.baseFareMinor, t.baseFareMinor); fareSum += t.baseFareMinor; }

  if (byPackage) {
    const p = input.package;
    if (!p) throw new PricingError('PACKAGE_REQUIRED', 'this service type is priced per package');
    if (t.perHourMinor > 0n) {
      if (!p.includedHours) throw new PricingError('TARIFF_PACKAGE_MISMATCH', 'the tariff has an hourly rate but the package has no included hours');
      const hours = BigInt(p.includedHours);
      const amount = t.perHourMinor * hours;
      charge('hourly_charge', `Package ${p.name}: ${p.includedHours} h`, String(p.includedHours), t.perHourMinor, amount);
      fareSum += amount;
    }
    if (t.extraKmMinor > 0n) charge('extra_km_charge', `Beyond the package distance${p.includedKm ? ` of ${p.includedKm} km` : ''}: per km, charged at actual`, '1', t.extraKmMinor, 0n, 'payable_at_actual', false);
    if (t.extraHourMinor > 0n) charge('extra_hour_charge', `Beyond the package duration${p.includedHours ? ` of ${p.includedHours} h` : ''}: per hour, charged at actual`, '1', t.extraHourMinor, 0n, 'payable_at_actual', false);
  } else {
    billableKm = input.distanceKmHundredths;
    if (t.minKmPerDay) { const floor = BigInt(t.minKmPerDay) * days * 100n; if (floor > billableKm) billableKm = floor; }
    const free = BigInt(t.includedKm ?? 0) * 100n;
    const chargeable = billableKm > free ? billableKm - free : 0n;
    if (t.perKmMinor > 0n && chargeable > 0n) {
      const amount = roundDiv(t.perKmMinor * chargeable, 100n);
      charge('distance_charge', `Distance${free > 0n ? ` beyond ${t.includedKm} km` : ''}`, hundredths(chargeable), t.perKmMinor, amount);
      fareSum += amount;
    }
  }

  if (t.driverAllowancePerDayMinor > 0n) {
    const d = byPackage && input.package?.includedDays ? BigInt(input.package.includedDays) : days;
    charge('driver_allowance', 'Driver allowance (per day)', d.toString(), t.driverAllowancePerDayMinor, t.driverAllowancePerDayMinor * d);
  }

  if (t.nightChargeMinor > 0n && t.nightWindowStart && t.nightWindowEnd
    && (inNightWindow(istMinutes(input.pickupAt), t.nightWindowStart, t.nightWindowEnd) || inNightWindow(istMinutes(input.endAt), t.nightWindowStart, t.nightWindowEnd))) {
    charge('night_charge', 'Night charge (pickup or end in the night window)', '1', t.nightChargeMinor, t.nightChargeMinor, 'estimated');
  }
  if (t.platformFeeMinor > 0n) charge('platform_fee', 'Platform fee', '1', t.platformFeeMinor, t.platformFeeMinor);

  if (t.minimumBillingMinor > fareSum) {
    const diff = t.minimumBillingMinor - fareSum;
    charge('surcharge', 'Minimum fare adjustment', '1', diff, diff);
  }

  const counted = lines.filter((l) => l.countsTowardTotal);
  if (!counted.length) throw new PricingError('TARIFF_INCOMPLETE', 'the tariff produced no chargeable amount');

  // Charges that are not part of the estimate are always disclosed; an unknown amount is never shown as zero-and-final.
  if (t.waitingPerMinuteMinor > 0n) {
    charge('waiting_charge', `Waiting: first ${t.waitingFreeMinutes} min free, then per minute, charged at actual`, '1', t.waitingPerMinuteMinor, 0n, 'payable_at_actual', false);
  }
  charge('toll', t.tollHandling === 'included' ? 'Tolls included in the fare' : 'Tolls not included: payable at actual', '1', 0n, 0n, t.tollHandling, false);
  charge('parking', t.parkingHandling === 'included' ? 'Parking included in the fare' : 'Parking not included: payable at actual', '1', 0n, 0n, t.parkingHandling, false);

  const subtotal = guard(counted.reduce((a, l) => a + l.amountMinor, 0n));

  let discount = 0n;
  const promo = input.promotion;
  if (promo) {
    if (subtotal < promo.minBookingAmountMinor) throw new PricingError('PROMOTION_MINIMUM_NOT_MET', 'the fare is below the promotion minimum');
    let d = promo.discountType === 'percent' ? roundDiv(subtotal * BigInt(promo.discountBps ?? 0), 10000n) : (promo.discountAmountMinor ?? 0n);
    if (promo.maxDiscountMinor !== null && d > promo.maxDiscountMinor) d = promo.maxDiscountMinor;
    if (d > subtotal) d = subtotal; // a payable amount never goes negative
    if (d <= 0n) throw new PricingError('PROMOTION_NO_VALUE', 'the promotion gives no discount on this fare');
    discount = guard(d);
    lines.push({ componentCode: 'promo_discount', lineKind: 'discount', chargeStatus: 'included', countsTowardTotal: true, description: `Promotion ${promo.code}`, quantity: '1', unitAmountMinor: -discount, amountMinor: -discount });
  }

  let tax = 0n;
  if (input.taxMode === 'exclusive') {
    const taxable = subtotal - discount;
    for (const r of [...input.taxRates].sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : a.id < b.id ? -1 : 1))) {
      const amount = guard(roundDiv(taxable * BigInt(r.rateBps), 10000n));
      tax += amount;
      lines.push({ componentCode: 'tax', lineKind: 'tax', chargeStatus: 'included', countsTowardTotal: true, description: `${r.name} (${r.rateBps / 100}%)`, quantity: '1', unitAmountMinor: amount, amountMinor: amount, taxRateId: r.id, taxRateBps: r.rateBps });
    }
  }
  guard(tax);
  const total = guard(subtotal - discount + tax);
  return { currency: 'INR', lines, subtotalMinor: subtotal, discountMinor: discount, taxMinor: tax, totalMinor: total, billableKmHundredths: billableKm, days: Number(days), engineVersion: ENGINE_VERSION };
}
