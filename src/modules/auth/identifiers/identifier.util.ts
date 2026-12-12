const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function normalizeEmail(raw: string): string | null {
  const v = raw.normalize('NFKC').trim().toLowerCase();
  if (v.length > 254 || !EMAIL_RE.test(v)) return null;
  const [local, domain] = v.split('@');
  if (local.length > 64 || /\.\./.test(v) || domain.startsWith('.') || domain.endsWith('.')) return null;
  return v;
}

/**
 * Normalises a mobile number to E.164. Accepts `+<country><number>`, `00<country><number>` or a national
 * number (leading 0 stripped) which is prefixed with the configured default calling code.
 * Length 8–15 digits after the `+` matches the database check constraint.
 */
export function normalizeMobile(raw: string, defaultCallingCode = '+91'): string | null {
  let v = raw.normalize('NFKC').trim().replace(/[\s().-]/g, '');
  if (!/^\+?[0-9]+$/.test(v)) return null;
  if (v.startsWith('00')) v = `+${v.slice(2)}`;
  else if (!v.startsWith('+')) v = `${defaultCallingCode}${v.replace(/^0+/, '')}`;
  return /^\+[1-9][0-9]{7,14}$/.test(v) ? v : null;
}

export function looksLikeEmail(raw: string): boolean {
  return raw.includes('@');
}

export function maskEmail(email: string): string {
  const [l, d] = email.split('@');
  return `${l.slice(0, 1)}***@${d}`;
}

export function maskMobile(mobile: string): string {
  return `${mobile.slice(0, 3)}******${mobile.slice(-2)}`;
}
