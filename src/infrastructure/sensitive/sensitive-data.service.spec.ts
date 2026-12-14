import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { envValidationSchema as schema } from '../../config/env.validation';
import { SensitiveDataException, SensitiveDataService } from './sensitive-data.service';
import { maskIdentifier, SENSITIVE_FIELDS } from './sensitive-fields';

const key = () => randomBytes(32).toString('base64url');
const svc = (env: Record<string, unknown>) => new SensitiveDataService(new ConfigService(env));
const K1 = key(), K2 = key(), BLIND = key();
const R1 = '11111111-1111-4111-8111-111111111111', R2 = '22222222-2222-4222-8222-222222222222';
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as any).code ?? (e as any).getResponse?.()?.code ?? 'ERR'; } return 'NO_ERROR'; };

describe('SensitiveDataService (AES-256-GCM envelope, AAD binding, key versions)', () => {
  const s = svc({ SENSITIVE_DATA_KEY: K1, SENSITIVE_BLIND_INDEX_KEY: BLIND });

  it('round-trips a normalized value and never repeats a ciphertext', () => {
    const a = s.protect('fleet_partner.pan', R1, ' abcde1234f ');
    const b = s.protect('fleet_partner.pan', R1, 'ABCDE1234F');
    expect(a.encrypted).not.toBe(b.encrypted);
    expect(a.encrypted).toMatch(/^sb1\.1\.[\w-]{16}\.[\w-]+\.[\w-]{22}$/);
    expect(s.reveal('fleet_partner.pan', R1, a.encrypted)).toBe('ABCDE1234F');
    expect(a.encrypted).not.toContain('ABCDE');
    expect(a.last4).toBe('234F');
    expect(a.blindIndex).toBeNull(); // PAN has no lookup requirement: no blind index
  });

  it('normalizes unicode and separators per field and rejects invalid shapes without echoing the input', () => {
    expect(s.reveal('driver_profile.licence_number', R1, s.protect('driver_profile.licence_number', R1, 'ka-01 2020/0001234').encrypted)).toBe('KA0120200001234');
    expect(s.reveal('vehicle_document.document_number', R1, s.protect('vehicle_document.document_number', R1, '  ｐｏｌ  ９８７６５  ').encrypted)).toBe('POL 98765');
    for (const bad of ['', 'ABCDE12345', 'ABCDE1234\u0000F']) expect(code(() => s.protect('fleet_partner.pan', R1, bad))).toBe('INVALID_IDENTIFIER');
    try { s.protect('fleet_partner.pan', R1, 'SECRET-VALUE'); } catch (e) { expect(JSON.stringify((e as any).getResponse())).not.toContain('SECRET'); }
    expect(code(() => s.protect('driver_profile.licence_number', R1, 'short'))).toBe('INVALID_IDENTIFIER');
  });

  it('rejects tampered ciphertext, tampered tag, malformed envelopes and a different key', () => {
    const e = s.protect('fleet_partner.pan', R1, 'ABCDE1234F').encrypted;
    const [p, v, iv, ct, tag] = e.split('.');
    const flip = (x: string) => (x[0] === 'A' ? 'B' : 'A') + x.slice(1);
    for (const bad of [[p, v, iv, flip(ct), tag], [p, v, iv, ct, flip(tag)], [p, v, flip(iv), ct, tag]].map((x) => x.join('.')).concat(['', 'x', 'sb1.1.a.b.c', `sb2.${v}.${iv}.${ct}.${tag}`, `${e}.extra`])) {
      expect(code(() => s.reveal('fleet_partner.pan', R1, bad))).toBe('SENSITIVE_DATA_INTEGRITY');
    }
    const other = svc({ SENSITIVE_DATA_KEY: K2, SENSITIVE_BLIND_INDEX_KEY: BLIND });
    expect(code(() => other.reveal('fleet_partner.pan', R1, e))).toBe('SENSITIVE_DATA_INTEGRITY');
  });

  it('binds ciphertext to its record and field: substitution is rejected', () => {
    const e = s.protect('vehicle_document.document_number', R1, 'POLICY-12345').encrypted;
    expect(code(() => s.reveal('vehicle_document.document_number', R2, e))).toBe('SENSITIVE_DATA_INTEGRITY'); // other record
    expect(code(() => s.reveal('driver_document.document_number', R1, e))).toBe('SENSITIVE_DATA_INTEGRITY'); // other entity, same column
    expect(code(() => s.reveal('driver_profile.licence_number', R1, e))).toBe('SENSITIVE_DATA_INTEGRITY'); // other field
    expect(s.reveal('vehicle_document.document_number', R1, e)).toBe('POLICY-12345');
  });

  it('keeps decrypting old key versions, writes with the active one, and rotates', () => {
    const old = s.protect('fleet_partner.pan', R1, 'ABCDE1234F').encrypted;
    const rotated = svc({ SENSITIVE_DATA_KEY: K2, SENSITIVE_DATA_KEY_VERSION: 2, SENSITIVE_DATA_PREVIOUS_KEYS: JSON.stringify({ 1: K1 }), SENSITIVE_BLIND_INDEX_KEY: BLIND });
    expect(rotated.reveal('fleet_partner.pan', R1, old)).toBe('ABCDE1234F');
    expect(rotated.keyVersionOf(rotated.protect('fleet_partner.pan', R1, 'ABCDE1234F').encrypted)).toBe(2);
    expect(rotated.needsRotation(old)).toBe(true);
    const next = rotated.rotate('fleet_partner.pan', R1, old);
    expect(rotated.needsRotation(next)).toBe(false);
    expect(rotated.reveal('fleet_partner.pan', R1, next)).toBe('ABCDE1234F');
    expect(rotated.rotate('fleet_partner.pan', R1, old)).not.toBe(next); // fresh IV every time
  });

  it('a missing historical key is a controlled failure, not a crash or a guess', () => {
    const old = s.protect('fleet_partner.pan', R1, 'ABCDE1234F').encrypted;
    const noHistory = svc({ SENSITIVE_DATA_KEY: K2, SENSITIVE_DATA_KEY_VERSION: 2, SENSITIVE_BLIND_INDEX_KEY: BLIND });
    expect(code(() => noHistory.reveal('fleet_partner.pan', R1, old))).toBe('SENSITIVE_KEY_UNAVAILABLE');
    expect(code(() => s.reveal('fleet_partner.pan', R1, old.replace('sb1.1.', 'sb1.9.')))).toBe('SENSITIVE_KEY_UNAVAILABLE');
  });

  it('fails closed with no configuration: no plaintext fallback and no ephemeral key', () => {
    const none = svc({});
    expect(none.configured).toBe(false);
    expect(code(() => none.protect('fleet_partner.pan', R1, 'ABCDE1234F'))).toBe('SENSITIVE_DATA_UNAVAILABLE');
    expect(code(() => none.reveal('fleet_partner.pan', R1, 'sb1.1.x.y.z'))).toBe('SENSITIVE_DATA_UNAVAILABLE');
    expect(svc({ SENSITIVE_DATA_KEY: 'short' }).configured).toBe(false);
    expect(svc({ SENSITIVE_DATA_KEY: K1 }).configured).toBe(true); // without a blind key only blind-indexed fields fail
    expect(code(() => svc({ SENSITIVE_DATA_KEY: K1 }).protect('driver_profile.licence_number', R1, 'KA01202000012'))).toBe('SENSITIVE_DATA_UNAVAILABLE');
  });

  it('blind index: keyed, field-scoped, deterministic, normalization-consistent, and separate from the encryption key', () => {
    const h = s.protect('driver_profile.licence_number', R1, 'ka-01 2020 0001234').blindIndex!;
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(s.blindIndexForInput('driver_profile.licence_number', 'KA0120200001234')).toBe(h);
    expect(s.protect('driver_profile.licence_number', R2, 'KA0120200001234').blindIndex).toBe(h); // equal across rows (needed for uniqueness)
    expect(s.blindIndexOf('driver_profile.licence_number', 'KA0120200001234')).not.toBe(s.blindIndexOf('vehicle_document.document_number', 'KA0120200001234'));
    expect(svc({ SENSITIVE_DATA_KEY: K1, SENSITIVE_BLIND_INDEX_KEY: key() }).blindIndexOf('driver_profile.licence_number', 'KA0120200001234')).not.toBe(h);
  });

  it('masks by field, reveals no more than a 4-character tail, and nothing for short values', () => {
    const pan = SENSITIVE_FIELDS['fleet_partner.pan'], doc = SENSITIVE_FIELDS['vehicle_document.document_number'];
    expect(maskIdentifier(pan, { last4: '234F', present: true })).toBe('******234F');
    expect(maskIdentifier(doc, { last4: '5678', present: true })).toBe('********5678');
    expect(maskIdentifier(doc, { last4: null, present: true })).toBe('********'); // short value
    expect(maskIdentifier(doc, { last4: null, present: false })).toBeNull();
    expect(s.protect('vehicle_document.document_number', R1, 'AB12').last4).toBeNull();
    expect(s.protect('vehicle_document.document_number', R1, 'AB123456').last4).toBe('3456');
  });
});

describe('sensitive key configuration validation', () => {
  const base = { DB_HOST: 'h', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_DATABASE: 'd', REDIS_HOST: 'r', JWT_SECRET: 'x'.repeat(32) };
  const prod = { ...base, NODE_ENV: 'production', JWT_PRIVATE_KEY: 'a', JWT_PUBLIC_KEY: 'b', JWT_KEY_ID: 'k', MFA_ENCRYPTION_KEY: 'm'.repeat(32), SMTP_HOST: 's', SMTP_FROM: 'f@example.test', AUTH_EMAIL_LINK_BASE_URL: 'https://a.example.test' };
  const msg = (extra: Record<string, unknown>, from = base) => schema.validate({ ...from, ...extra }).error?.message;

  it('is optional outside production but strictly validated when present', () => {
    expect(msg({})).toBeUndefined();
    expect(msg({ SENSITIVE_DATA_KEY: key(), SENSITIVE_BLIND_INDEX_KEY: key() })).toBeUndefined();
    expect(msg({ SENSITIVE_DATA_KEY: 'not-a-key' })).toMatch(/SENSITIVE_DATA_KEY/);
    expect(msg({ SENSITIVE_DATA_KEY: randomBytes(16).toString('base64url') })).toMatch(/32 random bytes/);
    expect(msg({ SENSITIVE_DATA_KEY: key() + '!' })).toMatch(/32 random bytes/);
  });
  it('requires both keys in production', () => {
    expect(msg({}, prod)).toMatch(/required in production/);
    expect(msg({ SENSITIVE_DATA_KEY: key() }, prod)).toMatch(/required in production/);
    expect(msg({ SENSITIVE_DATA_KEY: key(), SENSITIVE_BLIND_INDEX_KEY: key() }, prod)).toBeUndefined();
  });
  it('rejects key reuse, duplicate versions and malformed key rings, never echoing key material', () => {
    const a = key();
    expect(msg({ SENSITIVE_DATA_KEY: a, SENSITIVE_BLIND_INDEX_KEY: a })).toMatch(/must not equal/);
    expect(msg({ SENSITIVE_DATA_KEY: key(), SENSITIVE_DATA_PREVIOUS_KEYS: JSON.stringify({ 1: a, 2: a }), SENSITIVE_DATA_KEY_VERSION: 3 })).toMatch(/must not equal/);
    expect(msg({ SENSITIVE_DATA_KEY: key(), SENSITIVE_DATA_KEY_VERSION: 2, SENSITIVE_DATA_PREVIOUS_KEYS: JSON.stringify({ 2: key() }) })).toMatch(/active key version/);
    expect(msg({ SENSITIVE_DATA_KEY: key(), SENSITIVE_DATA_PREVIOUS_KEYS: '{bad' })).toMatch(/JSON object/);
    expect(msg({ SENSITIVE_DATA_KEY_VERSION: 2, SENSITIVE_DATA_PREVIOUS_KEYS: JSON.stringify({ 1: key() }) })).toMatch(/requires an active/);
    const reuse = Buffer.alloc(32, 7).toString('base64url');
    expect(msg({ SENSITIVE_DATA_KEY: reuse, MFA_ENCRYPTION_KEY: reuse })).toMatch(/reuse another application secret/);
    for (const m of [msg({ SENSITIVE_DATA_KEY: a, SENSITIVE_BLIND_INDEX_KEY: a }), msg({ SENSITIVE_DATA_KEY: reuse, MFA_ENCRYPTION_KEY: reuse })]) expect(m).not.toContain(a);
  });
  it('ships no key in .env.example', () => {
    const env = require('node:fs').readFileSync('.env.example', 'utf8') as string;
    for (const k of ['SENSITIVE_DATA_KEY', 'SENSITIVE_BLIND_INDEX_KEY']) expect(env).toMatch(new RegExp(`^${k}=$`, 'm'));
  });
});

export { SensitiveDataException };
