import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { FinanceConfig } from '../finance/finance.config';
import { PayoutsService } from './payouts.service';
import { PayoutProviderRegistry } from './provider/payout-provider';

/**
 * Optional in-process loop. OFF unless PAYOUT_WORKER_ENABLED=true AND processing is enabled AND a provider exists; it starts nothing otherwise, and never touches the
 * authentication mail, outbox, tracking, payment or notification workers. The database row is the work queue (no Redis involved), so a restart loses nothing:
 *   1. a payout whose lease expired while processing is moved to processing_unknown (never re-sent),
 *   2. submitted payouts are claimed one by one (the claim is atomic, so several instances cannot double-send),
 *   3. with PAYOUT_RECONCILIATION_ENABLED the provider is asked about unknown payouts using the same idempotency key.
 */
@Injectable()
export class PayoutWorker implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(PayoutWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  constructor(private readonly cfg: FinanceConfig, private readonly ds: DataSource, private readonly payouts: PayoutsService, private readonly providers: PayoutProviderRegistry) {}

  onModuleInit() {
    if (!this.cfg.payoutWorkerEnabled || !this.cfg.payoutProcessingEnabled || !this.providers.current().isAvailable()) return;
    this.timer = setInterval(() => void this.tick(), this.cfg.payoutWorkerIntervalSeconds * 1000);
    this.timer.unref();
    this.log.log('payout worker started');
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  /** One pass; public so tests can drive it deterministically. */
  async tick(): Promise<{ swept: number; processed: number; reconciled: number }> {
    if (this.running) return { swept: 0, processed: 0, reconciled: 0 };
    this.running = true;
    try {
      const swept = await this.payouts.sweepStale();
      const due: { id: string }[] = await this.ds.query(`SELECT id FROM payouts WHERE status = 'submitted' ORDER BY created_at LIMIT 5`);
      let processed = 0;
      for (const p of due) { const r = await this.payouts.processOne(p.id).catch(() => ({ result: 'skipped' as const })); if (r.result !== 'stale' && r.result !== 'skipped') processed++; }
      let reconciled = 0;
      if (this.cfg.payoutReconciliationEnabled) {
        const unknown: { id: string }[] = await this.ds.query(`SELECT id FROM payouts WHERE status IN ('processing_unknown') ORDER BY unknown_since LIMIT 5`);
        for (const p of unknown) { const r = await this.payouts.reconcileOne(p.id, null).catch(() => ({ result: 'skipped' as const })); if (r.result === 'completed' || r.result === 'failed') reconciled++; }
      }
      return { swept, processed, reconciled };
    } catch (e) { this.log.error(`payout worker pass failed: ${(e as Error).message?.slice(0, 150)}`); return { swept: 0, processed: 0, reconciled: 0 }; } finally { this.running = false; }
  }
}
