import { maskEmail, maskMobile, normalizeEmail, normalizeMobile } from './identifier.util';

describe('identifier normalisation', () => {
  it('lower-cases and trims emails; rejects malformed ones', () => {
    expect(normalizeEmail('  Asha@Example.COM ')).toBe('asha@example.com');
    for (const bad of ['', 'a', 'a@b', 'a b@c.de', 'a..b@c.de', 'a@.c.de', `${'x'.repeat(65)}@c.de`]) expect(normalizeEmail(bad)).toBeNull();
  });
  it('normalises mobile numbers to E.164', () => {
    expect(normalizeMobile('98765 43210')).toBe('+919876543210');
    expect(normalizeMobile('09876543210')).toBe('+919876543210');
    expect(normalizeMobile('+91 98765-43210')).toBe('+919876543210');
    expect(normalizeMobile('0044 7911 123456')).toBe('+447911123456');
    expect(normalizeMobile('9876543210', '+44')).toBe('+449876543210');
  });
  it('rejects non-numeric, too short and too long numbers', () => {
    for (const bad of ['abc', '12', '+0123456789', '+1234567890123456', '98a765']) expect(normalizeMobile(bad)).toBeNull();
  });
  it('masks identifiers for display', () => {
    expect(maskEmail('asha@example.com')).toBe('a***@example.com');
    expect(maskMobile('+919876543210')).not.toContain('98765');
  });
});
