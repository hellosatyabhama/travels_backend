import { checkPassword, normalizePassword } from './password-policy';

const limits = { minLength: 15, maxLength: 128 };

describe('password policy', () => {
  it('requires at least 15 characters and applies no composition rules', () => {
    expect(checkPassword('a'.repeat(14), limits)).toBe('too_short');
    expect(checkPassword('correct horse battery', limits)).toBeNull(); // lowercase + spaces only
    expect(checkPassword('1234567890123456', limits)).toBe('common');
  });
  it('supports long passphrases up to the documented maximum and rejects beyond it without truncating', () => {
    expect(checkPassword(`${'passphrase words '.repeat(7)}end`, limits)).toBeNull();
    expect(checkPassword('x'.repeat(129), limits)).toBe('too_long');
    expect(checkPassword(`${'abcdefghij'.repeat(13)}`, limits)).toBe('too_long');
    expect(checkPassword('é'.repeat(2000), limits)).toBe('too_long');
  });
  it('counts code points after NFKC (an emoji or combined glyph is one character)', () => {
    expect(checkPassword('😀'.repeat(15), limits)).toBe('low_entropy');
    expect(normalizePassword('ＡＢＣ')).toBe('ABC');
  });
  it('rejects common passwords and ones containing the account identifiers', () => {
    expect(checkPassword('passwordpassword', limits)).toBe('common');
    expect(checkPassword('maheshwari.k is the best', limits, { email: 'maheshwari.k@example.test' })).toBe('contains_identifier');
  });
  it('rejects non-strings', () => {
    expect(checkPassword(12345678901234567 as never, limits)).toBe('not_a_string');
    expect(checkPassword(undefined, limits)).toBe('not_a_string');
  });
});
