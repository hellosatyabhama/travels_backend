import { ConflictException, Inject, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { returnedRows } from '../../auth/crypto/db-rows';
import { STORAGE_PROVIDER } from '../../../infrastructure/storage/interfaces/storage-provider.interface';
import type { StorageProvider } from '../../../infrastructure/storage/interfaces/storage-provider.interface';
import { CUSTOMER_LIMITS } from '../../customers/customer.constants';
import { ProfileImageProcessor } from '../../customers/media/image-processor';
import type { ProcessorLimits } from '../../customers/media/image-processor';
import { FleetAuditService } from '../fleet-audit.service';
import { mapFleetDbError } from '../fleet-db-errors';
import type { VehiclePhotoDto, VehiclePhotoListDto } from '../dto/vehicle-photo.dto';

export interface UploadedPhoto { buffer: Buffer; mimetype?: string; filename?: string }
export interface PhotoContent { data: Buffer; mime: string; size: number; sha256: string }

const IP_RE = /^[0-9a-fA-F:.]+$/;
const ENTITY = 'vehicle';
const iso = (d: Date | string) => new Date(d).toISOString();
const photo404 = () => new NotFoundException({ message: 'Vehicle photo not found', code: 'VEHICLE_PHOTO_NOT_FOUND' });
const vehicle404 = () => new NotFoundException({ message: 'Vehicle not found', code: 'VEHICLE_NOT_FOUND' });

/**
 * Vehicle photo gallery on the private storage abstraction, with the Phase 10 sanitising image pipeline (decode every pixel,
 * apply EXIF orientation, drop ALL metadata including GPS, re-encode, re-validate; only the sanitised bytes are stored).
 *
 *  - AUTHORITATIVE state is `vehicle_photos` (`is_primary`, `position`). `vehicles.primary_photo_file_id` is a mirror kept by a
 *    database trigger, never written by this service, so the two cannot drift.
 *  - every mutation locks the vehicle row (`FOR UPDATE`): concurrent uploads, primary changes, reorders and removals of one
 *    vehicle serialise, so the gallery limit, the single primary and the dense 1..n ordering always hold. (A partial unique index is
 *    the backstop for "one primary".)
 *  - filesystem and database cannot share a transaction: object written first (random key), then ONE transaction; on failure the
 *    object is deleted. A crash in between leaves only an UNREFERENCED object, which the orphan report lists (never auto-deleted).
 *    Removing a photo soft-deletes the file row, then deletes the object best effort after commit; a failure leaves a soft-deleted row
 *    that stays reportable. No transaction is open while a file is read or written.
 *  - stored files are `vehicle_photo`, scan status stays `skipped` (re-encoding is NOT malware scanning and is reported truthfully).
 *  - possession of a photo id grants nothing: every route needs a staff permission and the photo must belong to the vehicle in the path.
 *  - a retired vehicle, and a vehicle of a rejected partner, accept no gallery changes (history stays readable).
 *  - audit values and events: counts and the photo id only; never image content, file names, hashes, paths or EXIF.
 */
@Injectable()
export class VehiclePhotosService {
  private readonly logger = new Logger(VehiclePhotosService.name);

  constructor(
    private readonly ds: DataSource, private readonly audit: FleetAuditService, private readonly images: ProfileImageProcessor, private readonly config: ConfigService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  get maxPhotos(): number { return Number(this.config.get('VEHICLE_PHOTO_MAX_PER_VEHICLE', 12)); }
  get maxBytes(): number { return Number(this.config.get('VEHICLE_PHOTO_MAX_BYTES', 5_242_880)); }
  private limits(): ProcessorLimits {
    const base = CUSTOMER_LIMITS.profilePicture;
    return {
      maxBytes: this.maxBytes, minSide: Number(this.config.get('VEHICLE_PHOTO_MIN_SIDE', 200)), maxSide: Number(this.config.get('VEHICLE_PHOTO_MAX_SIDE', 6000)),
      maxPixels: Number(this.config.get('VEHICLE_PHOTO_MAX_PIXELS', 24_000_000)), maxConcurrent: base.maxConcurrent, maxQueued: base.maxQueued, jpegQuality: base.jpegQuality,
    };
  }

  // ───────── read ─────────
  async list(vehicleId: string): Promise<VehiclePhotoListDto> {
    await this.requireVehicle(this.ds.manager, vehicleId, false);
    return { items: await this.rows(this.ds.manager, vehicleId), maxPhotos: this.maxPhotos };
  }

  async get(vehicleId: string, photoId: string): Promise<VehiclePhotoDto> {
    const p = (await this.rows(this.ds.manager, vehicleId, photoId))[0];
    if (!p) throw photo404();
    return p;
  }

  /** Streams the sanitised image to an authorised staff member. Integrity is re-verified on every read; the access is recorded. */
  async content(vehicleId: string, photoId: string, actor: AuthPrincipal, ctx: ClientContext): Promise<PhotoContent> {
    const r = (await this.ds.query(
      `SELECT sf.id AS file_id, sf.storage_key, sf.mime_type, sf.sha256 FROM vehicle_photos vp JOIN stored_files sf ON sf.id = vp.file_id AND sf.deleted_at IS NULL
        WHERE vp.id = $1 AND vp.vehicle_id = $2`, [photoId, vehicleId]))[0];
    if (!r) throw photo404();
    const data = await this.storage.read(r.storage_key).catch(() => { throw photo404(); });
    if (createHash('sha256').update(data).digest('hex') !== r.sha256) {
      this.logger.error(`vehicle photo integrity mismatch file=${r.file_id}`);
      throw photo404();
    }
    await this.access(this.ds, r.file_id, actor.userId, 'download', ctx).catch(() => this.logger.warn('file access record failed'));
    return { data, mime: r.mime_type, size: data.length, sha256: r.sha256 };
  }

  // ───────── write ─────────
  async upload(actor: AuthPrincipal, vehicleId: string, file: UploadedPhoto, ctx: ClientContext): Promise<VehiclePhotoDto> {
    await this.requireMutable(this.ds.manager, vehicleId, false); // cheap early refusal before any image work
    const clean = await this.images.process(file.buffer, file.mimetype, file.filename, this.limits());
    const stored = await this.storage.store({ category: 'vehicles', originalName: `vehicle-photo.${clean.ext}`, mimeType: clean.mime, buffer: clean.data });
    try {
      return await this.ds.transaction(async (m) => {
        await this.requireMutable(m, vehicleId, true);
        const count = (await m.query(`SELECT count(*)::int AS n, COALESCE(max(position), 0)::int AS maxpos FROM vehicle_photos WHERE vehicle_id = $1`, [vehicleId]))[0];
        if (count.n >= this.maxPhotos) throw new ConflictException({ message: `A vehicle can have at most ${this.maxPhotos} photos`, code: 'VEHICLE_PHOTO_LIMIT' });
        const f = (await m.query(
          `INSERT INTO stored_files (storage_provider, storage_key, original_filename, mime_type, size_bytes, sha256, category, uploaded_by, scan_status, metadata)
           VALUES ('local', $1, $2, $3, $4, $5, 'vehicle_photo', $6, 'skipped', $7::jsonb) RETURNING id`,
          [stored.key, `vehicle-photo.${clean.ext}`, clean.mime, stored.size, stored.checksum, actor.userId, JSON.stringify({ width: clean.width, height: clean.height, metadataStripped: true, reencoded: true })],
        ))[0];
        const isPrimary = count.n === 0;
        const p = (await m.query(`INSERT INTO vehicle_photos (vehicle_id, file_id, position, is_primary) VALUES ($1,$2,$3,$4) RETURNING id`, [vehicleId, f.id, count.maxpos + 1, isPrimary]))[0];
        await this.access(m, f.id, actor.userId, 'upload', ctx);
        await this.audit.record(m, { action: 'fleet.vehicle_photo.uploaded', actorUserId: actor.userId, entityType: ENTITY, entityId: vehicleId, ctx, after: { photoId: p.id, isPrimary, photos: count.n + 1 } });
        await this.audit.publish(m, 'vehicle.photos_changed', ENTITY, vehicleId, { vehicleId, change: 'uploaded', photoId: p.id, photos: count.n + 1 });
        return (await this.rows(m, vehicleId, p.id))[0];
      });
    } catch (e) {
      await this.storage.delete(stored.key).catch(() => this.logger.warn('compensation delete of an unreferenced vehicle photo failed'));
      return mapFleetDbError(e);
    }
  }

  async setPrimary(actor: AuthPrincipal, vehicleId: string, photoId: string, ctx: ClientContext): Promise<VehiclePhotoListDto> {
    return this.mutate(vehicleId, async (m) => {
      const cur = (await m.query(`SELECT id, is_primary FROM vehicle_photos WHERE id = $1 AND vehicle_id = $2 FOR UPDATE`, [photoId, vehicleId]))[0];
      if (!cur) throw photo404();
      if (cur.is_primary) return null; // idempotent
      // demote first: the partial unique index allows only one primary at any instant
      await m.query(`UPDATE vehicle_photos SET is_primary = false WHERE vehicle_id = $1 AND is_primary`, [vehicleId]);
      await m.query(`UPDATE vehicle_photos SET is_primary = true WHERE id = $1`, [photoId]);
      await this.audit.record(m, { action: 'fleet.vehicle_photo.primary_changed', actorUserId: actor.userId, entityType: ENTITY, entityId: vehicleId, ctx, after: { photoId } });
      await this.audit.publish(m, 'vehicle.photos_changed', ENTITY, vehicleId, { vehicleId, change: 'primary_changed', photoId });
      return null;
    });
  }

  async reorder(actor: AuthPrincipal, vehicleId: string, photoIds: string[], ctx: ClientContext): Promise<VehiclePhotoListDto> {
    return this.mutate(vehicleId, async (m) => {
      const cur: { id: string }[] = await m.query(`SELECT id FROM vehicle_photos WHERE vehicle_id = $1 ORDER BY id FOR UPDATE`, [vehicleId]);
      const have = new Set(cur.map((r) => r.id));
      if (photoIds.length !== have.size || photoIds.some((id) => !have.has(id))) {
        throw new UnprocessableEntityException({ message: 'photoIds must list every photo of this vehicle exactly once', code: 'PHOTO_ORDER_MISMATCH' });
      }
      await m.query(`UPDATE vehicle_photos vp SET position = o.ord::smallint FROM unnest($1::uuid[]) WITH ORDINALITY AS o(id, ord) WHERE vp.id = o.id AND vp.position <> o.ord`, [photoIds]);
      await this.audit.record(m, { action: 'fleet.vehicle_photo.reordered', actorUserId: actor.userId, entityType: ENTITY, entityId: vehicleId, ctx, after: { photos: photoIds.length } });
      await this.audit.publish(m, 'vehicle.photos_changed', ENTITY, vehicleId, { vehicleId, change: 'reordered', photos: photoIds.length });
      return null;
    });
  }

  /** Removes one photo. The next photo becomes primary when the primary is removed; positions close up. The object is deleted after commit. */
  async remove(actor: AuthPrincipal, vehicleId: string, photoId: string, ctx: ClientContext): Promise<void> {
    let key: string | null = null;
    await this.mutate(vehicleId, async (m) => {
      const gone = returnedRows<{ file_id: string; is_primary: boolean }>(await m.query(`DELETE FROM vehicle_photos WHERE id = $1 AND vehicle_id = $2 RETURNING file_id, is_primary`, [photoId, vehicleId]))[0];
      if (!gone) throw photo404();
      let promoted: string | null = null;
      if (gone.is_primary) {
        promoted = returnedRows<{ id: string }>(await m.query(`UPDATE vehicle_photos SET is_primary = true WHERE id = (SELECT id FROM vehicle_photos WHERE vehicle_id = $1 ORDER BY position, created_at, id LIMIT 1) RETURNING id`, [vehicleId]))[0]?.id ?? null;
      }
      await m.query(`UPDATE vehicle_photos vp SET position = o.rn::smallint FROM (SELECT id, row_number() OVER (ORDER BY position, created_at, id) AS rn FROM vehicle_photos WHERE vehicle_id = $1) o WHERE vp.id = o.id AND vp.position <> o.rn`, [vehicleId]);
      // Only a file that nothing else refers to may be retired (a photo file is referenced by this row alone, but check rather than assume).
      const shared = (await m.query(
        `SELECT (EXISTS (SELECT 1 FROM vehicle_photos WHERE file_id = $1) OR EXISTS (SELECT 1 FROM vehicles WHERE primary_photo_file_id = $1)
                 OR EXISTS (SELECT 1 FROM customer_profiles WHERE profile_photo_file_id = $1)) AS used`, [gone.file_id]))[0].used;
      if (!shared) {
        const f = returnedRows<{ storage_key: string }>(await m.query(`UPDATE stored_files SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING storage_key`, [gone.file_id]))[0];
        if (f) { key = f.storage_key; await this.access(m, gone.file_id, actor.userId, 'delete', ctx); }
      }
      const left = (await m.query(`SELECT count(*)::int AS n FROM vehicle_photos WHERE vehicle_id = $1`, [vehicleId]))[0].n;
      await this.audit.record(m, { action: 'fleet.vehicle_photo.removed', actorUserId: actor.userId, entityType: ENTITY, entityId: vehicleId, ctx, after: { photoId, photos: left, promotedPrimary: promoted !== null } });
      await this.audit.publish(m, 'vehicle.photos_changed', ENTITY, vehicleId, { vehicleId, change: 'removed', photoId, photos: left });
      return null;
    });
    if (key) await this.storage.delete(key).catch(() => this.logger.warn('vehicle photo object delete failed; it stays reportable as an orphan'));
  }

  // ───────── helpers ─────────
  /** One transaction: lock + validate the vehicle, run the change, return the fresh gallery. */
  private async mutate(vehicleId: string, work: (m: EntityManager) => Promise<null>): Promise<VehiclePhotoListDto> {
    try {
      return await this.ds.transaction(async (m) => {
        await this.requireMutable(m, vehicleId, true);
        await work(m);
        return { items: await this.rows(m, vehicleId), maxPhotos: this.maxPhotos };
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  private async requireVehicle(m: EntityManager, vehicleId: string, lock: boolean) {
    const v = (await m.query(
      `SELECT v.id, v.status, p.approval_status AS approval FROM vehicles v LEFT JOIN fleet_partners p ON p.id = v.fleet_partner_id
        WHERE v.id = $1 AND v.deleted_at IS NULL ${lock ? 'FOR UPDATE OF v' : ''}`, [vehicleId]))[0];
    if (!v) throw vehicle404();
    return v as { id: string; status: string; approval: string | null };
  }

  private async requireMutable(m: EntityManager, vehicleId: string, lock: boolean): Promise<void> {
    const v = await this.requireVehicle(m, vehicleId, lock);
    if (v.status === 'retired') throw new ConflictException({ message: 'A retired vehicle accepts no gallery changes', code: 'VEHICLE_RETIRED' });
    if (v.approval === 'rejected') throw new ConflictException({ message: 'A rejected partner accepts no changes', code: 'PARTNER_REJECTED' });
  }

  private async rows(m: EntityManager, vehicleId: string, photoId?: string): Promise<VehiclePhotoDto[]> {
    const r = await m.query(
      `SELECT vp.id, vp.vehicle_id, vp.position, vp.is_primary, vp.created_at, sf.mime_type, sf.size_bytes, sf.sha256, sf.metadata
         FROM vehicle_photos vp JOIN stored_files sf ON sf.id = vp.file_id
        WHERE vp.vehicle_id = $1 AND sf.deleted_at IS NULL ${photoId ? 'AND vp.id = $2' : ''} ORDER BY vp.position, vp.created_at, vp.id`, photoId ? [vehicleId, photoId] : [vehicleId]);
    return r.map((x: any): VehiclePhotoDto => ({
      id: x.id, vehicleId: x.vehicle_id, position: x.position, isPrimary: x.is_primary, mimeType: x.mime_type, sizeBytes: Number(x.size_bytes),
      width: Number(x.metadata?.width ?? 0), height: Number(x.metadata?.height ?? 0), sha256: x.sha256, createdAt: iso(x.created_at),
    }));
  }

  private async access(m: EntityManager | DataSource, fileId: string, userId: string, type: 'upload' | 'download' | 'delete', ctx: ClientContext): Promise<void> {
    await m.query(`INSERT INTO file_access_records (file_id, accessed_by, access_type, ip_address, correlation_id) VALUES ($1,$2,$3,$4,$5)`,
      [fileId, userId, type, ctx.ip && IP_RE.test(ctx.ip) ? ctx.ip : null, ctx.requestId ? String(ctx.requestId).slice(0, 100) : null]);
  }
}
