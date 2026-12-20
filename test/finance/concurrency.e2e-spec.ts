import './env';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { completedTrip, driverWithEarnings, mock, payoutAt, q, staffToken } from './support';
import { EarningsService } from '../../src/modules/earnings/earnings.service';
import { PayoutsService } from '../../src/modules/payouts/payouts.service';
import { SettlementsService } from '../../src/modules/payouts/settlements.service';

/**
 * Phase 18 hardening: aggregate-balance and reservation concurrency, using independent pooled database connections that are started together.
 * "Available balance" is not a stored number: it is the set of earnings that are `available` and in no ACTIVE settlement. Reserving funds therefore means
 * moving specific earnings into exactly one settlement (generate) and then that settlement into exactly one live payout (create). The guards are:
 *   generate: advisory lock per beneficiary -> earnings FOR UPDATE SKIP LOCKED -> unique active settlement item per earning
 *   create:   settlement FOR UPDATE -> unique live payout per settlement -> unique included payout item per earning
 * FIN_NC=aggregate (used only by the negative control) removes the unique indexes so the application-level locking is what remains under test.
 */
describe('financial aggregate concurrency (Phase 18 hardening)', () => {
  let ctx: TestCtx; let who: Parameters<typeof driverWithEarnings>[1]; let st: SettlementsService; let po: PayoutsService; let er: EarningsService;
  const maker = () => who.maker.staff.userId; const checker = () => who.checker.staff.userId;
  const settle = (r: PromiseSettledResult<unknown>) => (r.status === 'fulfilled' ? 'ok' : String((r.reason as Error).message).split(':')[0]);

  beforeAll(async () => {
    ctx = await createAuthApp(); st = ctx.app.get(SettlementsService); po = ctx.app.get(PayoutsService); er = ctx.app.get(EarningsService);
    who = { dispatcher: await staffToken(ctx, 'DISPATCHER'), maker: await staffToken(ctx, 'FINANCE'), checker: await staffToken(ctx, 'FINANCE') };
    if (process.env.FIN_NC === 'payout') await q(ctx, `DROP INDEX IF EXISTS uq_payouts_one_live_per_settlement`);
    if (process.env.FIN_NC === 'aggregate') for (const i of ['uq_settlement_items_driver_earning_once', 'uq_payout_items_driver_earning_once']) await q(ctx, `DROP INDEX IF EXISTS ${i}`);
  }, 180_000);
  beforeEach(() => mock(ctx)!.reset());
  afterAll(async () => { await ctx.close(); });

  it('1. concurrent settlement generation over the same available balance: each earning is reserved once and the total never exceeds the balance', async () => {
    const f = await driverWithEarnings(ctx, who, 4);
    const avail = (await q(ctx, `SELECT sum(net_earning_minor)::text AS s FROM driver_earnings WHERE driver_id = $1 AND status = 'available'`, [f.drv.driverId]))[0].s;
    const r = await Promise.allSettled(Array.from({ length: 6 }, () => st.generate(maker(), f.owner, null)));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(r.filter((x) => x.status === 'rejected').map(settle).every((c) => c === 'NOTHING_TO_SETTLE')).toBe(true);
    const items = (await q(ctx, `SELECT count(*)::int AS n, count(DISTINCT driver_earning_id)::int AS d, sum(amount_minor)::text AS s FROM settlement_items WHERE driver_earning_id = ANY($1) AND status = 'active'`, [f.earningIds]))[0];
    expect([items.n, items.d, items.s]).toEqual([4, 4, avail]);
  }, 240_000);

  it('2/3/4. competing payout requests for one approved settlement (same or different destinations): exactly one live payout reserves it', async () => {
    const f = await driverWithEarnings(ctx, who, 2, { settle: true, accounts: 3 });
    const r = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => po.create(maker(), { settlementId: f.settlementId!, payoutAccountId: f.accounts[i % 3] }, { requestId: null })));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(r.filter((x) => x.status === 'rejected').map(settle).every((c) => c === 'PAYOUT_EXISTS')).toBe(true);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM payouts WHERE settlement_id = $1`, [f.settlementId]))[0].n).toBe(1);
    const reserved = (await q(ctx, `SELECT count(*)::int AS n, sum(amount_minor)::text AS s FROM payout_items WHERE driver_earning_id = ANY($1) AND status = 'included'`, [f.earningIds]))[0];
    const total = (await q(ctx, `SELECT total_minor::text AS t FROM settlements WHERE id = $1`, [f.settlementId]))[0].t;
    expect([reserved.n, reserved.s]).toEqual([2, total]); // reserved == settlement total, never more
  }, 240_000);

  it('11. AGGREGATE: several distinct settlements of one beneficiary, requested together with distinct destinations, can never reserve more than the eligible balance', async () => {
    // balance source: earnings with status 'available' in no ACTIVE settlement item. Two settlements over two DISJOINT pairs of earnings, then every payout request races.
    const f = await driverWithEarnings(ctx, who, 2, { accounts: 4 });
    const s1 = await st.generate(maker(), f.owner, null); await st.approve(checker(), s1.id, null);
    const more: string[] = [];
    for (let i = 0; i < 2; i++) {
      const t = await completedTrip(ctx, who.dispatcher, { drv: f.drv, startInHours: 200 + i * 12 });
      await er.recognize(maker(), t.tripId, null); more.push(t.tripId);
    }
    await er.releaseAvailable(maker(), 500);
    const s2 = await st.generate(maker(), f.owner, null); await st.approve(checker(), s2.id, null);
    expect(s2.id).not.toBe(s1.id);
    const nets = (await q(ctx, `SELECT id, net_earning_minor::text AS n FROM driver_earnings WHERE driver_id = $1 AND status = 'available'`, [f.drv.driverId])) as { id: string; n: string }[];
    expect(nets).toHaveLength(4);
    const eligible = nets.reduce((a, r) => a + BigInt(r.n), 0n);
    // 8 simultaneous requests: 4 per settlement, 4 different destinations (every payout gets its own idempotency key)
    const reqs = [s1.id, s2.id].flatMap((sid) => f.accounts.map((a: string) => () => po.create(maker(), { settlementId: sid, payoutAccountId: a }, { requestId: null })));
    const r = await Promise.allSettled(reqs.map((fn) => fn()));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(2); // exactly one live payout per settlement
    expect(r.filter((x) => x.status === 'rejected').map(settle).every((c) => c === 'PAYOUT_EXISTS')).toBe(true);
    const live = (await q(ctx, `SELECT settlement_id, amount_minor::text AS a, idempotency_key FROM payouts WHERE settlement_id = ANY($1) AND status NOT IN ('failed','cancelled','rejected')`, [[s1.id, s2.id]])) as any[];
    expect(live).toHaveLength(2); expect(new Set(live.map((x) => x.idempotency_key)).size).toBe(2);
    expect(live.reduce((a, x) => a + BigInt(x.a), 0n)).toBe(eligible); // reserved == eligible, never more
    const items = (await q(ctx, `SELECT driver_earning_id, count(*)::int AS n FROM payout_items WHERE driver_earning_id = ANY($1) AND status = 'included' GROUP BY driver_earning_id`, [nets.map((x) => x.id)])) as any[];
    expect(items).toHaveLength(4); expect(items.every((x) => x.n === 1)).toBe(true); // each earning reserved exactly once
    // nothing is left to reserve: a further generation finds no balance, and forged duplicates are refused by the database itself
    await expect(st.generate(maker(), f.owner, null)).rejects.toThrow(/NOTHING_TO_SETTLE/);
    const first = (await q(ctx, `SELECT driver_earning_id AS id FROM settlement_items WHERE settlement_id = $1 AND status = 'active' LIMIT 1`, [s1.id]))[0].id as string; // reserved by settlement 1's payout
    const target = (await q(ctx, `SELECT id FROM payouts WHERE settlement_id = $1 AND status NOT IN ('failed','cancelled','rejected')`, [s2.id]))[0].id as string;
    const dup = q(ctx, `INSERT INTO payout_items (payout_id, driver_earning_id, amount_minor) VALUES ($1, $2, 1)`, [target, first]); // a different payout trying to reserve the same earning
    await expect(dup).rejects.toThrow(/uq_payout_items_driver_earning_once|duplicate key|unique/i);
    await expect(q(ctx, `INSERT INTO payouts (payout_reference, payout_account_id, amount_minor, currency, status, requested_by, settlement_id, idempotency_key) SELECT 'FORGED-' || substr(md5(random()::text),1,8), $2, total_minor, currency, 'draft', $3, id, 'forged-' || md5(random()::text) FROM settlements WHERE id = $1`, [s1.id, f.accounts[1], maker()])).rejects.toThrow(/uq_payouts_one_live_per_settlement|duplicate key|unique/i);
  }, 360_000);

  it('5. payout reservation racing a financial adjustment (earning reversal): an earning inside a settlement cannot be reversed; neither side leaves a partial state', async () => {
    const f = await driverWithEarnings(ctx, who, 2, { settle: true });
    const [c, ...rev] = await Promise.allSettled([po.create(maker(), { settlementId: f.settlementId!, payoutAccountId: f.accounts[0] }, { requestId: null }), ...f.earningIds.map((id: string) => er.reverse(checker(), 'driver', id, 'test adjustment', null))]);
    expect(c.status).toBe('fulfilled'); expect(rev.every((x) => x.status === 'rejected' && /EARNING_IN_SETTLEMENT/.test((x as PromiseRejectedResult).reason.message))).toBe(true);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM driver_earnings WHERE id = ANY($1) AND status = 'available'`, [f.earningIds]))[0].n).toBe(2);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM financial_journals WHERE idempotency_key = ANY($1)`, [f.earningIds.map((i: string) => `earning-reversal:${i}`)]))[0].n).toBe(0);
  }, 240_000);

  it('5b. settlement generation racing an earning reversal: the earning ends either reversed or settled, never both', async () => {
    const f = await driverWithEarnings(ctx, who, 2);
    const r = await Promise.allSettled([st.generate(maker(), f.owner, null), er.reverse(checker(), 'driver', f.earningIds[0], 'test adjustment', null)]);
    const status = (await q(ctx, `SELECT status FROM driver_earnings WHERE id = $1`, [f.earningIds[0]]))[0].status;
    const inSettlement = (await q(ctx, `SELECT count(*)::int AS n FROM settlement_items WHERE driver_earning_id = $1 AND status = 'active'`, [f.earningIds[0]]))[0].n;
    expect(status === 'reversed' ? inSettlement === 0 : inSettlement === 1).toBe(true);
    expect(r[0].status).toBe('fulfilled');
  }, 240_000);

  it('6. payout reservation racing settlement cancellation: one wins, the other is refused, the reservation matches the settlement state', async () => {
    const f = await driverWithEarnings(ctx, who, 2, { settle: true });
    const [c, x] = await Promise.allSettled([po.create(maker(), { settlementId: f.settlementId!, payoutAccountId: f.accounts[0] }, { requestId: null }), st.cancel(checker(), f.settlementId!, 'test cancel', null)]);
    const s = (await q(ctx, `SELECT status FROM settlements WHERE id = $1`, [f.settlementId]))[0].status;
    const live = (await q(ctx, `SELECT count(*)::int AS n FROM payouts WHERE settlement_id = $1`, [f.settlementId]))[0].n;
    expect([c.status, x.status].filter((v) => v === 'fulfilled')).toHaveLength(1);
    if (s === 'cancelled') { expect(live).toBe(0); expect((await q(ctx, `SELECT count(*)::int AS n FROM settlement_items WHERE settlement_id = $1 AND status = 'active'`, [f.settlementId]))[0].n).toBe(0); }
    else { expect(s).toBe('approved'); expect(live).toBe(1); }
  }, 240_000);

  it('7/8. completion racing a definitive failure, and a duplicate completion: one terminal outcome, one journal, the reservation consumed or released exactly once', async () => {
    const p = await payoutAt(ctx, who, 'submitted');
    // claim without calling the provider, then race two writers of the SAME attempt
    await q(ctx, `UPDATE payouts SET status = 'processing', attempt_count = 1, locked_until = now() + interval '1 minute' WHERE id = $1`, [p.payoutId]);
    const rec = (o: unknown) => (po as any).record(p.payoutId, 1, 'mock', o);
    const r = await Promise.all([rec({ outcome: 'succeeded', providerReference: 'ref-a' }), rec({ outcome: 'failed', code: 'X' }), rec({ outcome: 'succeeded', providerReference: 'ref-a' })]);
    const final = (await q(ctx, `SELECT status FROM payouts WHERE id = $1`, [p.payoutId]))[0].status;
    expect(r.filter((x: any) => x.result === 'stale')).toHaveLength(2); expect(['completed', 'failed']).toContain(final);
    const journals = (await q(ctx, `SELECT count(*)::int AS n FROM financial_journals WHERE idempotency_key = $1`, [`payout-completion:${p.payoutId}`]))[0].n;
    const items = (await q(ctx, `SELECT status, count(*)::int AS n FROM payout_items WHERE payout_id = $1 GROUP BY status`, [p.payoutId])).map((x: any) => `${x.status}:${x.n}`);
    const settled = (await q(ctx, `SELECT count(*)::int AS n FROM driver_earnings WHERE id IN (SELECT driver_earning_id FROM payout_items WHERE payout_id = $1) AND status = 'settled'`, [p.payoutId]))[0].n;
    if (final === 'completed') { expect(journals).toBe(1); expect(settled).toBe(1); expect(items).toEqual(['included:1']); }
    else { expect(journals).toBe(0); expect(settled).toBe(0); expect(items).toEqual(['released:1']); }
    expect((await q(ctx, `SELECT count(*)::int AS n FROM payout_transactions WHERE payout_id = $1`, [p.payoutId]))[0].n).toBe(1);
  }, 240_000);

  it('9/10. a definitive failure releases the reservation exactly once (and a new payout is possible); an unknown outcome keeps it reserved', async () => {
    const a = await payoutAt(ctx, who, 'submitted'); mock(ctx)!.script(a.key, 'fail');
    expect((await po.processOne(a.payoutId)).result).toBe('failed');
    expect((await (po as any).record(a.payoutId, 1, 'mock', { outcome: 'failed', code: 'AGAIN' })).result).toBe('stale'); // a second failure report changes nothing
    expect((await q(ctx, `SELECT count(*)::int AS n FROM payout_items WHERE payout_id = $1 AND status = 'released'`, [a.payoutId]))[0].n).toBe(1);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM payout_transactions WHERE payout_id = $1`, [a.payoutId]))[0].n).toBe(1);
    const again = await po.create(maker(), { settlementId: a.settlementId, payoutAccountId: a.accountId }, { requestId: null }); // funds are free again
    expect(again.status).toBe('draft');

    const b = await payoutAt(ctx, who, 'submitted'); mock(ctx)!.script(b.key, 'timeout_after_accept');
    expect((await po.processOne(b.payoutId)).result).toBe('unknown');
    expect((await q(ctx, `SELECT count(*)::int AS n FROM payout_items WHERE payout_id = $1 AND status = 'included'`, [b.payoutId]))[0].n).toBe(1);
    await expect(po.create(maker(), { settlementId: b.settlementId, payoutAccountId: b.accountId }, { requestId: null })).rejects.toThrow(/PAYOUT_EXISTS/);
  }, 240_000);
});
