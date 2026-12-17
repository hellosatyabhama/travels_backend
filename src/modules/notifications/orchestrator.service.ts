import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { dedupeKey } from './core/idempotency';
import { evaluateEligibility } from './core/eligibility';
import { purposeDef, registeredEventTypes, rulesFor } from './core/registry';
import { render, TemplateError } from './core/renderer';
import type { Channel, NotificationAction } from './core/types';
import { DeliveryQueue } from './delivery/delivery-queue.service';
import { NotificationFacts } from './notification-facts.service';
import { NotificationsConfig } from './notifications.config';
import { NotificationBus } from './realtime.bus';
import { EventContext, RecipientResolver } from './recipient-resolver.service';
import { backoffMs } from './delivery/retry-policy';

export interface OrchestrationResult { created: number; skipped: number; reasons: string[]; inApp: { userId: string; id: string; category: string; createdAt: string }[]; external: { id: string; channel: Exclude<Channel, 'in_app'> }[] }

/**
 * The notification orchestrator: outbox event -> recipients -> eligibility -> template -> durable notification rows.
 *
 * How it reads events (and why): it polls `outbox_events` directly, claiming ONE event at a time with FOR UPDATE SKIP LOCKED, and records the result in
 * `notification_event_ledger` in the SAME transaction as the notification rows. So:
 *   - it does not depend on Redis, on OUTBOX_DISPATCH_ENABLED, or on the outbox consumer registry (no existing consumer or global outbox semantics are touched;
 *     the dispatcher never sees these event types as routed, they simply stay `pending` for any future consumer);
 *   - an event is processed exactly once logically: ledger primary key + unique dedupe keys make replays and concurrent workers harmless;
 *   - a rolled-back business transaction never produced an outbox row, so it never produces a notification;
 *   - a crash between commit and queue publication loses nothing: rows are `pending` and the recovery sweep publishes them;
 *   - history is never replayed: the first run durably records the activation time (notification_orchestrator_state.activated_at); events created before it, including
 *     those created while the orchestrator was disabled, are never turned into notifications (and are never deleted or altered). NOTIFICATION_EVENTS_SINCE can only move
 *     the boundary LATER. Replaying history needs an explicit, approved database action (documented), so the default is fail closed;
 *   - polling is bounded: new events are looked up only from `scan_from` (advanced to now - lag when a pass finds nothing), retries via the ledger's partial index.
 */
@Injectable()
export class Orchestrator implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(Orchestrator.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly ds: DataSource, private readonly cfg: NotificationsConfig, private readonly resolver: RecipientResolver, private readonly facts: NotificationFacts,
    private readonly queue: DeliveryQueue, private readonly bus: NotificationBus,
  ) {}

  onModuleInit(): void {
    if (!this.cfg.orchestratorEnabled) return;
    this.timer = setInterval(() => { void this.tick(); }, 2000);
    this.timer.unref?.();
  }
  async onModuleDestroy(): Promise<void> { if (this.timer) clearInterval(this.timer); while (this.running) await new Promise((r) => setTimeout(r, 25)); }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try { await this.runBatch(); } catch { this.log.error('orchestrator batch failed'); } finally { this.running = false; }
  }

  /** Processes up to a batch of due events. Exposed for tests and synchronous drains. Returns how many events were handled. */
  async runBatch(limit = this.cfg.orchestratorBatch): Promise<number> {
    let handled = 0;
    for (let i = 0; i < limit; i++) {
      if (!(await this.processNext())) break;
      handled++;
    }
    return handled;
  }

  /** Creates the single state row on first use (activation = now, or the later NOTIFICATION_EVENTS_SINCE) and returns the scan window start. Never moves earlier. */
  private async scanFrom(): Promise<Date> {
    const floor = this.cfg.eventsSince;
    await this.ds.query(`INSERT INTO notification_orchestrator_state (id, activated_at, scan_from) VALUES (1, GREATEST(now(), COALESCE($1::timestamptz, now())), GREATEST(now(), COALESCE($1::timestamptz, now()))) ON CONFLICT (id) DO NOTHING`, [floor]);
    if (floor) await this.ds.query(`UPDATE notification_orchestrator_state SET activated_at = $1, scan_from = GREATEST(scan_from, $1) WHERE id = 1 AND activated_at < $1`, [floor]);
    return new Date((await this.ds.query(`SELECT scan_from FROM notification_orchestrator_state WHERE id = 1`))[0].scan_from);
  }

  private async processNext(): Promise<boolean> {
    const since = await this.scanFrom();
    let failedEvent: { id: string; type: string; attempts: number } | null = null;
    let result: OrchestrationResult | null = null;
    try {
      result = await this.ds.transaction(async (m) => {
        // 1) events that failed before and are due again (partial index on the ledger), 2) new events inside the scan window that have no ledger row
        const sel = `SELECT e.id, e.event_type, e.aggregate_type, e.aggregate_id, e.payload`;
        let ev = (await m.query(
          `${sel}, l.attempts FROM notification_event_ledger l JOIN outbox_events e ON e.id = l.outbox_event_id
            WHERE l.outcome = 'retry' AND l.next_attempt_at <= now() ORDER BY l.next_attempt_at LIMIT 1 FOR UPDATE OF e SKIP LOCKED`))[0];
        if (!ev) ev = (await m.query(
          `${sel}, 0 AS attempts FROM outbox_events e
            WHERE e.event_type = ANY($1) AND e.created_at >= $2 AND NOT EXISTS (SELECT 1 FROM notification_event_ledger l WHERE l.outbox_event_id = e.id)
            ORDER BY e.created_at, e.id LIMIT 1 FOR UPDATE OF e SKIP LOCKED`, [registeredEventTypes(), since]))[0];
        if (!ev) {
          // Idle for THIS worker. The window may only advance past events that are accounted for: an unledgered event that another worker holds locked right now
          // (SKIP LOCKED hid it from us) or that failed mid-flight must keep the cursor behind it, or a crash would leave it older than the window forever.
          // This read does not lock, so it sees such rows. The lag covers outbox rows committed later than created.
          await m.query(
            `UPDATE notification_orchestrator_state SET scan_from = GREATEST(scan_from, LEAST(now() - make_interval(secs => $1),
                 COALESCE((SELECT min(e.created_at) FROM outbox_events e WHERE e.event_type = ANY($2) AND e.created_at >= scan_from
                            AND NOT EXISTS (SELECT 1 FROM notification_event_ledger l WHERE l.outbox_event_id = e.id)), 'infinity'::timestamptz))) WHERE id = 1`,
            [this.cfg.scanLagSeconds, registeredEventTypes()]);
          return null;
        }
        if (!ev) return null;
        failedEvent = { id: ev.id, type: ev.event_type, attempts: Number(ev.attempts) };
        const r = await this.processEvent(m, { id: ev.id, eventType: ev.event_type, aggregateType: ev.aggregate_type, aggregateId: ev.aggregate_id, payload: ev.payload ?? {} });
        await m.query(
          `INSERT INTO notification_event_ledger (outbox_event_id, event_type, outcome, notifications_created, attempts, last_error_code, processed_at)
           VALUES ($1, $2, $3, $4, $5, $6, now())
           ON CONFLICT (outbox_event_id) DO UPDATE SET outcome = EXCLUDED.outcome, notifications_created = EXCLUDED.notifications_created, last_error_code = EXCLUDED.last_error_code,
             next_attempt_at = NULL, processed_at = now()`,
          [ev.id, ev.event_type, r.created ? 'processed' : 'skipped', r.created, Number(ev.attempts), r.reasons[0] ?? null]);
        return r;
      });
    } catch (e) {
      if (!failedEvent) throw e;
      await this.recordFailure(failedEvent, e);
      return true; // the batch moves on to the next event
    }
    if (!result) return false;
    this.afterCommit(result);
    return true;
  }

  private async recordFailure(ev: { id: string; type: string; attempts: number }, e: unknown): Promise<void> {
    const code = e instanceof TemplateError ? e.code : 'ORCHESTRATION_ERROR';
    const attempts = ev.attempts + 1;
    const terminal = attempts >= this.cfg.eventMaxAttempts;
    const next = new Date(Date.now() + backoffMs(attempts, { maxAttempts: this.cfg.eventMaxAttempts, baseMs: this.cfg.backoffBaseMs, maxMs: this.cfg.backoffMaxMs }));
    await this.ds.query(
      `INSERT INTO notification_event_ledger (outbox_event_id, event_type, outcome, attempts, next_attempt_at, last_error_code)
       VALUES ($1, $2, $3, 1, $4, $5)
       ON CONFLICT (outbox_event_id) DO UPDATE SET outcome = $3, attempts = notification_event_ledger.attempts + 1, next_attempt_at = $4, last_error_code = $5`,
      [ev.id, ev.type, terminal ? 'failed' : 'retry', terminal ? null : next, code]);
    this.log.error(`event orchestration failed type=${ev.type} code=${code} attempt=${attempts}`); // the event id and error text are not logged
  }

  /** Business logic of one event, inside the caller's transaction. */
  async processEvent(m: EntityManager, e: EventContext): Promise<OrchestrationResult> {
    const out: OrchestrationResult = { created: 0, skipped: 0, reasons: [], inApp: [], external: [] };
    const skip = (why: string) => { out.skipped++; if (!out.reasons.includes(why)) out.reasons.push(why); };
    const rules = rulesFor(e.eventType).filter((r) => (r.when ? r.when(e.payload) : true));
    if (!rules.length) { skip('no_rule'); return out; }
    for (const rule of rules) {
      const def = purposeDef(rule.purpose)!;
      if (e.payload.version !== undefined && Number(e.payload.version) !== rule.version) throw new TemplateError('EVENT_VERSION_UNSUPPORTED', 'event payload version is not supported');
      if (rule.requires.some((k) => e.payload[k] === undefined || e.payload[k] === null || e.payload[k] === '')) throw new TemplateError('EVENT_PAYLOAD_INVALID', 'event payload misses a required field');
      const res = await this.resolver.resolve(m, rule, e);
      if (!res || !res.userIds.length) { skip('no_recipient'); continue; }
      const action: NotificationAction | null = def.action ? { screen: def.action.screen, id: def.action.idFrom ? ((e.payload[def.action.idFrom] as string | undefined) ?? (def.action.idFrom === 'bookingId' ? res.bookingId : def.action.idFrom === 'tripId' ? res.tripId : null) ?? null) : null } : null;
      for (const userId of new Set(res.userIds)) {
        const rf = await this.facts.load(userId, m);
        if (!rf) { skip('no_recipient'); continue; }
        for (const channel of def.channels) {
          const el = evaluateEligibility(this.facts.facts(rf, channel, def.classification, def.category));
          if (!el.allowed) { skip(el.reason!); continue; }
          const tv = (await m.query(
            `SELECT v.id, v.language, v.subject, v.body FROM notification_template_versions v JOIN notification_templates t ON t.id = v.template_id
              WHERE t.event_type = $1 AND t.channel = $2 AND t.status = 'active' AND v.status = 'published' AND v.language = ANY($3)
              ORDER BY array_position($3::text[], v.language::text) LIMIT 1`, [rule.purpose, channel, [normaliseLocale(rf.language), 'en']]))[0];
          if (!tv) { skip('template_unavailable'); continue; } // fail closed: no approved wording, no message
          const rendered = render(def, channel, { subject: tv.subject, body: tv.body }, res.vars); // a contract violation throws and retries/fails the event visibly
          const ins = await m.query(
            `INSERT INTO notifications (user_id, event_type, channel, template_version_id, title, body, data, status, sent_at, dedupe_key, booking_id, trip_id, outbox_event_id,
                                       managed, classification, category, locale)
             VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,true,$14,$15,$16)
             ON CONFLICT (dedupe_key) DO NOTHING RETURNING id, created_at`,
            [userId, rule.purpose, channel, tv.id, rendered.title, rendered.body, JSON.stringify(action ? { action } : {}), channel === 'in_app' ? 'delivered' : 'pending',
              channel === 'in_app' ? new Date() : null, dedupeKey({ outboxEventId: e.id, purpose: rule.purpose, userId, channel }), res.bookingId, res.tripId, e.id,
              def.classification, def.category, tv.language]);
          if (!ins[0]) { skip('duplicate'); continue; }
          out.created++;
          await m.query(`INSERT INTO notification_events (notification_id, event_type) VALUES ($1, 'created')`, [ins[0].id]);
          if (channel === 'in_app') out.inApp.push({ userId, id: ins[0].id, category: def.category, createdAt: new Date(ins[0].created_at).toISOString() });
          else out.external.push({ id: ins[0].id, channel });
        }
      }
    }
    return out;
  }

  /** After COMMIT only: signal sockets and publish delivery jobs. Neither can undo or lose the committed rows. */
  private afterCommit(r: OrchestrationResult): void {
    for (const n of r.inApp) this.bus.emit({ type: 'created', ...n });
    for (const n of r.external) void this.queue.enqueue(n.id, n.channel, 1);
  }
}

const normaliseLocale = (l: string): string => (l || 'en').toLowerCase().split('-')[0];
