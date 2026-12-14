/**
 * Key material parsing for the dedicated sensitive-identifier keyring. Shared by startup validation (Joi) and the service so both
 * apply the same rules. Messages NEVER include key material.
 *
 * Format: 32 random bytes, base64 or base64url (43 or 44 characters). Generate with `npm run sensitive:keygen`.
 */
export const KEY_BYTES = 32;

export function decodeKey(value: string | undefined | null): Buffer | null {
  if (!value || !/^[A-Za-z0-9+/_-]{43}=?$/.test(value)) return null;
  const buf = Buffer.from(value, 'base64');
  return buf.length === KEY_BYTES ? buf : null;
}

export interface Keyring {
  currentVersion: number;
  keys: Map<number, Buffer>;
  blindIndexKey: Buffer | null;
}

export interface KeyringInput {
  key?: string; version?: number; previous?: string; blindIndexKey?: string;
  /** Other application secrets that the keys must differ from (compared, never logged). */
  forbidden?: Array<string | undefined>;
}

/** Returns a list of problems (no secrets in them); an empty list means the configuration is valid or entirely absent. */
export function validateKeyringInput(i: KeyringInput): string[] {
  const problems: string[] = [];
  const seen = new Map<string, string>();
  const note = (name: string, raw: string | undefined, buf: Buffer | null) => {
    if (!raw) return;
    if (!buf) { problems.push(`${name} must be 32 random bytes encoded as base64/base64url (generate with: npm run sensitive:keygen)`); return; }
    const fp = buf.toString('hex');
    const prior = seen.get(fp);
    if (prior) problems.push(`${name} must not equal ${prior}: every key must be distinct`);
    else seen.set(fp, name);
    for (const f of i.forbidden ?? []) if (f && (f === raw || decodeKey(f)?.equals(buf))) problems.push(`${name} must not reuse another application secret (JWT/MFA/...)`);
  };
  note('SENSITIVE_DATA_KEY', i.key, decodeKey(i.key));
  note('SENSITIVE_BLIND_INDEX_KEY', i.blindIndexKey, decodeKey(i.blindIndexKey));
  if (i.previous) {
    let parsed: unknown;
    try { parsed = JSON.parse(i.previous); } catch { problems.push('SENSITIVE_DATA_PREVIOUS_KEYS must be a JSON object mapping version numbers to keys'); parsed = null; }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [v, k] of Object.entries(parsed as Record<string, unknown>)) {
        if (!/^[1-9]\d{0,5}$/.test(v)) problems.push('SENSITIVE_DATA_PREVIOUS_KEYS has an invalid version number');
        else if (Number(v) === (i.version ?? 1)) problems.push('SENSITIVE_DATA_PREVIOUS_KEYS must not contain the active key version');
        note(`SENSITIVE_DATA_PREVIOUS_KEYS[${v}]`, typeof k === 'string' ? k : undefined, typeof k === 'string' ? decodeKey(k) : null);
        if (typeof k !== 'string') problems.push(`SENSITIVE_DATA_PREVIOUS_KEYS[${v}] must be a string`);
      }
    } else if (parsed !== null) problems.push('SENSITIVE_DATA_PREVIOUS_KEYS must be a JSON object mapping version numbers to keys');
  }
  if (i.previous && !i.key) problems.push('SENSITIVE_DATA_PREVIOUS_KEYS requires an active SENSITIVE_DATA_KEY');
  return problems;
}

export function buildKeyring(i: KeyringInput): Keyring | null {
  const active = decodeKey(i.key);
  if (!active || validateKeyringInput(i).length) return null;
  const version = i.version ?? 1;
  const keys = new Map<number, Buffer>([[version, active]]);
  if (i.previous) for (const [v, k] of Object.entries(JSON.parse(i.previous) as Record<string, string>)) keys.set(Number(v), decodeKey(k)!);
  return { currentVersion: version, keys, blindIndexKey: decodeKey(i.blindIndexKey) };
}
