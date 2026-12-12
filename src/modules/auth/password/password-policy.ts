import { isCommonPassword } from './common-passwords';

export type PasswordViolation = 'too_short' | 'too_long' | 'common' | 'low_entropy' | 'contains_identifier' | 'not_a_string';

export interface PasswordContext {
  email?: string | null;
  mobile?: string | null;
  displayName?: string | null;
}

export interface PasswordPolicyLimits {
  minLength: number;
  maxLength: number;
}

/** Length is counted in Unicode code points after NFKC normalisation; the same form is hashed. */
export const normalizePassword = (p: string): string => p.normalize('NFKC');

export function checkPassword(raw: unknown, limits: PasswordPolicyLimits, ctx: PasswordContext = {}): PasswordViolation | null {
  if (typeof raw !== 'string') return 'not_a_string';
  // Hard byte cap first so absurd inputs never reach normalisation or hashing.
  if (Buffer.byteLength(raw, 'utf8') > limits.maxLength * 4) return 'too_long';
  const p = normalizePassword(raw);
  const len = [...p].length;
  if (len < limits.minLength) return 'too_short';
  if (len > limits.maxLength) return 'too_long';
  if (new Set([...p.toLowerCase()]).size < 5) return 'low_entropy';
  if (isCommonPassword(p)) return 'common';
  const lower = p.toLowerCase();
  const needles = [ctx.email?.split('@')[0], ctx.displayName?.replace(/\s+/g, ''), ctx.mobile?.replace(/\D/g, '')]
    .filter((n): n is string => !!n && n.length >= 6)
    .map((n) => n.toLowerCase());
  if (needles.some((n) => lower.includes(n))) return 'contains_identifier';
  return null;
}

export const PASSWORD_VIOLATION_MESSAGES: Record<PasswordViolation, string> = {
  too_short: 'Password is too short.',
  too_long: 'Password is too long.',
  common: 'Password is too common or easily guessed.',
  low_entropy: 'Password uses too few distinct characters.',
  contains_identifier: 'Password must not contain your name, email or mobile number.',
  not_a_string: 'Password must be text.',
};
