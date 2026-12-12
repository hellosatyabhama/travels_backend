import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { STORAGE_PROVIDER } from '../../../infrastructure/storage/interfaces/storage-provider.interface';
import type { StorageProvider } from '../../../infrastructure/storage/interfaces/storage-provider.interface';
import { CustomerAuditService } from '../customer-audit.service';
import { ProfilePictureService } from './profile-picture.service';

export interface CleanupOptions {
  /** Objects/rows younger than this are never touched (uploads write the object BEFORE their database row). */
  graceMinutes: number;
  batchSize: number;
  maxBatches: number;
  repairDangling: boolean;
}

export interface CleanupReport {
  skipped?: 'locked' | 'backoff' | 'stopping';
  retiredObjectsRemoved: number;
  untrackedObjectsRemoved: number;
  danglingRows: number;
  danglingRepaired: number;
  scanned: number;
  errors: number;
  durationMs: number;
}

const LOCK_NAME = 'profile_picture_cleanup';
const MAX_BACKOFF_MS = 6 * 3600_000;

/**
 * Scheduled, multi-instance-safe cleanup of profile picture storage. One run =
 *   A. objects of retired (soft-deleted) pictures that nothing references any more;
 *   B. objects in the `customers` storage category that NO stored_files row refers to (failed/abandoned uploads), found
 *      by walking the category with a keyset cursor;
 *   C. live picture rows whose object is missing ("dangling"): always reported, repaired only when enabled.
 *
 * Safety rules:
 *  - only keys of the form customers/<uuid>.(jpg|png) are ever candidates; other categories are never listed;
 *  - nothing younger than the grace period is touched (default 24 h): an upload stores its object before its row is
 *    committed, and a replacement deletes the previous object only after commit;
 *  - an object is removed only if, immediately beforehand, NO stored_files row of any state references its key;
 *  - a PostgreSQL advisory lock allows one run at a time across all instances (a second instance reports `locked`);
 *  - work per run is bounded (batchSize x maxBatches) and every step is idempotent, so a failed item is simply retried by
 *    the next run; consecutive failed runs back off exponentially up to 6 h;
 *  - logs carry counts only (no keys, paths or customer data).
 * Assumes every uploaded file in the `customers` category has a stored_files row (platform file registry).
 */
@Injectable()
export class ProfilePictureCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ProfilePictureCleanupService.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<CleanupReport>;
  private stopping = false;
  private failures = 0;
  private backoffUntil = 0;
  private listCursor: string | null = null;
  private danglingCursor = '00000000-0000-0000-0000-000000000000';

  constructor(
    private readonly ds: DataSource,
    private readonly config: ConfigService,
    private readonly pictures: ProfilePictureService,
    private readonly audit: CustomerAuditService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  get options(): CleanupOptions {
    return {
      graceMinutes: this.config.get<number>('PROFILE_PICTURE_CLEANUP_GRACE_MINUTES', 1440),
      batchSize: this.config.get<number>('PROFILE_PICTURE_CLEANUP_BATCH_SIZE', 100),
      maxBatches: this.config.get<number>('PROFILE_PICTURE_CLEANUP_MAX_BATCHES', 5),
      repairDangling: this.config.get<boolean>('PROFILE_PICTURE_CLEANUP_REPAIR_DANGLING', false),
    };
  }

  onModuleInit(): void {
    if (!this.config.get<boolean>('PROFILE_PICTURE_CLEANUP_ENABLED', false)) return;
    const every = this.config.get<number>('PROFILE_PICTURE_CLEANUP_INTERVAL_MINUTES', 60) * 60_000;
    this.timer = setInterval(() => { void this.tick(); }, every);
    this.timer.unref();
    this.logger.log(`profile picture cleanup scheduled every ${every / 60_000} min (grace ${this.options.graceMinutes} min)`);
  }

  /** Graceful shutdown: no new run starts, the current run stops between items and is awaited. */
  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.running?.catch(() => undefined);
  }

  /** Timer entry point: never throws, never overlaps itself, backs off after failures. */
  async tick(): Promise<CleanupReport | null> {
    if (this.stopping || this.running) return null;
    if (Date.now() < this.backoffUntil) return null;
    this.running = this.runOnce();
    try {
      const report = await this.running;
      this.failures = report.errors > 0 && report.skipped === undefined && report.scanned === 0 ? this.failures + 1 : 0;
      return report;
    } catch {
      this.failures++;
      this.backoffUntil = Date.now() + Math.min(MAX_BACKOFF_MS, 60_000 * 2 ** this.failures);
      this.logger.error(`profile picture cleanup run failed; retrying after backoff (failures=${this.failures})`);
      return null;
    } finally {
      this.running = undefined;
    }
  }

  async runOnce(overrides: Partial<CleanupOptions> = {}): Promise<CleanupReport> {
    const started = Date.now();
    const o = { ...this.options, ...overrides };
    const report: CleanupReport = { retiredObjectsRemoved: 0, untrackedObjectsRemoved: 0, danglingRows: 0, danglingRepaired: 0, scanned: 0, errors: 0, durationMs: 0 };
    if (this.stopping) return { ...report, skipped: 'stopping' };
    const qr = this.ds.createQueryRunner();
    await qr.connect();
    try {
      const got = (await qr.query(`SELECT pg_try_advisory_lock(hashtext($1)) AS ok`, [LOCK_NAME]))[0]?.ok === true;
      if (!got) return { ...report, skipped: 'locked', durationMs: Date.now() - started };
      try {
        await this.retiredObjects(o, report);
        await this.untrackedObjects(o, report);
        await this.danglingRows(o, report);
      } finally {
        await qr.query(`SELECT pg_advisory_unlock(hashtext($1))`, [LOCK_NAME]).catch(() => undefined);
      }
    } finally {
      await qr.release();
    }
    report.durationMs = Date.now() - started;
    this.logger.log(`profile picture cleanup: retired=${report.retiredObjectsRemoved} untracked=${report.untrackedObjectsRemoved} dangling=${report.danglingRows} repaired=${report.danglingRepaired} scanned=${report.scanned} errors=${report.errors} ms=${report.durationMs}`);
    return report;
  }

  private stop = (): boolean => this.stopping;

  /** A. retired pictures whose object lingers. */
  private async retiredObjects(o: CleanupOptions, r: CleanupReport): Promise<void> {
    for (let i = 0; i < o.maxBatches && !this.stop(); i++) {
      const res = await this.pictures.reapOrphans(o.graceMinutes, o.batchSize, this.stop);
      r.retiredObjectsRemoved += res.removed;
      r.errors += res.errors;
      if (res.removed + res.errors < o.batchSize) break; // nothing more to do (rows are marked once handled)
    }
  }

  /** B. objects without any database row. */
  private async untrackedObjects(o: CleanupOptions, r: CleanupReport): Promise<void> {
    const cutoff = () => Date.now() - o.graceMinutes * 60_000;
    for (let i = 0; i < o.maxBatches && !this.stop(); i++) {
      const page = await this.storage.list('customers', { cursor: this.listCursor, limit: o.batchSize });
      r.scanned += page.items.length;
      const old = page.items.filter((it) => it.modifiedAt.getTime() < cutoff());
      if (old.length) {
        const known: { storage_key: string }[] = await this.ds.query(`SELECT storage_key FROM stored_files WHERE storage_key = ANY($1::text[])`, [old.map((x) => x.key)]);
        const tracked = new Set(known.map((k) => k.storage_key));
        for (const it of old) {
          if (this.stop()) break;
          if (tracked.has(it.key)) continue;
          try {
            // Re-check immediately before deleting: a row may have been committed since the batch query.
            const again = await this.ds.query(`SELECT 1 FROM stored_files WHERE storage_key = $1 LIMIT 1`, [it.key]);
            if (again.length) continue;
            await this.storage.delete(it.key);
            r.untrackedObjectsRemoved++;
          } catch {
            r.errors++;
          }
        }
      }
      this.listCursor = page.nextCursor;
      if (!page.nextCursor) break; // wrapped: the next run starts from the beginning again
    }
  }

  /** C. live rows pointing at objects that no longer exist. */
  private async danglingRows(o: CleanupOptions, r: CleanupReport): Promise<void> {
    for (let i = 0; i < o.maxBatches && !this.stop(); i++) {
      const rows: { id: string; storage_key: string }[] = await this.ds.query(
        `SELECT id, storage_key FROM stored_files WHERE category = 'profile_photo' AND deleted_at IS NULL AND id > $1::uuid ORDER BY id LIMIT $2`,
        [this.danglingCursor, o.batchSize]);
      if (!rows.length) { this.danglingCursor = '00000000-0000-0000-0000-000000000000'; break; }
      this.danglingCursor = rows[rows.length - 1].id;
      r.scanned += rows.length;
      for (const row of rows) {
        if (this.stop()) break;
        try {
          if (await this.storage.exists(row.storage_key)) continue;
          r.danglingRows++;
          if (o.repairDangling) await this.repair(row.id, r);
        } catch {
          r.errors++;
        }
      }
      if (rows.length < o.batchSize) { this.danglingCursor = '00000000-0000-0000-0000-000000000000'; break; }
    }
  }

  /** Clears the pointer to a file that is gone and retires its row; the customer can upload a new picture. */
  private async repair(fileId: string, r: CleanupReport): Promise<void> {
    await this.ds.transaction(async (m) => {
      const owner = (await m.query(`SELECT cp.id AS customer_id FROM customer_profiles cp WHERE cp.profile_photo_file_id = $1 FOR UPDATE`, [fileId]))[0];
      const file = (await m.query(`SELECT storage_key FROM stored_files WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [fileId]))[0];
      if (!file || (await this.storage.exists(file.storage_key))) return; // replaced or restored meanwhile
      if (owner) await m.query(`UPDATE customer_profiles SET profile_photo_file_id = NULL WHERE id = $1`, [owner.customer_id]);
      await m.query(`UPDATE stored_files SET deleted_at = now(), metadata = metadata || jsonb_build_object('objectPurgedAt', now(), 'repairedDangling', true) WHERE id = $1`, [fileId]);
      if (owner) await this.audit.record(m, { action: 'customer.profile_picture.removed', actorUserId: null, actorRoles: ['SYSTEM'], customerId: owner.customer_id, entityType: 'stored_file', entityId: fileId, after: { reason: 'object_missing' } });
      r.danglingRepaired++;
    });
  }
}
