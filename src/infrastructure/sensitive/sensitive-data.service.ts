import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { buildKeyring, Keyring } from './sensitive-keys';
import { maskIdentifier, SENSITIVE_FIELDS, SensitiveFieldDef, SensitiveFieldId, tailOf } from './sensitive-fields';

/** Never carries a value, a key, ciphertext or a field name beyond the stable code. */
export class SensitiveDataException extends HttpException {
  constructor(readonly code: 'SENSITIVE_DATA_UNAVAILABLE' | 'SENSITIVE_KEY_UNAVAILABLE' | 'SENSITIVE_DATA_INTEGRITY', status: HttpStatus, message: string) {
    super({ message, code }, status);
  }
}

const ENVELOPE = /^sb1\.([1-9]\d{0,5})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{22})$/;

export interface Protected { encrypted: string; last4: string | null; blindIndex: string | null }

/**
 * Application-level authenticated encryption for sensitive identifiers (NOT for passwords: those stay Argon2id).
 *
 * Envelope (text, one column): `sb1.<keyVersion>.<iv>.<ciphertext>.<tag>`, base64url parts.
 *   - sb1: envelope format version. AES-256-GCM, 96-bit random IV per encryption, 128-bit tag.
 *   - Per-version subkey: HKDF-SHA256(masterKey, salt "sb-travels", info "sensitive-data/v<keyVersion>"). The master keys are used by
 *     nothing else (JWT/MFA/email-token secrets are separate and are rejected at startup if equal).
 *   - Associated data (binds the ciphertext to its context so it cannot be moved between records or fields):
 *       "sb-sensitive|f1|<entity>|<recordId>|<column>"   (recordId = the immutable row UUID; f1 = AAD layout version)
 * Blind index (only for fields flagged in the registry): hex HMAC-SHA256(blindKey, "<fieldId>|<normalized>"), a keyed, field-scoped
 * deterministic value used ONLY for exact-match uniqueness. It leaks equality between rows of the same field; it is never exposed.
 *
 * Fail closed: without a valid keyring every operation throws SENSITIVE_DATA_UNAVAILABLE; there is no plaintext fallback.
 */
@Injectable()
export class SensitiveDataService {
  private readonly ring: Keyring | null;
  private readonly subkeys = new Map<number, Buffer>();

  constructor(config: ConfigService) {
    this.ring = buildKeyring({
      key: config.get<string>('SENSITIVE_DATA_KEY') || undefined,
      version: config.get<number>('SENSITIVE_DATA_KEY_VERSION', 1),
      previous: config.get<string>('SENSITIVE_DATA_PREVIOUS_KEYS') || undefined,
      blindIndexKey: config.get<string>('SENSITIVE_BLIND_INDEX_KEY') || undefined,
    });
  }

  get configured(): boolean { return !!this.ring; }
  get currentKeyVersion(): number { return this.requireRing().currentVersion; }

  def(id: SensitiveFieldId): SensitiveFieldDef { return SENSITIVE_FIELDS[id]; }

  /** Normalizes, encrypts (active key) and derives the tail and blind index. The caller stores the three results together. */
  protect(field: SensitiveFieldId, recordId: string, raw: string): Protected {
    const def = SENSITIVE_FIELDS[field];
    const normalized = def.normalize(raw);
    return {
      encrypted: this.seal(def, recordId, normalized),
      last4: tailOf(def, normalized),
      blindIndex: def.blindIndexColumn ? this.blindIndexOf(field, normalized) : null,
    };
  }

  /** Internal only: there is deliberately no endpoint for this. Callers must be an explicitly approved, audited workflow. */
  reveal(field: SensitiveFieldId, recordId: string, envelope: string): string {
    const def = SENSITIVE_FIELDS[field];
    this.requireRing();
    const m = ENVELOPE.exec(envelope);
    if (!m) throw integrity();
    const version = Number(m[1]);
    try {
      const d = createDecipheriv('aes-256-gcm', this.subkey(version), Buffer.from(m[2], 'base64url'));
      d.setAAD(this.aad(def, recordId));
      d.setAuthTag(Buffer.from(m[4], 'base64url'));
      return Buffer.concat([d.update(Buffer.from(m[3], 'base64url')), d.final()]).toString('utf8');
    } catch (e) {
      if (e instanceof SensitiveDataException) throw e;
      throw integrity(); // wrong key, tampered ciphertext/tag, wrong record or field: indistinguishable on purpose
    }
  }

  keyVersionOf(envelope: string): number | null {
    const m = ENVELOPE.exec(envelope);
    return m ? Number(m[1]) : null;
  }

  needsRotation(envelope: string): boolean {
    const v = this.keyVersionOf(envelope);
    return v === null || v !== this.requireRing().currentVersion;
  }

  /** Decrypts with the original key version and re-encrypts with the active one. The plaintext never leaves this method. */
  rotate(field: SensitiveFieldId, recordId: string, envelope: string): string {
    const def = SENSITIVE_FIELDS[field];
    return this.seal(def, recordId, this.reveal(field, recordId, envelope));
  }

  blindIndexOf(field: SensitiveFieldId, normalized: string): string {
    const key = this.requireRing().blindIndexKey;
    if (!key) throw unavailable();
    return createHmac('sha256', key).update(`${field}|${normalized}`).digest('hex');
  }

  /** Exact-match lookup value for a raw (un-normalized) input. */
  blindIndexForInput(field: SensitiveFieldId, raw: string): string {
    return this.blindIndexOf(field, SENSITIVE_FIELDS[field].normalize(raw));
  }

  mask(field: SensitiveFieldId, v: { last4: string | null; present: boolean }): string | null {
    return maskIdentifier(SENSITIVE_FIELDS[field], v);
  }

  // ── internals ──
  private seal(def: SensitiveFieldDef, recordId: string, normalized: string): string {
    const ring = this.requireRing();
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.subkey(ring.currentVersion), iv);
    c.setAAD(this.aad(def, recordId));
    const ct = Buffer.concat([c.update(normalized, 'utf8'), c.final()]);
    return ['sb1', ring.currentVersion, iv.toString('base64url'), ct.toString('base64url'), c.getAuthTag().toString('base64url')].join('.');
  }

  private aad(def: SensitiveFieldDef, recordId: string): Buffer {
    return Buffer.from(`sb-sensitive|f1|${def.entity}|${recordId}|${def.column}`, 'utf8');
  }

  private requireRing(): Keyring {
    if (!this.ring) throw unavailable();
    return this.ring;
  }

  private subkey(version: number): Buffer {
    const hit = this.subkeys.get(version);
    if (hit) return hit;
    const master = this.requireRing().keys.get(version);
    if (!master) throw new SensitiveDataException('SENSITIVE_KEY_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE, 'The key needed to read a protected value is not configured');
    const sub = Buffer.from(hkdfSync('sha256', master, 'sb-travels', `sensitive-data/v${version}`, 32));
    this.subkeys.set(version, sub);
    return sub;
  }
}

const unavailable = () => new SensitiveDataException('SENSITIVE_DATA_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE, 'Sensitive data protection is not configured');
const integrity = () => new SensitiveDataException('SENSITIVE_DATA_INTEGRITY', HttpStatus.INTERNAL_SERVER_ERROR, 'A stored protected value failed integrity verification');
