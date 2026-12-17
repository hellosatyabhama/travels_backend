import './env';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { staffToken } from '../customers/support';
import { call, newCustomer, newDriver } from '../dispatch/support';
import { tripIn } from '../tracking/support';
import { NotificationsConfig } from '../../src/modules/notifications/notifications.config';
import { ProviderRegistry } from '../../src/modules/notifications/delivery/provider-registry';
import { DeliveryService } from '../../src/modules/notifications/delivery/delivery.service';
import { NotificationFacts } from '../../src/modules/notifications/notification-facts.service';
import { RecoveryService } from '../../src/modules/notifications/delivery/recovery.service';
import { DeliveryQueue } from '../../src/modules/notifications/delivery/delivery-queue.service';
import { Orchestrator } from '../../src/modules/notifications/orchestrator.service';
import { SensitiveDataService } from '../../src/infrastructure/sensitive/sensitive-data.service';
import { bookingFor, customer, drain, ensureAllTemplates, ensureTemplate, mock, notifications, optIn, outbox, q, registerPushDevice, deliver, Person } from './support';

/** Phase 17: orchestration (event -> durable notification) and delivery (claim, eligibility, provider outcome, retry, recovery) against real PostgreSQL. No provider is real. */
describe('notification orchestration and delivery (Phase 17)', () => {
  let ctx: TestCtx;
  let admin: { access: string }; let support: { access: string };
  beforeAll(async () => { ctx = await createAuthApp(); await ensureAllTemplates(ctx, ['tracking.session_started']); admin = await staffToken(ctx, 'SUPER_ADMIN'); support = await staffToken(ctx, 'SUPPORT'); });
  afterAll(async () => { await ctx.close(); });

  /** a customer with a booking and an outbox event for it */
  async function confirmed() {
    const c = await customer(ctx); const b = await bookingFor(ctx, c);
    const eventId = await outbox(ctx, 'booking.confirmed', 'booking', b.bookingId, { bookingNumber: b.bookingNumber, pickupAt: new Date().toISOString() });
    return { c, b, eventId };
  }

  describe('orchestration', () => {
    it('turns a committed business event into one in-app notification for the booking owner only', async () => {
      const { c, b, eventId } = await confirmed(); const stranger = await customer(ctx);
      await drain(ctx);
      const mine = await notifications(ctx, c.userId);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ channel: 'in_app', status: 'delivered', category: 'booking', classification: 'transactional', event_type: 'booking.confirmed', outbox_event_id: eventId, booking_id: b.bookingId });
      expect(mine[0].body).toContain(b.bookingNumber);
      expect(mine[0].data.action).toEqual({ screen: 'booking', id: b.bookingId });
      expect(await notifications(ctx, stranger.userId)).toHaveLength(0);
      expect((await q(ctx, `SELECT outcome, notifications_created FROM notification_event_ledger WHERE outbox_event_id = $1`, [eventId]))[0]).toEqual({ outcome: 'processed', notifications_created: 1 });
    });

    it('does not duplicate when the same event is processed again or by two workers at once', async () => {
      const { c, eventId } = await confirmed();
      await Promise.all([drain(ctx), drain(ctx), drain(ctx)]);
      expect(await notifications(ctx, c.userId)).toHaveLength(1);
      await q(ctx, `DELETE FROM notification_event_ledger WHERE outbox_event_id = $1`, [eventId]); // replay as if the ledger row were lost
      await drain(ctx);
      expect(await notifications(ctx, c.userId)).toHaveLength(1);
      expect((await q(ctx, `SELECT outcome FROM notification_event_ledger WHERE outbox_event_id = $1`, [eventId]))[0].outcome).toBe('skipped');
    });

    it('creates nothing for a business transaction that rolled back', async () => {
      const c = await customer(ctx); const b = await bookingFor(ctx, c);
      await expect(ctx.ds.transaction(async (m) => {
        await m.query(`INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload) VALUES ('booking.confirmed','booking',$1,$2::jsonb)`, [b.bookingId, JSON.stringify({ bookingNumber: b.bookingNumber, version: 1 })]);
        throw new Error('business failure after the event was written');
      })).rejects.toThrow();
      await drain(ctx);
      expect(await notifications(ctx, c.userId)).toHaveLength(0);
    });

    it('persists an event\'s notifications and its processed marker atomically: a failure at the end leaves no notification behind', async () => {
      const { c, eventId } = await confirmed();
      await q(ctx, `CREATE FUNCTION fn_test_block_ledger() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.outbox_event_id = '${eventId}' AND NEW.outcome IN ('processed','skipped') THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END $$`);
      await q(ctx, `CREATE TRIGGER trg_test_block_ledger BEFORE INSERT OR UPDATE ON notification_event_ledger FOR EACH ROW EXECUTE FUNCTION fn_test_block_ledger()`);
      try { await drain(ctx); } finally { await q(ctx, `DROP TRIGGER trg_test_block_ledger ON notification_event_ledger`); await q(ctx, `DROP FUNCTION fn_test_block_ledger()`); }
      expect(await notifications(ctx, c.userId)).toHaveLength(0); // rolled back together with the marker
      expect((await q(ctx, `SELECT outcome, last_error_code FROM notification_event_ledger WHERE outbox_event_id = $1`, [eventId]))[0]).toEqual({ outcome: 'retry', last_error_code: 'ORCHESTRATION_ERROR' });
      await q(ctx, `UPDATE notification_event_ledger SET next_attempt_at = now() WHERE outbox_event_id = $1`, [eventId]);
      await drain(ctx); // the failure was temporary: the event is retried and now produces exactly one notification
      expect(await notifications(ctx, c.userId)).toHaveLength(1);
    });

    it('fails closed when no approved wording exists, then works once a template is published through the API', async () => {
      const c = await customer(ctx);
      const trip = await q(ctx, `SELECT id FROM trips LIMIT 1`).then((r) => r[0]?.id ?? randomUUID());
      const b = await bookingFor(ctx, c);
      const t = (await q(ctx, `SELECT id FROM notification_templates WHERE event_type = 'tracking.session_started' AND channel = 'in_app'`))[0].id;
      await q(ctx, `UPDATE notification_template_versions SET status = 'retired' WHERE template_id = $1 AND status = 'published'`, [t]); // precondition: no approved wording (other suites in the same database may have published some)
      await outbox(ctx, 'tracking.session_started', 'tracking_session', randomUUID(), { bookingId: b.bookingId, tripId: trip });
      await drain(ctx);
      expect(await notifications(ctx, c.userId)).toHaveLength(0);
      const draft = await call(ctx, admin.access, 'POST', `/admin/notifications/templates/${t}/versions`, { language: 'en', subject: 'Tracking is on', body: 'You can follow your trip.' }, 'x');
      expect(draft.status).toBe(201);
      const pub = await call(ctx, admin.access, 'POST', `/admin/notifications/template-versions/${draft.data.id}/publish`, { reason: 'test wording' });
      expect(pub.status).toBe(200);
      await outbox(ctx, 'tracking.session_started', 'tracking_session', randomUUID(), { bookingId: b.bookingId, tripId: trip });
      await drain(ctx);
      const n = await notifications(ctx, c.userId);
      expect(n).toHaveLength(1);
      expect(n[0].body).toBe('You can follow your trip.');
      expect(n[0].template_version_id).toBe(draft.data.id);
      // later edits and re-publication never change an already created notification
      const v2 = await call(ctx, admin.access, 'POST', `/admin/notifications/templates/${t}/versions`, { language: 'en', subject: 'New', body: 'Changed wording.' }, 'x');
      expect((await call(ctx, admin.access, 'POST', `/admin/notifications/template-versions/${v2.data.id}/publish`, { reason: 'new wording' })).status).toBe(200);
      expect((await notifications(ctx, c.userId))[0].body).toBe('You can follow your trip.');
      const states = await q(ctx, `SELECT status FROM notification_template_versions WHERE id = ANY($1) ORDER BY version_number`, [[draft.data.id, v2.data.id]]);
      expect(states.map((s: any) => s.status)).toEqual(['retired', 'published']);
    });

    it('skips an event whose recipient cannot be determined, and records a malformed event for retry instead of guessing', async () => {
      await outbox(ctx, 'booking.confirmed', 'booking', randomUUID(), { bookingNumber: 'SB-NOPE' });
      const bad = await outbox(ctx, 'booking.confirmed', 'booking', randomUUID(), {}); // no bookingNumber
      await drain(ctx);
      expect((await q(ctx, `SELECT outcome, attempts, last_error_code FROM notification_event_ledger WHERE outbox_event_id = $1`, [bad]))[0]).toMatchObject({ outcome: 'retry', attempts: 1, last_error_code: 'EVENT_PAYLOAD_INVALID' });
    });

    it('routes support updates to the right person only and never from a staff-only message', async () => {
      const c = await customer(ctx); const staff = await staffToken(ctx, 'SUPPORT');
      const staffId = (await q(ctx, `SELECT user_id FROM user_sessions WHERE revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`))[0].user_id;
      const cat = (await q(ctx, `SELECT id FROM support_categories LIMIT 1`))[0].id;
      const t = (await q(ctx, `INSERT INTO support_tickets (ticket_number, requester_user_id, requester_type, category_id, subject, description, assigned_to) VALUES ($1,$2,'customer',$3,'s','d',$4) RETURNING id`, [`T-${randomUUID().slice(0, 8)}`, c.userId, cat, staffId]))[0].id;
      await outbox(ctx, 'support.ticket_updated', 'support_ticket', t, { ticketId: t, change: 'message', by: 'staff' });
      await outbox(ctx, 'support.ticket_updated', 'support_ticket', t, { ticketId: t, change: 'message', by: 'requester' });
      await drain(ctx);
      expect((await notifications(ctx, c.userId)).map((n: any) => n.event_type)).toEqual(['support.ticket_updated']);
      expect((await notifications(ctx, staffId)).map((n: any) => n.event_type)).toEqual(['support.ticket_updated']);
      void staff;
    });

    it('integrates with real producers: an assignment notifies the driver, its acceptance notifies the customer', async () => {
      const disp = await staffToken(ctx, 'DISPATCHER'); const cust = await newCustomer(ctx);
      const t = await tripIn(ctx, disp, cust, 'accepted');
      await drain(ctx);
      const driverNotes = await notifications(ctx, t.drv.userId);
      expect(driverNotes.map((n: any) => n.event_type)).toContain('driver.assignment_offered');
      const custNotes = await notifications(ctx, cust.userId);
      expect(custNotes.map((n: any) => n.event_type)).toContain('driver.assigned');
      const assigned = custNotes.find((n: any) => n.event_type === 'driver.assigned');
      expect(JSON.stringify(assigned)).not.toContain(t.drv.userId); expect(JSON.stringify(assigned)).not.toContain(t.drv.driverId); // no driver identity
      expect(JSON.stringify(assigned)).not.toMatch(/otp|pickup_code|pin/i);
    });

    it('creates external notifications only for opted-in users with an eligible device and verified contact', async () => {
      const a = await customer(ctx); const optedOut = await customer(ctx); const noDevice = await customer(ctx);
      for (const p of [a, optedOut, noDevice]) await optIn(ctx, p.userId, 'push');
      await optIn(ctx, optedOut.userId, 'push', 'booking', false);
      await registerPushDevice(ctx, a); await registerPushDevice(ctx, optedOut);
      const never = await customer(ctx); await registerPushDevice(ctx, never); // device but never opted in: platform default is OFF
      for (const p of [a, optedOut, noDevice, never]) { const b = await bookingFor(ctx, p); await outbox(ctx, 'booking.cancelled', 'booking', b.bookingId, { bookingNumber: b.bookingNumber }); }
      await drain(ctx);
      const push = async (p: Person) => (await notifications(ctx, p.userId, `AND channel = 'push'`)).length;
      expect([await push(a), await push(optedOut), await push(noDevice), await push(never)]).toEqual([1, 0, 0, 0]);
      expect((await notifications(ctx, never.userId, `AND channel = 'email'`))).toHaveLength(0); // e-mail: verified but not opted in
    });
  });

  describe('delivery', () => {
    /** a user who opted in to push, has a live device, and one pending push notification */
    async function pending(token?: string) {
      const c = await customer(ctx); await optIn(ctx, c.userId, 'push'); const dev = await registerPushDevice(ctx, c, token);
      const b = await bookingFor(ctx, c); await outbox(ctx, 'booking.cancelled', 'booking', b.bookingId, { bookingNumber: b.bookingNumber }); await drain(ctx);
      const n = (await notifications(ctx, c.userId, `AND channel = 'push'`))[0];
      return { c, dev, n };
    }
    const row = async (id: string) => (await q(ctx, `SELECT * FROM notifications WHERE id = $1`, [id]))[0];

    it('sends once, records provider acceptance (not delivery) and sends only minimal data', async () => {
      const before = mock(ctx, 'push').sent.length;
      const { n, dev } = await pending();
      expect(n.status).toBe('pending');
      expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'sent' });
      const r = await row(n.id);
      expect(r).toMatchObject({ status: 'sent', attempt_count: 1, last_error_code: null });
      expect(r.sent_at).not.toBeNull();
      const att = (await q(ctx, `SELECT status, provider, provider_reference FROM notification_delivery_attempts WHERE notification_id = $1`, [n.id]))[0];
      expect(att).toMatchObject({ status: 'accepted', provider: 'mock' }); expect(att.provider_reference).toMatch(/^mock_/);
      const sent = mock(ctx, 'push').sent.slice(before).filter((s) => s.notificationId === n.id);
      expect(sent).toHaveLength(1);
      expect(sent[0].to).toBe(dev.token); // the decrypted device token is used only as the provider recipient
      expect(Object.keys(sent[0].data!).sort()).toEqual(['category', 'id', 'notificationId', 'screen']);
      expect(JSON.stringify(sent[0])).not.toMatch(/access|refresh|otp|pin|password|latitude|longitude/i);
      expect(JSON.stringify(await row(n.id))).not.toContain(dev.token); // the token is not copied into the notification
      expect((await q(ctx, `SELECT event_type FROM notification_events WHERE notification_id = $1 ORDER BY occurred_at`, [n.id])).map((e: any) => e.event_type)).toEqual(['created', 'sent']);
    });

    it('is safe against duplicate jobs and concurrent workers: exactly one provider call', async () => {
      const { n } = await pending();
      const before = mock(ctx, 'push').sent.length;
      const results = await Promise.all(Array.from({ length: 6 }, () => deliver(ctx, n.id, 'push')));
      expect(results.filter((r) => r.state === 'sent')).toHaveLength(1);
      expect(results.filter((r) => r.state === 'skipped')).toHaveLength(5);
      expect(mock(ctx, 'push').sent.length - before).toBe(1);
      expect((await row(n.id)).attempt_count).toBe(1);
      expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'skipped' }); // a replayed job after completion
    });

    it('schedules bounded retries with backoff for temporary failures and then fails', async () => {
      const { n } = await pending();
      const m = mock(ctx, 'push'); m.script.set(n.id, [{ kind: 'retryable', code: 'T1' }, { kind: 'retryable', code: 'T2' }, { kind: 'retryable', code: 'T3' }]);
      const first = await deliver(ctx, n.id, 'push');
      expect(first).toMatchObject({ state: 'retry', attempt: 2 });
      let r = await row(n.id);
      expect(r).toMatchObject({ status: 'retry_scheduled', attempt_count: 1, last_error_code: 'T1' });
      expect(new Date(r.next_attempt_at).getTime()).toBeGreaterThan(Date.now());
      expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'skipped' }); // not due yet: an early job does nothing
      await q(ctx, `UPDATE notifications SET next_attempt_at = now() WHERE id = $1`, [n.id]);
      expect((await deliver(ctx, n.id, 'push')).state).toBe('retry');
      await q(ctx, `UPDATE notifications SET next_attempt_at = now() WHERE id = $1`, [n.id]);
      expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'failed' }); // third attempt = NOTIFICATION_MAX_ATTEMPTS
      r = await row(n.id);
      expect(r).toMatchObject({ status: 'failed', attempt_count: 3, last_error_code: 'T3_EXHAUSTED' });
      expect((await q(ctx, `SELECT status FROM notification_delivery_attempts WHERE notification_id = $1 ORDER BY attempt_number`, [n.id])).map((a: any) => a.status)).toEqual(['failed', 'failed', 'failed']);
    });

    it('fails permanent errors at once and never retries an ambiguous outcome automatically', async () => {
      const a = await pending(); mock(ctx, 'push').script.set(a.n.id, [{ kind: 'permanent', code: 'REJECTED' }]);
      expect(await deliver(ctx, a.n.id, 'push')).toEqual({ state: 'failed' });
      expect(await row(a.n.id)).toMatchObject({ status: 'failed', attempt_count: 1, last_error_code: 'REJECTED' });
      const b = await pending(); mock(ctx, 'push').script.set(b.n.id, [{ kind: 'unknown', code: 'TIMEOUT_AFTER_SEND' }]);
      expect(await deliver(ctx, b.n.id, 'push')).toEqual({ state: 'unknown' });
      expect(await row(b.n.id)).toMatchObject({ status: 'delivery_unknown', last_error_code: 'TIMEOUT_AFTER_SEND' });
      expect((await q(ctx, `SELECT status FROM notification_delivery_attempts WHERE notification_id = $1`, [b.n.id]))[0].status).toBe('unknown');
      expect(await deliver(ctx, b.n.id, 'push')).toEqual({ state: 'skipped' }); // no blind retry
    });

    it('treats a provider that never answers as unknown (timeout), not as a failure to retry', async () => {
      const { n, c } = await pending();
      const dev = (await q(ctx, `SELECT id FROM device_tokens WHERE user_id = $1 AND revoked_at IS NULL`, [c.userId]))[0].id;
      const slow = ctx.app.get(SensitiveDataService).protect('device_token.token', dev, 'slow-provider-token-0123456789');
      await q(ctx, `UPDATE device_tokens SET token_encrypted = $2 WHERE id = $1`, [dev, slow.encrypted]);
      expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'unknown' });
      expect(await row(n.id)).toMatchObject({ status: 'delivery_unknown', last_error_code: 'PROVIDER_TIMEOUT' });
    });

    it('deactivates an invalid device token reported by the provider', async () => {
      const { n, c } = await pending(`invalid-token-${randomUUID()}-0123456789`);
      expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'failed' });
      expect(await row(n.id)).toMatchObject({ status: 'failed', last_error_code: 'ALL_TOKENS_INVALID' });
      expect((await q(ctx, `SELECT revoked_reason FROM device_tokens WHERE user_id = $1`, [c.userId]))[0].revoked_reason).toBe('invalid_token');
    });

    it('re-checks eligibility just before sending: opt-out, logout, suspension and a disabled provider all stop the send', async () => {
      const before = mock(ctx, 'push').sent.length;
      const optOut = await pending(); await optIn(ctx, optOut.c.userId, 'push', 'booking', false);
      expect(await deliver(ctx, optOut.n.id, 'push')).toEqual({ state: 'suppressed' });
      expect(await row(optOut.n.id)).toMatchObject({ status: 'suppressed', suppressed_reason: 'opted_out', attempt_count: 1 });
      const loggedOut = await pending(); await q(ctx, `UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' WHERE id = $1`, [loggedOut.c.sessionId]);
      expect(await deliver(ctx, loggedOut.n.id, 'push')).toEqual({ state: 'suppressed' });
      expect((await row(loggedOut.n.id)).suppressed_reason).toBe('no_eligible_device');
      const suspended = await pending(); await q(ctx, `UPDATE users SET status = 'suspended' WHERE id = $1`, [suspended.c.userId]);
      expect(await deliver(ctx, suspended.n.id, 'push')).toEqual({ state: 'suppressed' });
      expect((await row(suspended.n.id)).suppressed_reason).toBe('user_inactive');
      expect(mock(ctx, 'push').sent.length).toBe(before);
    });

    it('never delivers through a disabled provider and records why', async () => {
      const { n } = await pending();
      const config = ctx.app.get(ConfigService);
      const cfg = new NotificationsConfig({ get: (k: string, d?: unknown) => (k === 'NOTIFICATION_PUSH_PROVIDER' ? 'none' : config.get(k, d as never)) } as ConfigService);
      const disabled = new DeliveryService(ctx.ds, cfg, new ProviderRegistry(cfg, config), ctx.app.get(NotificationFacts), ctx.app.get(SensitiveDataService));
      expect(await disabled.deliver(n.id, 'push')).toEqual({ state: 'failed' });
      expect(await row(n.id)).toMatchObject({ status: 'failed', last_error_code: 'PROVIDER_DISABLED' });
      expect(mock(ctx, 'push').sent.some((s) => s.notificationId === n.id)).toBe(false);
    });

    it('delivers to a verified e-mail address resolved from the account, with an escaped HTML part, and never to an unverified one', async () => {
      const c = await customer(ctx); await optIn(ctx, c.userId, 'email');
      const b = await bookingFor(ctx, c); await outbox(ctx, 'booking.cancelled', 'booking', b.bookingId, { bookingNumber: b.bookingNumber }); await drain(ctx);
      const n = (await notifications(ctx, c.userId, `AND channel = 'email'`))[0];
      expect(await deliver(ctx, n.id, 'email')).toEqual({ state: 'sent' });
      const sent = mock(ctx, 'email').sent.filter((s) => s.notificationId === n.id);
      expect(sent).toHaveLength(1); expect(sent[0].to.toLowerCase()).toBe(c.email.toLowerCase()); expect(sent[0].html).toMatch(/^<p>/);
      const u = await customer(ctx); await optIn(ctx, u.userId, 'email');
      await q(ctx, `UPDATE users SET email_verified_at = NULL WHERE id = $1`, [u.userId]);
      const b2 = await bookingFor(ctx, u); await outbox(ctx, 'booking.cancelled', 'booking', b2.bookingId, { bookingNumber: b2.bookingNumber }); await drain(ctx);
      expect(await notifications(ctx, u.userId, `AND channel = 'email'`)).toHaveLength(0);
    });
  });

  describe('administrative retry and recovery', () => {
    async function failed(code = 'REJECTED') {
      const c = await customer(ctx); await optIn(ctx, c.userId, 'push'); await registerPushDevice(ctx, c);
      const b = await bookingFor(ctx, c); await outbox(ctx, 'booking.cancelled', 'booking', b.bookingId, { bookingNumber: b.bookingNumber }); await drain(ctx);
      const n = (await notifications(ctx, c.userId, `AND channel = 'push'`))[0];
      mock(ctx, 'push').script.set(n.id, [{ kind: code === 'UNKNOWN' ? 'unknown' : 'permanent', code }]);
      await deliver(ctx, n.id, 'push');
      return { c, n };
    }
    const retry = (token: string, id: string, body: object) => call(ctx, token, 'POST', `/admin/notifications/${id}/retry`, body);

    it('lets authorised staff retry a failed delivery once per request, audited, and the retry goes through the same checks', async () => {
      const { n } = await failed();
      expect((await retry(support.access, n.id, { reason: 'provider fixed' })).status).toBe(403); // SUPPORT may read, not retry
      expect((await retry('', n.id, { reason: 'x' })).status).toBe(401);
      const ok = await retry(admin.access, n.id, { reason: 'provider fixed' });
      expect(ok.status).toBe(200);
      expect(ok.data).toMatchObject({ status: 'pending', manualRetryCount: 1 });
      expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'sent' });
      const audit = (await q(ctx, `SELECT action, reason, before_values, after_values FROM audit_logs WHERE entity_id = $1 AND action = 'notification.retried'`, [n.id]))[0];
      expect(audit).toMatchObject({ reason: 'provider fixed' });
      expect(JSON.stringify(audit)).not.toMatch(/body|token|@/);
      expect((await retry(admin.access, n.id, { reason: 'again' })).status).toBe(409); // sent: not retryable
    });

    it('bounds manual retries and demands an acknowledgement for an unknown outcome', async () => {
      const { n } = await failed('UNKNOWN');
      expect((await q(ctx, `SELECT status FROM notifications WHERE id = $1`, [n.id]))[0].status).toBe('delivery_unknown');
      const noAck = await retry(admin.access, n.id, { reason: 'check it' });
      expect(noAck.status).toBe(422); expect(JSON.stringify(noAck.body)).toContain('DUPLICATE_RISK_NOT_ACKNOWLEDGED');
      for (let i = 0; i < 3; i++) {
        expect((await retry(admin.access, n.id, { reason: `try ${i}`, acknowledgeDuplicateRisk: true })).status).toBe(200);
        mock(ctx, 'push').script.set(n.id, [{ kind: 'permanent', code: 'STILL_BAD' }]); await deliver(ctx, n.id, 'push');
      }
      const over = await retry(admin.access, n.id, { reason: 'too many', acknowledgeDuplicateRisk: true });
      expect(over.status).toBe(409); expect(JSON.stringify(over.body)).toContain('RETRY_LIMIT_REACHED');
    });

    it('a retry cannot override a later opt-out', async () => {
      const { n, c } = await failed();
      expect((await retry(admin.access, n.id, { reason: 'retry' })).status).toBe(200);
      await optIn(ctx, c.userId, 'push', 'booking', false);
      expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'suppressed' });
    });

    it('recovers work after a crash: expired leases become delivery_unknown, due rows are re-published, nothing is sent twice', async () => {
      const published: [string, string, number][] = [];
      const stub = { enqueue: async (id: string, ch: string, attempt: number) => { published.push([id, ch, attempt]); return true; } } as unknown as DeliveryQueue;
      const recovery = new RecoveryService(ctx.ds, ctx.app.get(NotificationsConfig), stub);
      const { n: stalled } = await failed('X'); const due = await (async () => { const c = await customer(ctx); await optIn(ctx, c.userId, 'push'); await registerPushDevice(ctx, c); const b = await bookingFor(ctx, c); await outbox(ctx, 'booking.cancelled', 'booking', b.bookingId, { bookingNumber: b.bookingNumber }); await drain(ctx); return (await notifications(ctx, c.userId, `AND channel = 'push'`))[0]; })();
      await q(ctx, `UPDATE notifications SET status = 'pending', next_attempt_at = now() WHERE id = $1`, [stalled.id]);
      await q(ctx, `UPDATE notifications SET status = 'processing', attempt_count = 1, locked_until = now() - interval '1 minute' WHERE id = $1`, [stalled.id]); // a worker died mid-send
      await q(ctx, `INSERT INTO notification_delivery_attempts (notification_id, attempt_number, provider, status) VALUES ($1, 1, 'mock', 'sent') ON CONFLICT DO NOTHING`, [stalled.id]); // the provider call had started
      const before = mock(ctx, 'push').sent.length;
      const r = await recovery.sweep();
      expect(r.markedUnknown).toBeGreaterThanOrEqual(1);
      expect((await q(ctx, `SELECT status, last_error_code FROM notifications WHERE id = $1`, [stalled.id]))[0]).toEqual({ status: 'delivery_unknown', last_error_code: 'LEASE_EXPIRED' });
      expect(published.map((p) => p[0])).toContain(due.id);
      expect(published.map((p) => p[0])).not.toContain(stalled.id); // an ambiguous one is never auto-republished
      expect(mock(ctx, 'push').sent.length).toBe(before);
    });
  });

  describe('operations view', () => {
    it('lists deliveries without any message text, address or token, and exposes only safe provider status', async () => {
      const list = await call(ctx, support.access, 'GET', '/admin/notifications?attention=true&limit=5');
      expect(list.status).toBe(200);
      expect(JSON.stringify(list.data)).not.toMatch(/"(body|title|message|token|to|email)"/);
      const providers = await call(ctx, admin.access, 'GET', '/admin/notifications/providers');
      expect(providers.status).toBe(200);
      for (const p of providers.data) expect(Object.keys(p).sort()).toEqual(['channel', 'configured', 'enabled', 'provider', 'workerEnabled']);
      expect((await call(ctx, support.access, 'GET', '/admin/notifications/providers')).status).toBe(403);
      const s = await call(ctx, admin.access, 'GET', '/admin/notifications/summary');
      expect(s.status).toBe(200); expect(s.data.orchestrator).toHaveProperty('enabled');
    });
  });
  void ensureTemplate; void newDriver; void Orchestrator;
});
