import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { DeliveryQueue } from './delivery/delivery-queue.service';
import { ProviderRegistry } from './delivery/provider-registry';
import { NotificationsConfig } from './notifications.config';
import { auditNotification } from './notification-audit';
import type { ExternalChannel } from './core/types';

const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);

/**
 * Operations view. Deliberately metadata-only: staff see ids, event, channel, state, counters and error CODES. The rendered title/body, recipient addresses, tokens
 * and provider payloads are never returned here (the inbox owner sees the text; support does not need it to diagnose a delivery).
 */
@Injectable()
export class NotificationAdminService {
  constructor(private readonly ds: DataSource, private readonly cfg: NotificationsConfig, private readonly providers: ProviderRegistry, private readonly queue: DeliveryQueue) {}

  async list(q: { page: number; limit: number; status?: string; channel?: string; eventType?: string; userId?: string; attention?: boolean }) {
    const w = ['managed']; const p: unknown[] = [];
    const add = (sql: string, v: unknown) => { p.push(v); w.push(sql.replace('?', `$${p.length}`)); };
    if (q.status) add('status = ?', q.status);
    if (q.channel) add('channel = ?', q.channel);
    if (q.eventType) add('event_type = ?', q.eventType);
    if (q.userId) add('user_id = ?', q.userId);
    if (q.attention) w.push(`status IN ('failed','delivery_unknown')`);
    const where = w.join(' AND ');
    const total = Number((await this.ds.query(`SELECT count(*) AS n FROM notifications WHERE ${where}`, p))[0].n);
    const rows = await this.ds.query(
      `SELECT id, user_id, event_type, channel, status, classification, category, attempt_count, manual_retry_count, next_attempt_at, last_error_code, suppressed_reason, created_at, sent_at, updated_at
         FROM notifications WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`, p);
    return { total, items: rows.map((r: any) => this.meta(r)) };
  }

  private meta(r: any) {
    return { id: r.id, userId: r.user_id, eventType: r.event_type, channel: r.channel, status: r.status, classification: r.classification, category: r.category, attemptCount: r.attempt_count, manualRetryCount: r.manual_retry_count,
      nextAttemptAt: iso(r.next_attempt_at), lastErrorCode: r.last_error_code, suppressedReason: r.suppressed_reason, createdAt: iso(r.created_at), sentAt: iso(r.sent_at), updatedAt: iso(r.updated_at) };
  }

  async detail(id: string) {
    const n = (await this.ds.query(`SELECT * FROM notifications WHERE id = $1 AND managed`, [id]))[0];
    if (!n) throw new NotFoundException({ message: 'NOTIFICATION_NOT_FOUND: notification not found', code: 'NOTIFICATION_NOT_FOUND' });
    const attempts = await this.ds.query(`SELECT attempt_number, provider, provider_reference, status, error_code, attempted_at, completed_at FROM notification_delivery_attempts WHERE notification_id = $1 ORDER BY attempt_number LIMIT 50`, [id]);
    const events = await this.ds.query(`SELECT event_type, occurred_at, metadata FROM notification_events WHERE notification_id = $1 ORDER BY occurred_at, id LIMIT 100`, [id]);
    return {
      ...this.meta(n), outboxEventId: n.outbox_event_id, bookingId: n.booking_id, tripId: n.trip_id, locale: n.locale, readAt: iso(n.read_at),
      attempts: attempts.map((a: any) => ({ attempt: a.attempt_number, provider: a.provider, providerReference: a.provider_reference, status: a.status, errorCode: a.error_code, attemptedAt: iso(a.attempted_at), completedAt: iso(a.completed_at) })),
      events: events.map((e: any) => ({ type: e.event_type, at: iso(e.occurred_at), metadata: e.metadata })),
    };
  }

  /**
   * Controlled retry of a `failed` or `delivery_unknown` external notification. Bounded (NOTIFICATION_ADMIN_RETRY_MAX per notification), audited, requires a reason,
   * and for `delivery_unknown` an explicit acknowledgement that the original may already have been delivered. Eligibility (account, contact, preference, consent,
   * provider) is re-evaluated by the delivery worker at send time, so a retry cannot override an opt-out. Delivered/sent/suppressed/cancelled rows are not retryable.
   */
  async retry(actor: string, id: string, reason: string, acknowledgeDuplicateRisk: boolean, requestId?: string | null) {
    const res = await this.ds.transaction(async (m) => {
      const n = (await m.query(`SELECT id, channel, status, attempt_count, manual_retry_count FROM notifications WHERE id = $1 AND managed FOR UPDATE`, [id]))[0];
      if (!n) throw new NotFoundException({ message: 'NOTIFICATION_NOT_FOUND: notification not found', code: 'NOTIFICATION_NOT_FOUND' });
      if (n.channel === 'in_app') throw new UnprocessableEntityException({ message: 'NOTIFICATION_NOT_RETRYABLE: in-app notifications are not delivered externally', code: 'NOTIFICATION_NOT_RETRYABLE' });
      if (!['failed', 'delivery_unknown'].includes(n.status)) throw new ConflictException({ message: `NOTIFICATION_NOT_RETRYABLE: status is ${n.status}`, code: 'NOTIFICATION_NOT_RETRYABLE' });
      if (n.status === 'delivery_unknown' && !acknowledgeDuplicateRisk) throw new UnprocessableEntityException({ message: 'DUPLICATE_RISK_NOT_ACKNOWLEDGED: the provider may already have delivered this message; set acknowledgeDuplicateRisk to retry anyway', code: 'DUPLICATE_RISK_NOT_ACKNOWLEDGED' });
      if (n.manual_retry_count >= this.cfg.adminRetryMax) throw new ConflictException({ message: 'RETRY_LIMIT_REACHED: the manual retry limit for this notification has been used', code: 'RETRY_LIMIT_REACHED' });
      await m.query(`UPDATE notifications SET status = 'pending', next_attempt_at = now(), manual_retry_count = manual_retry_count + 1, last_error_code = NULL WHERE id = $1`, [id]);
      await auditNotification(m, { actorUserId: actor, action: 'notification.retried', entityType: 'notification', entityId: id, before: { status: n.status, attempts: n.attempt_count, manualRetries: n.manual_retry_count }, after: { status: 'pending', manualRetries: n.manual_retry_count + 1, acknowledgedDuplicateRisk: n.status === 'delivery_unknown' }, reason, requestId });
      return { channel: n.channel as ExternalChannel, attempt: n.attempt_count + 1 };
    });
    await this.queue.enqueue(id, res.channel, res.attempt); // best effort; recovery picks the pending row up otherwise
    return this.detail(id);
  }

  /** What an operator needs to judge health: counts by state and channel, the oldest waiting item, event backlog, per-queue Redis counts (null = Redis unreachable). */
  async summary() {
    const byStatus = await this.ds.query(`SELECT channel, status, count(*)::int AS n FROM notifications WHERE managed GROUP BY channel, status ORDER BY channel, status`);
    const oldest = (await this.ds.query(`SELECT min(COALESCE(next_attempt_at, created_at)) AS t FROM notifications WHERE managed AND channel <> 'in_app' AND status IN ('pending','queued','retry_scheduled')`))[0].t;
    const ledger = await this.ds.query(`SELECT outcome, count(*)::int AS n FROM notification_event_ledger GROUP BY outcome`);
    return {
      orchestrator: { enabled: this.cfg.orchestratorEnabled, eventsSince: this.cfg.eventsSince?.toISOString() ?? null },
      recoveryWorkerEnabled: this.cfg.recoveryEnabled,
      notificationsByChannelAndStatus: byStatus,
      oldestWaitingAt: iso(oldest),
      eventLedger: Object.fromEntries(ledger.map((r: any) => [r.outcome, r.n])),
      queues: await this.queue.counts(),
    };
  }

  /** Safe provider status: names and booleans only. Never a credential, host, sender or configuration value. */
  providerStatus() {
    return [{ provider: 'in-app', channel: 'in_app', configured: true, enabled: true, workerEnabled: false },
      ...this.providers.statuses().map((s) => ({ ...s, workerEnabled: this.cfg.workerEnabled(s.channel) }))];
  }
}
