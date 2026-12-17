import './env';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { Orchestrator } from '../../src/modules/notifications/orchestrator.service';
import { RecoveryService } from '../../src/modules/notifications/delivery/recovery.service';
import { bookingFor, customer, drain, ensureAllTemplates, mock, notifications, openBoundary, optIn, outbox, q, registerPushDevice, deliver } from './support';

/** Phase 17 final hardening: activation boundary (no historical replay), stale-worker fencing, multi-device accounting, recovery before/after the provider call. */
describe('notification hardening (Phase 17)', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); await ensureAllTemplates(ctx, ['tracking.session_started']); });
  afterAll(async () => { await openBoundary(ctx); await ctx.close(); });

  describe('activation boundary', () => {
    it('never notifies for events that predate the first run, nor for events created while disabled; later events are processed; re-activation changes nothing', async () => {
      await q(ctx, `DELETE FROM notification_orchestrator_state`); // as on a database where the orchestrator has never run
      const old = await customer(ctx); const ob = await bookingFor(ctx, old);
      const oldEvent = await outbox(ctx, 'booking.confirmed', 'booking', ob.bookingId, { bookingNumber: ob.bookingNumber });
      await q(ctx, `UPDATE outbox_events SET created_at = now() - interval '3 days' WHERE id = $1`, [oldEvent]);
      const o = ctx.app.get(Orchestrator);
      await o.runBatch(50); // first run: records the boundary (it may also work off due ledger retries left by other suites; those predate nothing)
      const st = (await q(ctx, `SELECT activated_at, scan_from FROM notification_orchestrator_state`))[0];
      expect(await notifications(ctx, old.userId)).toHaveLength(0);
      expect(await q(ctx, `SELECT 1 FROM notification_event_ledger WHERE outbox_event_id = $1`, [oldEvent])).toHaveLength(0); // untouched, not even marked: nothing was discarded
      expect(await q(ctx, `SELECT 1 FROM outbox_events WHERE id = $1`, [oldEvent])).toHaveLength(1); // never deleted

      const fresh = await customer(ctx); const fb = await bookingFor(ctx, fresh);
      await outbox(ctx, 'booking.confirmed', 'booking', fb.bookingId, { bookingNumber: fb.bookingNumber });
      await o.runBatch(50);
      expect(await notifications(ctx, fresh.userId)).toHaveLength(1);
      expect(await notifications(ctx, old.userId)).toHaveLength(0);
      await o.runBatch(50); await o.runBatch(50); // repeated activation / restart
      const st2 = (await q(ctx, `SELECT activated_at FROM notification_orchestrator_state`))[0];
      expect(new Date(st2.activated_at).getTime()).toBe(new Date(st.activated_at).getTime());
      expect(await notifications(ctx, fresh.userId)).toHaveLength(1);
      await q(ctx, `DELETE FROM notification_orchestrator_state`); await openBoundary(ctx);
    });
  });

  describe('delivery fence and recovery', () => {
    async function pending(extraDevices: string[] = [`tok-default-${Math.random().toString(36).slice(2)}-${'z'.repeat(20)}`]) {
      const c = await customer(ctx); await optIn(ctx, c.userId, 'push');
      for (const t of extraDevices) await registerPushDevice(ctx, c, t);
      const b = await bookingFor(ctx, c); await outbox(ctx, 'booking.cancelled', 'booking', b.bookingId, { bookingNumber: b.bookingNumber }); await drain(ctx);
      return { c, n: (await notifications(ctx, c.userId, `AND channel = 'push'`))[0] };
    }
    const row = async (id: string) => (await q(ctx, `SELECT * FROM notifications WHERE id = $1`, [id]))[0];

    it('a worker whose lease was taken over cannot overwrite the newer decision', async () => {
      const { n } = await pending(['tok-fence-' + 'a'.repeat(30)]);
      const p = mock(ctx, 'push'); const orig = p.send.bind(p);
      p.send = async (req, sig) => { // while the provider call is in flight, recovery declares the outcome unknown (lease expiry)
        await q(ctx, `UPDATE notifications SET status = 'delivery_unknown', locked_until = NULL WHERE id = $1 AND status = 'processing'`, [n.id]);
        return orig(req, sig);
      };
      try { expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'skipped' }); } finally { p.send = orig; }
      expect((await row(n.id)).status).toBe('delivery_unknown'); // the stale worker did not turn it into `sent`
      expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'skipped' }); // and unknown outcomes are never auto-claimed again
    });

    it('a row already claimed by a live worker cannot be claimed or sent by a second one', async () => {
      const { n } = await pending();
      const p = mock(ctx, 'push'); const before = p.sent.length;
      await q(ctx, `UPDATE notifications SET status = 'processing', attempt_count = 1, locked_until = now() + interval '60 seconds' WHERE id = $1`, [n.id]);
      expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'skipped' });
      expect(p.sent.length).toBe(before);
    });

    it('one logical push, several devices: accepted if any device accepts; an invalid token is deactivated and the others are not resent', async () => {
      const { c, n } = await pending(['tok-multi-ok-' + 'c'.repeat(30), 'tok-multi-invalid-' + 'd'.repeat(30)]);
      const sent0 = mock(ctx, 'push').sent.length;
      expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'sent' });
      const r = await row(n.id);
      expect(r.status).toBe('sent');
      expect(mock(ctx, 'push').sent.length - sent0).toBeGreaterThanOrEqual(1);
      const ev = (await q(ctx, `SELECT metadata FROM notification_events WHERE notification_id = $1 AND event_type = 'sent'`, [n.id]))[0].metadata;
      expect(ev.devices.accepted).toBeGreaterThanOrEqual(1); expect(ev.devices.invalidToken).toBe(1);
      expect((await q(ctx, `SELECT count(*)::int n FROM device_tokens WHERE user_id = $1 AND revoked_reason = 'invalid_token'`, [c.userId]))[0].n).toBe(1);
      expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'skipped' }); // a sent notification is never delivered twice
    });

    it('recovery retries a lease that expired before the provider call but never one after it started', async () => {
      const recovery = ctx.app.get(RecoveryService);
      const a = (await pending()).n; const b = (await pending()).n;
      for (const [x, st] of [[a, 'queued'], [b, 'sent']] as const) {
        await q(ctx, `UPDATE notifications SET status = 'processing', attempt_count = 1, locked_until = now() - interval '5 seconds' WHERE id = $1`, [x.id]);
        await q(ctx, `INSERT INTO notification_delivery_attempts (notification_id, attempt_number, provider, status) VALUES ($1, 1, 'mock', $2)`, [x.id, st]);
      }
      const r = await recovery.sweep();
      expect(r.retriedBeforeSend).toBeGreaterThanOrEqual(1); expect(r.markedUnknown).toBeGreaterThanOrEqual(1);
      expect((await row(a.id)).status).not.toBe('delivery_unknown');
      expect((await row(b.id)).status).toBe('delivery_unknown');
    });
  });
});
