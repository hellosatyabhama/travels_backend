import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { PAYMENT_PROVIDER, PaymentProvider } from '../payments/provider/provider.types';
import { PaymentOrderService } from './payment-order.service';
import { PaymentReconciliationService } from './payment-reconciliation.service';
import { PaymentSettlementService } from './payment-settlement.service';
import { RefundExecutionService } from './refund-execution.service';
import { WebhookService } from './webhook.service';
import { cfgBool, cfgInt, setOrderStatus } from './payment-support';

export interface PaymentWorkerReport { skipped?: 'locked' | 'stopping' | 'disabled'; webhooks: number; settled: number; ordersRecovered: number; ordersExpired: number; refundsRecovered: number; reconciled: boolean; errors: number }
const LOCK = 'payment_worker';

/**
 * Recovery for everything that cannot be done in one transaction with the provider. CORRECTNESS NEVER DEPENDS ON IT: every step is already safe
 * to repeat, and each customer or webhook call does its own work immediately; the worker only finishes what a crash, an outage or an unknown
 * outcome left behind: stored webhook events not yet processed, captures recorded but not settled, provider orders created locally but not
 * confirmed (looked up by receipt, never blindly re-sent), refunds sent but not confirmed (looked up before any repeat; the repeat is idempotent
 * on its key), expired payment orders, and the daily reconciliation. Disabled by default; one advisory lock allows one run across instances;
 * every run is bounded by PAYMENT_WORKER_BATCH.
 */
@Injectable()
export class PaymentWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PaymentWorkerService.name);
  private timer?: NodeJS.Timeout; private stopping = false; private running?: Promise<PaymentWorkerReport>;
  constructor(private readonly ds: DataSource, private readonly config: ConfigService, private readonly webhooks: WebhookService, private readonly settlement: PaymentSettlementService, private readonly orders: PaymentOrderService, private readonly refunds: RefundExecutionService, private readonly recon: PaymentReconciliationService, @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null) {}

  onModuleInit(): void {
    if (!cfgBool(this.config, 'PAYMENT_WORKER_ENABLED') || !this.provider) return;
    const every = cfgInt(this.config, 'PAYMENT_WORKER_INTERVAL_MINUTES', 5);
    this.timer = setInterval(() => { void this.tick(); }, every * 60_000); this.timer.unref();
    this.logger.log(`payment worker scheduled every ${every} min`);
  }
  async onModuleDestroy(): Promise<void> { this.stopping = true; if (this.timer) clearInterval(this.timer); await this.running?.catch(() => undefined); }

  async tick(): Promise<PaymentWorkerReport | null> {
    if (this.stopping || this.running) return null;
    this.running = this.runOnce();
    try { return await this.running; } catch { this.logger.error('payment worker run failed'); return null; } finally { this.running = undefined; }
  }

  async runOnce(over: Partial<{ batch: number; reconcile: boolean }> = {}): Promise<PaymentWorkerReport> {
    const r: PaymentWorkerReport = { webhooks: 0, settled: 0, ordersRecovered: 0, ordersExpired: 0, refundsRecovered: 0, reconciled: false, errors: 0 };
    if (this.stopping) return { ...r, skipped: 'stopping' };
    if (!this.provider) return { ...r, skipped: 'disabled' };
    const batch = over.batch ?? cfgInt(this.config, 'PAYMENT_WORKER_BATCH', 50);
    const qr = this.ds.createQueryRunner(); await qr.connect();
    try {
      if ((await qr.query(`SELECT pg_try_advisory_lock(hashtext($1)) AS ok`, [LOCK]))[0]?.ok !== true) return { ...r, skipped: 'locked' };
      try {
        r.webhooks = await this.guard(r, () => this.webhooks.retryPending(batch));
        for (const t of await this.ds.query(`SELECT t.id FROM payment_transactions t WHERE t.transaction_type = 'capture' AND t.status = 'succeeded' AND t.created_at < now() - interval '30 seconds' AND NOT EXISTS (SELECT 1 FROM payment_allocations a WHERE a.payment_transaction_id = t.id) AND NOT EXISTS (SELECT 1 FROM payment_exceptions e WHERE e.payment_transaction_id = t.id AND e.status <> 'resolved') ORDER BY t.created_at LIMIT $1`, [batch])) {
          if (this.stopping) break;
          try { const s = await this.settlement.settle(t.id); if (s.outcome !== 'not_capture') r.settled++; } catch { r.errors++; }
        }
        for (const o of await this.ds.query(`SELECT id FROM payment_orders WHERE status = 'created' AND provider_order_id IS NULL AND created_at < now() - interval '1 minute' ORDER BY created_at LIMIT $1`, [batch])) {
          if (this.stopping) break;
          try { await this.orders.finalize(o.id, null); r.ordersRecovered++; } catch { r.errors++; }
        }
        for (const o of await this.ds.query(`SELECT id FROM payment_orders WHERE status IN ('created','pending') AND expires_at IS NOT NULL AND expires_at < now() ORDER BY expires_at LIMIT $1`, [batch])) {
          try { if (await this.ds.transaction((m) => setOrderStatus(m, o.id, 'expired', 'system', 'payment window closed', ['created', 'pending']))) r.ordersExpired++; } catch { r.errors++; }
        }
        r.refundsRecovered = await this.guard(r, () => this.refunds.recoverPending(batch));
        if (over.reconcile ?? cfgBool(this.config, 'PAYMENT_RECONCILIATION_ENABLED')) {
          const yday = new Date(Date.now() - 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10);
          const done = (await this.ds.query(`SELECT 1 FROM payment_reconciliations WHERE provider = $1 AND period_start = $2 AND status IN ('completed','has_discrepancies')`, [this.provider.name, yday])).length;
          if (!done) { try { await this.recon.run(yday, null); r.reconciled = true; } catch { r.errors++; } }
        }
      } finally { await qr.query(`SELECT pg_advisory_unlock(hashtext($1))`, [LOCK]); }
    } finally { await qr.release(); }
    return r;
  }
  private async guard(r: PaymentWorkerReport, f: () => Promise<number>): Promise<number> { try { return await f(); } catch { r.errors++; return 0; } }
}
