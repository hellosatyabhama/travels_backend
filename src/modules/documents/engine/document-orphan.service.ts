import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { STORAGE_PROVIDER } from '../../../infrastructure/storage/interfaces/storage-provider.interface';
import type { StorageProvider } from '../../../infrastructure/storage/interfaces/storage-provider.interface';
import { DocumentConfig } from '../document.config';
import { DOCUMENT_OWNERS, DOCUMENT_STORAGE_CATEGORY } from '../document.constants';

export interface OrphanReport {
  skipped?: 'locked' | 'stopping';
  scanned: number;
  untracked: number;
  removed: number;
  danglingRows: number;
  errors: number;
}

const LOCK = 'document_orphan_sweep';

/**
 * Finds document objects that no stored_files row refers to (a crash between "object written" and "row committed"), and live
 * document rows whose object is missing.
 *
 * Retention-safe by design:
 *  - default mode is REPORT: nothing is deleted. Deleting untracked objects needs DOCUMENT_ORPHAN_MODE=delete (explicit approval);
 *  - an object that ANY stored_files row refers to (live, retired, infected, rejected-document file ...) is never touched, so
 *    official document files are never removed by this service;
 *  - only objects older than the grace period are considered (uploads write the object before the row commits);
 *  - only the `documents` storage category is ever listed; one advisory lock allows a single run across instances; each run is
 *    bounded and resumes where the previous stopped; logs carry counts only.
 */
@Injectable()
export class DocumentOrphanService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DocumentOrphanService.name);
  private timer?: NodeJS.Timeout;
  private stopping = false;
  private running?: Promise<OrphanReport>;
  private cursor: string | null = null;

  constructor(private readonly ds: DataSource, private readonly cfg: DocumentConfig, @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider) {}

  onModuleInit(): void {
    const o = this.cfg.orphan;
    if (!o.enabled) return;
    this.timer = setInterval(() => { void this.tick(); }, o.intervalMinutes * 60_000);
    this.timer.unref();
    this.logger.log(`document orphan sweep scheduled every ${o.intervalMinutes} min (mode=${o.mode}, grace ${o.graceMinutes} min)`);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.running?.catch(() => undefined);
  }

  async tick(): Promise<OrphanReport | null> {
    if (this.stopping || this.running) return null;
    this.running = this.runOnce();
    try { return await this.running; } catch { this.logger.error('document orphan sweep failed'); return null; } finally { this.running = undefined; }
  }

  async runOnce(over: Partial<{ mode: 'report' | 'delete'; graceMinutes: number; batch: number }> = {}): Promise<OrphanReport> {
    const o = { ...this.cfg.orphan, ...over };
    const r: OrphanReport = { scanned: 0, untracked: 0, removed: 0, danglingRows: 0, errors: 0 };
    if (this.stopping) return { ...r, skipped: 'stopping' };
    const qr = this.ds.createQueryRunner();
    await qr.connect();
    try {
      if ((await qr.query(`SELECT pg_try_advisory_lock(hashtext($1)) AS ok`, [LOCK]))[0]?.ok !== true) return { ...r, skipped: 'locked' };
      try {
        const cutoff = Date.now() - o.graceMinutes * 60_000;
        const page = await this.storage.list(DOCUMENT_STORAGE_CATEGORY, { cursor: this.cursor, limit: o.batch });
        this.cursor = page.nextCursor;
        for (const obj of page.items) {
          if (this.stopping) break;
          r.scanned++;
          if (obj.modifiedAt.getTime() > cutoff) continue;
          const known = await this.ds.query(`SELECT 1 FROM stored_files WHERE storage_key = $1 LIMIT 1`, [obj.key]);
          if (known.length) continue;
          r.untracked++;
          if (o.mode === 'delete') {
            try {
              // re-check immediately before deleting: a row may have committed since the first look
              if ((await this.ds.query(`SELECT 1 FROM stored_files WHERE storage_key = $1 LIMIT 1`, [obj.key])).length) continue;
              await this.storage.delete(obj.key);
              r.removed++;
            } catch { r.errors++; }
          }
        }
        const cats = Object.values(DOCUMENT_OWNERS).map((x) => x.fileCategory);
        const rows = await this.ds.query(`SELECT storage_key FROM stored_files WHERE deleted_at IS NULL AND category = ANY($1) AND created_at < now() - make_interval(mins => $2) ORDER BY created_at LIMIT $3`, [cats, o.graceMinutes, o.batch]);
        for (const row of rows) { if (!(await this.storage.exists(row.storage_key).catch(() => true))) r.danglingRows++; }
        if (r.untracked || r.danglingRows) this.logger.warn(`document orphan sweep: scanned=${r.scanned} untracked=${r.untracked} removed=${r.removed} dangling=${r.danglingRows} mode=${o.mode}`);
      } finally {
        await qr.query(`SELECT pg_advisory_unlock(hashtext($1))`, [LOCK]).catch(() => undefined);
      }
    } finally {
      await qr.release();
    }
    return r;
  }
}
