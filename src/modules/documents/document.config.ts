import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type ScannerProvider = 'none' | 'clamav' | 'test';

/** Typed, validated view of the DOCUMENT_* / CLAMAV_* settings (validation itself lives in env.validation.ts). */
@Injectable()
export class DocumentConfig {
  constructor(private readonly c: ConfigService) {}
  private n(k: string, d: number) { return Number(this.c.get(k, d)); }
  private b(k: string, d: boolean) { return String(this.c.get(k, d)) !== 'false'; }

  get scannerProvider(): ScannerProvider { return this.c.get<ScannerProvider>('DOCUMENT_SCANNER_PROVIDER', 'none'); }
  get isProduction(): boolean { return this.c.get('NODE_ENV') === 'production'; }
  get maxBytes(): number { return Math.min(this.n('DOCUMENT_MAX_FILE_BYTES', 10_485_760), this.n('MAX_FILE_SIZE', 10_485_760)); }
  get image() {
    return {
      maxBytes: this.maxBytes, minSide: this.n('DOCUMENT_IMAGE_MIN_SIDE', 100), maxSide: this.n('DOCUMENT_IMAGE_MAX_SIDE', 12_000),
      maxPixels: this.n('DOCUMENT_IMAGE_MAX_PIXELS', 40_000_000), maxConcurrent: this.n('DOCUMENT_IMAGE_MAX_CONCURRENT', 2), maxQueued: this.n('DOCUMENT_IMAGE_MAX_QUEUED', 8),
    };
  }
  get scan() {
    return {
      timeoutMs: this.n('DOCUMENT_SCAN_TIMEOUT_MS', 60_000), concurrency: this.n('DOCUMENT_SCAN_CONCURRENCY', 1), maxAttempts: this.n('DOCUMENT_SCAN_MAX_ATTEMPTS', 8),
      leaseSeconds: this.n('DOCUMENT_SCAN_LEASE_SECONDS', 300), workerEnabled: this.b('DOCUMENT_SCAN_WORKER_ENABLED', true),
      sweepEnabled: this.b('DOCUMENT_SCAN_SWEEP_ENABLED', true), sweepSeconds: this.n('DOCUMENT_SCAN_SWEEP_INTERVAL_SECONDS', 60), sweepBatch: this.n('DOCUMENT_SCAN_SWEEP_BATCH', 50),
    };
  }
  /** Calendar "today" (YYYY-MM-DD) in the business time zone: document validity dates are calendar dates, not instants. */
  today(): string {
    return new Date().toLocaleDateString('en-CA', { timeZone: String(this.c.get('BUSINESS_TIMEZONE', 'Asia/Kolkata')) });
  }
  get clamav() { return { host: String(this.c.get('CLAMAV_HOST', 'clamav')), port: this.n('CLAMAV_PORT', 3310) }; }
  /** Expiry sweeper (11.17). Default OFF: expiry is always evaluated from stored dates, the job only persists the consequences and emits reminders. */
  get expiry() {
    return { enabled: String(this.c.get('FLEET_EXPIRY_SWEEP_ENABLED', false)) === 'true', intervalMinutes: this.n('FLEET_EXPIRY_SWEEP_INTERVAL_MINUTES', 60), batch: this.n('FLEET_EXPIRY_SWEEP_BATCH', 100) };
  }
  get orphan() {
    return {
      enabled: String(this.c.get('DOCUMENT_ORPHAN_SWEEP_ENABLED', false)) === 'true',
      intervalMinutes: this.n('DOCUMENT_ORPHAN_INTERVAL_MINUTES', 360), graceMinutes: this.n('DOCUMENT_ORPHAN_GRACE_MINUTES', 1440), batch: this.n('DOCUMENT_ORPHAN_BATCH', 200),
      mode: this.c.get<'report' | 'delete'>('DOCUMENT_ORPHAN_MODE', 'report'),
    };
  }
  /** Minimum-hold marker only (stored_files.retention_until). Nothing is ever deleted automatically because of it. null = unset (policy not approved). */
  get retentionDays(): number | null {
    const v = this.c.get('DOCUMENT_RETENTION_DAYS');
    return v === undefined || v === '' || v === null ? null : Number(v);
  }
}
