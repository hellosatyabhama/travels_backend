import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { ExternalChannel } from '../core/types';
import { NotificationsConfig } from '../notifications.config';
import { DeliveryQueue } from './delivery-queue.service';
import { returnedRows } from '../../auth/crypto/db-rows';

/**
 * Reconciliation between PostgreSQL (truth) and Redis (transport). Off by default (NOTIFICATION_RECOVERY_WORKER_ENABLED). Each pass:
 *  1. re-publishes rows that are due and not in flight (`pending`, `queued`, `retry_scheduled`) - covers "commit succeeded, Redis publish failed", a flushed Redis,
 *     and a crashed process between retry scheduling and the delayed job;
 *  2. moves rows whose lease expired while `processing` to `delivery_unknown`: a worker died around the provider call, so whether the provider accepted the message
 *     cannot be known. It is NOT retried automatically (a duplicate could be a second payment or safety message); staff decide (controlled retry).
 * Publishing is idempotent (job id = notification + attempt), so running several recovery workers or overlapping passes cannot create duplicate sends: the delivery
 * claim is the final guard.
 */
@Injectable()
export class RecoveryService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(RecoveryService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  constructor(private readonly ds: DataSource, private readonly cfg: NotificationsConfig, private readonly queue: DeliveryQueue) {}

  onModuleInit(): void {
    if (!this.cfg.recoveryEnabled) return;
    this.timer = setInterval(() => { void this.tick(); }, this.cfg.recoveryIntervalSeconds * 1000);
    this.timer.unref?.();
  }
  async onModuleDestroy(): Promise<void> { if (this.timer) clearInterval(this.timer); while (this.running) await new Promise((r) => setTimeout(r, 25)); }
  private async tick(): Promise<void> {
    if (this.running) return; this.running = true;
    try { await this.sweep(); } catch { this.log.error('notification recovery pass failed'); } finally { this.running = false; }
  }

  async sweep(limit = 200): Promise<{ republished: number; markedUnknown: number; retriedBeforeSend: number }> {
    // 1) lease expired and the provider call NEVER started (no attempt beyond 'queued'): nothing can have been delivered, so it is safe to retry (bounded by max attempts)
    const early = returnedRows<{ id: string; attempt_count: number }>(await this.ds.query(
      `UPDATE notifications n SET status = CASE WHEN n.attempt_count >= $1 THEN 'failed' ELSE 'retry_scheduled' END,
              next_attempt_at = CASE WHEN n.attempt_count >= $1 THEN NULL ELSE now() END, last_error_code = 'LEASE_EXPIRED_BEFORE_SEND', locked_until = NULL, updated_at = now()
        WHERE n.managed AND n.status = 'processing' AND n.locked_until < now()
          AND NOT EXISTS (SELECT 1 FROM notification_delivery_attempts a WHERE a.notification_id = n.id AND a.attempt_number = n.attempt_count AND a.status <> 'queued')
        RETURNING n.id, n.attempt_count`, [this.cfg.maxAttempts]));
    for (const n of early) await this.ds.query(`UPDATE notification_delivery_attempts SET status = 'failed', error_code = 'LEASE_EXPIRED_BEFORE_SEND', completed_at = now() WHERE notification_id = $1 AND attempt_number = $2 AND status = 'queued'`, [n.id, n.attempt_count]);
    // 2) lease expired after the provider call started: the outcome cannot be known, never retried automatically
    const exp = returnedRows<{ id: string; attempt_count: number }>(await this.ds.query(
      `UPDATE notifications SET status = 'delivery_unknown', last_error_code = 'LEASE_EXPIRED', locked_until = NULL, updated_at = now()
        WHERE managed AND status = 'processing' AND locked_until < now() RETURNING id, attempt_count`));
    for (const n of exp) {
      await this.ds.query(`UPDATE notification_delivery_attempts SET status = 'unknown', error_code = 'LEASE_EXPIRED', completed_at = now() WHERE notification_id = $1 AND attempt_number = $2 AND status = 'queued'`, [n.id, n.attempt_count]);
      await this.ds.query(`INSERT INTO notification_events (notification_id, event_type, metadata) VALUES ($1, 'failed', $2::jsonb)`, [n.id, JSON.stringify({ attempt: n.attempt_count, outcome: 'delivery_unknown', code: 'LEASE_EXPIRED' })]);
    }
    const due: { id: string; channel: ExternalChannel; attempt_count: number; next_attempt_at: Date | null }[] = await this.ds.query(
      `SELECT id, channel, attempt_count, next_attempt_at FROM notifications
        WHERE managed AND channel <> 'in_app' AND status IN ('pending','queued','retry_scheduled') AND COALESCE(next_attempt_at, created_at) <= now()
        ORDER BY COALESCE(next_attempt_at, created_at) LIMIT $1`, [limit]);
    let republished = 0;
    for (const n of due) if (await this.queue.enqueue(n.id, n.channel, n.attempt_count + 1)) republished++;
    return { republished, markedUnknown: exp.length, retriedBeforeSend: early.length };
  }
}
