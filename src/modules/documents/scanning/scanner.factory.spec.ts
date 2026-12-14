import { ConfigService } from '@nestjs/config';
import { DocumentConfig } from '../document.config';
import { buildScanner } from './scanner.factory';
import { TestScanner, UnconfiguredScanner } from './test-and-unconfigured-scanners';
import { ClamAvScanner } from './clamav-scanner';

const build = (env: Record<string, unknown>) => buildScanner(new DocumentConfig(new ConfigService(env)));

describe('scanner selection', () => {
  it('defaults to the unconfigured scanner, which can never report clean', async () => {
    const s = build({});
    expect(s).toBeInstanceOf(UnconfiguredScanner);
    expect(await s.isAvailable()).toEqual({ available: false, version: null });
    expect(await s.scan({ data: Buffer.from('anything'), timeoutMs: 100 })).toMatchObject({ outcome: 'failed', retryable: true, code: 'SCANNER_NOT_CONFIGURED' });
  });
  it('selects ClamAV and the deterministic test scanner outside production', () => {
    expect(build({ DOCUMENT_SCANNER_PROVIDER: 'clamav' })).toBeInstanceOf(ClamAvScanner);
    expect(build({ DOCUMENT_SCANNER_PROVIDER: 'test', NODE_ENV: 'test' })).toBeInstanceOf(TestScanner);
  });
  it('refuses the test scanner in production', () => {
    expect(() => build({ DOCUMENT_SCANNER_PROVIDER: 'test', NODE_ENV: 'production' })).toThrow(/not allowed in production/);
  });
  it('the test scanner is deterministic and fails closed when unavailable', async () => {
    const s = new TestScanner();
    expect(await s.scan({ data: Buffer.from('plain'), timeoutMs: 100 })).toMatchObject({ outcome: 'clean' });
    expect(await s.scan({ data: Buffer.from('xx SB-TEST-MALWARE-MARKER xx'), timeoutMs: 100 })).toMatchObject({ outcome: 'infected' });
    s.available = false;
    expect(await s.scan({ data: Buffer.from('plain'), timeoutMs: 100 })).toMatchObject({ outcome: 'failed', retryable: true });
  });
});
