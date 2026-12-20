import './env';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { mock, payoutAt, q, staffToken } from './support';
import { PayoutsService } from '../../src/modules/payouts/payouts.service';

/** Phase 18.14: the ways a payout can go wrong. The provider is the in-memory mock; nothing is sent. */
describe('payout reliability (Phase 18)', () => {
  let ctx: TestCtx; let who: Parameters<typeof payoutAt>[1]; let svc: PayoutsService;
  const status = async (id: string) => (await q(ctx, `SELECT status, attempt_count FROM payouts WHERE id = $1`, [id]))[0];

  beforeAll(async () => {
    ctx = await createAuthApp(); svc = ctx.app.get(PayoutsService);
    who = { dispatcher: await staffToken(ctx, 'DISPATCHER'), maker: await staffToken(ctx, 'FINANCE'), checker: await staffToken(ctx, 'FINANCE') };
  }, 120_000);
  beforeEach(() => mock(ctx)!.reset());
  afterAll(async () => { await ctx.close(); });

  it('concurrent workers: exactly one claims, exactly one provider call', async () => {
    const p = await payoutAt(ctx, who, 'submitted');
    const r = await Promise.all([svc.processOne(p.payoutId), svc.processOne(p.payoutId), svc.processOne(p.payoutId), svc.processOne(p.payoutId)]);
    expect(r.filter((x) => x.result === 'completed')).toHaveLength(1);
    expect(r.filter((x) => x.result === 'stale')).toHaveLength(3);
    expect(mock(ctx)!.calls.filter((c) => c.idempotencyKey === p.key)).toHaveLength(1);
    expect((await status(p.payoutId)).status).toBe('completed');
  }, 180_000);

  it('timeout after the provider accepted: unknown, never retried automatically, reconciled with the SAME key', async () => {
    const p = await payoutAt(ctx, who, 'submitted');
    mock(ctx)!.script(p.key, 'timeout_after_accept');
    expect((await svc.processOne(p.payoutId)).result).toBe('unknown');
    expect((await status(p.payoutId)).status).toBe('processing_unknown');
    expect(await q(ctx, `SELECT 1 FROM financial_exceptions WHERE exception_type = 'unknown_provider_outcome' AND source_id = $1`, [p.payoutId])).toHaveLength(1);
    expect((await svc.processOne(p.payoutId)).result).toBe('stale'); // not submitted: a worker cannot pick it up again
    expect(mock(ctx)!.calls).toHaveLength(1);
    expect((await svc.reconcileOne(p.payoutId, who.checker.staff.userId)).result).toBe('completed'); // the provider has it
    expect(mock(ctx)!.calls).toHaveLength(1); // reconciliation asked, it did not send again
    expect((await status(p.payoutId)).status).toBe('completed');
  }, 180_000);

  it('a timeout before the provider received it is also unknown (we cannot tell), and a staff resolution is separated from the requester', async () => {
    const p = await payoutAt(ctx, who, 'submitted');
    mock(ctx)!.script(p.key, 'timeout_before_accept');
    expect((await svc.processOne(p.payoutId)).result).toBe('unknown');
    expect((await svc.reconcileOne(p.payoutId, null)).result).toBe('not_found');
    await expect(svc.resolveManually(who.maker.staff.userId, p.payoutId, { outcome: 'failed', note: 'checked provider portal: no such payout' }, null)).rejects.toThrow(/MAKER_CHECKER|requested/i);
    await svc.resolveManually(who.checker.staff.userId, p.payoutId, { outcome: 'failed', note: 'checked provider portal: no such payout' }, null);
    const s = await status(p.payoutId); expect(s.status).toBe('failed');
    expect((await q(ctx, `SELECT status FROM settlements WHERE id = $1`, [p.settlementId]))[0].status).toBe('approved'); // funds released only on a definitive failure
    expect((await q(ctx, `SELECT count(*)::int AS n FROM payout_items WHERE payout_id = $1 AND status = 'included'`, [p.payoutId]))[0].n).toBe(0);
  }, 180_000);

  it('a retryable error goes back to submitted within the attempt cap; a definitive failure releases the reservation', async () => {
    const p = await payoutAt(ctx, who, 'submitted');
    mock(ctx)!.script(p.key, 'retryable');
    expect((await svc.processOne(p.payoutId)).result).toBe('retry');
    expect((await status(p.payoutId)).status).toBe('submitted');
    mock(ctx)!.script(p.key, 'fail');
    expect((await svc.processOne(p.payoutId)).result).toBe('failed');
    expect((await status(p.payoutId)).status).toBe('failed');
    expect((await svc.processOne(p.payoutId)).result).toBe('stale'); // terminal
  }, 180_000);

  it('stale worker fencing: a result written for an old attempt, or after takeover, changes nothing', async () => {
    const p = await payoutAt(ctx, who, 'submitted');
    mock(ctx)!.script(p.key, 'accept');
    expect((await svc.processOne(p.payoutId)).result).toBe('accepted');
    const before = await status(p.payoutId);
    // an old worker (attempt 1) finishes late after the payout moved on: its write must be refused
    await q(ctx, `UPDATE payouts SET status = 'processing', locked_until = now() - interval '1 minute', attempt_count = attempt_count + 1 WHERE id = $1`, [p.payoutId]);
    const late = await (svc as any).record(p.payoutId, before.attempt_count, 'mock', { outcome: 'succeeded', providerReference: 'old' });
    expect(late.result).toBe('stale');
    expect((await status(p.payoutId)).status).toBe('processing');
    expect(await svc.sweepStale()).toBeGreaterThanOrEqual(1); // lease expired -> unknown (never silently retried)
    expect((await status(p.payoutId)).status).toBe('processing_unknown');
  }, 180_000);

  it('provider callbacks: replay is a no-op, a late "processing" cannot regress a terminal state, unknown keys are ignored', async () => {
    const p = await payoutAt(ctx, who, 'submitted');
    mock(ctx)!.script(p.key, 'accept');
    await svc.processOne(p.payoutId);
    const ev = { provider: 'mock', idempotencyKey: p.key, payload: { x: 1 } };
    expect((await svc.handleProviderEvent({ ...ev, eventId: 'e1', status: 'succeeded', providerReference: 'ref1' })).outcome).toBe('applied');
    expect((await svc.handleProviderEvent({ ...ev, eventId: 'e1', status: 'succeeded', providerReference: 'ref1' })).outcome).toBe('duplicate');
    expect((await svc.handleProviderEvent({ ...ev, eventId: 'e0', status: 'processing' })).outcome).toBe('ignored_terminal'); // out of order
    expect((await svc.handleProviderEvent({ ...ev, eventId: 'e2', status: 'failed' })).outcome).toBe('ignored_terminal');
    expect((await svc.handleProviderEvent({ provider: 'mock', idempotencyKey: 'nope', eventId: 'e3', status: 'succeeded', payload: {} })).outcome).toBe('ignored_unknown');
    expect((await status(p.payoutId)).status).toBe('completed');
    expect((await q(ctx, `SELECT count(*)::int AS n FROM financial_ledger_entries WHERE journal_id = (SELECT journal_id FROM payouts WHERE id = $1)`, [p.payoutId]))[0].n).toBe(2); // posted once
  }, 180_000);

  it('eligibility is re-checked right before the provider call: a destination disabled after submit is never paid', async () => {
    const p = await payoutAt(ctx, who, 'submitted');
    await q(ctx, `UPDATE payout_accounts SET status = 'disabled' WHERE id = $1`, [p.accountId]);
    const r = await svc.processOne(p.payoutId);
    expect(['skipped', 'stale']).toContain(r.result);
    expect(mock(ctx)!.calls).toHaveLength(0);
  }, 180_000);

  it('the same earning cannot be reserved twice: a second payout or settlement for it is refused', async () => {
    const p = await payoutAt(ctx, who, 'requested');
    await expect(svc.create(who.maker.staff.userId, { settlementId: p.settlementId, payoutAccountId: p.accountId }, { requestId: null })).rejects.toThrow();
    expect((await q(ctx, `SELECT count(*)::int AS n FROM payouts WHERE settlement_id = $1`, [p.settlementId]))[0].n).toBe(1);
  }, 180_000);
});
