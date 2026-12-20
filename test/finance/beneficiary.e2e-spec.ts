import './env';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { completedTrip, ensureCommission, q, staffToken } from './support';
import { EarningsService } from '../../src/modules/earnings/earnings.service';

/** Phase 18 hardening: historical beneficiary integrity and concurrent recognition. */
describe('earning beneficiaries and recognition (Phase 18 hardening)', () => {
  let ctx: TestCtx; let er: EarningsService; let dispatcher: Awaited<ReturnType<typeof staffToken>>; let maker: typeof dispatcher;
  beforeAll(async () => { ctx = await createAuthApp(); er = ctx.app.get(EarningsService); dispatcher = await staffToken(ctx, 'DISPATCHER'); maker = await staffToken(ctx, 'FINANCE'); await ensureCommission(ctx, maker); }, 180_000);
  afterAll(async () => { await ctx.close(); });

  it('concurrent recognition of one trip creates exactly one earning, for exactly one beneficiary', async () => {
    const t = await completedTrip(ctx, dispatcher);
    const r = await Promise.allSettled(Array.from({ length: 6 }, () => er.recognize(maker.staff.userId, t.tripId, null)));
    expect(r.every((x) => x.status === 'fulfilled')).toBe(true);
    expect(new Set(r.map((x) => (x as PromiseFulfilledResult<{ earningId: string }>).value.earningId)).size).toBe(1);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM driver_earnings WHERE trip_id = $1`, [t.tripId]))[0].n + (await q(ctx, `SELECT count(*)::int AS n FROM fleet_partner_earnings WHERE trip_id = $1`, [t.tripId]))[0].n).toBe(1);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM financial_journals WHERE idempotency_key LIKE $1`, [`%${(r[0] as PromiseFulfilledResult<{ earningId: string }>).value.earningId}%`]))[0].n).toBeLessThanOrEqual(1);
  }, 240_000);

  it('a later change of vehicle ownership, driver status or commission policy never redirects or recalculates a recognised earning', async () => {
    const t = await completedTrip(ctx, dispatcher);
    const rec = await er.recognize(maker.staff.userId, t.tripId, null);
    const snap = async () => (await q(ctx, `SELECT driver_id, net_earning_minor::text AS net, commission_minor::text AS c, policy_snapshot, beneficiary_snapshot FROM driver_earnings WHERE id = $1`, [rec.earningId]))[0];
    const before = await snap();
    await q(ctx, `UPDATE vehicles SET fleet_partner_id = NULL WHERE id = $1`, [t.vehicleId]);
    await q(ctx, `UPDATE driver_profiles SET approval_status = 'suspended' WHERE id = $1`, [t.drv.driverId]).catch(() => undefined);
    await q(ctx, `UPDATE commission_versions SET commission_bps = commission_bps + 100 WHERE status = 'draft'`);
    const again = await er.recognize(maker.staff.userId, t.tripId, null);
    expect(again.earningId).toBe(rec.earningId); expect(again.created).toBe(false);
    const after = await snap();
    expect(after).toEqual(before);
  }, 240_000);

  it('a missing policy leaves a persisted, deduplicated exception, and the retry neither duplicates it nor creates a zero earning', async () => {
    const t = await completedTrip(ctx, dispatcher);
    await q(ctx, `UPDATE commission_versions SET status = 'retired' WHERE status = 'published'`);
    for (let i = 0; i < 3; i++) await expect(er.recognize(maker.staff.userId, t.tripId, null)).rejects.toThrow(/COMMISSION_POLICY_MISSING/);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM financial_exceptions WHERE exception_type = 'missing_commission_policy' AND trip_id = $1`, [t.tripId]))[0].n).toBe(1);
    expect((await q(ctx, `SELECT count(*)::int AS n FROM driver_earnings WHERE trip_id = $1`, [t.tripId]))[0].n).toBe(0);
  }, 240_000);
});
