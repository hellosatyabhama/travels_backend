import './env';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { call, driverWithEarnings, flag, mock, payoutAt, q, staffToken } from './support';
import { PayoutsService } from '../../src/modules/payouts/payouts.service';
import { SettlementsService } from '../../src/modules/payouts/settlements.service';

const KEYS = ['FINANCE_MIN_PAYOUT_MINOR', 'FINANCE_MAX_PAYOUT_MINOR'] as const;

/** Phase 18 closure: payout limits are mandatory. Unset / partial / invalid limits block every operation that creates or moves a payout obligation; reads keep working. */
describe('mandatory payout limits (Phase 18 closure)', () => {
  let ctx: TestCtx; let who: Parameters<typeof driverWithEarnings>[1]; let st: SettlementsService; let po: PayoutsService; const saved: Record<string, string> = {};
  const maker = () => who.maker.staff.userId; const checker = () => who.checker.staff.userId;
  // Jest cannot cancel a test that exceeded its timeout: its async body keeps running and would change the limits under the NEXT test. Each test body takes a guard bound to its
  // own generation; a stale body is refused (it throws) instead of mutating shared configuration.
  let generation = 0;
  const guard = () => { const g = generation; return (min: string, max: string) => {
    if (g !== generation) throw new Error('STALE_TEST_BODY: this test already timed out or finished; it may not change the shared configuration');
    flag(ctx, KEYS[0], min); flag(ctx, KEYS[1], max);
  }; };
  let limits = guard();

  beforeAll(async () => {
    ctx = await createAuthApp(); st = ctx.app.get(SettlementsService); po = ctx.app.get(PayoutsService);
    who = { dispatcher: await staffToken(ctx, 'DISPATCHER'), maker: await staffToken(ctx, 'FINANCE'), checker: await staffToken(ctx, 'FINANCE') };
    for (const k of KEYS) saved[k] = process.env[k] as string;
  }, 180_000);
  beforeEach(() => { generation++; limits = guard(); mock(ctx)!.reset(); limits(saved[KEYS[0]], saved[KEYS[1]]); });
  afterAll(async () => { generation++; flag(ctx, KEYS[0], saved[KEYS[0]]); flag(ctx, KEYS[1], saved[KEYS[1]]); await ctx.close(); });

  const invalid: [string, string, string][] = [['both unset', '', ''], ['maximum unset', '100', ''], ['minimum unset', '', '100000'], ['negative minimum', '-5', '100000'], ['decimal maximum', '100', '1000.5'],
    ['zero maximum', '100', '0'], ['text', 'abc', '100000'], ['minimum above maximum', '5000', '4000'], ['out of range', '100', '99999999999999999999']];

  it.each(invalid)('%s: settlement generation and payout creation are blocked, nothing is written', async (_n, min, max) => {
    const limits = guard();
    const f = await driverWithEarnings(ctx, who, 1, { settle: true });
    const before = (await q(ctx, `SELECT count(*)::int AS n FROM settlements WHERE driver_id = $1`, [f.drv.driverId]))[0].n;
    limits(min, max);
    const expected = min && max ? /PAYOUT_LIMITS_INVALID/ : /PAYOUT_LIMITS_UNCONFIGURED/;
    await expect(po.create(maker(), { settlementId: f.settlementId!, payoutAccountId: f.accounts[0] }, { requestId: null })).rejects.toThrow(expected);
    await expect(st.generate(maker(), f.owner, null)).rejects.toThrow(expected);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM payouts WHERE settlement_id = $1`, [f.settlementId]))[0].n).toBe(0);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM settlements WHERE driver_id = $1`, [f.drv.driverId]))[0].n).toBe(before);
  }, 240_000);

  it('submission and processing are blocked while limits are unset: the payout stays submitted, the provider is never called, funds stay reserved', async () => {
    const limits = guard();
    const p = await payoutAt(ctx, who, 'approved');
    limits('', '');
    await expect(po.submit(checker(), p.payoutId, null)).rejects.toThrow(/PAYOUT_LIMITS_UNCONFIGURED/);
    limits(saved[KEYS[0]], saved[KEYS[1]]); await po.submit(checker(), p.payoutId, null);
    limits('100', ''); // partially configured
    await expect(po.processOne(p.payoutId)).rejects.toThrow(/PAYOUT_LIMITS_UNCONFIGURED/);
    expect(mock(ctx)!.calls).toHaveLength(0);
    expect((await q(ctx, `SELECT status FROM payouts WHERE id = $1`, [p.payoutId]))[0].status).toBe('submitted');
    expect((await q(ctx, `SELECT count(*)::int AS n FROM payout_items WHERE payout_id = $1 AND status = 'included'`, [p.payoutId]))[0].n).toBe(1);
    limits(saved[KEYS[0]], saved[KEYS[1]]);
    expect((await po.processOne(p.payoutId)).result).toBe('completed'); expect(mock(ctx)!.calls).toHaveLength(1);
  }, 240_000);

  it('read-only financial operations stay available while limits are unset', async () => {
    const limits = guard();
    const f = await driverWithEarnings(ctx, who, 1, { settle: true });
    limits('', '');
    expect((await call(ctx, f.drv.access, 'GET', '/driver/earnings/summary')).status).toBe(200);
    expect((await call(ctx, f.drv.access, 'GET', '/driver/earnings')).status).toBe(200);
    expect((await call(ctx, f.drv.access, 'GET', '/driver/finance/settlements')).status).toBe(200);
    expect((await call(ctx, who.maker.access, 'GET', '/admin/finance/payouts')).status).toBe(200);
    expect((await call(ctx, who.maker.access, 'GET', '/admin/finance/settlements')).status).toBe(200);
  }, 240_000);

  it('valid limits are enforced as inclusive bounds on the settlement total', async () => {
    const limits = guard();
    const f = await driverWithEarnings(ctx, who, 1, { settle: true });
    const total = BigInt((await q(ctx, `SELECT total_minor::text AS t FROM settlements WHERE id = $1`, [f.settlementId]))[0].t);
    limits((total + 1n).toString(), (total + 10n).toString());
    await expect(po.create(maker(), { settlementId: f.settlementId!, payoutAccountId: f.accounts[0] }, { requestId: null })).rejects.toThrow(/BELOW_MINIMUM_PAYOUT/);
    limits('1', (total - 1n).toString());
    await expect(po.create(maker(), { settlementId: f.settlementId!, payoutAccountId: f.accounts[0] }, { requestId: null })).rejects.toThrow(/ABOVE_MAXIMUM_PAYOUT/);
    limits(total.toString(), total.toString()); // min = max = total is valid
    expect((await po.create(maker(), { settlementId: f.settlementId!, payoutAccountId: f.accounts[0] }, { requestId: null })).status).toBe('draft');
  }, 240_000);

  it('disabling a finance switch still prevents activation even with valid limits', async () => {
    const limits = guard();
    const f = await driverWithEarnings(ctx, who, 1, { settle: true });
    flag(ctx, 'FINANCE_SETTLEMENT_ENABLED', 'false');
    try { await expect(st.generate(maker(), f.owner, null)).rejects.toThrow(/FINANCE_SETTLEMENT_DISABLED/); } finally { flag(ctx, 'FINANCE_SETTLEMENT_ENABLED', 'true'); }
    flag(ctx, 'FINANCE_SELF_PAYOUT_REQUESTS_ENABLED', 'false');
    try { await expect(po.create(f.drv.userId, { settlementId: f.settlementId!, payoutAccountId: f.accounts[0] }, { owner: f.owner, requestId: null })).rejects.toThrow(/SELF_PAYOUT_REQUESTS_DISABLED/); } finally { flag(ctx, 'FINANCE_SELF_PAYOUT_REQUESTS_ENABLED', 'true'); }
    const p = await payoutAt(ctx, who, 'approved');
    flag(ctx, 'PAYOUT_PROCESSING_ENABLED', 'false');
    try { await expect(po.submit(checker(), p.payoutId, null)).rejects.toThrow(/PAYOUT_PROCESSING_DISABLED/); } finally { flag(ctx, 'PAYOUT_PROCESSING_ENABLED', 'true'); }
    expect(mock(ctx)!.calls).toHaveLength(0);
  }, 240_000);

  it('a legacy payout (no settlement, no idempotency key) can neither be submitted nor processed: the provider is never called', async () => {
    const limits = guard();
    const base = await payoutAt(ctx, who, 'approved');
    const mk = async (status: string) => (await q(ctx, `INSERT INTO payouts (payout_account_id, amount_minor, currency, status, requested_by, approved_by, approved_at) VALUES ($1, 5000, 'INR', $2, $3, $4, now()) RETURNING id`, [base.accountId, status, maker(), checker()]))[0].id as string;
    const approved = await mk('approved'); const submitted = await mk('submitted');
    await expect(po.submit(checker(), approved, null)).rejects.toThrow(/LEGACY_PAYOUT_UNSUPPORTED/);
    expect((await po.processOne(submitted)).result).toBe('skipped');
    expect(mock(ctx)!.calls).toHaveLength(0);
    expect((await q(ctx, `SELECT status, attempt_count FROM payouts WHERE id = $1`, [submitted]))[0]).toEqual({ status: 'submitted', attempt_count: 0 });
  }, 240_000);
});
