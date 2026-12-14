import { divRoundHalfUp } from '../../commercial/pure';

/** One frozen policy tier, as stored in booking_policy_snapshots (the same shape PolicyAdminService returns). */
export interface FrozenRule {
  minHoursBeforePickup: number; maxHoursBeforePickup: number | null;
  chargeType?: string | null; chargeAmountMinor?: number | null; chargeBps?: number | null; refundableBps?: number | null;
  isAllowed?: boolean | null; feeType?: string | null; feeAmountMinor?: number | null; feeBps?: number | null; maxReschedules?: number | null;
}

/** Hours from `now` to the pickup (fractional, negative once the pickup has passed). */
export const hoursBefore = (pickup: Date, now: Date): number => (pickup.getTime() - now.getTime()) / 3_600_000;

/** The tier whose range [min, max) holds the lead time. A lead time below 0 (pickup passed) is clamped to 0. Null when no tier matches. */
export function pickTier<T extends FrozenRule>(rules: T[], hours: number): T | null {
  const h = Math.max(0, hours);
  return rules.find((r) => h >= r.minHoursBeforePickup && (r.maxHoursBeforePickup == null || h < r.maxHoursBeforePickup)) ?? null;
}

export interface CancellationCalc { chargeMinor: bigint; refundableMinor: bigint; refundEligibility: 'full' | 'partial' | 'none'; tier: FrozenRule | null }

/**
 * Cancellation consequences from the FROZEN policy, in integer paise (half-up):
 *   charge      = tier charge (flat | % of total | % of paid), never above what was actually paid (nothing unpaid is "kept")
 *   refundable  = (paid - charge) x refundableBps, rounded half-up
 * With nothing paid both are 0, so an unpaid booking cancels for free; collecting a charge from an unpaid booking is a payments concern (Phase 14).
 */
export function computeCancellation(rules: FrozenRule[], hours: number, totalMinor: bigint, paidMinor: bigint): CancellationCalc {
  const tier = pickTier(rules, hours);
  if (!tier) return { chargeMinor: 0n, refundableMinor: 0n, refundEligibility: 'none', tier: null };
  let charge = 0n;
  if (tier.chargeType === 'flat') charge = BigInt(tier.chargeAmountMinor ?? 0);
  else if (tier.chargeType === 'percent_of_total') charge = divRoundHalfUp(totalMinor * BigInt(tier.chargeBps ?? 0), 10000n);
  else if (tier.chargeType === 'percent_of_paid') charge = divRoundHalfUp(paidMinor * BigInt(tier.chargeBps ?? 0), 10000n);
  if (charge > paidMinor) charge = paidMinor;
  if (charge < 0n) charge = 0n;
  const refundable = divRoundHalfUp((paidMinor - charge) * BigInt(tier.refundableBps ?? 0), 10000n);
  return { chargeMinor: charge, refundableMinor: refundable, refundEligibility: refundable === 0n ? 'none' : refundable === paidMinor ? 'full' : 'partial', tier };
}

export interface RescheduleCalc { allowed: boolean; feeMinor: bigint; maxReschedules: number | null; tier: FrozenRule | null }
/** Rescheduling consequence from the frozen policy. A missing tier is "not allowed" (fail closed). */
export function computeReschedule(rules: FrozenRule[], hours: number, totalMinor: bigint): RescheduleCalc {
  const tier = pickTier(rules, hours);
  if (!tier || tier.isAllowed !== true) return { allowed: false, feeMinor: 0n, maxReschedules: tier?.maxReschedules ?? null, tier };
  let fee = 0n;
  if (tier.feeType === 'flat') fee = BigInt(tier.feeAmountMinor ?? 0);
  else if (tier.feeType === 'percent_of_total') fee = divRoundHalfUp(totalMinor * BigInt(tier.feeBps ?? 0), 10000n);
  return { allowed: true, feeMinor: fee, maxReschedules: tier.maxReschedules ?? null, tier };
}
