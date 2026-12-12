import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

export type SecretPurpose = 'mfa-secret' | 'outbox-token' | 'refresh-grace';

/**
 * Authenticated encryption (AES-256-GCM) with versioned keys.
 *
 * Wire format: `v<keyVersion>.<iv>.<ciphertext>.<tag>` (base64url). The additional authenticated
 * data binds a ciphertext to its purpose and owner, so a TOTP secret cannot be replayed onto
 * another user. Per-purpose subkeys come from HKDF-SHA256 over the configured key material.
 * Rotation: set MFA_ENCRYPTION_KEY + MFA_ENCRYPTION_KEY_VERSION to the new key and list older
 * versions in MFA_ENCRYPTION_PREVIOUS_KEYS ({"1":"<old key>"}); `needsRotation` flags old rows.
 */
@Injectable()
export class SecretBoxService {
  private readonly logger = new Logger(SecretBoxService.name);
  readonly currentVersion: number;
  private readonly keys = new Map<number, string>();
  private readonly identifierKey: Buffer;

  constructor(config: ConfigService) {
    this.currentVersion = config.get<number>('MFA_ENCRYPTION_KEY_VERSION', 1);
    let current = config.get<string>('MFA_ENCRYPTION_KEY', '');
    if (!current) {
      if (config.get<string>('NODE_ENV') === 'production') throw new Error('MFA_ENCRYPTION_KEY is required in production');
      current = randomBytes(48).toString('base64url');
      this.logger.warn('MFA_ENCRYPTION_KEY not set: using an ephemeral key (secrets will not survive a restart)');
    }
    this.keys.set(this.currentVersion, current);
    const previous = config.get<string>('MFA_ENCRYPTION_PREVIOUS_KEYS', '');
    if (previous) {
      for (const [v, k] of Object.entries(JSON.parse(previous) as Record<string, string>)) this.keys.set(Number(v), k);
    }
    this.identifierKey = Buffer.from(hkdfSync('sha256', config.getOrThrow<string>('JWT_SECRET'), 'sb-travels', 'identifier-hmac', 32));
  }

  private subkey(version: number, purpose: SecretPurpose): Buffer {
    const material = this.keys.get(version);
    if (!material) throw new Error(`No encryption key for version ${version}`);
    return Buffer.from(hkdfSync('sha256', material, 'sb-travels', `${purpose}/v${version}`, 32));
  }

  encrypt(plaintext: string, purpose: SecretPurpose, aad: string): { value: string; version: number } {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.subkey(this.currentVersion, purpose), iv);
    cipher.setAAD(Buffer.from(`${purpose}|${aad}`));
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const value = [`v${this.currentVersion}`, iv.toString('base64url'), ct.toString('base64url'), cipher.getAuthTag().toString('base64url')].join('.');
    return { value, version: this.currentVersion };
  }

  decrypt(payload: string, purpose: SecretPurpose, aad: string): string {
    const [v, iv, ct, tag] = payload.split('.');
    const version = Number(/^v(\d+)$/.exec(v ?? '')?.[1]);
    if (!version || !iv || !ct || !tag) throw new Error('Malformed ciphertext');
    const decipher = createDecipheriv('aes-256-gcm', this.subkey(version, purpose), Buffer.from(iv, 'base64url'));
    decipher.setAAD(Buffer.from(`${purpose}|${aad}`));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
  }

  needsRotation(version: number): boolean {
    return version !== this.currentVersion;
  }

  /** Keyed hash for identifiers in audit rows and Redis keys (not reversible without the server key). */
  hashIdentifier(normalized: string): string {
    return createHmac('sha256', this.identifierKey).update(normalized).digest('hex');
  }
}
