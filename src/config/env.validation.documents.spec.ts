import { envValidationSchema as schema } from './env.validation';

const base = { DB_HOST: 'h', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_DATABASE: 'd', REDIS_HOST: 'r', JWT_SECRET: 'x'.repeat(32) };
const prod = {
  ...base, NODE_ENV: 'production', JWT_PRIVATE_KEY: 'private-pem', JWT_PUBLIC_KEY: 'public-pem', JWT_KEY_ID: 'k1', MFA_ENCRYPTION_KEY: 'k'.repeat(32), SENSITIVE_DATA_KEY: 'A'.repeat(43), SENSITIVE_BLIND_INDEX_KEY: 'B'.repeat(43),
  SMTP_HOST: 'smtp.example.test', SMTP_FROM: 'no-reply@example.test', AUTH_EMAIL_LINK_BASE_URL: 'https://app.example.test',
};

describe('env validation (document engine)', () => {
  it('defaults to secure values: no scanner configured, orphan deletion off, no retention marker', () => {
    const { error, value } = schema.validate(base);
    expect(error).toBeUndefined();
    expect(value).toMatchObject({ DOCUMENT_SCANNER_PROVIDER: 'none', DOCUMENT_ORPHAN_SWEEP_ENABLED: false, DOCUMENT_ORPHAN_MODE: 'report', DOCUMENT_SCAN_CONCURRENCY: 1, DOCUMENT_MAX_FILE_BYTES: 10485760 });
    expect(value.DOCUMENT_RETENTION_DAYS).toBeUndefined();
  });
  it('rejects the test scanner in production but allows it elsewhere', () => {
    expect(schema.validate({ ...prod, DOCUMENT_SCANNER_PROVIDER: 'test' }).error?.message).toMatch(/test double/);
    expect(schema.validate({ ...prod, DOCUMENT_SCANNER_PROVIDER: 'clamav' }).error).toBeUndefined();
    expect(schema.validate({ ...prod }).error).toBeUndefined();
    expect(schema.validate({ ...base, DOCUMENT_SCANNER_PROVIDER: 'test' }).error).toBeUndefined();
  });
  it('rejects unknown scanners, out-of-range limits and unknown orphan modes', () => {
    for (const bad of [{ DOCUMENT_SCANNER_PROVIDER: 'virustotal' }, { DOCUMENT_SCAN_CONCURRENCY: 50 }, { DOCUMENT_ORPHAN_MODE: 'purge' }, { DOCUMENT_SCAN_TIMEOUT_MS: 10 }, { DOCUMENT_IMAGE_MAX_PIXELS: 1e10 }]) {
      expect(schema.validate({ ...base, ...bad }).error).toBeDefined();
    }
  });
});
