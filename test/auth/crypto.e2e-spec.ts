import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { SecretBoxService } from '../../src/modules/auth/crypto/secret-box.service';
import { randomToken, safeEqual, sanitizeText, sha256Hex } from '../../src/modules/auth/crypto/token.util';

const cfg = (values: Record<string, unknown>) => new ConfigService(values);
const base = { JWT_SECRET: 'x'.repeat(48), NODE_ENV: 'test' };

describe('SecretBoxService', () => {
  const key1 = randomBytes(32).toString('base64url');
  const key2 = randomBytes(32).toString('base64url');

  it('round-trips and binds ciphertext to purpose and AAD (authenticated encryption)', () => {
    const box = new SecretBoxService(cfg({ ...base, MFA_ENCRYPTION_KEY: key1, MFA_ENCRYPTION_KEY_VERSION: 1 }));
    const { value, version } = box.encrypt('JBSWY3DPEHPK3PXP', 'mfa-secret', 'user-1');
    expect(version).toBe(1);
    expect(value).not.toContain('JBSWY3DPEHPK3PXP');
    expect(box.decrypt(value, 'mfa-secret', 'user-1')).toBe('JBSWY3DPEHPK3PXP');
    expect(() => box.decrypt(value, 'mfa-secret', 'user-2')).toThrow();
    expect(() => box.decrypt(value, 'outbox-token', 'user-1')).toThrow();
  });
  it('detects tampering and uses a fresh nonce each time', () => {
    const box = new SecretBoxService(cfg({ ...base, MFA_ENCRYPTION_KEY: key1 }));
    const a = box.encrypt('secret', 'mfa-secret', 'u').value;
    expect(box.encrypt('secret', 'mfa-secret', 'u').value).not.toBe(a);
    const tampered = `${a.slice(0, -4)}${a.endsWith('AAAA') ? 'BBBB' : 'AAAA'}`;
    expect(() => box.decrypt(tampered, 'mfa-secret', 'u')).toThrow();
  });
  it('supports key rotation: old ciphertext decrypts with the previous key, new writes use the new version', () => {
    const v1 = new SecretBoxService(cfg({ ...base, MFA_ENCRYPTION_KEY: key1, MFA_ENCRYPTION_KEY_VERSION: 1 }));
    const old = v1.encrypt('s', 'mfa-secret', 'u').value;
    const v2 = new SecretBoxService(cfg({ ...base, MFA_ENCRYPTION_KEY: key2, MFA_ENCRYPTION_KEY_VERSION: 2, MFA_ENCRYPTION_PREVIOUS_KEYS: JSON.stringify({ 1: key1 }) }));
    expect(v2.decrypt(old, 'mfa-secret', 'u')).toBe('s');
    expect(v2.encrypt('s', 'mfa-secret', 'u').version).toBe(2);
    expect(() => new SecretBoxService(cfg({ ...base, MFA_ENCRYPTION_KEY: key2, MFA_ENCRYPTION_KEY_VERSION: 2 })).decrypt(old, 'mfa-secret', 'u')).toThrow();
  });
  it('refuses to start in production without a key', () => {
    const prev = process.env.NODE_ENV;
    const prevKey = process.env.MFA_ENCRYPTION_KEY;
    process.env.NODE_ENV = 'production';
    delete process.env.MFA_ENCRYPTION_KEY;
    try { expect(() => new SecretBoxService(new ConfigService({ JWT_SECRET: base.JWT_SECRET }))).toThrow(); } finally { process.env.NODE_ENV = prev; if (prevKey) process.env.MFA_ENCRYPTION_KEY = prevKey; }
  });
  it('hashIdentifier is keyed and deterministic', () => {
    const a = new SecretBoxService(cfg({ ...base, MFA_ENCRYPTION_KEY: key1 }));
    const b = new SecretBoxService(cfg({ ...base, JWT_SECRET: 'y'.repeat(48), MFA_ENCRYPTION_KEY: key1 }));
    expect(a.hashIdentifier('a@b.co')).toBe(a.hashIdentifier('a@b.co'));
    expect(a.hashIdentifier('a@b.co')).toMatch(/^[0-9a-f]{64}$/);
    expect(a.hashIdentifier('a@b.co')).not.toBe(b.hashIdentifier('a@b.co'));
    expect(a.hashIdentifier('a@b.co')).not.toBe(sha256Hex('a@b.co'));
  });
});

describe('token utilities', () => {
  it('generates 256-bit url-safe tokens', () => {
    const t = randomToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken()).not.toBe(t);
  });
  it('safeEqual is length-safe', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
  it('sanitizeText strips control and line-separator characters and clamps length', () => {
    expect(sanitizeText('a\r\nb\u0000c d')).toBe('a  b c d');
    expect(sanitizeText('x'.repeat(500), 10)).toHaveLength(10);
    expect(sanitizeText(undefined)).toBe('');
  });
});
