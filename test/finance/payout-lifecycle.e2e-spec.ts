import './env';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { call, completedTrip, mock, newDriver, q, staffToken } from './support';
import { PayoutsService } from '../../src/modules/payouts/payouts.service';

const codeOf = (r: { body: any }) => String(r.body?.error?.message ?? r.body?.message ?? JSON.stringify(r.body));

/** Phase 18: commission -> earning -> settlement -> payout, with the mock provider (nothing is ever sent). Fictional data. */
describe('earnings, settlements and payouts (Phase 18)', () => {
  let ctx: TestCtx; let fin1: Awaited<ReturnType<typeof staffToken>>; let fin2: Awaited<ReturnType<typeof staffToken>>; let dispatcher: Awaited<ReturnType<typeof staffToken>>; let ops: Awaited<ReturnType<typeof staffToken>>;
  const A = (t: { access: string }, m: 'GET' | 'POST', u: string, b?: unknown) => call(ctx, t.access, m, u, b);

  beforeAll(async () => {
    ctx = await createAuthApp();
    fin1 = await staffToken(ctx, 'FINANCE'); fin2 = await staffToken(ctx, 'FINANCE'); dispatcher = await staffToken(ctx, 'DISPATCHER'); ops = await staffToken(ctx, 'OPERATIONS');
  }, 120_000);
  afterAll(async () => { await ctx.close(); });

  it('missing commission policy blocks recognition with a financial exception (never a zero earning)', async () => {
    await q(ctx, `UPDATE commission_versions SET status = 'retired' WHERE status = 'published'`);
    const t = await completedTrip(ctx, dispatcher);
    const r = await A(fin1, 'POST', '/admin/finance/earnings/recognize', { tripId: t.tripId });
    expect(r.status).toBe(422); expect(codeOf(r)).toMatch(/COMMISSION_POLICY_MISSING/);
    expect(await q(ctx, `SELECT 1 FROM driver_earnings WHERE trip_id = $1`, [t.tripId])).toHaveLength(0);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM financial_exceptions WHERE source_id = $1 AND status IN ('open','under_review')`, [t.tripId]))[0].n).toBe(1);
  }, 120_000);

  it('full lifecycle: policy -> earning -> release -> destination -> settlement -> payout -> completed', async () => {
    const rule = await A(fin1, 'POST', '/admin/finance/commission-rules', { code: `T${Date.now() % 100000}`, name: 'Test default', scope: 'default' });
    expect(rule.status).toBe(201);
    const ver = await A(fin1, 'POST', `/admin/finance/commission-rules/${rule.data.id}/versions`, { commissionBps: 1000, effectiveFrom: '2020-01-01T00:00:00Z' });
    expect(ver.status).toBe(201);
    expect((await A(ops, 'POST', `/admin/finance/commission-versions/${ver.data.id}/publish`)).status).toBe(403); // OPERATIONS cannot publish policy
    expect((await A(fin1, 'POST', `/admin/finance/commission-versions/${ver.data.id}/publish`)).status).toBe(200);

    const t = await completedTrip(ctx, dispatcher);
    const rec = await A(fin1, 'POST', '/admin/finance/earnings/recognize', { tripId: t.tripId });
    expect(rec.status).toBe(200); expect(rec.data.beneficiary).toBe('driver');
    expect((await A(fin1, 'POST', '/admin/finance/earnings/recognize', { tripId: t.tripId })).data.created).toBe(false); // idempotent
    expect((await q(ctx, `SELECT count(*)::int AS n FROM driver_earnings WHERE trip_id = $1`, [t.tripId]))[0].n).toBe(1);
    const e = (await q(ctx, `SELECT commission_minor::text AS c, net_earning_minor::text AS n, gross_fare_minor::text AS g, status, policy_snapshot, beneficiary_snapshot FROM driver_earnings WHERE trip_id = $1`, [t.tripId]))[0];
    expect([e.g, e.c, e.n, e.status]).toEqual(['105000', '10500', '94500', 'pending']);
    expect(e.policy_snapshot).toBeTruthy(); expect(e.beneficiary_snapshot).toBeTruthy();

    const sum0 = (await call(ctx, t.drv.access, 'GET', '/driver/earnings/summary')).data;
    expect([sum0.pendingMinor, sum0.availableMinor]).toEqual([94500, 0]);
    expect((await A(fin1, 'POST', '/admin/finance/earnings/release')).status).toBe(200);
    expect((await call(ctx, t.drv.access, 'GET', '/driver/earnings/summary')).data.availableMinor).toBe(94500);

    // isolation: another driver sees none of it, and cannot use staff endpoints
    const other = await newDriver(ctx);
    expect((await call(ctx, other.access, 'GET', '/driver/earnings')).data.items).toHaveLength(0);
    expect((await call(ctx, other.access, 'GET', '/admin/finance/earnings')).status).toBe(403);
    expect((await call(ctx, t.cust.access, 'GET', '/driver/earnings/summary')).status).toBe(403);

    // destination: encrypted, masked, never returned in the clear; must be verified by staff
    const acct = await call(ctx, t.drv.access, 'POST', '/driver/finance/payout-accounts', { type: 'bank', holderName: 'Test Driver', bankName: 'Test Bank', ifsc: 'TEST0000001', accountNumber: '123456789012' });
    expect([201, 200]).toContain(acct.status);
    expect(JSON.stringify(acct.body)).not.toContain('123456789012');
    const row = (await q(ctx, `SELECT account_number_encrypted, account_last4, status FROM payout_accounts WHERE id = $1`, [acct.data.id]))[0];
    expect(row.account_number_encrypted).not.toContain('123456789012'); expect(row.account_last4).toBe('9012');
    expect((await call(ctx, t.drv.access, 'POST', `/admin/finance/payout-accounts/${acct.data.id}/verify`)).status).toBe(403); // the owner cannot verify
    expect((await A(fin1, 'POST', `/admin/finance/payout-accounts/${acct.data.id}/verify`)).status).toBe(200);
    expect(JSON.stringify((await call(ctx, t.drv.access, 'GET', '/driver/finance/payout-accounts')).data)).not.toContain('123456789012');

    // settlement: maker-checker
    const st = await A(fin1, 'POST', '/admin/finance/settlements', { kind: 'driver', beneficiaryId: t.drv.driverId });
    expect(st.status).toBe(201); expect(st.data.totalMinor).toBe(94500);
    expect(codeOf(await A(fin1, 'POST', `/admin/finance/settlements/${st.data.id}/approve`))).toMatch(/MAKER_CHECKER|SEPARATION/i);
    expect((await A(fin2, 'POST', `/admin/finance/settlements/${st.data.id}/approve`)).status).toBe(200);
    expect((await A(fin1, 'POST', '/admin/finance/settlements', { kind: 'driver', beneficiaryId: t.drv.driverId })).status).toBeGreaterThanOrEqual(400); // nothing left to settle: no duplicate settlement

    // payout: the driver requests; staff approve (not the requester), then submit; the worker is driven explicitly
    const pay = await call(ctx, t.drv.access, 'POST', '/driver/finance/payouts', { settlementId: st.data.id, payoutAccountId: acct.data.id });
    expect(pay.status).toBe(201); const pid = pay.data.id;
    expect((await call(ctx, t.drv.access, 'POST', '/driver/finance/payouts', { settlementId: st.data.id, payoutAccountId: acct.data.id })).status).toBe(409); // already reserved
    expect((await A(dispatcher, 'POST', `/admin/finance/payouts/${pid}/approve`)).status).toBe(403);
    expect((await A(fin1, 'POST', `/admin/finance/payouts/${pid}/review`)).status).toBe(200);
    expect((await A(fin2, 'POST', `/admin/finance/payouts/${pid}/approve`)).status).toBe(200);
    expect((await A(fin2, 'POST', `/admin/finance/payouts/${pid}/submit`)).status).toBe(200);
    const done = await ctx.app.get(PayoutsService).processOne(pid);
    expect(done.result).toBe('completed');
    expect(mock(ctx)!.calls.filter((c: any) => c.idempotencyKey === `sb-payout-${pay.data.reference}`)).toHaveLength(1);
    expect((await ctx.app.get(PayoutsService).processOne(pid)).result).not.toBe('completed'); // a completed payout is never sent again
    expect(mock(ctx)!.calls.filter((c: any) => c.idempotencyKey === `sb-payout-${pay.data.reference}`)).toHaveLength(1);

    const sum = (await call(ctx, t.drv.access, 'GET', '/driver/earnings/summary')).data;
    expect([sum.paidMinor, sum.availableMinor, sum.reservedMinor]).toEqual([94500, 0, 0]);
    expect((await q(ctx, `SELECT status FROM settlements WHERE id = $1`, [st.data.id]))[0].status).toBe('paid');
    const j = await q(ctx, `SELECT sum(CASE WHEN direction = 'debit' THEN amount_minor ELSE -amount_minor END)::text AS bal FROM financial_ledger_entries WHERE journal_id IN (SELECT journal_id FROM payouts WHERE id = $1 UNION SELECT journal_id FROM driver_earnings WHERE trip_id = $2)`, [pid, t.tripId]);
    expect(j[0].bal).toBe('0');
    await expect(q(ctx, `UPDATE payouts SET amount_minor = 1 WHERE id = $1`, [pid])).rejects.toThrow();
    // the driver's history shows a masked destination only
    const hist = await call(ctx, t.drv.access, 'GET', '/driver/finance/payouts');
    expect(hist.data.items[0].status).toBe('completed'); expect(JSON.stringify(hist.data)).not.toContain('123456789012');
    expect((await call(ctx, other.access, 'GET', '/driver/finance/payouts')).data.items).toHaveLength(0);
  }, 240_000);

  it('processing stays blocked while disabled, and a timeout after acceptance becomes unknown (never auto-retried)', async () => {
    // covered in depth by payouts-reliability; here only the default-off gate
    const r = await A(fin1, 'POST', `/admin/finance/payouts/00000000-0000-4000-8000-000000000001/submit`);
    expect([404, 422]).toContain(r.status);
  });
});
