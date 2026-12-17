import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SensitiveDataService } from '../../../infrastructure/sensitive/sensitive-data.service';
import { evaluateEligibility } from '../core/eligibility';
import type { ExternalChannel } from '../core/types';
import { NotificationFacts } from '../notification-facts.service';
import { NotificationsConfig } from '../notifications.config';
import { escapeHtml } from '../core/renderer';
import type { DeliveryRequest, ProviderOutcome } from './provider.contract';
import { ProviderRegistry } from './provider-registry';
import { dispose, Disposition } from './retry-policy';
import { returnedRows } from '../../auth/crypto/db-rows';

export type DeliverResult =
  | { state: 'skipped' }                                   // not claimable: duplicate/stale job, lease held, or already final
  | { state: 'sent' | 'failed' | 'unknown' | 'suppressed' }
  | { state: 'retry'; delayMs: number; attempt: number };

const E164 = /^\+[1-9]\d{7,14}$/;
export const textToHtml = (text: string): string => `<p>${escapeHtml(text).split(/\n{2,}/).map((p) => p.replace(/\n/g, '<br>')).join('</p><p>')}</p>`;

interface Claimed { id: string; user_id: string; channel: ExternalChannel; event_type: string; title: string | null; body: string; data: { action?: { screen: string; id: string | null } } | null; classification: 'transactional' | 'operational' | 'security' | 'safety' | 'marketing'; category: string; locale: string | null; attempt_count: number }

/**
 * Sends ONE external notification. The database row is the source of truth; this service never trusts the queue job.
 *
 * Guarantees (see docs/notifications/notification-delivery-lifecycle.md):
 *  - claim is one atomic UPDATE (pending|queued|retry_scheduled -> processing, attempt+1, lease): concurrent workers and duplicate jobs cannot both send;
 *  - eligibility (account, contact, device/session, preference, provider) is re-evaluated AFTER the claim, immediately before the provider call;
 *  - the recipient address/token is resolved here from the user's verified contact data, never from the event or the job;
 *  - at-most-once per attempt: a provider outcome that cannot be determined (timeout, reset, crash before the result is stored) is `delivery_unknown`, never an
 *    automatic retry, because a duplicate SOS/payment message is worse than a late human decision. Genuine retries happen only for failures that prove nothing was accepted;
 *  - provider acceptance (`sent`) is not delivery to a person; no provider callbacks are consumed yet, so `delivered` is never set for external channels.
 */
@Injectable()
export class DeliveryService {
  private readonly log = new Logger(DeliveryService.name);
  constructor(
    private readonly ds: DataSource, private readonly cfg: NotificationsConfig, private readonly providers: ProviderRegistry,
    private readonly facts: NotificationFacts, private readonly sensitive: SensitiveDataService,
  ) {}

  async deliver(notificationId: string, channel: ExternalChannel): Promise<DeliverResult> {
    const rows = returnedRows<Claimed>(await this.ds.query(
      `UPDATE notifications SET status = 'processing', attempt_count = attempt_count + 1, next_attempt_at = NULL,
              locked_until = now() + make_interval(secs => $2), updated_at = now()
        WHERE id = $1 AND managed AND channel = $3 AND status IN ('pending','queued','retry_scheduled') AND (next_attempt_at IS NULL OR next_attempt_at <= now())
        RETURNING id, user_id, channel, event_type, title, body, data, classification, category, locale, attempt_count`, [notificationId, this.cfg.leaseSeconds, channel]));
    const n: Claimed | undefined = rows[0];
    if (!n) return { state: 'skipped' };

    const facts = await this.facts.load(n.user_id);
    const el = facts ? evaluateEligibility(this.facts.facts(facts, n.channel, n.classification, n.category)) : { allowed: false, reason: 'user_inactive' as const };
    if (!el.allowed) {
      if (el.reason === 'provider_disabled') return this.finish(n, null, { action: 'fail', code: 'PROVIDER_DISABLED' }, null);
      await this.ds.query(`UPDATE notifications SET status = 'suppressed', suppressed_reason = $2, locked_until = NULL, updated_at = now() WHERE id = $1 AND status = 'processing' AND attempt_count = $3`, [n.id, el.reason, n.attempt_count]);
      return { state: 'suppressed' };
    }

    if (!(await this.relationshipHolds(n))) {
      await this.ds.query(`UPDATE notifications SET status = 'suppressed', suppressed_reason = 'relationship_changed', locked_until = NULL, updated_at = now() WHERE id = $1 AND status = 'processing' AND attempt_count = $2`, [n.id, n.attempt_count]);
      return { state: 'suppressed' };
    }

    const attempt = (await this.ds.query(
      `INSERT INTO notification_delivery_attempts (notification_id, attempt_number, provider, status) VALUES ($1, $2, $3, 'queued')
       ON CONFLICT (notification_id, attempt_number) DO NOTHING RETURNING id`, [n.id, n.attempt_count, this.providers.get(n.channel).name]))[0]?.id as string | undefined;

    let outcome: ProviderOutcome;
    const meta: Record<string, unknown> = {};
    try {
      outcome = n.channel === 'push' ? await this.sendPush(n, attempt ?? null, meta) : await this.sendDirect(n, facts!.email, facts!.mobile, attempt ?? null);
    } catch {
      outcome = { kind: 'unknown', code: 'DELIVERY_ERROR' }; // never rethrow provider/library error text
    }
    if (outcome.kind === 'permanent' && outcome.code === 'LEASE_LOST') return { state: 'skipped' }; // the provider was never called and another decision owns the row
    const d = dispose(outcome, n.attempt_count, { maxAttempts: this.cfg.maxAttempts, baseMs: this.cfg.backoffBaseMs, maxMs: this.cfg.backoffMaxMs });
    return this.finish(n, attempt ?? null, d, outcome.kind === 'accepted' ? outcome.providerRef : null, meta);
  }

  /**
   * FENCE. Called immediately before every provider call: extends the lease and proves this worker still owns the claim (status processing AND the attempt number it
   * claimed). The first call also flips the attempt to `sent` = "the provider call has started", which is what lets recovery tell a crash BEFORE any provider call
   * (safe to retry) from a crash after it (outcome unknown, never retried blindly). A worker whose lease expired and was recovered fails here and sends nothing.
   */
  private async fence(n: Claimed, attemptId: string | null): Promise<boolean> {
    const r = returnedRows(await this.ds.query(
      `UPDATE notifications SET locked_until = now() + make_interval(secs => $3) WHERE id = $1 AND status = 'processing' AND attempt_count = $2 RETURNING id`,
      [n.id, n.attempt_count, this.cfg.leaseSeconds]));
    if (!r.length) return false;
    if (attemptId) await this.ds.query(`UPDATE notification_delivery_attempts SET status = 'sent' WHERE id = $1 AND status = 'queued'`, [attemptId]);
    return true;
  }

  /**
   * A relationship-bound notification is delivered externally only while the relationship still holds NOW (the inbox row already created stays untouched):
   * a support update only to the requester or the CURRENT assignee; an assignment offer only while that assignment is still offered to this driver.
   */
  private async relationshipHolds(n: Claimed): Promise<boolean> {
    const id = n.data?.action?.id;
    if (!id) return true;
    if (n.data?.action?.screen === 'ticket') {
      return (await this.ds.query(`SELECT 1 FROM support_tickets WHERE id = $1 AND (requester_user_id = $2 OR assigned_to = $2)`, [id, n.user_id])).length > 0;
    }
    if (n.data?.action?.screen === 'assignment') {
      return (await this.ds.query(
        `SELECT 1 FROM booking_assignments a JOIN driver_profiles d ON d.id = a.driver_id WHERE a.id = $1 AND d.user_id = $2 AND ($3::boolean OR a.status IN ('offered','accepted'))`,
        [id, n.user_id, n.event_type === 'driver.assignment_withdrawn'])).length > 0;
    }
    return true;
  }

  private request(n: Claimed, to: string, extra: Partial<DeliveryRequest> = {}): DeliveryRequest {
    return { idempotencyKey: n.id, notificationId: n.id, to, title: n.title, body: n.body, html: null, locale: n.locale ?? 'en', ...extra };
  }

  private async withTimeout(n: Claimed, req: DeliveryRequest): Promise<ProviderOutcome> {
    const provider = this.providers.get(n.channel);
    const ac = new AbortController();
    let timer!: NodeJS.Timeout;
    const timeout = new Promise<ProviderOutcome>((resolve) => { timer = setTimeout(() => { ac.abort(); resolve({ kind: 'unknown', code: 'PROVIDER_TIMEOUT' }); }, this.cfg.providerTimeoutMs); });
    try {
      return await Promise.race([provider.send(req, ac.signal).catch((): ProviderOutcome => ({ kind: 'unknown', code: 'PROVIDER_ERROR' })), timeout]);
    } finally { clearTimeout(timer); }
  }

  private async sendDirect(n: Claimed, email: string | null, mobile: string | null, attemptId: string | null): Promise<ProviderOutcome> {
    if (!(await this.fence(n, attemptId))) return { kind: 'permanent', code: 'LEASE_LOST' };
    if (n.channel === 'email') return email ? this.withTimeout(n, this.request(n, email, { html: textToHtml(n.body) })) : { kind: 'invalid_recipient', code: 'EMAIL_UNVERIFIED' };
    if (n.channel === 'sms' || n.channel === 'whatsapp') return mobile && E164.test(mobile) ? this.withTimeout(n, this.request(n, mobile)) : { kind: 'invalid_recipient', code: 'MOBILE_INVALID' };
    return { kind: 'permanent', code: 'CHANNEL_UNSUPPORTED' };
  }

  /** Push goes to every device with a live session. Payload: ids and a generic title/body only, never a token, code, address or coordinate. */
  private async sendPush(n: Claimed, attemptId: string | null, meta: Record<string, unknown>): Promise<ProviderOutcome> {
    const devices: { id: string; token_encrypted: string }[] = await this.ds.query(
      `SELECT d.id, d.token_encrypted FROM device_tokens d JOIN user_sessions s ON s.id = d.auth_session_id AND s.user_id = d.user_id
        WHERE d.user_id = $1 AND d.revoked_at IS NULL AND d.token_encrypted IS NOT NULL AND s.revoked_at IS NULL AND s.expires_at > now()
        ORDER BY d.last_seen_at DESC LIMIT 10`, [n.user_id]);
    if (!devices.length) return { kind: 'permanent', code: 'NO_ELIGIBLE_DEVICE' };
    const data: Record<string, string> = { notificationId: n.id, category: n.category };
    if (n.data?.action?.screen) { data.screen = n.data.action.screen; if (n.data.action.id) data.id = n.data.action.id; }
    const outcomes: ProviderOutcome[] = [];
    for (const d of devices) {
      if (!(await this.fence(n, attemptId))) { if (!outcomes.length) return { kind: 'permanent', code: 'LEASE_LOST' }; outcomes.push({ kind: 'unknown', code: 'LEASE_LOST_MID_SEND' }); break; }
      const token = this.sensitive.reveal('device_token.token', d.id, d.token_encrypted);
      const o = await this.withTimeout(n, this.request(n, token, { data }));
      if (o.kind === 'invalid_recipient') await this.ds.query(`UPDATE device_tokens SET revoked_at = now(), revoked_reason = 'invalid_token' WHERE id = $1 AND revoked_at IS NULL`, [d.id]);
      outcomes.push(o);
    }
    // ONE notification = one logical push to the user; each device is a separate provider request. The notification counts as sent when at least one device accepted
    // it (the user has been told); devices that failed are NOT retried, because a retry would deliver a duplicate to the devices that already accepted.
    meta.devices = { targeted: devices.length, accepted: outcomes.filter((o) => o.kind === 'accepted').length, invalidToken: outcomes.filter((o) => o.kind === 'invalid_recipient').length, other: outcomes.filter((o) => !['accepted', 'invalid_recipient'].includes(o.kind)).length };
    return aggregatePush(outcomes);
  }

  private async finish(n: Claimed, attemptId: string | null, d: Disposition, providerRef: string | null, meta: Record<string, unknown> = {}): Promise<DeliverResult> {
    const code = d.action === 'sent' ? null : d.code;
    const attemptStatus = d.action === 'sent' ? 'accepted' : d.action === 'unknown' ? 'unknown' : 'failed';
    const status = d.action === 'sent' ? 'sent' : d.action === 'retry' ? 'retry_scheduled' : d.action === 'unknown' ? 'delivery_unknown' : 'failed';
    const nextAt = d.action === 'retry' ? new Date(Date.now() + d.delayMs) : null;
    const owned = await this.ds.transaction(async (m) => {
      // the notification row is the fence: a worker that lost its lease (recovery decided) cannot overwrite that decision, nor the attempt record
      const r = returnedRows(await m.query(
        `UPDATE notifications SET status = $2, sent_at = CASE WHEN $2 = 'sent' THEN now() ELSE sent_at END, next_attempt_at = $3, locked_until = NULL, last_error_code = $4, updated_at = now()
          WHERE id = $1 AND status = 'processing' AND attempt_count = $5 RETURNING id`, [n.id, status, nextAt, code, n.attempt_count]));
      if (!r.length) return false;
      if (attemptId) await m.query(`UPDATE notification_delivery_attempts SET status = $2, provider_reference = $3, error_code = $4, completed_at = now() WHERE id = $1 AND status IN ('queued','sent')`, [attemptId, attemptStatus, providerRef, code]);
      await m.query(`INSERT INTO notification_events (notification_id, event_type, metadata) VALUES ($1, $2, $3::jsonb)`,
        [n.id, status === 'sent' ? 'sent' : 'failed', JSON.stringify({ attempt: n.attempt_count, outcome: status, ...(code ? { code } : {}), ...meta })]);
      return true;
    });
    if (!owned) return { state: 'skipped' };
    if (d.action === 'sent') return { state: 'sent' };
    if (d.action === 'retry') return { state: 'retry', delayMs: d.delayMs, attempt: n.attempt_count + 1 };
    if (d.action === 'unknown') return { state: 'unknown' };
    return { state: 'failed' };
  }
}

/** One result for all of a user's devices: any acceptance wins; otherwise the most cautious reading (unknown > retryable > permanent). */
export function aggregatePush(o: ProviderOutcome[]): ProviderOutcome {
  const acc = o.find((x) => x.kind === 'accepted'); if (acc) return acc;
  const unk = o.find((x) => x.kind === 'unknown'); if (unk) return unk;
  const ret = o.find((x) => x.kind === 'retryable'); if (ret) return ret;
  if (o.length && o.every((x) => x.kind === 'invalid_recipient')) return { kind: 'permanent', code: 'ALL_TOKENS_INVALID' };
  return o.find((x) => x.kind === 'permanent') ?? { kind: 'permanent', code: 'NO_DELIVERY' };
}
