import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { returnedRows } from '../../auth/crypto/db-rows';
import { STORAGE_PROVIDER } from '../../../infrastructure/storage/interfaces/storage-provider.interface';
import type { StorageProvider } from '../../../infrastructure/storage/interfaces/storage-provider.interface';
import { OutboxConsumerRegistry } from '../../../infrastructure/outbox/outbox-consumers';
import type { OutboxJobData } from '../../../infrastructure/outbox/outbox-consumers';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { BoundedGate } from '../security/bounded-gate';
import { DocumentConfig } from '../document.config';
import { DOCUMENT_EVENTS, DOCUMENT_OWNERS } from '../document.constants';
import { MALWARE_SCANNER } from './malware-scanner';
import type { MalwareScanner, ScanFailureCode, ScanResult } from './malware-scanner';
import { createHash } from 'node:crypto';

export type ScanRunResult = 'clean' | 'infected' | 'failed' | 'deferred' | 'skipped';

const DOC_CATEGORIES = Object.values(DOCUMENT_OWNERS).map((o) => o.fileCategory);
const SWEEP_LOCK = 'document_scan_sweep';
const backoffSeconds = (attempt: number) => Math.min(3600, 60 * 2 ** Math.max(0, attempt - 1));

/**
 * Malware scanning of stored document files. Truth lives in PostgreSQL (stored_files.scan_*), not in the queue.
 *
 * Safety properties
 *  - A file becomes `clean` only when the scanner positively said so, for exactly the bytes whose SHA-256 is recorded
 *    (the bytes read back from storage are re-hashed first; a mismatch is a non-retryable INTEGRITY_MISMATCH failure).
 *  - Scanner unavailable / not configured / timing out / erroring => `failed` with a code. Never `clean`.
 *  - `scan_attempts` is a fencing token: the claim increments it, the result is written only if it is unchanged, so a worker
 *    that outlived its lease cannot overwrite a newer attempt (idempotent, duplicate events are harmless).
 *  - Work is requested through the transactional outbox (event `fleet.document.scan_requested`, payload = ids only, never file
 *    content). A periodic sweep (advisory-locked, so one instance at a time) re-requests due retries and files whose request was
 *    lost, which also recovers from a worker that died mid-scan (lease expiry).
 *  - Concurrency is bounded (DOCUMENT_SCAN_CONCURRENCY); each scan has a hard timeout.
 *  - Logs carry counts, codes and ids only.
 */
@Injectable()
export class DocumentScanService implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DocumentScanService.name);
  private readonly gate = new BoundedGate('SCAN_BUSY');
  private timer?: NodeJS.Timeout;
  private stopping = false;
  private sweeping?: Promise<number>;

  constructor(
    private readonly ds: DataSource,
    private readonly cfg: DocumentConfig,
    private readonly audit: FleetAuditService,
    private readonly registry: OutboxConsumerRegistry,
    @Inject(MALWARE_SCANNER) private readonly scanner: MalwareScanner,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  /** Registered in onModuleInit so the consumer always exists before the outbox router/worker bootstraps. */
  onModuleInit(): void {
    this.registry.register({
      name: 'document-scan',
      eventTypes: [DOCUMENT_EVENTS.scanRequested],
      enabled: this.cfg.scan.workerEnabled,
      handle: async (job) => { await this.handle(job.data as OutboxJobData); },
    });
  }

  onApplicationBootstrap(): void {
    if (this.cfg.scan.workerEnabled && this.cfg.scan.sweepEnabled) {
      this.timer = setInterval(() => { void this.sweep(); }, this.cfg.scan.sweepSeconds * 1000);
      this.timer.unref();
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.sweeping?.catch(() => undefined);
  }

  /** Outbox consumer entry. Scan outcomes never throw; only infrastructure faults do (BullMQ then retries the job). */
  async handle(job: OutboxJobData): Promise<void> {
    const fileId = String((job.payload as { fileId?: string })?.fileId ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(fileId)) return; // malformed event: nothing safe to do, never guess
    await this.scanFile(fileId);
  }

  async scannerStatus(): Promise<{ provider: string; available: boolean; version: string | null }> {
    const s = await this.scanner.isAvailable().catch(() => ({ available: false, version: null }));
    return { provider: this.scanner.name, ...s };
  }

  async scanFile(fileId: string): Promise<ScanRunResult> {
    const release = await this.gate.acquire(this.cfg.scan.concurrency, 1000);
    try {
      return await this.scanLocked(fileId);
    } finally {
      release();
    }
  }

  private async scanLocked(fileId: string): Promise<ScanRunResult> {
    const { timeoutMs, leaseSeconds, maxAttempts } = this.cfg.scan;
    const avail = await this.scanner.isAvailable().catch(() => ({ available: false, version: null }));
    if (!avail.available) {
      // Safe failure state without consuming an attempt: the engine is the problem, not the file.
      const code: ScanFailureCode = this.scanner.name === 'none' ? 'SCANNER_NOT_CONFIGURED' : 'SCANNER_UNAVAILABLE';
      await this.ds.query(
        `UPDATE stored_files SET scan_status = 'failed', scan_failure_code = $2, scan_next_attempt_at = now() + make_interval(secs => $3), scan_lease_until = NULL
          WHERE id = $1 AND deleted_at IS NULL AND category = ANY($4) AND (scan_status = 'pending' OR (scan_status = 'failed' AND scan_next_attempt_at IS NOT NULL))`,
        [fileId, code, 300, DOC_CATEGORIES],
      );
      return 'deferred';
    }
    const claimed = returnedRows<{ storage_key: string; sha256: string; scan_attempts: number }>(await this.ds.query(
      `UPDATE stored_files SET scan_attempts = scan_attempts + 1, scan_lease_until = now() + make_interval(secs => $2)
        WHERE id = $1 AND deleted_at IS NULL AND category = ANY($3)
          AND (scan_status = 'pending' OR (scan_status = 'failed' AND scan_next_attempt_at IS NOT NULL AND scan_next_attempt_at <= now()))
          AND (scan_lease_until IS NULL OR scan_lease_until < now())
      RETURNING storage_key, sha256, scan_attempts`,
      [fileId, leaseSeconds, DOC_CATEGORIES],
    ))[0];
    if (!claimed) return 'skipped'; // already scanned, leased by another worker, not due yet, or a manual-requeue failure
    const attempt = claimed.scan_attempts;

    let result: ScanResult;
    try {
      let data: Buffer;
      try {
        data = await this.storage.read(claimed.storage_key);
      } catch {
        result = { outcome: 'failed', engine: this.scanner.name, retryable: false, code: 'FILE_MISSING' };
        return await this.record(fileId, claimed.sha256, attempt, result, maxAttempts);
      }
      if (createHash('sha256').update(data).digest('hex') !== claimed.sha256) {
        this.logger.error(`integrity mismatch for stored file ${fileId}: stored bytes differ from the recorded SHA-256`);
        result = { outcome: 'failed', engine: this.scanner.name, retryable: false, code: 'INTEGRITY_MISMATCH' };
        return await this.record(fileId, claimed.sha256, attempt, result, maxAttempts);
      }
      result = await this.withTimeout(this.scanner.scan({ data, timeoutMs }), timeoutMs + 5000);
    } catch (e) {
      this.logger.warn(`scan of ${fileId} errored (${(e as Error).name})`);
      result = { outcome: 'failed', engine: this.scanner.name, retryable: true, code: (e as { code?: string }).code === 'TIMEOUT' ? 'SCAN_TIMEOUT' : 'SCANNER_ERROR' };
    }
    return this.record(fileId, claimed.sha256, attempt, result, maxAttempts);
  }

  private withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })), ms);
      p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
    });
  }

  /** Writes the verdict in one transaction together with its audit row and event; fenced by the attempt number. */
  private async record(fileId: string, sha256: string, attempt: number, r: ScanResult, maxAttempts: number): Promise<ScanRunResult> {
    return this.ds.transaction(async (m) => {
      let done: { id: string } | undefined;
      if (r.outcome === 'clean' || r.outcome === 'infected') {
        done = returnedRows<{ id: string }>(await m.query(
          `UPDATE stored_files SET scan_status = $3, scanned_at = now(), scanned_sha256 = sha256, scan_engine = $4, scan_engine_version = $5,
                  scan_failure_code = NULL, scan_next_attempt_at = NULL, scan_lease_until = NULL
            WHERE id = $1 AND scan_attempts = $2 AND sha256 = $6 AND scan_status IN ('pending','failed') RETURNING id`,
          [fileId, attempt, r.outcome, r.engine.slice(0, 60), (r.engineVersion ?? null)?.slice(0, 120) ?? null, sha256],
        ))[0];
      } else {
        const exhausted = r.retryable && attempt >= maxAttempts;
        const next = r.retryable && !exhausted ? backoffSeconds(attempt) : null;
        done = returnedRows<{ id: string }>(await m.query(
          `UPDATE stored_files SET scan_status = 'failed', scan_failure_code = $3, scan_engine = $4,
                  scan_next_attempt_at = CASE WHEN $5::int IS NULL THEN NULL ELSE now() + make_interval(secs => $5::int) END, scan_lease_until = NULL
            WHERE id = $1 AND scan_attempts = $2 AND sha256 = $6 AND scan_status IN ('pending','failed') RETURNING id`,
          [fileId, attempt, exhausted ? 'ATTEMPTS_EXHAUSTED' : r.code, r.engine.slice(0, 60), next, sha256],
        ))[0];
      }
      if (!done) return 'skipped' as const; // fenced out: a newer attempt owns the file
      const doc = await this.documentOf(m, fileId);
      if (r.outcome !== 'failed' || !r.retryable) {
        // Terminal outcomes (and non-retryable failures) are auditable events; transient failures are not (they would flood).
        await this.audit.record(m, {
          action: 'fleet.document.scan_completed', actorUserId: null, entityType: doc?.aggregate ?? 'stored_file', entityId: doc?.id ?? fileId,
          after: { outcome: r.outcome, engine: r.engine, ...(r.outcome === 'failed' ? { failureCode: r.code } : {}), attempts: attempt },
        });
        await this.audit.publish(m, DOCUMENT_EVENTS.scanCompleted, doc?.aggregate ?? 'stored_file', doc?.id ?? fileId, {
          fileId, documentId: doc?.id ?? null, ownerKind: doc?.kind ?? null, outcome: r.outcome, ...(r.outcome === 'failed' ? { failureCode: r.code } : {}),
        });
      }
      return r.outcome === 'failed' ? ('failed' as const) : r.outcome;
    });
  }

  private async documentOf(m: { query: (q: string, p?: unknown[]) => Promise<any> }, fileId: string) {
    for (const [kind, o] of Object.entries(DOCUMENT_OWNERS)) {
      const row = (await m.query(`SELECT id FROM ${o.table} WHERE file_id = $1`, [fileId]))[0];
      if (row) return { id: row.id as string, kind, aggregate: o.aggregate };
    }
    return null;
  }

  /** Re-requests scans that are due (retries, lost requests, expired leases). Returns the number re-requested. */
  async sweep(): Promise<number> {
    if (this.stopping || this.sweeping) return 0;
    this.sweeping = this.sweepOnce();
    try { return await this.sweeping; } catch { this.logger.error('document scan sweep failed'); return 0; } finally { this.sweeping = undefined; }
  }

  private async sweepOnce(): Promise<number> {
    const qr = this.ds.createQueryRunner();
    await qr.connect();
    try {
      if ((await qr.query(`SELECT pg_try_advisory_lock(hashtext($1)) AS ok`, [SWEEP_LOCK]))[0]?.ok !== true) return 0;
      try {
        const due = await this.ds.query(
          `SELECT id FROM stored_files
            WHERE deleted_at IS NULL AND category = ANY($1)
              AND ((scan_status = 'pending' AND created_at < now() - interval '30 seconds')
                OR (scan_status = 'failed' AND scan_next_attempt_at IS NOT NULL AND scan_next_attempt_at <= now()))
              AND (scan_lease_until IS NULL OR scan_lease_until < now())
              AND NOT EXISTS (SELECT 1 FROM outbox_events o
                               WHERE o.event_type = $3 AND o.aggregate_type = 'stored_file' AND o.aggregate_id = stored_files.id::text
                                 AND (o.status = 'pending' OR o.created_at > now() - make_interval(secs => $4)))
            ORDER BY created_at LIMIT $2`,
          [DOC_CATEGORIES, this.cfg.scan.sweepBatch, DOCUMENT_EVENTS.scanRequested, this.cfg.scan.leaseSeconds],
        );
        for (const { id } of due) await this.requestScan(id);
        return due.length;
      } finally {
        await qr.query(`SELECT pg_advisory_unlock(hashtext($1))`, [SWEEP_LOCK]).catch(() => undefined);
      }
    } finally {
      await qr.release();
    }
  }

  /**
   * Publishes a scan request (own transaction). Duplicates are bounded by the sweep query (no new request while an unpublished or
   * recent scan_requested outbox event exists for the file), NOT by stamping scan_next_attempt_at, which is retry backoff only.
   */
  private async requestScan(fileId: string): Promise<void> {
    await this.ds.transaction(async (m) => {
      await this.audit.publish(m, DOCUMENT_EVENTS.scanRequested, 'stored_file', fileId, { fileId });
    });
  }

  /**
   * Operator action: a failed scan that will not retry on its own (non-retryable code or attempts exhausted) is put back to
   * `pending` with a fresh attempt budget. A clean/infected verdict is final and cannot be requeued (new upload required).
   */
  async requeue(m: Parameters<FleetAuditService['record']>[0], fileId: string): Promise<boolean> {
    const row = returnedRows<{ id: string }>(await m.query(
      `UPDATE stored_files SET scan_status = 'pending', scan_attempts = 0, scan_next_attempt_at = NULL, scan_failure_code = NULL, scan_lease_until = NULL
        WHERE id = $1 AND scan_status = 'failed' AND deleted_at IS NULL AND category = ANY($2) RETURNING id`, [fileId, DOC_CATEGORIES]))[0];
    if (!row) return false;
    await this.audit.publish(m, DOCUMENT_EVENTS.scanRequested, 'stored_file', fileId, { fileId });
    return true;
  }
}
