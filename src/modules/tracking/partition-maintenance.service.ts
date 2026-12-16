import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { FleetAuditService } from '../fleet/fleet-audit.service';
import { TrackingConfig } from './tracking.config';
import { conflictErr, dbMessage, unavailableErr } from './tracking-support';

/**
 * Non-destructive maintenance of the driver_locations month partitions (Phase 16.10). It only ever CREATES future months, through the database function
 * fn_ensure_driver_location_partitions (advisory-locked, lock_timeout 5s, UTC boundaries, idempotent). Nothing here moves, detaches, drops or deletes data;
 * if the default partition already holds rows for a month that must be created, the database refuses and this reports an operational blocker.
 * Retention is a separate, unapproved decision and is not implemented.
 */
@Injectable()
export class PartitionMaintenanceService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('TrackingPartitions');
  private timer: NodeJS.Timeout | null = null;
  private okUntil = 0;

  constructor(private readonly ds: DataSource, private readonly cfg: TrackingConfig, private readonly audit: FleetAuditService) {}

  async onModuleInit(): Promise<void> {
    if (this.cfg.enabled) { const s = await this.status().catch(() => null); this.log.log(s ? `partition coverage ${s.coverageOk ? 'ok' : 'MISSING'} (default partition rows: ${s.defaultPartitionRows})` : 'partition coverage could not be read'); }
    if (!this.cfg.partitionWorkerEnabled) return;
    const every = this.cfg.partitionCheckIntervalMinutes * 60_000;
    this.timer = setInterval(() => { void this.runWorker(); }, every); this.timer.unref?.();
    void this.runWorker();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }

  private async runWorker(): Promise<void> {
    try { const n = await this.ensure(this.cfg.partitionMonthsAhead, null); if (n > 0) this.log.log(`created ${n} partition(s)`); }
    catch (e) { this.log.warn(`partition maintenance did not run: ${(e as { response?: { code?: string } })?.response?.code ?? 'error'}`); }
  }

  private months(from: Date, count: number): string[] {
    const out: string[] = [];
    for (let k = 0; k <= count; k++) { const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + k, 1)); out.push(`${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`); }
    return out;
  }

  async status() {
    const rows: { relname: string }[] = await this.ds.query(`SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = 'driver_locations'::regclass AND c.relname ~ '^driver_locations_[0-9]{6}$' ORDER BY 1`);
    const have = new Set(rows.map((r) => r.relname.slice(-6)));
    const now = new Date();
    const need = this.months(now, this.cfg.partitionMinAheadMonths);
    const dflt = Number((await this.ds.query(`SELECT fn_driver_location_default_rows() AS n`))[0].n);
    let covered: string | null = null;
    for (const m of this.months(now, 24)) { if (!have.has(m)) break; const y = +m.slice(0, 4), mo = +m.slice(4); covered = new Date(Date.UTC(y, mo, 1)).toISOString(); }
    return {
      partitions: rows.map((r) => r.relname), defaultPartitionRows: dflt, coveredUntil: covered,
      monthsAheadRequired: this.cfg.partitionMinAheadMonths, coverageOk: need.every((m) => have.has(m)), workerEnabled: this.cfg.partitionWorkerEnabled,
    };
  }

  /** Ingestion and session start are refused (503) unless the current and the required future months have partitions: a row must never fall into the default one. */
  async assertCoverage(): Promise<void> {
    if (Date.now() < this.okUntil) return;
    let ok = false;
    try { ok = (await this.status()).coverageOk; } catch { throw unavailableErr('TRACKING_PARTITION_COVERAGE_UNKNOWN', 'location storage could not be checked'); }
    if (!ok) throw unavailableErr('TRACKING_PARTITION_COVERAGE_MISSING', 'location storage is not ready; operations must create the next partitions');
    this.okUntil = Date.now() + 30_000;
  }

  async ensure(monthsAhead: number, actorUserId: string | null): Promise<number> {
    try {
      const n = Number((await this.ds.query(`SELECT fn_ensure_driver_location_partitions($1) AS n`, [monthsAhead]))[0].n);
      this.okUntil = 0;
      if (actorUserId) await this.ds.transaction((m) => this.audit.record(m, { action: 'tracking.partitions_ensured', actorUserId, entityType: 'driver_locations', entityId: actorUserId, after: { created: n, monthsAhead } }));
      return n;
    } catch (e) {
      const msg = dbMessage(e);
      if (/default partition|violated by some row|would be violated/i.test(msg)) throw conflictErr('TRACKING_PARTITION_BLOCKED', 'the default partition holds rows for a month that must be created; they must be reviewed and moved by an operator, nothing was changed');
      if (/lock timeout|lock_timeout|canceling statement/i.test(msg)) throw unavailableErr('TRACKING_PARTITION_BUSY', 'the location table is busy; try again off-peak');
      throw unavailableErr('TRACKING_PARTITION_FAILED', 'partitions could not be created');
    }
  }
}
