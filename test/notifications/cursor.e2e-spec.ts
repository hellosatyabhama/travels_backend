import './env';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { Orchestrator } from '../../src/modules/notifications/orchestrator.service';
import { bookingFor, customer, ensureAllTemplates, notifications, openBoundary, outbox, q } from './support';

/** Phase 17: activation boundary and the moving scan cursor, with deterministic timestamps (nothing waits for the real lag). */
describe('orchestrator activation boundary and scan cursor (Phase 17)', () => {
  let ctx: TestCtx; let o: Orchestrator;
  beforeAll(async () => { ctx = await createAuthApp(); o = ctx.app.get(Orchestrator); await ensureAllTemplates(ctx, ['tracking.session_started']); });
  afterAll(async () => { await q(ctx, `DELETE FROM notification_orchestrator_state`); await openBoundary(ctx); delete process.env.NOTIFICATION_EVENTS_SINCE; await ctx.close(); });

  const setState = async (activatedAgo: string, scanAgo = activatedAgo) => {
    await q(ctx, `DELETE FROM notification_orchestrator_state`);
    await q(ctx, `INSERT INTO notification_orchestrator_state (id, activated_at, scan_from) VALUES (1, now() - $1::interval, now() - $2::interval)`, [activatedAgo, scanAgo]);
  };
  const state = async () => (await q(ctx, `SELECT activated_at, scan_from FROM notification_orchestrator_state`))[0];
  /** an outbox event for a fresh customer's booking, with a chosen creation time */
  async function ev(ago: string, type = 'booking.confirmed') {
    const c = await customer(ctx); const b = await bookingFor(ctx, c);
    const id = await outbox(ctx, type, 'booking', b.bookingId, { bookingNumber: b.bookingNumber });
    await q(ctx, `UPDATE outbox_events SET created_at = now() - $2::interval WHERE id = $1`, [id, ago]);
    return { c, id };
  }
  const count = async (c: { userId: string }) => (await notifications(ctx, c.userId)).length;
  const ledger = async (id: string) => (await q(ctx, `SELECT outcome, attempts FROM notification_event_ledger WHERE outbox_event_id = $1`, [id]))[0];

  describe('activation boundary', () => {
    it('ignores events from before and during the disabled period, preserves them, and the boundary is durable, single and never moves back', async () => {
      await q(ctx, `DELETE FROM notification_orchestrator_state`);
      const before = await ev('3 days'); const whileDisabled = await ev('1 hour');
      await Promise.all([o.runBatch(5), o.runBatch(5), o.runBatch(5), o.runBatch(5)]); // concurrent FIRST activation
      expect(await q(ctx, `SELECT 1 FROM notification_orchestrator_state`)).toHaveLength(1);
      const s1 = await state();
      expect([await count(before.c), await count(whileDisabled.c)]).toEqual([0, 0]);
      for (const e of [before, whileDisabled]) { expect(await ledger(e.id)).toBeUndefined(); expect(await q(ctx, `SELECT 1 FROM outbox_events WHERE id = $1`, [e.id])).toHaveLength(1); } // preserved, not marked
      const after = await ev('0 seconds');
      await o.runBatch(5);
      expect(await count(after.c)).toBe(1);
      // a restart (new run) and a repeated activation change nothing
      await o.runBatch(5); await o.runBatch(5);
      expect(new Date((await state()).activated_at).getTime()).toBe(new Date(s1.activated_at).getTime());
      expect(await count(after.c)).toBe(1); expect([await count(before.c), await count(whileDisabled.c)]).toEqual([0, 0]);
      // NOTIFICATION_EVENTS_SINCE cannot move the boundary backwards
      process.env.NOTIFICATION_EVENTS_SINCE = new Date(Date.now() - 5 * 86_400_000).toISOString();
      await o.runBatch(5);
      expect(new Date((await state()).activated_at).getTime()).toBe(new Date(s1.activated_at).getTime());
      delete process.env.NOTIFICATION_EVENTS_SINCE;
      expect(await count(before.c)).toBe(0);
    }, 120_000);

    it('events created after activation while the orchestrator is stopped are processed when it resumes (only the FIRST activation draws a boundary; documented)', async () => {
      await setState('10 minutes');
      const gap = await ev('5 minutes'); // created after activation, orchestrator "stopped"
      await o.runBatch(5);
      expect(await count(gap.c)).toBe(1);
    });

    it('a duplicate of an already processed event creates nothing', async () => {
      await setState('10 minutes');
      const e = await ev('1 minute'); await o.runBatch(5); await o.runBatch(5);
      expect(await count(e.c)).toBe(1);
      await q(ctx, `DELETE FROM notification_event_ledger WHERE outbox_event_id = $1`, [e.id]); await o.runBatch(5);
      expect(await count(e.c)).toBe(1); // the unique dedupe key holds even if the ledger row is lost
    });
  });

  describe('moving scan cursor', () => {
    it('advances only over accounted events and never past an unledgered event another worker is holding (crash safety)', async () => {
      await setState('3 hours');
      const held = await ev('2 hours'); // older than the lag (default 1 h): the cursor would pass it if it ignored locked rows
      const qr = ctx.ds.createQueryRunner(); await qr.connect(); await qr.startTransaction();
      try {
        await qr.query(`SELECT id FROM outbox_events WHERE id = $1 FOR UPDATE`, [held.id]); // another orchestrator is mid-transaction on it
        await o.runBatch(1);
        const s = await state();
        const heldAt = new Date((await q(ctx, `SELECT created_at FROM outbox_events WHERE id = $1`, [held.id]))[0].created_at).getTime();
        expect(new Date(s.scan_from).getTime()).toBeLessThanOrEqual(heldAt); // the cursor stayed behind the held event
        expect(await count(held.c)).toBe(0);
      } finally { await qr.rollbackTransaction(); await qr.release(); } // the other worker "crashes"
      await o.runBatch(5);
      expect(await count(held.c)).toBe(1); // not lost
      await o.runBatch(1);
      expect(new Date((await state()).scan_from).getTime()).toBeGreaterThan(Date.now() - 3_700_000); // idle again: the cursor catches up to now - lag
    }, 120_000);

    it('an event that becomes visible late but is younger than the lag is still picked up; one older than the cursor is the documented limit', async () => {
      await setState('3 hours', '1 hour');
      const late = await ev('50 minutes'); // e.g. inserted by a transaction open for 50 minutes
      await o.runBatch(5); expect(await count(late.c)).toBe(1);
      const tooLate = await ev('2 hours'); // older than scan_from: invisible to the cursor
      await o.runBatch(5); expect(await count(tooLate.c)).toBe(0);
      // recovery: moving scan_from back (never before activated_at) makes the next pass see it; the ledger keeps everything else idempotent
      await q(ctx, `UPDATE notification_orchestrator_state SET scan_from = activated_at`);
      await o.runBatch(50); expect(await count(tooLate.c)).toBe(1); expect(await count(late.c)).toBe(1);
      await expect(q(ctx, `UPDATE notification_orchestrator_state SET scan_from = activated_at - interval '1 second'`)).rejects.toThrow(); // constraint: never before activation
    }, 120_000);

    it('events with the same timestamp are all processed; concurrent orchestrators create exactly one notification each; a bad event does not block later ones', async () => {
      await setState('10 minutes');
      const a = await ev('2 minutes'); const b = await ev('2 minutes');
      await q(ctx, `UPDATE outbox_events SET created_at = (SELECT created_at FROM outbox_events WHERE id = $1) WHERE id = $2`, [a.id, b.id]);
      const bad = await outbox(ctx, 'booking.confirmed', 'booking', a.id, {}); await q(ctx, `UPDATE outbox_events SET created_at = now() - interval '3 minutes' WHERE id = $1`, [bad]);
      await Promise.all([o.runBatch(10), o.runBatch(10), o.runBatch(10)]);
      expect([await count(a.c), await count(b.c)]).toEqual([1, 1]);
      expect(await ledger(bad)).toMatchObject({ outcome: 'retry', attempts: 1 }); // recorded, backed off, did not block a or b
    }, 120_000);

    it('a ledger retry that is due is processed even after the cursor has moved past its event', async () => {
      await setState('3 hours', '30 minutes');
      const e = await ev('2 hours'); // behind the cursor
      await q(ctx, `INSERT INTO notification_event_ledger (outbox_event_id, event_type, outcome, attempts, next_attempt_at, last_error_code) VALUES ($1, 'booking.confirmed', 'retry', 1, now() - interval '1 second', 'ORCHESTRATION_ERROR')`, [e.id]);
      await o.runBatch(5);
      expect(await count(e.c)).toBe(1);
      expect(await ledger(e.id)).toMatchObject({ outcome: 'processed' });
    });
  });
});
