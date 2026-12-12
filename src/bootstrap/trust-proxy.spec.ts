import { parseTrustProxy } from './trust-proxy';

describe('parseTrustProxy', () => {
  it('ignores forwarded headers by default', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('')).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
  });
  it('accepts a hop count or an explicit proxy list', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('10.0.0.0/8, 127.0.0.1')).toEqual(['10.0.0.0/8', '127.0.0.1']);
  });
  it('rejects trust-everything because it lets clients pick their rate-limit identity', () => {
    expect(() => parseTrustProxy('true')).toThrow();
  });
});
