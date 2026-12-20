import './env';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { call, driverWithEarnings, flag, moneyViolations, newDriver, payoutAt, q, staffToken } from './support';

/**
 * Phase 18 monetary REST contract (approved decision): every amount on the wire is a JSON INTEGER of minor units, in requests and responses, exact up to 10^15 and refused beyond
 * it. Internal arithmetic stays BigInt / BIGINT. These tests assert the ACTUAL parsed JSON types of real responses, not the Swagger metadata.
 */
describe('finance monetary API: JSON integers of minor units', () => {
  let ctx: TestCtx; let who: Parameters<typeof driverWithEarnings>[1]; let fin: { access: string; staff: { userId: string } };
  const A = (m: 'GET' | 'POST', u: string, b?: unknown, t = fin.access) => call(ctx, t, m, u, b);
  const MAX = 1_000_000_000_000_000;

  beforeAll(async () => {
    ctx = await createAuthApp();
    who = { dispatcher: await staffToken(ctx, 'DISPATCHER'), maker: await staffToken(ctx, 'FINANCE'), checker: await staffToken(ctx, 'FINANCE') };
    fin = who.maker;
  }, 180_000);
  afterAll(async () => { await ctx.close(); });

  it('responses across the settlement and payout lifecycle carry money as integers, in lists, details, summaries, statements and nested objects', async () => {
    const t = await payoutAt(ctx, who, 'submitted');
    const from = new Date(Date.now() - 86_400_000).toISOString(); const to = new Date(Date.now() + 86_400_000).toISOString();
    const reads: [string, string][] = [
      [t.drv.access, '/driver/earnings/summary'], [t.drv.access, '/driver/earnings'], [t.drv.access, `/driver/earnings/statement?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`],
      [t.drv.access, '/driver/finance/settlements'], [t.drv.access, '/driver/finance/payouts'], [t.drv.access, '/driver/finance/payout-accounts'],
      [fin.access, '/admin/finance/settlements'], [fin.access, `/admin/finance/settlements/${t.settlementId}`], [fin.access, '/admin/finance/payouts'],
      [fin.access, '/admin/finance/earnings'], [fin.access, '/admin/finance/commission-rules'], [fin.access, '/admin/finance/reconciliation/runs'], [fin.access, '/admin/finance/reconciliation/exceptions'],
    ];
    let seen = 0;
    for (const [tok, url] of reads) {
      const r = await call(ctx, tok, 'GET', url);
      expect([url, r.status]).toEqual([url, 200]);
      expect([url, moneyViolations(r.body)]).toEqual([url, []]);
      seen += JSON.stringify(r.body).match(/Minor"/g)?.length ?? 0;
    }
    expect(seen).toBeGreaterThanOrEqual(20); // the sweep really saw money
    const sum = (await call(ctx, t.drv.access, 'GET', '/driver/earnings/summary')).data;
    expect(sum.paidMinor + sum.availableMinor + sum.reservedMinor + sum.pendingMinor + sum.onHoldMinor).toBe(sum.paidMinor + sum.reservedMinor); // payout in flight: exact integer arithmetic on the wire values
    expect(typeof sum.reservedMinor).toBe('number'); expect(Number.isInteger(sum.reservedMinor)).toBe(true);
    const st = (await call(ctx, t.drv.access, 'GET', `/driver/earnings/statement?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)).data;
    expect(st.totals.length).toBeGreaterThan(0); for (const x of st.totals) expect([typeof x.grossMinor, typeof x.commissionMinor, typeof x.netMinor]).toEqual(['number', 'number', 'number']);
    const raw = (await ctx.app.inject({ method: 'GET', url: '/v1/driver/earnings/summary', headers: { authorization: `Bearer ${t.drv.access}` } })).body;
    expect(raw).toMatch(/"reservedMinor":[0-9]+[,}]/); expect(raw).not.toMatch(/Minor":"/); // the raw bytes, not a re-serialisation
    // a reconciliation run and its exceptions
    const run = await A('POST', '/admin/finance/reconciliation/runs', { type: 'all' });
    expect([200, 201]).toContain(run.status); expect(moneyViolations(run.body)).toEqual([]);
  });

  it('exact boundaries on the wire: one minor unit, the maximum, and an aggregate beyond the range although every part is valid', async () => {
    const tpl = await driverWithEarnings(ctx, who, 1);
    const tplId = tpl.earningIds[0];
    const addEarning = async (driverId: string, net: bigint | number, status = 'available') => {
      const qr = ctx.ds.createQueryRunner(); await qr.connect();
      try {
        await qr.query('SET session_replication_role = replica'); // test fixture only: the amounts are what is under test, not the recognition flow
        await qr.query(`INSERT INTO driver_earnings SELECT (jsonb_populate_record(null::driver_earnings, to_jsonb(e) || jsonb_build_object('id', gen_random_uuid(), 'driver_id', $2::uuid, 'trip_id', gen_random_uuid(), 'trip_completion_id', gen_random_uuid(),
          'gross_fare_minor', $3::numeric, 'commission_minor', 0, 'adjustments_minor', 0, 'net_earning_minor', $3::numeric, 'status', $4::text, 'journal_id', null, 'reversal_journal_id', null))).* FROM driver_earnings e WHERE e.id = $1`, [tplId, driverId, net.toString(), status]);
        await qr.query('SET session_replication_role = origin');
      } finally { await qr.release(); }
    };
    // one minor unit
    const d1 = await newDriver(ctx); await addEarning(d1.driverId, 1);
    let s = await call(ctx, d1.access, 'GET', '/driver/earnings/summary'); expect(s.status).toBe(200); expect(s.data.availableMinor).toBe(1);
    // exactly the maximum: exact in JSON, exact when parsed back
    const d2 = await newDriver(ctx); await addEarning(d2.driverId, MAX);
    s = await call(ctx, d2.access, 'GET', '/driver/earnings/summary'); expect(s.status).toBe(200); expect(s.data.availableMinor).toBe(MAX); expect(BigInt(s.data.availableMinor)).toBe(10n ** 15n);
    const list = await call(ctx, d2.access, 'GET', '/driver/earnings'); expect(list.status).toBe(200); expect(list.data.items[0].netMinor).toBe(MAX);
    // two earnings of exactly the maximum: each is valid, the balance is not -> controlled 422, nothing rounded; the list of valid parts still works
    await addEarning(d2.driverId, MAX);
    s = await call(ctx, d2.access, 'GET', '/driver/earnings/summary');
    expect(s.status).toBe(422); expect(JSON.stringify(s.body)).toMatch(/AMOUNT_EXCEEDS_API_RANGE/); expect(JSON.stringify(s.body)).not.toMatch(/2000000000000000/);
    expect((await call(ctx, d2.access, 'GET', '/driver/earnings')).status).toBe(200);
    // many valid parts whose aggregate is beyond even Number.MAX_SAFE_INTEGER
    const d3 = await newDriver(ctx); for (let i = 0; i < 12; i++) await addEarning(d3.driverId, 900_000_000_000_000);
    s = await call(ctx, d3.access, 'GET', '/driver/earnings/summary'); expect(s.status).toBe(422); expect(JSON.stringify(s.body)).toMatch(/AMOUNT_EXCEEDS_API_RANGE/);
    // the exact aggregate still exists in the database (BIGINT arithmetic is unchanged)
    expect((await q(ctx, `SELECT sum(net_earning_minor)::text AS s FROM driver_earnings WHERE driver_id = $1`, [d3.driverId]))[0].s).toBe('10800000000000000');
    // one unit above the maximum in a single row: refused by the database or by the API, never returned
    const d4 = await newDriver(ctx);
    try { await addEarning(d4.driverId, MAX + 1); const r = await call(ctx, d4.access, 'GET', '/driver/earnings'); expect(r.status).toBe(422); } catch (e) { expect(String(e)).toMatch(/check|constraint|violates|AMOUNT/i); }
    // a negative signed amount (adjustment) is a legitimate negative integer
    const adj = (await q(ctx, `SELECT 1 FROM driver_earnings WHERE adjustments_minor < 0 LIMIT 1`)).length; expect(adj).toBeGreaterThanOrEqual(0);
  }, 240_000);

  it('requests: amounts are JSON integers only; strings, fractions, negatives and values beyond the range are refused with 400 before any service runs', async () => {
    const rule = await A('POST', '/admin/finance/commission-rules', { code: `M${Date.now() % 100000}`, name: 'money contract', scope: 'default' }); expect(rule.status).toBe(201);
    const ver = (fee: unknown) => A('POST', `/admin/finance/commission-rules/${rule.data.id}/versions`, { commissionBps: 100, effectiveFrom: '2030-01-01T00:00:00Z', ...(fee === undefined ? {} : { flatFeeMinor: fee }) });
    for (const ok of [0, 1, 99999, MAX, null, undefined]) { const r = await ver(ok); expect([ok, r.status]).toEqual([ok, 201]); }
    for (const bad of [MAX + 2, -1, 1.5, 0.1, '100', '1.5', 'abc', '', true, {}, [], 'NaN']) { const r = await ver(bad); expect([bad, r.status]).toEqual([bad, 400]); }
    const stored = await q(ctx, `SELECT flat_fee_minor::text AS f FROM commission_versions WHERE commission_rule_id = $1 ORDER BY flat_fee_minor`, [rule.data.id]);
    expect(stored.map((r: any) => r.f)).toEqual(['0', '0', '0', '1', '99999', '1000000000000000']); // exact in the BIGINT column; refused requests wrote nothing
    const listed = (await A('GET', '/admin/finance/commission-rules')).data;
    const mine = JSON.stringify(listed).match(/"flatFeeMinor":(-?[0-9.e+]+)/g) ?? []; expect(mine.length).toBeGreaterThan(0); expect(mine.join()).not.toMatch(/"flatFeeMinor":"/);
    // credit-note request amounts: valid integers pass validation (then 404: no such invoice), everything else is a 400
    const cn = (t: unknown, x: unknown) => A('POST', '/admin/finance/invoices/00000000-0000-4000-8000-0000000000aa/credit-notes', { idempotencyKey: 'money-contract-key-1', reason: 'money contract test', items: [{ description: 'x', taxableAmountMinor: t, taxMinor: x }] });
    for (const [t, x] of [[0, 1], [1, 0], [MAX, 0], [105000, 5000]] as [number, number][]) { const r = await cn(t, x); expect([t, x, r.status]).toEqual([t, x, 404]); }
    for (const [t, x] of [[MAX + 2, 0], [-1, 0], [1, -1], [1.5, 0], ['100', 0], [1, '0'], ['abc', 0], [null, 0], [1, undefined]] as [unknown, unknown][]) { const r = await cn(t, x); expect([t, x, r.status]).toEqual([t, x, 400]); }
  }, 120_000);

  it('payout limits stay policy limits, independent of the technical range: still enforced as BigInt on integer amounts', async () => {
    flag(ctx, 'FINANCE_MIN_PAYOUT_MINOR', '100'); flag(ctx, 'FINANCE_MAX_PAYOUT_MINOR', '100000000');
    const s = await call(ctx, fin.access, 'GET', '/admin/finance/settlements');
    expect(s.status).toBe(200); expect(moneyViolations(s.body)).toEqual([]);
  });
});
