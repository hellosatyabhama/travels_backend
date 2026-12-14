import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { returnedRows } from '../../auth/crypto/db-rows';
import { STORAGE_PROVIDER } from '../../../infrastructure/storage/interfaces/storage-provider.interface';
import type { StorageProvider } from '../../../infrastructure/storage/interfaces/storage-provider.interface';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { DriverEligibilityService } from '../../fleet/drivers/driver-eligibility.service';
import { mapFleetDbError } from '../../fleet/fleet-db-errors';
import { DocumentConfig } from '../document.config';
import { DOCUMENT_EVENTS, DOCUMENT_OWNERS, DOCUMENT_STORAGE_CATEGORY } from '../document.constants';
import type { DocumentOwnerKind } from '../document.constants';
import { DocumentFileValidator } from '../security/document-file.validator';
import type { DocumentFileInput } from '../security/document-file.validator';
import { DocumentScanService } from '../scanning/document-scan.service';

export interface SubmitDocumentInput { file: DocumentFileInput; documentTypeCode: string; issuedOn?: string; expiresOn?: string }
export interface DocumentView {
  id: string; ownerKind: DocumentOwnerKind; ownerId: string;
  documentType: { code: string; name: string; requiresExpiry: boolean };
  status: string; issuedOn: string | null; expiresOn: string | null;
  file: { fileName: string; mimeType: string; sizeBytes: number; sha256: string };
  scan: { status: string; engine: string | null; scannedAt: string | null; failureCode: string | null; attempts: number };
  /** Quarantined = not (yet) scanned clean: it cannot be downloaded, reviewed or approved. */
  quarantined: boolean;
  reviewedAt: string | null; rejectionReason: string | null; createdAt: string; allowedActions: string[];
}
export interface DownloadedDocument { data: Buffer; mime: string; size: number; fileName: string }

const iso = (d: unknown): string | null => (d ? new Date(d as string).toISOString() : null);
// pg returns DATE columns as local-midnight Date objects: format with LOCAL parts (toISOString would shift the day in UTC+ zones).
const pad = (n: number) => String(n).padStart(2, '0');
const day = (d: unknown): string | null => (d ? (d instanceof Date ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : String(d).slice(0, 10)) : null);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Generic document lifecycle for partner / vehicle / driver documents (existing tables; the owner kind selects the table).
 *
 * Two independent axes (never merged):
 *   scan   (stored_files.scan_status):  pending | failed -> clean | infected     "is the content safe to open?"
 *   review (document.status):           uploaded -> under_review -> approved | rejected (+ superseded, expired)  "is it genuine and acceptable?"
 * A clean scan never implies authenticity, and review is impossible until the scan is clean (also enforced by DB triggers).
 *
 * Filesystem + database cannot share a transaction. Order: validate in memory -> write the object (random key) -> ONE database
 * transaction (file row, document row, review trail, access record, audit, events) -> on failure delete the object we just wrote.
 * A crash between those steps can only leave an UNREFERENCED object, which DocumentOrphanService reports (and removes only when
 * explicitly configured). Official document objects are never deleted by this service.
 */
@Injectable()
export class DocumentEngineService {
  private readonly logger = new Logger(DocumentEngineService.name);
  constructor(
    private readonly ds: DataSource, private readonly cfg: DocumentConfig, private readonly validator: DocumentFileValidator,
    private readonly audit: FleetAuditService, private readonly scans: DocumentScanService, private readonly driverEligibility: DriverEligibilityService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  // ───────── submit ─────────
  async submit(kind: DocumentOwnerKind, ownerId: string, input: SubmitDocumentInput, actor: AuthPrincipal, ctx: ClientContext): Promise<DocumentView> {
    const o = DOCUMENT_OWNERS[kind];
    await this.assertOwnerAcceptsDocuments(kind, ownerId);
    const type = (await this.ds.query(`SELECT id, code, name, requires_expiry FROM document_types WHERE code = $1 AND owner_type = $2 AND status = 'active'`, [input.documentTypeCode, o.typeOwner]))[0];
    if (!type) throw new UnprocessableEntityException({ message: 'Unknown or inactive document type for this owner', code: 'DOCUMENT_TYPE_INVALID' });
    const { issuedOn, expiresOn } = this.dates(input, type.requires_expiry);
    const f = await this.validator.inspect(input.file);

    const dup = (await this.ds.query(
      `SELECT d.id FROM ${o.table} d JOIN stored_files sf ON sf.id = d.file_id
        WHERE d.${o.ownerColumn} = $1 AND d.document_type_id = $2 AND sf.sha256 = $3 AND d.status IN ('uploaded','under_review','approved') LIMIT 1`, [ownerId, type.id, f.sha256]))[0];
    if (dup) throw new ConflictException({ message: 'This exact file is already submitted for this document type', code: 'DOCUMENT_ALREADY_SUBMITTED' });

    const stored = await this.storage.store({ category: DOCUMENT_STORAGE_CATEGORY, originalName: f.displayName, mimeType: f.mime, buffer: input.file.buffer });
    if (stored.checksum !== f.sha256) { // cannot happen unless the provider altered the bytes; refuse rather than record a lie
      await this.storage.delete(stored.key).catch(() => undefined);
      throw new UnprocessableEntityException({ message: 'The file could not be stored safely', code: 'STORAGE_INTEGRITY' });
    }
    const retention = this.cfg.retentionDays;
    try {
      const view = await this.ds.transaction(async (m) => {
        // Serialise submissions per owner+type, then re-check for the identical file: closes the race between two concurrent uploads.
        await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`document-submit:${kind}:${ownerId}:${type.id}`]);
        const again = (await m.query(
          `SELECT d.id FROM ${o.table} d JOIN stored_files sf ON sf.id = d.file_id
            WHERE d.${o.ownerColumn} = $1 AND d.document_type_id = $2 AND sf.sha256 = $3 AND d.status IN ('uploaded','under_review','approved') LIMIT 1`, [ownerId, type.id, f.sha256]))[0];
        if (again) throw new ConflictException({ message: 'This exact file is already submitted for this document type', code: 'DOCUMENT_ALREADY_SUBMITTED' });
        const file = (await m.query(
          `INSERT INTO stored_files (storage_provider, storage_key, original_filename, mime_type, size_bytes, sha256, category, uploaded_by, scan_status, retention_until, metadata)
           VALUES ('local', $1, $2, $3, $4, $5, $6, $7, 'pending', ${retention ? `now() + make_interval(days => ${Math.floor(retention)})` : 'NULL'}, $8::jsonb) RETURNING id`,
          [stored.key, f.displayName, f.mime, f.size, f.sha256, o.fileCategory, actor.userId, JSON.stringify({ kind: f.kind, width: f.width ?? null, height: f.height ?? null, byteForByte: true })],
        ))[0];
        const doc = (await m.query(
          `INSERT INTO ${o.table} (${o.ownerColumn}, document_type_id, file_id, issued_on, expires_on) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [ownerId, type.id, file.id, issuedOn, expiresOn],
        ))[0];
        await m.query(`INSERT INTO document_verifications (${this.verifCol(kind)}, action, performed_by) VALUES ($1, 'submitted', $2)`, [doc.id, actor.userId]);
        await this.access(m, file.id, actor.userId, 'upload', ctx);
        await this.audit.record(m, { action: 'fleet.document.submitted', actorUserId: actor.userId, entityType: o.aggregate, entityId: doc.id, ctx, after: { ownerKind: kind, documentType: type.code, mime: f.mime, sizeBytes: f.size } });
        await this.audit.publish(m, DOCUMENT_EVENTS.submitted, o.aggregate, doc.id, { documentId: doc.id, ownerKind: kind, ownerId, documentTypeCode: type.code });
        await this.audit.publish(m, DOCUMENT_EVENTS.scanRequested, 'stored_file', file.id, { fileId: file.id }); // same transaction: the request cannot be lost
        return this.load(m, kind, ownerId, doc.id);
      });
      return view;
    } catch (e) {
      await this.storage.delete(stored.key).catch(() => this.logger.error('failed to remove an unreferenced document object after a failed transaction'));
      return mapFleetDbError(e);
    }
  }

  // ───────── read ─────────
  async list(kind: DocumentOwnerKind, ownerId: string): Promise<DocumentView[]> {
    await this.assertOwner(kind, ownerId);
    const o = DOCUMENT_OWNERS[kind];
    const ids = await this.ds.query(`SELECT id FROM ${o.table} WHERE ${o.ownerColumn} = $1 ORDER BY created_at DESC, id LIMIT 200`, [ownerId]);
    return this.loadMany(this.ds.manager, kind, ownerId, ids.map((r: { id: string }) => r.id));
  }

  async get(kind: DocumentOwnerKind, ownerId: string, documentId: string): Promise<DocumentView> {
    return this.load(this.ds.manager, kind, ownerId, documentId);
  }

  /** Streams a CLEAN document to an authorised reviewer; every access is recorded. Integrity is re-verified on every read. */
  async download(kind: DocumentOwnerKind, ownerId: string, documentId: string, actor: AuthPrincipal, ctx: ClientContext): Promise<DownloadedDocument> {
    const o = DOCUMENT_OWNERS[kind];
    const row = (await this.ds.query(
      `SELECT sf.id AS file_id, sf.storage_key, sf.sha256, sf.mime_type, sf.size_bytes, sf.original_filename, sf.scan_status, sf.scanned_sha256
         FROM ${o.table} d JOIN stored_files sf ON sf.id = d.file_id AND sf.deleted_at IS NULL WHERE d.id = $1 AND d.${o.ownerColumn} = $2`, [documentId, ownerId]))[0];
    if (!row) throw new NotFoundException({ message: 'Document not found', code: 'DOCUMENT_NOT_FOUND' });
    if (row.scan_status !== 'clean' || row.scanned_sha256 !== row.sha256) {
      throw new ConflictException({ message: 'The document is quarantined until it has a clean scan result', code: 'DOCUMENT_QUARANTINED' });
    }
    const data = await this.storage.read(row.storage_key);
    if (createHash('sha256').update(data).digest('hex') !== row.sha256) {
      this.logger.error(`integrity mismatch while serving document ${documentId}`);
      throw new ConflictException({ message: 'The stored document failed its integrity check', code: 'DOCUMENT_INTEGRITY' });
    }
    await this.ds.transaction(async (m) => {
      await this.access(m, row.file_id, actor.userId, 'download', ctx);
      await this.audit.record(m, { action: 'fleet.document.downloaded', actorUserId: actor.userId, entityType: o.aggregate, entityId: documentId, ctx });
    });
    return { data, mime: row.mime_type, size: Number(row.size_bytes), fileName: row.original_filename };
  }

  // ───────── review (administrative verification, independent of scanning) ─────────
  async startReview(kind: DocumentOwnerKind, ownerId: string, documentId: string, actor: AuthPrincipal, ctx: ClientContext): Promise<DocumentView> {
    return this.review(kind, ownerId, documentId, actor, ctx, async (m, d) => {
      this.expectStatus(d, ['uploaded'], 'start review of');
      this.requireClean(d);
      await this.setStatus(m, kind, documentId, 'under_review', { reviewer: false });
      await this.trail(m, kind, documentId, 'review_started', actor.userId, null);
      await this.audit.record(m, { action: 'fleet.document.review_started', actorUserId: actor.userId, entityType: DOCUMENT_OWNERS[kind].aggregate, entityId: documentId, ctx });
      await this.audit.publish(m, DOCUMENT_EVENTS.reviewStarted, DOCUMENT_OWNERS[kind].aggregate, documentId, { documentId, ownerKind: kind, ownerId });
    });
  }

  async approve(kind: DocumentOwnerKind, ownerId: string, documentId: string, actor: AuthPrincipal, ctx: ClientContext): Promise<DocumentView> {
    const o = DOCUMENT_OWNERS[kind];
    return this.review(kind, ownerId, documentId, actor, ctx, async (m, d) => {
      this.expectStatus(d, ['under_review'], 'approve');
      this.requireClean(d);
      if (kind === 'vehicle') await this.assertOwnerAcceptsDocuments(kind, ownerId, m); // no approvals for a rejected partner's or retired vehicle
      if (d.requires_expiry && !d.expires_on) throw new UnprocessableEntityException({ message: 'This document type requires an expiry date', code: 'EXPIRY_REQUIRED' });
      if (d.expires_on && day(d.expires_on)! < this.cfg.today()) throw new UnprocessableEntityException({ message: 'The document has already expired', code: 'DOCUMENT_EXPIRED' });
      // One approved document per owner and type: the previous one is superseded first (its review trail records it).
      const previous = returnedRows<{ id: string }>(await m.query(
        `UPDATE ${o.table} SET status = 'superseded' WHERE ${o.ownerColumn} = $1 AND document_type_id = $2 AND status = 'approved' AND id <> $3 RETURNING id`, [ownerId, d.document_type_id, documentId]));
      for (const p of previous) {
        await this.trail(m, kind, p.id, 'superseded', actor.userId, 'Replaced by a newer approved document');
        await this.audit.record(m, { action: 'fleet.document.superseded', actorUserId: actor.userId, entityType: o.aggregate, entityId: p.id, ctx });
      }
      await this.setStatus(m, kind, documentId, 'approved', { reviewer: actor.userId });
      await m.query(`UPDATE stored_files SET verification_status = 'verified' WHERE id = $1`, [d.file_id]);
      await this.trail(m, kind, documentId, 'approved', actor.userId, null);
      await this.audit.record(m, { action: 'fleet.document.approved', actorUserId: actor.userId, entityType: o.aggregate, entityId: documentId, ctx });
      await this.audit.publish(m, DOCUMENT_EVENTS.approved, o.aggregate, documentId, { documentId, ownerKind: kind, ownerId, documentTypeCode: d.type_code, supersededCount: previous.length });
    });
  }

  async reject(kind: DocumentOwnerKind, ownerId: string, documentId: string, reason: string, actor: AuthPrincipal, ctx: ClientContext): Promise<DocumentView> {
    const o = DOCUMENT_OWNERS[kind];
    return this.review(kind, ownerId, documentId, actor, ctx, async (m, d) => {
      this.expectStatus(d, ['uploaded', 'under_review'], 'reject'); // any scan state: an infected or unscannable upload must be rejectable
      await m.query(`UPDATE ${o.table} SET status = 'rejected', reviewed_by = $2, reviewed_at = now(), rejection_reason = $3 WHERE id = $1`, [documentId, actor.userId, reason]);
      await m.query(`UPDATE stored_files SET verification_status = 'rejected' WHERE id = $1`, [d.file_id]);
      await this.trail(m, kind, documentId, 'rejected', actor.userId, reason);
      await this.audit.record(m, { action: 'fleet.document.rejected', actorUserId: actor.userId, entityType: o.aggregate, entityId: documentId, reason, ctx });
      await this.audit.publish(m, DOCUMENT_EVENTS.rejected, o.aggregate, documentId, { documentId, ownerKind: kind, ownerId });
    });
  }

  /** Puts a failed scan that will not retry by itself back to pending (fresh attempt budget). */
  async requeueScan(kind: DocumentOwnerKind, ownerId: string, documentId: string, actor: AuthPrincipal, ctx: ClientContext): Promise<DocumentView> {
    return this.review(kind, ownerId, documentId, actor, ctx, async (m, d) => {
      if (d.scan_status !== 'failed') throw new ConflictException({ message: 'Only a failed scan can be requeued', code: 'SCAN_NOT_REQUEUEABLE' });
      if (!(await this.scans.requeue(m, d.file_id))) throw new ConflictException({ message: 'The scan could not be requeued', code: 'SCAN_NOT_REQUEUEABLE' });
      await this.audit.record(m, { action: 'fleet.document.scan_requeued', actorUserId: actor.userId, entityType: DOCUMENT_OWNERS[kind].aggregate, entityId: documentId, ctx });
    });
  }

  // ───────── internals ─────────
  private async review(kind: DocumentOwnerKind, ownerId: string, documentId: string, actor: AuthPrincipal, ctx: ClientContext,
    work: (m: EntityManager, d: any) => Promise<void>): Promise<DocumentView> {
    const o = DOCUMENT_OWNERS[kind];
    try {
      return await this.ds.transaction(async (m) => {
        // A vehicle document change serialises with vehicle activation: vehicle row FOR SHARE first (activation holds it FOR UPDATE),
        // then document row, then its file row (the order the DB triggers use). A compliance decision can never interleave with a review.
        if (kind === 'vehicle') await m.query(`SELECT 1 FROM vehicles WHERE id = $1 FOR SHARE`, [ownerId]);
        // A driver document decision takes the driver row FOR UPDATE first (lock order: ... driver -> driver documents): decisions for one driver
        // serialise, and the eligibility recompute below cannot interleave with an approval, suspension or another document decision.
        if (kind === 'driver') await m.query(`SELECT 1 FROM driver_profiles WHERE id = $1 FOR UPDATE`, [ownerId]);
        // Lock order: document row, then its file row (the same order the DB triggers use).
        const d = (await m.query(
          `SELECT d.id, d.status, d.document_type_id, d.file_id, d.expires_on, dt.requires_expiry, dt.code AS type_code, sf.scan_status, sf.scanned_sha256, sf.sha256
             FROM ${o.table} d JOIN document_types dt ON dt.id = d.document_type_id JOIN stored_files sf ON sf.id = d.file_id
            WHERE d.id = $1 AND d.${o.ownerColumn} = $2 FOR UPDATE OF d, sf`, [documentId, ownerId]))[0];
        if (!d) throw new NotFoundException({ message: 'Document not found', code: 'DOCUMENT_NOT_FOUND' });
        await work(m, d);
        if (kind === 'driver') await this.driverEligibility.recompute(m, ownerId, { userId: actor.userId }, ctx, 'document_decision'); // eligibility follows the evidence, atomically
        return this.load(m, kind, ownerId, documentId);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  private expectStatus(d: { status: string }, allowed: string[], action: string): void {
    if (!allowed.includes(d.status)) throw new ConflictException({ message: `Cannot ${action} a document that is ${d.status}. It must be: ${allowed.join(' or ')}.`, code: 'DOCUMENT_INVALID_TRANSITION' });
  }

  private requireClean(d: { scan_status: string; scanned_sha256: string | null; sha256: string }): void {
    if (d.scan_status === 'infected') throw new ConflictException({ message: 'The scan detected malware; this document can only be rejected', code: 'DOCUMENT_INFECTED' });
    if (d.scan_status !== 'clean' || d.scanned_sha256 !== d.sha256) throw new ConflictException({ message: 'The document has no clean scan result yet (it stays quarantined)', code: 'DOCUMENT_NOT_SCANNED' });
  }

  private async setStatus(m: EntityManager, kind: DocumentOwnerKind, id: string, status: 'under_review' | 'approved', o: { reviewer: false | string }): Promise<void> {
    const t = DOCUMENT_OWNERS[kind].table;
    if (o.reviewer) await m.query(`UPDATE ${t} SET status = $2, reviewed_by = $3, reviewed_at = now() WHERE id = $1`, [id, status, o.reviewer]);
    else await m.query(`UPDATE ${t} SET status = $2 WHERE id = $1`, [id, status]);
  }

  private verifCol(kind: DocumentOwnerKind): string { return { vehicle: 'vehicle_document_id', driver: 'driver_document_id', partner: 'partner_document_id' }[kind]; }
  private trail(m: EntityManager, kind: DocumentOwnerKind, id: string, action: string, by: string, reason: string | null) {
    return m.query(`INSERT INTO document_verifications (${this.verifCol(kind)}, action, performed_by, reason) VALUES ($1,$2,$3,$4)`, [id, action, by, reason]);
  }
  private access(m: EntityManager, fileId: string, userId: string, type: 'upload' | 'download', ctx: ClientContext) {
    const ip = ctx.ip && /^[0-9a-fA-F:.]+$/.test(ctx.ip) ? ctx.ip : null;
    return m.query(`INSERT INTO file_access_records (file_id, accessed_by, access_type, ip_address, correlation_id) VALUES ($1,$2,$3,$4,$5)`, [fileId, userId, type, ip, ctx.requestId ? String(ctx.requestId).slice(0, 100) : null]);
  }

  private dates(i: SubmitDocumentInput, requiresExpiry: boolean): { issuedOn: string | null; expiresOn: string | null } {
    const issuedOn = i.issuedOn ?? null; const expiresOn = i.expiresOn ?? null;
    for (const [n, v] of [['issuedOn', issuedOn], ['expiresOn', expiresOn]] as const) {
      if (v && (!ISO_DAY.test(v) || Number.isNaN(Date.parse(v)))) throw new BadRequestException({ message: `${n} must be a date (YYYY-MM-DD)`, code: 'INVALID_DATE' });
    }
    if (requiresExpiry && !expiresOn) throw new UnprocessableEntityException({ message: 'This document type requires an expiry date', code: 'EXPIRY_REQUIRED' });
    if (issuedOn && expiresOn && expiresOn < issuedOn) throw new UnprocessableEntityException({ message: 'expiresOn must not be before issuedOn', code: 'INVALID_DATE_RANGE' });
    if (expiresOn && expiresOn < this.cfg.today()) throw new UnprocessableEntityException({ message: 'The document has already expired', code: 'DOCUMENT_EXPIRED' });
    return { issuedOn, expiresOn };
  }

  private async assertOwner(kind: DocumentOwnerKind, ownerId: string, m: EntityManager | DataSource = this.ds): Promise<{ approval?: string; status?: string }> {
    const o = DOCUMENT_OWNERS[kind];
    let row: { approval?: string; status?: string } | undefined;
    if (kind === 'partner') {
      row = (await m.query(`SELECT id, approval_status AS approval FROM ${o.ownerTable} WHERE id = $1 AND deleted_at IS NULL`, [ownerId]))[0];
    } else if (kind === 'vehicle') { // a vehicle inherits the state of its partner: rejected partners are read-only
      row = (await m.query(`SELECT v.id, v.status, p.approval_status AS approval FROM vehicles v LEFT JOIN fleet_partners p ON p.id = v.fleet_partner_id WHERE v.id = $1 AND v.deleted_at IS NULL`, [ownerId]))[0];
    } else {
      row = (await m.query(`SELECT id, approval_status AS approval FROM ${o.ownerTable} WHERE id = $1 AND deleted_at IS NULL`, [ownerId]))[0];
    }
    if (!row) throw new NotFoundException({ message: 'Owner not found', code: 'DOCUMENT_OWNER_NOT_FOUND' });
    return row;
  }

  /** New evidence is refused for a rejected partner (and its vehicles) and for a retired vehicle; history stays readable. */
  private async assertOwnerAcceptsDocuments(kind: DocumentOwnerKind, ownerId: string, m: EntityManager | DataSource = this.ds): Promise<void> {
    const owner = await this.assertOwner(kind, ownerId, m);
    if ((kind === 'partner' || kind === 'vehicle') && owner.approval === 'rejected') throw new ConflictException({ message: 'A rejected partner cannot receive new documents', code: 'PARTNER_REJECTED' });
    if (kind === 'driver' && (owner.approval === 'rejected' || owner.approval === 'suspended')) throw new ConflictException({ message: 'This driver profile cannot receive new documents', code: 'DRIVER_NOT_ACCEPTING_DOCUMENTS' });
    if (kind === 'vehicle' && owner.status === 'retired') throw new ConflictException({ message: 'A retired vehicle cannot receive new documents', code: 'VEHICLE_RETIRED' });
  }

  private async load(m: EntityManager, kind: DocumentOwnerKind, ownerId: string, documentId: string): Promise<DocumentView> {
    const v = (await this.loadMany(m, kind, ownerId, [documentId]))[0];
    if (!v) throw new NotFoundException({ message: 'Document not found', code: 'DOCUMENT_NOT_FOUND' });
    return v;
  }

  private async loadMany(m: EntityManager, kind: DocumentOwnerKind, ownerId: string, ids: string[]): Promise<DocumentView[]> {
    if (!ids.length) return [];
    const o = DOCUMENT_OWNERS[kind];
    const rows = await m.query(
      `SELECT d.id, d.status, d.issued_on, d.expires_on, d.reviewed_at, d.rejection_reason, d.created_at, dt.code, dt.name, dt.requires_expiry,
              sf.original_filename, sf.mime_type, sf.size_bytes, sf.sha256, sf.scan_status, sf.scanned_sha256, sf.scan_engine, sf.scanned_at, sf.scan_failure_code, sf.scan_attempts
         FROM ${o.table} d JOIN document_types dt ON dt.id = d.document_type_id JOIN stored_files sf ON sf.id = d.file_id
        WHERE d.${o.ownerColumn} = $1 AND d.id = ANY($2) ORDER BY d.created_at DESC, d.id`, [ownerId, ids]);
    return rows.map((r: any): DocumentView => {
      const clean = r.scan_status === 'clean' && r.scanned_sha256 === r.sha256;
      const allowed: string[] = [];
      if (r.status === 'uploaded' && clean) allowed.push('start_review');
      if (r.status === 'under_review' && clean) allowed.push('approve');
      if (r.status === 'uploaded' || r.status === 'under_review') allowed.push('reject');
      if (r.scan_status === 'failed') allowed.push('requeue_scan');
      if (clean) allowed.push('download');
      return {
        id: r.id, ownerKind: kind, ownerId, documentType: { code: r.code, name: r.name, requiresExpiry: r.requires_expiry }, status: r.status,
        issuedOn: day(r.issued_on), expiresOn: day(r.expires_on),
        file: { fileName: r.original_filename, mimeType: r.mime_type, sizeBytes: Number(r.size_bytes), sha256: r.sha256 },
        scan: { status: r.scan_status, engine: r.scan_engine, scannedAt: iso(r.scanned_at), failureCode: r.scan_failure_code, attempts: r.scan_attempts },
        quarantined: !clean, reviewedAt: iso(r.reviewed_at), rejectionReason: r.rejection_reason, createdAt: iso(r.created_at)!, allowedActions: allowed,
      };
    });
  }
}
