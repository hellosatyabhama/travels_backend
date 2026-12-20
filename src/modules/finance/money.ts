/**
 * Exact money arithmetic. Every amount is an integer number of minor units (paise) held as a BigInt; JavaScript `number` is never used for money
 * (PostgreSQL BIGINT does not fit a double above 2^53). Internally and on the queue amounts stay BigInt / decimal strings; at the REST API boundary (and only there)
 * they are JSON INTEGERS (minor units), converted by minorToApi / apiToMinor below. The supported technical range is +-10^15, inside Number.MAX_SAFE_INTEGER (9.007e15).
 *
 * Rounding is a POLICY decision that is not approved yet (D-FIN-11): there is no default. A caller must pass the mode explicitly, and the finance
 * services refuse to calculate when FINANCE_ROUNDING_MODE is not configured.
 */
export type RoundingMode = 'half_up' | 'floor' | 'ceil';
export const ROUNDING_MODES: readonly RoundingMode[] = ['half_up', 'floor', 'ceil'];

/** Largest amount accepted from a client: 10^15 minor units (10^13 rupees), far inside BIGINT and still exact as a string. */
export const MAX_MINOR = 1_000_000_000_000_000n;

export class MoneyError extends Error {
  constructor(readonly code: 'INVALID_AMOUNT' | 'AMOUNT_TOO_LARGE' | 'AMOUNT_OUT_OF_API_RANGE' | 'INVALID_BPS' | 'INVALID_SHARES', message: string) { super(message); }
}

/** Parses a database/API amount (string | bigint | safe integer number) into a BigInt; anything else is rejected. */
export function toMinor(v: unknown): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') { if (!Number.isSafeInteger(v)) throw new MoneyError('INVALID_AMOUNT', 'amount must be a safe integer'); return BigInt(v); }
  if (typeof v === 'string' && /^-?[0-9]{1,18}$/.test(v)) return BigInt(v);
  throw new MoneyError('INVALID_AMOUNT', 'amount must be an integer number of minor units');
}
export function toNonNegativeMinor(v: unknown): bigint {
  const n = toMinor(v);
  if (n < 0n) throw new MoneyError('INVALID_AMOUNT', 'amount must not be negative');
  if (n > MAX_MINOR) throw new MoneyError('AMOUNT_TOO_LARGE', 'amount is too large');
  return n;
}
export const minorStr = (v: bigint): string => v.toString();

/** amount x bps / 10000 as an integer, rounded as asked. bps is an integer in [0, 10000]. Works for negative amounts symmetrically (round half away from zero). */
export function percentOf(amount: bigint, bps: number | bigint, mode: RoundingMode): bigint {
  const b = BigInt(bps);
  if (b < 0n || b > 10_000n) throw new MoneyError('INVALID_BPS', 'basis points must be within 0..10000');
  return divRound(amount * b, 10_000n, mode);
}

/** Integer division with explicit rounding. `mode` applies to the signed quotient: floor = toward -infinity, ceil = toward +infinity, half_up = nearest, ties away from zero. */
export function divRound(n: bigint, d: bigint, mode: RoundingMode): bigint {
  if (d <= 0n) throw new MoneyError('INVALID_AMOUNT', 'divisor must be positive');
  const q = n / d; // truncates toward zero
  const r = n % d;
  if (r === 0n) return q;
  if (mode === 'floor') return n < 0n ? q - 1n : q;
  if (mode === 'ceil') return n < 0n ? q : q + 1n;
  const twice = (r < 0n ? -r : r) * 2n;
  if (twice >= d) return n < 0n ? q - 1n : q + 1n;
  return q;
}

/** Splits `total` over shares (basis points that must sum to 10000) so that the parts add up EXACTLY to the total; the remainder goes to the largest share (first on ties). */
export function allocate(total: bigint, sharesBps: number[]): bigint[] {
  if (!sharesBps.length || sharesBps.some((s) => !Number.isInteger(s) || s < 0) || sharesBps.reduce((a, b) => a + b, 0) !== 10_000) {
    throw new MoneyError('INVALID_SHARES', 'shares must be non-negative integers that add up to 10000');
  }
  const parts = sharesBps.map((s) => (total * BigInt(s)) / 10_000n);
  let rest = total - parts.reduce((a, b) => a + b, 0n);
  const order = sharesBps.map((s, i) => [s, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  let k = 0;
  const step = rest < 0n ? -1n : 1n;
  while (rest !== 0n) { parts[order[k % order.length][1]] += step; rest -= step; k++; }
  return parts;
}

export const sumMinor = (xs: bigint[]): bigint => xs.reduce((a, b) => a + b, 0n);

/** Financial year label for an instant under the Indian convention (1 April - 31 March, Asia/Kolkata): 2026-04-01 -> "2026-27". An engineering assumption pending D-FIN-13. */
export function financialYearOf(at: Date): string {
  const ist = new Date(at.getTime() + 330 * 60_000);
  const y = ist.getUTCFullYear(); const m = ist.getUTCMonth() + 1;
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** The supported technical range of an amount on the REST API, as a JSON integer. Not a business limit (payout limits are configuration); it only guarantees exactness. */
export const MAX_API_MINOR = Number(MAX_MINOR);
const MONEY_KEY = /Minor$/;

/**
 * Database / BigInt / safe-integer amount -> JSON integer. Exact or refused: a value beyond +-10^15 (including an AGGREGATE that grew past it although every part was valid),
 * an unsafe number, a fraction or anything that is not an integer throws MoneyError. Never rounds, never truncates.
 */
export function minorToApi(v: unknown): number {
  let n: bigint;
  if (typeof v === 'bigint') n = v;
  else if (typeof v === 'number') { if (!Number.isSafeInteger(v)) throw new MoneyError('AMOUNT_OUT_OF_API_RANGE', 'an amount is not an exactly representable integer'); n = BigInt(v); }
  else if (typeof v === 'string' && /^-?[0-9]{1,40}$/.test(v)) n = BigInt(v);
  else throw new MoneyError('INVALID_AMOUNT', 'an amount must be an integer number of minor units');
  if (n > MAX_MINOR || n < -MAX_MINOR) throw new MoneyError('AMOUNT_OUT_OF_API_RANGE', 'an amount exceeds the supported range of 10^15 minor units');
  return n === 0n ? 0 : Number(n);
}
/** Request amount (a JSON number) -> BigInt. Only a safe integer inside the range is accepted: strings, fractions, NaN, -0 handled and out-of-range values are refused. */
export function apiToMinor(v: unknown, o: { signed?: boolean } = {}): bigint {
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new MoneyError('INVALID_AMOUNT', 'an amount must be a JSON integer number of minor units');
  const n = BigInt(v);
  if (!o.signed && n < 0n) throw new MoneyError('INVALID_AMOUNT', 'this amount must not be negative');
  if (n > MAX_MINOR || n < -MAX_MINOR) throw new MoneyError('AMOUNT_OUT_OF_API_RANGE', 'an amount exceeds the supported range of 10^15 minor units');
  return n;
}
/**
 * Deep response serialiser: every property whose NAME ends in "Minor" becomes a JSON integer (null / undefined are preserved); nothing else is touched, so rates (bps),
 * quantities, identifiers, references and hashes stay as they are. Plain objects and arrays only (a Buffer, Date or stream passes through).
 * Exception: inside a property named `details` (the diagnostic payload of a financial exception) an amount beyond the range does not make the whole response fail: it is
 * returned as null together with an explicit `<name>OutOfRange: true`, so a discrepancy is never hidden by the very size that makes it a discrepancy.
 */
export function serializeMoney<T>(value: T, depth = 0, diagnostic = false): T {
  if (depth > 16 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((x) => serializeMoney(x, depth + 1, diagnostic)) as unknown as T;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (MONEY_KEY.test(k) && v !== null && v !== undefined && typeof v !== 'object') {
      try { out[k] = minorToApi(v); }
      catch (e) { if (diagnostic && e instanceof MoneyError && e.code === 'AMOUNT_OUT_OF_API_RANGE') { out[k] = null; out[`${k}OutOfRange`] = true; } else throw e; }
    } else out[k] = serializeMoney(v, depth + 1, diagnostic || k === 'details');
  }
  return out as T;
}
