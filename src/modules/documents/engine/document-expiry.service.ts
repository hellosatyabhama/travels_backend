import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { DriverEligibilityService } from '../../fleet/drivers/driver-eligibility.service';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { DocumentConfig } from '../document.config';
import { DOCUMENT_OWNERS } from '../document.constants';
import type { DocumentOwnerKind } from '../document.constants';

export interface ExpiryReport { skipped?: 'locked' | 'stopping'; expired: number; driversRefreshed: number; reminders: number; errors: number }
const LOCK = 'fleet_expiry_sweep';

/**
 * Persists the consequences of expiry and emits reminders. CORRECTNESS NEVER DEPENDS ON THIS JOB: the evaluator functions, the
 * assignment guard and the queues compare stored expiry DATES with today's date, so an expired document or licence blocks new
 * assignments even if the job has never run. The job only
 *   1. marks approved documents past their date as `expired` (review trail row, audit, event) and refreshes the driver's cached eligibility;
 *   2. refreshes the cached eligibility of drivers whose licence has expired;
 *   3. emits `fleet.document.expiring` once per document and reminder threshold (reminder_days_before_expiry).
 * It never cancels or reassigns anything. Disabled by default; one advisory lock allows a single run across instances; each run is
 * bounded by FLEET_EXPIRY_SWEEP_BATCH; repeated runs are idempotent (a second run finds nothing to do); logs carry counts only.
 */
@Injectable()
export class DocumentExpiryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DocumentExpiryService.name);
  private timer?: NodeJS.Timeout;
  private stopping = false;
  private running?: Promise<ExpiryReport>;

  constructor(private readonly ds: DataSource, private readonly cfg: DocumentConfig, private readonly audit: FleetAuditService, private readonly eligibility: DriverEligibilityService) {}

  onModuleInit(): void {
    const e = this.cfg.expiry;
    if (!e.enabled) return;
    this.timer = setInterval(() => { void this.tick(); }, e.intervalMinutes * 60_000);
    this.timer.unref();
    this.logger.log(`fleet expiry sweep scheduled every ${e.intervalMinutes} min (batch ${e.batch})`);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.running?.catch(() => undefined);
  }

  async tick(): Promise<ExpiryReport | null> {
    if (this.stopping || this.running) return null;
    this.running = this.runOnce();
    try { return await this.running; } catch { this.logger.error('fleet expiry sweep failed'); return null; } finally { this.running = undefined; }
  }

  async runOnce(over: Partial<{ batch: number }> = {}): Promise<ExpiryReport> {
    const batch = over.batch ?? this.cfg.expiry.batch;
    const r: ExpiryReport = { expired: 0, driversRefreshed: 0, reminders: 0, errors: 0 };
    if (this.stopping) return { ...r, skipped: 'stopping' };
    const qr = this.ds.createQueryRunner();
    await qr.connect();
    try {
      if ((await qr.query(`SELECT pg_try_advisory_lock(hashtext($1)) AS ok`, [LOCK]))[0]?.ok !== true) return { ...r, skipped: 'locked' };
      try {
        const today = this.cfg.today();
        for (const kind of ['driver', 'vehicle', 'partner'] as DocumentOwnerKind[]) {
          if (this.stopping) break;
          const o = DOCUMENT_OWNERS[kind];
          const due = await this.ds.query(`SELECT id, ${o.ownerColumn} AS owner_id FROM ${o.table} WHERE status = 'approved' AND expires_on IS NOT NULL AND expires_on < $1::date ORDER BY expires_on, id LIMIT $2`, [today, batch]);
          for (const d of due) { try { if (await this.expireOne(kind, d.id, d.owner_id, today)) r.expired++; } catch { r.errors++; } }
        }
        const lic = await this.ds.query(
          `SELECT id FROM driver_profiles WHERE deleted_at IS NULL AND eligibility_status = 'eligible' AND licence_valid_until IS NOT NULL AND licence_valid_until < $1::date ORDER BY licence_valid_until, id LIMIT $2`, [today, batch]);
        for (const d of lic) {
          try { await this.ds.transaction(async (m) => { if ((await this.eligibility.recompute(m, d.id, { userId: null }, undefined, 'licence_expired')).changed) r.driversRefreshed++; }); } catch { r.errors++; }
        }
        r.reminders = await this.remind(today, batch, r);
      } finally {
        await qr.query(`SELECT pg_advisory_unlock(hashtext($1))`, [LOCK]).catch(() => undefined);
      }
    } finally { await qr.release(); }
    if (r.expired || r.driversRefreshed || r.reminders || r.errors) this.logger.log(`fleet expiry sweep: expired=${r.expired} driversRefreshed=${r.driversRefreshed} reminders=${r.reminders} errors=${r.errors}`);
    return r;
  }

  private async expireOne(kind: DocumentOwnerKind, id: string, ownerId: string, today: string): Promise<boolean> {
    const o = DOCUMENT_OWNERS[kind];
    return this.ds.transaction(async (m) => {
      // same lock order as the review path: owner first (driver FOR UPDATE, vehicle FOR SHARE), then the document row
      if (kind === 'driver') await m.query(`SELECT 1 FROM driver_profiles WHERE id = $1 FOR UPDATE`, [ownerId]);
      if (kind === 'vehicle') await m.query(`SELECT 1 FROM vehicles WHERE id = $1 FOR SHARE`, [ownerId]);
      const d = (await m.query(`SELECT id FROM ${o.table} WHERE id = $1 AND status = 'approved' AND expires_on < $2::date FOR UPDATE SKIP LOCKED`, [id, today]))[0];
      if (!d) return false; // already handled (superseded, expired by another instance, or locked by a reviewer)
      await m.query(`UPDATE ${o.table} SET status = 'expired' WHERE id = $1`, [id]);
      const col = { vehicle: 'vehicle_document_id', driver: 'driver_document_id', partner: 'partner_document_id' }[kind];
      await m.query(`INSERT INTO document_verifications (${col}, action, performed_by, reason) VALUES ($1,'expired',NULL,'expiry date passed')`, [id]);
      await this.audit.record(m, { action: 'fleet.document.expired', actorUserId: null, entityType: o.aggregate, entityId: id });
      await this.audit.publish(m, 'fleet.document.expired', o.aggregate, id, { documentId: id, ownerKind: kind, ownerId });
      if (kind === 'driver') await this.eligibility.recompute(m, ownerId, { userId: null }, undefined, 'document_expired');
      return true;
    });
  }

  /** One `fleet.document.expiring` event per document and threshold: skipped when an event for that pair already exists. */
  private async remind(today: string, batch: number, _r: ExpiryReport): Promise<number> {
    let sent = 0;
    for (const kind of ['driver', 'vehicle', 'partner'] as DocumentOwnerKind[]) {
      const o = DOCUMENT_OWNERS[kind];
      const rows = await this.ds.query(
        `SELECT d.id, d.${o.ownerColumn} AS owner_id, d.expires_on::text AS expires_on, dt.reminder_days_before_expiry AS threshold, dt.code
           FROM ${o.table} d JOIN document_types dt ON dt.id = d.document_type_id
          WHERE d.status = 'approved' AND d.expires_on IS NOT NULL AND dt.reminder_days_before_expiry IS NOT NULL
            AND d.expires_on >= $1::date AND d.expires_on <= $1::date + dt.reminder_days_before_expiry
            AND NOT EXISTS (SELECT 1 FROM outbox_events e WHERE e.event_type = 'fleet.document.expiring' AND e.aggregate_id = d.id::text AND (e.payload->>'thresholdDays')::int = dt.reminder_days_before_expiry)
          ORDER BY d.expires_on, d.id LIMIT $2`, [today, batch]);
      for (const x of rows) {
        await this.ds.transaction((m) => this.audit.publish(m, 'fleet.document.expiring', o.aggregate, x.id, {
          documentId: x.id, ownerKind: kind, ownerId: x.owner_id, documentTypeCode: x.code, expiresOn: x.expires_on, thresholdDays: Number(x.threshold),
        }));
        sent++;
      }
    }
    return sent;
  }
}
