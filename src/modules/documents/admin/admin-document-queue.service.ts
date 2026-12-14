import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { paginate } from '../../../common/utils/pagination.util';
import { DocumentConfig } from '../document.config';
import type { DocumentQueueDto, DocumentQueueQueryDto } from './admin-document-queue.dto';

/** The three owner tables as one relation. Column names are fixed here (never client supplied). */
const UNIFIED = `(
  SELECT 'vehicle'::text AS owner_kind, x.vehicle_id AS owner_id, x.id, x.status, x.expires_on, x.created_at, x.document_type_id, x.file_id FROM vehicle_documents x
  UNION ALL SELECT 'driver', x.driver_id, x.id, x.status, x.expires_on, x.created_at, x.document_type_id, x.file_id FROM driver_documents x
  UNION ALL SELECT 'partner', x.partner_id, x.id, x.status, x.expires_on, x.created_at, x.document_type_id, x.file_id FROM fleet_partner_documents x
) d`;

/**
 * Cross-owner document work queues for staff (documents:review). Expiry is evaluated from the stored expiry DATE and today's date in the
 * business time zone: correctness never depends on the expiry sweeper having run.
 */
@Injectable()
export class AdminDocumentQueueService {
  constructor(private readonly ds: DataSource, private readonly cfg: DocumentConfig) {}

  async list(q: DocumentQueueQueryDto): Promise<DocumentQueueDto> {
    const limit = Math.min(q.limit, 100);
    const vals: unknown[] = [];
    const bind = (v: unknown) => { vals.push(v); return `$${vals.length}`; };
    const today = bind(this.cfg.today());
    const where: string[] = [`${today}::date IS NOT NULL`]; // keeps the parameter referenced in the count query for every queue
    let order = 'd.created_at ASC';
    switch (q.queue) {
      case 'review':
        where.push(`d.status IN ('uploaded','under_review')`, `sf.scan_status = 'clean'`, `sf.scanned_sha256 = sf.sha256`); break;
      case 'awaiting_scan':
        where.push(`d.status = 'uploaded'`, `NOT (sf.scan_status = 'clean' AND sf.scanned_sha256 = sf.sha256)`); break;
      case 'expiring':
        where.push(`d.status = 'approved'`, `d.expires_on IS NOT NULL`, `d.expires_on >= ${today}::date`, `d.expires_on <= ${today}::date + ${bind(q.withinDays ?? 30)}::int`);
        order = 'd.expires_on ASC'; break;
      case 'expired':
        where.push(`((d.status = 'approved' AND d.expires_on IS NOT NULL AND d.expires_on < ${today}::date) OR d.status = 'expired')`);
        order = 'd.expires_on DESC NULLS LAST'; break;
    }
    if (q.ownerKind) where.push(`d.owner_kind = ${bind(q.ownerKind)}`);
    if (q.documentType) where.push(`dt.code = ${bind(q.documentType)}`);
    if (q.partnerId) where.push(`COALESCE(v.fleet_partner_id, dp.fleet_partner_id, p.id) = ${bind(q.partnerId)}`);
    const from = `FROM ${UNIFIED}
      JOIN document_types dt ON dt.id = d.document_type_id JOIN stored_files sf ON sf.id = d.file_id
      LEFT JOIN vehicles v ON d.owner_kind = 'vehicle' AND v.id = d.owner_id
      LEFT JOIN driver_profiles dp ON d.owner_kind = 'driver' AND dp.id = d.owner_id
      LEFT JOIN users u ON u.id = dp.user_id
      LEFT JOIN fleet_partners p ON d.owner_kind = 'partner' AND p.id = d.owner_id
     WHERE ${where.join(' AND ')}`;
    const total = Number((await this.ds.query(`SELECT count(*) AS n ${from}`, vals))[0].n);
    const rows = await this.ds.query(
      `SELECT d.id, d.owner_kind, d.owner_id, d.status, d.expires_on::text AS expires_on, d.created_at, dt.code, sf.scan_status,
              COALESCE(v.fleet_partner_id, dp.fleet_partner_id, p.id) AS partner_id,
              CASE d.owner_kind WHEN 'vehicle' THEN v.registration_number WHEN 'driver' THEN u.display_name ELSE p.legal_name END AS owner_label,
              CASE WHEN d.expires_on IS NULL THEN NULL ELSE (d.expires_on - ${today}::date) END AS days_to_expiry
         ${from} ORDER BY ${order}, d.id ASC LIMIT ${bind(limit)} OFFSET ${bind((q.page - 1) * limit)}`, vals);
    return paginate(rows.map((r: any) => ({
      id: r.id, ownerKind: r.owner_kind, ownerId: r.owner_id, ownerLabel: r.owner_label ?? null, partnerId: r.partner_id ?? null, documentType: r.code, status: r.status,
      scanStatus: r.scan_status, expiresOn: r.expires_on ?? null, daysToExpiry: r.days_to_expiry === null ? null : Number(r.days_to_expiry), submittedAt: new Date(r.created_at).toISOString(),
    })), total, q.page, limit) as DocumentQueueDto;
  }
}
