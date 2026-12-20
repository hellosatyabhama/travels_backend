import './env';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { completedTrip, driverWithEarnings, mock, payoutAt, q, staffToken } from './support';
import { EarningsService } from '../../src/modules/earnings/earnings.service';
import { PayoutsService } from '../../src/modules/payouts/payouts.service';
import { ReconciliationService } from '../../src/modules/reconciliation/reconciliation.service';
import { registeredEventTypes } from '../../src/modules/notifications/core/registry';
import { SettlementsService } from '../../src/modules/payouts/settlements.service';

/** Phase 18 hardening: provider acceptance followed by a database failure, ambiguity, refunds after earnings, reconciliation recurrence. Mock provider only. */
const completedTripFor = (c: TestCtx, w: { dispatcher: { access: string } }) => completedTrip(c, w.dispatcher);

describe('recovery from ambiguous payouts and refunds after earnings (Phase 18 hardening)', () => {
  let ctx: TestCtx; let who: Parameters<typeof driverWithEarnings>[1]; let po: PayoutsService; let er: EarningsService; let rc: ReconciliationService;
  const row = async (id: string) => (await q(ctx, `SELECT status, attempt_count, provider_reference, journal_id FROM payouts WHERE id = $1`, [id]))[0];
  const journals = async (id: string) => (await q(ctx, `SELECT count(*)::int AS n FROM financial_journals WHERE idempotency_key = $1`, [`payout-completion:${id}`]))[0].n as number;

  beforeAll(async () => {
    ctx = await createAuthApp(); po = ctx.app.get(PayoutsService); er = ctx.app.get(EarningsService); rc = ctx.app.get(ReconciliationService);
    who = { dispatcher: await staffToken(ctx, 'DISPATCHER'), maker: await staffToken(ctx, 'FINANCE'), checker: await staffToken(ctx, 'FINANCE') };
  }, 180_000);
  beforeEach(() => mock(ctx)!.reset());
  afterAll(async () => { await ctx.close(); });

  it('provider accepted, then the database write of the outcome failed: recovered through the provider with the SAME key, completed exactly once', async () => {
    const p = await payoutAt(ctx, who, 'submitted');
    const ds = ctx.ds; const orig = ds.transaction.bind(ds); let n = 0;
    const spy = jest.spyOn(ds, 'transaction').mockImplementation(((...a: unknown[]) => { n++; return n === 2 ? Promise.reject(new Error('injected database failure')) : (orig as any)(...a); }) as any);
    let first: { result: string; reason?: string };
    try { first = await po.processOne(p.payoutId); } finally { spy.mockRestore(); }
    expect(first.result).toBe('unknown'); expect(first.reason).toBe('RECORD_FAILED');
    // the provider holds the operation independently of our failed transaction
    expect(mock(ctx)!.calls).toHaveLength(1); expect(mock(ctx)!.calls[0].idempotencyKey).toBe(p.key);
    // our side: still processing, funds still reserved, nothing posted, nothing consumed
    expect((await row(p.payoutId)).status).toBe('processing');
    expect((await q(ctx, `SELECT count(*)::int AS n FROM payout_items WHERE payout_id = $1 AND status = 'included'`, [p.payoutId]))[0].n).toBe(1);
    expect(await journals(p.payoutId)).toBe(0);
    expect((await po.processOne(p.payoutId)).result).toBe('stale'); // no worker may send it again while processing
    // the worker "restarts": the lease expires and the sweep marks the ambiguity explicitly
    await q(ctx, `UPDATE payouts SET locked_until = now() - interval '1 second' WHERE id = $1`, [p.payoutId]);
    expect(await po.sweepStale()).toBeGreaterThanOrEqual(1);
    expect((await row(p.payoutId)).status).toBe('processing_unknown');
    expect((await po.processOne(p.payoutId)).result).toBe('stale'); // unknown payouts are never retried automatically
    // an old worker that now manages to write its (stale) result cannot move the unknown payout through the fence
    expect((await (po as any).record(p.payoutId, 1, 'mock', { outcome: 'failed', code: 'LATE' })).result).toBe('stale');
    expect((await row(p.payoutId)).status).toBe('processing_unknown');
    // reconciliation asks the provider with the original key and learns the authoritative result
    expect((await po.reconcileOne(p.payoutId, who.checker.staff.userId)).result).toBe('completed');
    const done = await row(p.payoutId);
    expect(done.status).toBe('completed'); expect(done.provider_reference).toBeTruthy();
    expect(mock(ctx)!.calls).toHaveLength(1); // asked, never re-sent
    expect(await journals(p.payoutId)).toBe(1);
    // duplicate reconciliation and a late stale completion are harmless
    expect((await po.reconcileOne(p.payoutId, who.checker.staff.userId)).result).toBe('skipped');
    expect((await (po as any).record(p.payoutId, 1, 'mock', { outcome: 'succeeded', providerReference: 'dup' })).result).toBe('stale');
    expect(await journals(p.payoutId)).toBe(1);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM payout_transactions WHERE payout_id = $1`, [p.payoutId]))[0].n).toBe(1);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM driver_earnings WHERE id IN (SELECT driver_earning_id FROM payout_items WHERE payout_id = $1) AND status = 'settled'`, [p.payoutId]))[0].n).toBe(1);
  }, 240_000);

  it('the provider cannot confirm the operation: the payout stays explicitly unknown, funds stay reserved, nothing is assumed', async () => {
    const p = await payoutAt(ctx, who, 'submitted'); mock(ctx)!.script(p.key, 'timeout_before_accept');
    expect((await po.processOne(p.payoutId)).result).toBe('unknown');
    for (let i = 0; i < 3; i++) expect((await po.reconcileOne(p.payoutId, null)).result).toBe('not_found');
    expect(['processing_unknown', 'reconciliation_required']).toContain((await row(p.payoutId)).status); // explicit, non-terminal, needs a human
    expect((await q(ctx, `SELECT count(*)::int AS n FROM payout_items WHERE payout_id = $1 AND status = 'included'`, [p.payoutId]))[0].n).toBe(1);
    expect(await journals(p.payoutId)).toBe(0); expect(mock(ctx)!.calls).toHaveLength(1);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM financial_exceptions WHERE exception_type = 'unknown_provider_outcome' AND source_id = $1`, [p.payoutId]))[0].n).toBe(1);
  }, 240_000);

  it('refunds around the earning lifecycle: nothing is erased, duplicated or clawed back; unresolved liabilities become exceptions that reconciliation keeps reporting', async () => {
    const f = await driverWithEarnings(ctx, who, 3, { settle: false });
    const [t0, t1, t2] = f.trips;
    const refund = async (bookingId: string) => {
      const tx = (await q(ctx, `SELECT pt.id FROM payment_transactions pt JOIN payment_orders o ON o.id = pt.payment_order_id WHERE o.booking_id = $1 LIMIT 1`, [bookingId]))[0].id;
      return (await q(ctx, `INSERT INTO refunds (booking_id, payment_transaction_id, amount_minor, currency, reason, status) VALUES ($1,$2,1000,'INR','test refund','requested') RETURNING id`, [bookingId, tx]))[0].id as string;
    };
    const earning = async (tripId: string) => (await q(ctx, `SELECT id, status, net_earning_minor::text AS net FROM driver_earnings WHERE trip_id = $1`, [tripId]))[0];
    const before = await Promise.all(f.trips.map((t) => earning(t.tripId)));

    // refund exists BEFORE an earning is recognised: the earning is created (history is not suppressed) but is never released while the refund is open
    const early = await completedTripFor(ctx, who);
    await refund(early.bookingId);
    await er.recognize(who.maker.staff.userId, early.tripId, null);
    expect((await er.releaseAvailable(null, 500)).released).toBe(0);
    expect((await earning(early.tripId)).status).toBe('pending');
    // refund AFTER recognition (available, in no settlement): reconciliation protects it with a hold and reports the liability once; a repeat run duplicates nothing
    await refund(t0.bookingId);
    await rc.run(who.checker.staff.userId, 'earnings', null);
    expect((await earning(t0.tripId)).status).toBe('on_hold');
    await rc.run(who.checker.staff.userId, 'earnings', null);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM financial_exceptions WHERE exception_type = 'post_settlement_refund' AND source_id = $1`, [before[0].id]))[0].n).toBe(1);

    // refund AFTER settlement approval and payout reservation: the earning and settlement are untouched, the exposure is reported
    const owner = f.owner; const settlements = ctx.app.get(SettlementsService);
    const st = await settlements.generate(who.maker.staff.userId, owner, null); await settlements.approve(who.checker.staff.userId, st.id, null);
    const payout = await po.create(who.maker.staff.userId, { settlementId: st.id, payoutAccountId: f.accounts[0] }, { requestId: null });
    await refund(t1.bookingId);
    await rc.run(who.checker.staff.userId, 'earnings', null);
    const e1 = await earning(t1.tripId); expect(e1.status).toBe('available'); expect(e1.net).toBe(before[1].net);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM payout_items WHERE payout_id = $1 AND status = 'included'`, [payout.id]))[0].n).toBeGreaterThanOrEqual(1);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM financial_exceptions WHERE exception_type = 'post_settlement_refund' AND source_id = $1`, [e1.id]))[0].n).toBe(1);
    expect((await q(ctx, `SELECT summary, details FROM financial_exceptions WHERE exception_type = 'post_settlement_refund' AND source_id = $1`, [e1.id]))[0]).toMatchObject({ summary: expect.stringMatching(/reserved in an active settlement or payout/), details: expect.objectContaining({ held: false }) }); // truthful: it could not be held

    // AFTER a successful payout: the earning is settled; a reversal is refused (no automatic recovery), a refund creates no negative payout and no credit note
    const staffId = who.maker.staff.userId; const checkerId = who.checker.staff.userId;
    await po.review(checkerId, payout.id, null); await po.approve(checkerId, payout.id, null); await po.submit(checkerId, payout.id, null);
    expect((await po.processOne(payout.id)).result).toBe('completed');
    await refund(t2.bookingId);
    const settled = await earning(t1.tripId); expect(settled.status).toBe('settled');
    await expect(er.reverse(staffId, 'driver', settled.id, 'refund after payout', null)).rejects.toThrow(/SETTLED_EARNING_RECOVERY_BLOCKED/);
    await rc.run(checkerId, 'earnings', null);
    expect((await earning(t1.tripId)).status).toBe('settled'); expect((await earning(t1.tripId)).net).toBe(before[1].net);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM financial_exceptions WHERE exception_type = 'post_settlement_refund' AND source_id = $1 AND status IN ('open','under_review')`, [settled.id]))[0].n).toBeGreaterThanOrEqual(1);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM payouts WHERE amount_minor <= 0`))[0].n).toBe(0);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM financial_journals WHERE classification IN ('earning_reversal','payout_reversal') AND source_id = $1`, [settled.id]))[0].n).toBe(0);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM credit_notes WHERE invoice_id IN (SELECT id FROM invoices WHERE booking_id = ANY($1))`, [f.trips.map((t) => t.bookingId)]))[0].n).toBe(0);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM refunds WHERE booking_id = ANY($1)`, [f.trips.map((t) => t.bookingId)]))[0].n).toBe(3); // exactly the refunds the test created
    // the customer refund obligations are untouched by any of this: still requested, none cancelled, reduced or marked recovered because a beneficiary was paid
    expect((await q(ctx, `SELECT count(*)::int AS n FROM refunds WHERE booking_id = ANY($1) AND (status <> 'requested' OR amount_minor <> 1000)`, [f.trips.map((t) => t.bookingId)]))[0].n).toBe(0);
  }, 300_000);

  it('resolving an exception without correcting its cause does not hide the discrepancy: the next run raises a new record', async () => {
    const f = await driverWithEarnings(ctx, who, 1);
    const e = (await q(ctx, `SELECT id FROM driver_earnings WHERE driver_id = $1`, [f.drv.driverId]))[0].id as string;
    const tx = (await q(ctx, `SELECT pt.id FROM payment_transactions pt JOIN payment_orders o ON o.id = pt.payment_order_id WHERE o.booking_id = $1 LIMIT 1`, [f.trips[0].bookingId]))[0].id;
    await q(ctx, `INSERT INTO refunds (booking_id, payment_transaction_id, amount_minor, currency, reason, status) VALUES ($1,$2,1000,'INR','test refund','requested')`, [f.trips[0].bookingId, tx]);
    await rc.run(who.checker.staff.userId, 'earnings', null);
    const first = (await q(ctx, `SELECT id FROM financial_exceptions WHERE source_id = $1 AND status = 'open'`, [e]))[0].id;
    await rc.resolve(who.checker.staff.userId, first, { outcome: 'resolved', note: 'looked at it, nothing changed', adjustmentRef: null }, null);
    await rc.run(who.checker.staff.userId, 'earnings', null);
    const open = await q(ctx, `SELECT id, dedupe_key FROM financial_exceptions WHERE source_id = $1 AND status = 'open'`, [e]);
    expect(open).toHaveLength(1); expect(open[0].id).not.toBe(first); expect(open[0].dedupe_key).toMatch(/#r1$/);
    await rc.run(who.checker.staff.userId, 'earnings', null);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM financial_exceptions WHERE source_id = $1`, [e]))[0].n).toBe(2); // the closed one stays as history, only one open
  }, 240_000);

  it('finance outbox events are transactional, carry only a status, are not duplicated, and are not consumed by the notification platform', async () => {
    const p = await payoutAt(ctx, who, 'submitted');
    expect((await po.processOne(p.payoutId)).result).toBe('completed');
    const ev = await q(ctx, `SELECT event_type, payload, count(*) OVER (PARTITION BY event_type, aggregate_id) AS dup FROM outbox_events WHERE aggregate_id = $1`, [p.payoutId]);
    expect(ev.map((e: any) => e.event_type)).toEqual(expect.arrayContaining(['payout.requested', 'payout.approved', 'payout.completed']));
    for (const e of ev) { expect(Object.keys(e.payload).filter((k) => !['status', 'version', 'occurredAt', 'aggregateId'].includes(k))).toEqual([]); expect(Number(e.dup)).toBe(1); }
    expect(JSON.stringify(ev)).not.toMatch(/account|ifsc|upi|holder/i);
    for (const t of ['invoice.issued', 'credit_note.issued', 'earning.recognized', 'settlement.approved', 'payout.requested', 'payout.approved', 'payout.completed', 'payout.failed', 'finance.exception_raised']) expect(registeredEventTypes()).not.toContain(t); // Phase 17 has no rule for any finance event
    expect((await q(ctx, `SELECT count(*)::int AS n FROM notifications WHERE source_event_id IN (SELECT id FROM outbox_events WHERE aggregate_id = $1)`, [p.payoutId]).catch(() => [{ n: 0 }]))[0].n).toBe(0);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM notification_event_ledger WHERE outbox_event_id IN (SELECT id FROM outbox_events WHERE aggregate_id = $1)`, [p.payoutId]))[0].n).toBe(0);
  }, 240_000);
});
