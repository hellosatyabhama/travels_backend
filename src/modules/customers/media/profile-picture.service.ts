import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { STORAGE_PROVIDER } from '../../../infrastructure/storage/interfaces/storage-provider.interface';
import type { StorageProvider } from '../../../infrastructure/storage/interfaces/storage-provider.interface';
import { CUSTOMER_LIMITS } from '../customer.constants';
import { CustomerAuditService } from '../customer-audit.service';
import { CustomerContextService } from '../customer-context.service';
import { ProfileImageProcessor } from './image-processor';

export interface UploadedImage { buffer: Buffer; mimetype?: string; filename?: string }
export interface PictureStream { data: Buffer; mime: string; size: number; sha256: string }

const IP_RE = /^[0-9a-fA-F:.]+$/;

/**
 * Profile picture lifecycle on top of the private storage abstraction (works unchanged for a future object store).
 *
 * Filesystem and database cannot share a transaction, so the order is chosen so that the only possible leftovers are
 * harmless orphan FILES, never a profile pointing at a missing file:
 *   1. decode + re-encode in memory (ProfileImageProcessor; only the sanitised bytes are kept),            2. write the NEW object (random key),
 *   3. one DB transaction: new stored_files row, profile pointer swap, old row soft-deleted, audit,
 *   4a. transaction failed -> delete the new object (compensation); the old picture is untouched,
 *   4b. committed          -> delete the old object, best effort. A failure leaves a soft-deleted row whose object
 *       reapOrphans() removes later.
 * No transaction is ever open while a file is read or written.
 */
@Injectable()
export class ProfilePictureService {
  private readonly logger = new Logger(ProfilePictureService.name);

  constructor(
    private readonly ds: DataSource,
    private readonly ctxSvc: CustomerContextService,
    private readonly audit: CustomerAuditService,
    private readonly images: ProfileImageProcessor,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  async upload(p: AuthPrincipal, file: UploadedImage, ctx: ClientContext): Promise<{ replaced: boolean }> {
    await this.ctxSvc.customerId(p);
    const clean = await this.images.process(file.buffer, file.mimetype, file.filename, CUSTOMER_LIMITS.profilePicture);
    const stored = await this.storage.store({ category: 'customers', originalName: `profile-picture.${clean.ext}`, mimeType: clean.mime, buffer: clean.data });
    let old: { id: string; key: string } | null = null;
    try {
      old = await this.ds.transaction(async (m) => {
        const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
        const prev = (await m.query(
          `SELECT sf.id, sf.storage_key FROM customer_profiles cp JOIN stored_files sf ON sf.id = cp.profile_photo_file_id AND sf.deleted_at IS NULL WHERE cp.id = $1`, [customerId]))[0] as { id: string; storage_key: string } | undefined;
        const row = (await m.query(
          `INSERT INTO stored_files (storage_provider, storage_key, original_filename, mime_type, size_bytes, sha256, category, uploaded_by, scan_status, metadata)
           VALUES ('local', $1, $2, $3, $4, $5, 'profile_photo', $6, 'skipped', $7::jsonb) RETURNING id`,
          [stored.key, `profile-picture.${clean.ext}`, clean.mime, stored.size, stored.checksum, p.userId, JSON.stringify({ width: clean.width, height: clean.height, metadataStripped: true, reencoded: true })],
        ))[0];
        await m.query(`UPDATE customer_profiles SET profile_photo_file_id = $2 WHERE id = $1`, [customerId, row.id]);
        if (prev) await m.query(`UPDATE stored_files SET deleted_at = now() WHERE id = $1`, [prev.id]);
        await this.access(m, row.id, p.userId, 'upload', ctx);
        if (prev) await this.access(m, prev.id, p.userId, 'delete', ctx);
        await this.audit.record(m, { action: prev ? 'customer.profile_picture.replaced' : 'customer.profile_picture.uploaded', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, entityType: 'stored_file', entityId: row.id, after: { sizeBytes: stored.size, contentType: clean.mime }, ctx });
        return prev ? { id: prev.id, key: prev.storage_key } : null;
      });
    } catch (e) {
      await this.storage.delete(stored.key).catch(() => this.logger.warn('compensation delete of an unreferenced upload failed'));
      throw e;
    }
    if (old) await this.deleteObject(old.key);
    return { replaced: old !== null };
  }

  async download(p: AuthPrincipal, ctx: ClientContext): Promise<PictureStream> {
    const customerId = await this.ctxSvc.customerId(p);
    const row = (await this.ds.query(
      `SELECT sf.id, sf.storage_key, sf.mime_type, sf.sha256, sf.scan_status FROM customer_profiles cp
         JOIN stored_files sf ON sf.id = cp.profile_photo_file_id AND sf.deleted_at IS NULL WHERE cp.id = $1`, [customerId]))[0];
    if (!row || row.scan_status === 'infected') throw new NotFoundException({ message: 'No profile picture', code: 'PROFILE_PICTURE_NOT_FOUND' });
    const data = await this.storage.read(row.storage_key).catch(() => { throw new NotFoundException({ message: 'No profile picture', code: 'PROFILE_PICTURE_NOT_FOUND' }); });
    if (createHash('sha256').update(data).digest('hex') !== row.sha256) {
      this.logger.error(`profile picture integrity mismatch file=${row.id}`);
      throw new NotFoundException({ message: 'No profile picture', code: 'PROFILE_PICTURE_NOT_FOUND' });
    }
    await this.access(this.ds, row.id, p.userId, 'download', ctx).catch(() => this.logger.warn('file access record failed'));
    return { data, mime: row.mime_type, size: data.length, sha256: row.sha256 };
  }

  async remove(p: AuthPrincipal, ctx: ClientContext): Promise<{ removed: boolean }> {
    const old = await this.ds.transaction(async (m) => {
      const customerId = await this.ctxSvc.customerId(p, m, { lock: true });
      const prev = (await m.query(
        `SELECT sf.id, sf.storage_key FROM customer_profiles cp JOIN stored_files sf ON sf.id = cp.profile_photo_file_id AND sf.deleted_at IS NULL WHERE cp.id = $1`, [customerId]))[0] as { id: string; storage_key: string } | undefined;
      if (!prev) return null; // idempotent
      await m.query(`UPDATE customer_profiles SET profile_photo_file_id = NULL WHERE id = $1`, [customerId]);
      await m.query(`UPDATE stored_files SET deleted_at = now() WHERE id = $1`, [prev.id]);
      await this.access(m, prev.id, p.userId, 'delete', ctx);
      await this.audit.record(m, { action: 'customer.profile_picture.removed', actorUserId: p.userId, actorRoles: ['CUSTOMER'], customerId, entityType: 'stored_file', entityId: prev.id, ctx });
      return prev;
    });
    if (old) await this.deleteObject(old.storage_key);
    return { removed: old !== null };
  }

  /**
   * Removes objects of soft-deleted profile photos that a failed best-effort delete left behind. An object is only
   * removed when no live stored_files row or profile references the same key and the row was soft-deleted longer ago
   * than the grace period. Rows are marked `objectPurgedAt` afterwards, so a batch never re-selects them (no
   * starvation) and the call is idempotent. Called by ProfilePictureCleanupService.
   */
  async reapOrphans(olderThanMinutes = 60, limit = 200, stop: () => boolean = () => false): Promise<{ removed: number; errors: number }> {
    const rows: { id: string; storage_key: string }[] = await this.ds.query(
      `SELECT sf.id, sf.storage_key FROM stored_files sf
        WHERE sf.category = 'profile_photo' AND sf.deleted_at IS NOT NULL AND sf.deleted_at < now() - ($1::int * interval '1 minute')
          AND NOT (sf.metadata ? 'objectPurgedAt')
          AND NOT EXISTS (SELECT 1 FROM customer_profiles cp WHERE cp.profile_photo_file_id = sf.id)
          AND NOT EXISTS (SELECT 1 FROM stored_files o WHERE o.storage_key = sf.storage_key AND o.id <> sf.id AND o.deleted_at IS NULL)
        ORDER BY sf.deleted_at LIMIT $2`, [olderThanMinutes, limit]);
    let removed = 0; let errors = 0;
    for (const r of rows) {
      if (stop()) break;
      try {
        if (await this.storage.exists(r.storage_key)) { await this.storage.delete(r.storage_key); removed++; }
        await this.ds.query(`UPDATE stored_files SET metadata = metadata || jsonb_build_object('objectPurgedAt', now()) WHERE id = $1`, [r.id]);
      } catch {
        errors++; // stays selectable: retried by the next run
      }
    }
    return { removed, errors };
  }

  private async deleteObject(key: string): Promise<void> {
    await this.storage.delete(key).catch(() => this.logger.warn('profile picture object delete failed; reapOrphans() will retry'));
  }

  private async access(m: EntityManager | DataSource, fileId: string, userId: string, type: 'upload' | 'download' | 'delete', ctx: ClientContext): Promise<void> {
    await m.query(`INSERT INTO file_access_records (file_id, accessed_by, access_type, ip_address, correlation_id) VALUES ($1,$2,$3,$4,$5)`,
      [fileId, userId, type, ctx.ip && IP_RE.test(ctx.ip) ? ctx.ip : null, ctx.requestId ? ctx.requestId.slice(0, 100) : null]);
  }
}
