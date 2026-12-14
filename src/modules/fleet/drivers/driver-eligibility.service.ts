import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { returnedRows } from '../../auth/crypto/db-rows';
import { DataSource, EntityManager } from 'typeorm';
import type { ClientContext } from '../../auth/auth.types';
import { FleetAuditService } from '../fleet-audit.service';

export interface DriverEvaluation { eligible: boolean; blockers: string[]; documentGaps: string[]; evaluatedOn: string }
export interface DriverRecompute extends DriverEvaluation { changed: boolean; from: 'ineligible' | 'eligible' | null }

/**
 * Driver operational eligibility. The RULES live in one place, the SQL functions fn_driver_eligibility_blockers / fn_driver_blocking_gaps
 * (migration 11.14), which the assignment guard also reads; this service only calls them and persists the result.
 *
 * `driver_profiles.eligibility_status` is a CACHE of that evaluation (the database guard also re-evaluates, so a stale cache can never
 * assign an ineligible driver). It is refreshed with `recompute` inside the transaction that changes any input: approval decision,
 * suspension or reinstatement, document approval/rejection/supersession/expiry, licence data, partner status.
 *
 * LOCK ORDER (documented in docs/fleet/lock-order.md): category -> partner -> vehicle -> vehicle documents -> driver -> driver documents.
 * `recompute` takes the driver row FOR UPDATE, so callers that already hold document rows must have taken the driver row first.
 */
@Injectable()
export class DriverEligibilityService {
  constructor(private readonly ds: DataSource, private readonly config: ConfigService, private readonly audit: FleetAuditService) {}

  /** Calendar "today" in the business time zone (document and licence dates are calendar dates). */
  today(): string { return new Date().toLocaleDateString('en-CA', { timeZone: String(this.config.get('BUSINESS_TIMEZONE', 'Asia/Kolkata')) }); }

  async evaluate(m: EntityManager | DataSource, driverId: string, onDate?: string): Promise<DriverEvaluation> {
    const on = onDate ?? this.today();
    const r = (await m.query(`SELECT fn_driver_eligibility_blockers($1, $2::date) AS b, fn_driver_blocking_gaps($1, $2::date) AS g`, [driverId, on]))[0];
    const blockers: string[] = r.b ?? [];
    return { eligible: blockers.length === 0, blockers, documentGaps: r.g ?? [], evaluatedOn: on };
  }

  /**
   * Re-evaluates and persists. Must run inside the caller's transaction. Writes a history row, an audit entry and an event ONLY when the
   * status changes; an unchanged status with a changed reason updates the reason silently.
   */
  async recompute(m: EntityManager, driverId: string, actor: { userId: string | null }, ctx?: Partial<ClientContext>, cause = 'recompute',
    approval?: { status: string; grantedBy?: string }): Promise<DriverRecompute> {
    const cur = (await m.query(`SELECT eligibility_status, eligibility_reason FROM driver_profiles WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [driverId]))[0];
    if (!cur) return { eligible: false, blockers: ['DRIVER_NOT_FOUND'], documentGaps: [], evaluatedOn: this.today(), changed: false, from: null };
    if (approval) {
      // An approval change and its eligibility consequence are ONE statement: the CHECK `eligible_requires_approval` forbids any
      // intermediate state in which a driver is eligible without being approved. Granting starts ineligible and is then evaluated.
      if (approval.status === 'approved') {
        await m.query(`UPDATE driver_profiles SET approval_status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`, [driverId, approval.grantedBy ?? actor.userId]);
      } else {
        await m.query(`UPDATE driver_profiles SET approval_status = $2, eligibility_status = 'ineligible', eligibility_reason = 'DRIVER_NOT_APPROVED' WHERE id = $1`, [driverId, approval.status]);
      }
    }
    const ev = await this.evaluate(m, driverId);
    const next = ev.eligible ? 'eligible' : 'ineligible';
    const reason = ev.eligible ? null : ev.blockers[0];
    const changed = cur.eligibility_status !== next;
    if (changed || approval || (cur.eligibility_reason ?? null) !== reason) {
      await m.query(`UPDATE driver_profiles SET eligibility_status = $2, eligibility_reason = $3 WHERE id = $1`, [driverId, next, reason]);
    }
    if (changed) {
      await m.query(`INSERT INTO driver_status_history (driver_id, status_type, from_status, to_status, reason, changed_by) VALUES ($1,'eligibility',$2,$3,$4,$5)`,
        [driverId, cur.eligibility_status, next, reason ?? cause, actor.userId]);
      await this.audit.record(m, { action: 'fleet.driver.eligibility_changed', actorUserId: actor.userId, entityType: 'driver_profile', entityId: driverId,
        before: { eligibilityStatus: cur.eligibility_status }, after: { eligibilityStatus: next, blockers: ev.blockers.join(',') }, ctx });
      await this.audit.publish(m, 'fleet.driver.eligibility_changed', 'driver_profile', driverId, { driverId, from: cur.eligibility_status, to: next, blockers: ev.blockers, cause });
      // An ineligible driver cannot be online (Phase 11.19). This only clears the driver's own availability switch: it never touches an
      // assignment, a booking or a trip.
      if (next === 'ineligible') {
        const off = returnedRows(await m.query(`UPDATE driver_profiles SET availability_status = 'offline' WHERE id = $1 AND availability_status = 'online' RETURNING id`, [driverId]));
        if (off.length) {
          await m.query(`INSERT INTO driver_status_history (driver_id, status_type, from_status, to_status, reason, changed_by) VALUES ($1,'availability','online','offline',$2,$3)`, [driverId, `eligibility_lost:${cause}`.slice(0, 200), actor.userId]);
        }
      }
    }
    return { ...ev, changed, from: cur.eligibility_status };
  }

  /** The required document types currently blocking, with why (missing, expired, rejected, awaiting review): for DOCUMENT_EXPIRED style responses. */
  async blockingDocuments(m: EntityManager | DataSource, driverId: string): Promise<Array<{ code: string; reason: 'missing' | 'expired' | 'rejected' | 'awaiting_review' }>> {
    const on = this.today();
    const rows = await m.query(
      `SELECT dt.code,
              CASE WHEN EXISTS (SELECT 1 FROM driver_documents d WHERE d.driver_id = $1 AND d.document_type_id = dt.id AND ((d.status = 'approved' AND d.expires_on IS NOT NULL AND d.expires_on < $2::date) OR d.status = 'expired')) THEN 'expired'
                   WHEN EXISTS (SELECT 1 FROM driver_documents d WHERE d.driver_id = $1 AND d.document_type_id = dt.id AND d.status IN ('uploaded','under_review')) THEN 'awaiting_review'
                   WHEN EXISTS (SELECT 1 FROM driver_documents d WHERE d.driver_id = $1 AND d.document_type_id = dt.id AND d.status = 'rejected') THEN 'rejected'
                   ELSE 'missing' END AS reason
         FROM unnest(fn_driver_blocking_gaps($1, $2::date)) AS g(code) JOIN document_types dt ON dt.code = g.code AND dt.owner_type = 'driver' ORDER BY dt.code`, [driverId, on]);
    return rows;
  }
}
