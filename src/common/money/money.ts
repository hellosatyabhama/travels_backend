import Decimal from 'decimal.js';

/**
 * Monetary helpers. All persisted amounts are integer minor units (paise for
 * INR) held as `bigint`. Rounding rule (documented in docs/database):
 * every derived component is rounded HALF-UP to a whole minor unit
 * individually, and the total is the sum of the rounded components.
 */
export type Minor = bigint;

const BPS_DIVISOR = new Decimal(10000);

export function toMinor(major: string | number | Decimal, minorExponent = 2): Minor {
  const scaled = new Decimal(major).mul(new Decimal(10).pow(minorExponent));
  return BigInt(scaled.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0));
}

export function fromMinor(minor: Minor, minorExponent = 2): string {
  return new Decimal(minor.toString())
    .div(new Decimal(10).pow(minorExponent))
    .toFixed(minorExponent);
}

/** Applies a rate expressed in basis points (1 bp = 0.01%) with HALF-UP rounding. */
export function applyBps(amount: Minor, bps: number): Minor {
  if (!Number.isInteger(bps) || bps < 0 || bps > 10000) {
    throw new RangeError('bps must be an integer between 0 and 10000');
  }
  const result = new Decimal(amount.toString())
    .mul(bps)
    .div(BPS_DIVISOR)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  return BigInt(result.toFixed(0));
}

export function sumMinor(values: Iterable<Minor>): Minor {
  let total = 0n;
  for (const v of values) total += v;
  return total;
}
