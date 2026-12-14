import type { MalwareScanner, ScanRequest, ScanResult } from './malware-scanner';

/** Used when no scanner is configured (the secure default): nothing can ever become clean. */
export class UnconfiguredScanner implements MalwareScanner {
  readonly name = 'none';
  async isAvailable() { return { available: false, version: null }; }
  async scan(_req: ScanRequest): Promise<ScanResult> {
    return { outcome: 'failed', engine: this.name, retryable: true, code: 'SCANNER_NOT_CONFIGURED' };
  }
}

export const TEST_SCANNER_MARKERS = {
  infected: 'SB-TEST-MALWARE-MARKER',
  transientFailure: 'SB-TEST-SCAN-TRANSIENT-FAIL',
  fatalFailure: 'SB-TEST-SCAN-FATAL-FAIL',
  timeout: 'SB-TEST-SCAN-HANG',
} as const;

/**
 * Deterministic scanner for automated tests ONLY. It judges content by marker strings, i.e. it detects nothing real.
 * DocumentScannerFactory refuses to build it when NODE_ENV=production, and environment validation rejects the setting.
 */
export class TestScanner implements MalwareScanner {
  readonly name = 'test-scanner';
  /** Tests can flip availability and observe calls. */
  available = true;
  calls = 0;
  async isAvailable() { return { available: this.available, version: 'test-1' }; }
  async scan(req: ScanRequest): Promise<ScanResult> {
    this.calls++;
    if (!this.available) return { outcome: 'failed', engine: this.name, retryable: true, code: 'SCANNER_UNAVAILABLE' };
    const text = req.data.toString('latin1');
    if (text.includes(TEST_SCANNER_MARKERS.timeout)) {
      await new Promise((r) => setTimeout(r, req.timeoutMs + 25));
      return { outcome: 'failed', engine: this.name, retryable: true, code: 'SCAN_TIMEOUT' };
    }
    if (text.includes(TEST_SCANNER_MARKERS.infected)) return { outcome: 'infected', engine: this.name, engineVersion: 'test-1', signature: 'Test.Marker.Detected' };
    if (text.includes(TEST_SCANNER_MARKERS.transientFailure)) return { outcome: 'failed', engine: this.name, retryable: true, code: 'SCANNER_ERROR' };
    if (text.includes(TEST_SCANNER_MARKERS.fatalFailure)) return { outcome: 'failed', engine: this.name, retryable: false, code: 'SCANNER_PROTOCOL_ERROR' };
    return { outcome: 'clean', engine: this.name, engineVersion: 'test-1' };
  }
}
