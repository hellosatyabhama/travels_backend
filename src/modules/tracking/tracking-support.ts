import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import { conflictErr, forbiddenErr, notFoundErr, unprocessableErr } from '../dispatch/dispatch-support';

export { conflictErr, forbiddenErr, notFoundErr, unprocessableErr };
export const unavailableErr = (code: string, text: string) => new ServiceUnavailableException({ message: `${code}: ${text}`, code });
export const tooLargeErr = (code: string, text: string) => new HttpException({ message: `${code}: ${text}`, code }, 413);
export const tooManyErr = (code: string, text: string) => new HttpException({ message: `${code}: ${text}`, code }, 429);

/** The only trip states in which sharing is allowed (decision D-T01). Assignment creation or acceptance alone never qualifies. */
export const TRACKING_WINDOW = ['driver_en_route', 'driver_arrived', 'in_progress'] as const;

// ------------------------------------------------------------------ time and ordering
/**
 * An event's order key is (recorded time, client sequence, event id), compared exactly as PostgreSQL and the Redis script compare it:
 * microseconds since the epoch as an integer, the sequence as an integer, the event id as 32 lowercase hex digits (uuid byte order).
 * No floating-point date arithmetic is involved, so there is no precision loss; sequences are limited to 2^53-1 so the Redis (double) script is exact.
 */
export interface EventKey { micros: bigint; seq: bigint; eid: string }
export const compareKeys = (a: EventKey, b: EventKey): number =>
  a.micros !== b.micros ? (a.micros < b.micros ? -1 : 1) : a.seq !== b.seq ? (a.seq < b.seq ? -1 : 1) : a.eid === b.eid ? 0 : a.eid < b.eid ? -1 : 1;
export const hex32 = (uuid: string): string => uuid.replace(/-/g, '').toLowerCase();

const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/;
/** Strict ISO-8601 with an explicit zone; returns microseconds since the epoch, or null when malformed or impossible. */
export function parseInstant(v: unknown): bigint | null {
  if (typeof v !== 'string' || v.length > 40) return null;
  const m = ISO.exec(v);
  if (!m) return null;
  const whole = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[8]}`);
  if (!Number.isFinite(whole)) return null;
  const check = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  if (check.getUTCMonth() !== +m[2] - 1 || check.getUTCDate() !== +m[3]) return null; // 31 February and the like
  return BigInt(whole) * 1000n + BigInt((m[7] ?? '').padEnd(6, '0') || '0');
}
export const microsToIso = (u: bigint): string => {
  const ms = Number(u / 1000n); const frac = String(u % 1000n).padStart(3, '0');
  return new Date(ms).toISOString().replace(/\.(\d{3})Z$/, `.$1${frac}Z`);
};
export const nowMicros = (): bigint => BigInt(Date.now()) * 1000n;

// ------------------------------------------------------------------ geometry (quality hints only)
export function haversineMetres(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371008.8, r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r, dLng = (lng2 - lng1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

// ------------------------------------------------------------------ privacy
/** A stored free-text reason must not carry what the system must never hold in prose: coordinates, e-mail, long digit runs (phone, document numbers). */
export function reasonProblem(raw: unknown): string | null {
  if (typeof raw !== 'string') return 'a reason is required';
  const t = raw.trim();
  if (t.length < 3) return 'the reason is too short';
  if (t.length > 500) return 'the reason is too long';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(t)) return 'the reason contains control characters';
  if (/-?\d{1,3}\.\d{4,}/.test(t)) return 'the reason must not contain coordinates';
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(t)) return 'the reason must not contain an e-mail address';
  if (/\d{8,}/.test(t.replace(/[\s-]/g, ''))) return 'the reason must not contain phone or document numbers';
  return null;
}

/** PostgreSQL deadlock / serialisation failures: retried a bounded number of times by the callers. */
export const isRetryableDb = (e: unknown): boolean => { const c = (e as { code?: string })?.code ?? (e as { driverError?: { code?: string } })?.driverError?.code; return c === '40P01' || c === '40001'; };
export const dbCode = (e: unknown): string | undefined => (e as { code?: string })?.code ?? (e as { driverError?: { code?: string } })?.driverError?.code;
export const dbConstraint = (e: unknown): string | undefined => (e as { constraint?: string })?.constraint ?? (e as { driverError?: { constraint?: string } })?.driverError?.constraint;
export const dbMessage = (e: unknown): string => String((e as { message?: string })?.message ?? '');
