// Dependency-free helpers shared by the pricing engine and the services (no framework imports).
/** Largest amount (paise) accepted anywhere in the commercial configuration or produced by a calculation: INR 10,000,000,000. */
export const MAX_MINOR = 1_000_000_000_000;
export const MAX_MINOR_BIG = BigInt(MAX_MINOR);
export const NIL_UUID = '00000000-0000-0000-0000-000000000000';

export const BUSINESS_TZ = 'Asia/Kolkata';
const IST_OFFSET_MS = 330 * 60_000; // India has no daylight saving time; the offset is fixed

/** Calendar date (YYYY-MM-DD) of an instant in the business time zone. */
export function istDate(d: Date): string { return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10); }
/** Minutes after local midnight (0-1439) of an instant in the business time zone. */
export function istMinutes(d: Date): number { const x = new Date(d.getTime() + IST_OFFSET_MS); return x.getUTCHours() * 60 + x.getUTCMinutes(); }
/** Whole calendar days between two instants in the business time zone, inclusive of both dates (>= 1). */
export function istDaysInclusive(from: Date, to: Date): number {
  const a = Date.parse(`${istDate(from)}T00:00:00Z`); const b = Date.parse(`${istDate(to)}T00:00:00Z`);
  return Math.max(1, Math.round((b - a) / 86_400_000) + 1);
}


/** Half-up integer division for non-negative operands. */
export const divRoundHalfUp = (n: bigint, d: bigint): bigint => (n * 2n + d) / (2n * d);

/** Advance-payment terms in force when a quotation is created. They are copied into the quotation snapshot, so they never change afterwards. */
export interface PaymentTerms { mode: 'full' | 'percent' | 'fixed'; bps: number | null; fixedMinor: number | null }

/** Amount due now in paise: never negative, never above the total. */
export function advanceDue(t: PaymentTerms, totalMinor: bigint): bigint {
  if (totalMinor <= 0n) return 0n;
  const v = t.mode === 'full' ? totalMinor : t.mode === 'percent' ? divRoundHalfUp(totalMinor * BigInt(t.bps!), 10000n) : BigInt(t.fixedMinor!);
  return v > totalMinor ? totalMinor : v < 0n ? 0n : v;
}
