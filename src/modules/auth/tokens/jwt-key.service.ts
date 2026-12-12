import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createPrivateKey, createPublicKey, createSign, createVerify, generateKeyPairSync } from 'node:crypto';

function decodePem(raw: string): string {
  const v = raw.trim();
  if (v.includes('-----BEGIN')) return v.replace(/\\n/g, '\n');
  return Buffer.from(v, 'base64').toString('utf8'); // base64 of a PEM, convenient for env files
}

/**
 * RS256 key material. Production requires JWT_PRIVATE_KEY/JWT_PUBLIC_KEY/JWT_KEY_ID (validated at startup).
 * Outside production, a missing key pair yields an ephemeral in-memory pair (tokens die on restart).
 * Rotation: deploy the new pair with a new JWT_KEY_ID and move the old public key to
 * JWT_PREVIOUS_PUBLIC_KEYS ({"<oldKid>":"<PEM>"}) until the longest-lived access token (15 min) expired.
 */
@Injectable()
export class JwtKeyService {
  private readonly logger = new Logger(JwtKeyService.name);
  readonly privateKey: string;
  readonly keyId: string;
  private readonly publicKeys = new Map<string, string>();

  constructor(config: ConfigService) {
    const production = config.get<string>('NODE_ENV') === 'production';
    let priv = config.get<string>('JWT_PRIVATE_KEY', '');
    let pub = config.get<string>('JWT_PUBLIC_KEY', '');
    if (!priv) {
      if (production) throw new Error('JWT_PRIVATE_KEY is required in production');
      const pair = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
      this.privateKey = pair.privateKey;
      pub = pair.publicKey;
      this.logger.warn('JWT keys not configured: generated an ephemeral RS256 key pair (development/test only)');
    } else {
      this.privateKey = decodePem(priv);
      pub = pub ? decodePem(pub) : createPublicKey(createPrivateKey(this.privateKey)).export({ type: 'spki', format: 'pem' }).toString();
    }
    // Fail at startup (not at the first login) on weak, non-RSA or mismatched key material.
    const details = createPrivateKey(this.privateKey).asymmetricKeyDetails;
    if (createPrivateKey(this.privateKey).asymmetricKeyType !== 'rsa' || (details?.modulusLength ?? 0) < 2048) throw new Error('JWT_PRIVATE_KEY must be an RSA key of at least 2048 bits');
    const probe = createSign('RSA-SHA256').update('self-test').sign(this.privateKey);
    if (!createVerify('RSA-SHA256').update('self-test').verify(pub, probe)) throw new Error('JWT_PUBLIC_KEY does not match JWT_PRIVATE_KEY');
    const spki = createPublicKey(pub).export({ type: 'spki', format: 'der' });
    this.keyId = config.get<string>('JWT_KEY_ID', '') || createHash('sha256').update(spki).digest('hex').slice(0, 16);
    this.publicKeys.set(this.keyId, pub);
    const previous = config.get<string>('JWT_PREVIOUS_PUBLIC_KEYS', '');
    if (previous) {
      for (const [kid, pem] of Object.entries(JSON.parse(previous) as Record<string, string>)) this.publicKeys.set(kid, decodePem(pem));
    }
  }

  publicKeyFor(kid: string | undefined): string | undefined {
    return kid ? this.publicKeys.get(kid) : undefined;
  }
}
