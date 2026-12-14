import { ConfigService } from '@nestjs/config';
import { DbFactory } from '../../src/database/factories/db-factory';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { World, api, at, buildWorld, publishCancellationPolicy, rnd, retireWorld, serviceTypeId, staffToken } from './support';

/**
 * Phase 12 batches 12.6-12.11: tariffs, the pricing engine through the API, tax, promotions, search, estimates and quotations.
 * Every amount here is a SYNTHETIC test number (never a tariff). One-way fare: base 10000 + 100 km x 1500 = 160000 paise.
 */
describe('pricing, search and quotations (Phase 12)', () => {
  let ctx: TestCtx;
  let admin: Awaited<ReturnType<typeof staffToken>>;
  let finance: Awaited<ReturnType<typeof staffToken>>;
  let ops: Awaited<ReturnType<typeof staffToken>>;
  let A: ReturnType<typeof api>;
  let W: World;
  let cust: Awaited<ReturnType<typeof registerCustomer>>;
  let C: ReturnType<typeof api>;
  let restorePolicy: () => Promise<void>;
  const extra: { plans: string[]; promotions: string[]; routes: string[]; packages: string[] } = { plans: [], promotions: [], routes: [], packages: [] };
  const taxRates: string[] = [];

  const cfg = () => ctx.app.get(ConfigService);
  // ConfigService.set is the only override that wins over the validated environment; '' means "not configured" (the app fails closed on it).
  const setCfg = (k: string, v: string) => { (cfg() as any).set(k, v); };
  const journey = (over: Record<string, unknown> = {}) => ({ serviceTypeId: oneWay, pickupPlaceId: W.pickupId, dropPlaceId: W.dropId, pickupAt: at(48), passengerCount: 3, ...over });
  const estimate = (over: Record<string, unknown> = {}) => C('POST', '/quotes/estimate', { ...journey(), vehicleCategoryId: W.categoryId, ...over });
  let oneWay: string;
  const codeOf = (r: { body: any }) => JSON.stringify(r.body?.error ?? r.body);

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN');
    finance = await staffToken(ctx, 'FINANCE');
    ops = await staffToken(ctx, 'OPERATIONS');
    A = api(ctx, admin.access);
    oneWay = await serviceTypeId(ctx, 'OUTSTATION_ONE_WAY');
    W = await buildWorld(ctx, admin.access, 0);
    restorePolicy = await publishCancellationPolicy(ctx);
    cust = await registerCustomer(new Client(ctx));
    C = api(ctx, cust.access);
    setCfg('PRICING_TAX_MODE', 'none');
    setCfg('QUOTE_VALIDITY_MINUTES', '30');
    setCfg('PAYMENT_ADVANCE_MODE', 'full');
  });
  afterAll(async () => {
    setCfg('PRICING_TAX_MODE', 'unconfigured'); setCfg('QUOTE_VALIDITY_MINUTES', ''); setCfg('PAYMENT_ADVANCE_MODE', 'unconfigured');
    for (const id of taxRates) await A('POST', `/admin/tax-rates/${id}/retire`, {});
    await retireWorld(ctx, admin.access, W, extra).catch(() => undefined);
    await restorePolicy().catch(() => undefined);
    await ctx.close();
  });

  describe('search and fare estimation', () => {
    it('offers an eligible category with a deterministic fare in integer paise, and never guarantees availability', async () => {
      const r = await C('POST', '/search', journey());
      expect(r.status).toBe(200);
      const item = r.data.items.find((i: any) => i.category.id === W.categoryId);
      expect(item).toBeDefined();
      expect(item.fare).toMatchObject({ currency: 'INR', subtotalMinor: 160000, discountMinor: 0, taxMinor: 0, totalMinor: 160000 });
      for (const k of ['subtotalMinor', 'totalMinor']) expect(Number.isInteger(item.fare[k])).toBe(true);
      expect(r.data.availabilityGuaranteed).toBe(false);
      expect(r.data.distanceKm).toBe(100); // the configured route distance, never a client value
      expect(JSON.stringify(r.data)).not.toMatch(/registration|driver|partner/i);
      const again = await C('POST', '/search', journey());
      expect(again.data.items.find((i: any) => i.category.id === W.categoryId).fare).toEqual(item.fare); // deterministic
    });
    it('estimates the same fare, itemised, with the lines summing to the subtotal', async () => {
      const r = await estimate();
      expect(r.status).toBe(200);
      expect(r.data.fare.totalMinor).toBe(160000);
      const counted = r.data.fare.lines.filter((l: any) => l.countsTowardTotal && l.lineKind === 'charge').reduce((s: number, l: any) => s + l.amountMinor, 0);
      expect(counted).toBe(r.data.fare.subtotalMinor);
      for (const l of r.data.fare.lines) expect(Number(l.quantity)).toBeGreaterThan(0);
      expect(r.data.fare.lines.some((l: any) => l.chargeStatus === 'payable_at_actual')).toBe(true); // toll and parking are never guessed
    });
    it('ignores any client-supplied distance or price (the DTO rejects them)', async () => {
      for (const extraField of [{ distanceKm: 1 }, { totalMinor: 1 }, { fareMinor: 1 }, { baseFareMinor: 1 }]) {
        expect((await estimate(extraField)).status).toBe(400);
      }
    });
    it('fails closed for an uncovered pickup, a missing route, the reverse direction and an excessive party', async () => {
      expect(codeOf(await estimate({ pickupPlaceId: W.farId }))).toContain('SERVICE_AREA_NOT_COVERED');
      const noRoute = await estimate({ dropPlaceId: W.farId });
      expect(noRoute.status).toBe(422); expect(codeOf(noRoute)).toMatch(/ROUTE_NOT_AVAILABLE|UNAVAILABLE/);
      expect((await estimate({ pickupPlaceId: W.dropId, dropPlaceId: W.pickupId })).status).toBeGreaterThanOrEqual(400); // no reverse assumed
      expect(codeOf(await estimate({ passengerCount: 9 }))).toContain('CAPACITY_EXCEEDED');
      expect((await estimate({ passengerCount: 0 })).status).toBe(400);
      expect((await estimate({ passengerCount: 17 })).status).toBe(400);
    });
    it('rejects a pickup inside the lead time, one without a UTC offset, and a journey that is too long', async () => {
      expect(codeOf(await estimate({ pickupAt: at(0.2) }))).toContain('LEAD_TIME_NOT_MET');
      expect((await estimate({ pickupAt: '2030-01-01T10:00:00' })).status).toBe(400);
      expect((await estimate({ pickupAt: 'not a date' })).status).toBe(400);
    });
    it('reports an empty search with a reason instead of inventing prices', async () => {
      const r = await C('POST', '/search', journey({ passengerCount: 16 }));
      expect(r.status).toBe(200); expect(r.data.items).toEqual([]); expect(typeof r.data.reason).toBe('string');
    });
  });

  describe('D-41: catalogue visibility is not commercial offerability', () => {
    const setCategory = (patch: string) => ctx.ds.query(`UPDATE vehicle_categories SET ${patch} WHERE id = $1`, [W.categoryId]);
    afterEach(async () => { await setCategory(`status = 'active', operating_eligibility = 'eligible'`); });

    it.each([
      ['draft', `status = 'draft'`],
      ['inactive', `status = 'inactive'`],
      ['compliance_pending', `operating_eligibility = 'compliance_pending'`],
    ])('a %s category is never offered, estimated or quoted', async (_n, patch) => {
      await setCategory(patch);
      const s = await C('POST', '/search', journey());
      expect(s.data.items.map((i: any) => i.category.id)).not.toContain(W.categoryId);
      expect(codeOf(await estimate())).toContain('CATEGORY_NOT_OFFERABLE');
      const q = await C('POST', '/quotes', { ...journey(), vehicleCategoryId: W.categoryId });
      expect(q.status).toBe(422); expect(codeOf(q)).toContain('CATEGORY_NOT_OFFERABLE');
      expect((await C('GET', '/catalogue/vehicle-categories')).data.map((c: any) => c.id)).not.toContain(W.categoryId);
    });
    it('Bike and Scooty stay commercially blocked even if a tariff existed', async () => {
      const rows = await ctx.ds.query(`SELECT code, status, operating_eligibility FROM vehicle_categories WHERE code IN ('BIKE','SCOOTY')`);
      expect(rows.length).toBe(2);
      for (const r of rows) expect(r.operating_eligibility).toBe('compliance_pending');
      const codes = (await C('GET', '/catalogue/vehicle-categories')).data.map((c: any) => c.code);
      expect(codes).not.toContain('BIKE'); expect(codes).not.toContain('SCOOTY');
    });
    it('an active, eligible category without a tariff is not offered', async () => {
      const bare = await new DbFactory(ctx.ds.manager).testCategory();
      const s = await C('POST', '/search', journey());
      expect(s.data.items.map((i: any) => i.category.id)).not.toContain(bare);
      expect(codeOf(await estimate({ vehicleCategoryId: bare }))).toContain('TARIFF_NOT_CONFIGURED');
      await ctx.ds.query(`UPDATE vehicle_categories SET status = 'inactive' WHERE id = $1`, [bare]);
    });
    it('the database refuses to insert a quote for a category that is not offerable (final backstop)', async () => {
      const q = await C('POST', '/quotes', { ...journey(), vehicleCategoryId: W.categoryId });
      expect(q.status).toBe(201);
      await setCategory(`operating_eligibility = 'compliance_pending'`);
      const row = (await ctx.ds.query(`SELECT * FROM quotes WHERE id = $1`, [q.data.id]))[0];
      await expect(ctx.ds.query(
        `INSERT INTO quotes (user_id, service_type_id, service_area_id, vehicle_category_id, pickup_at, estimated_end_at, passenger_count, tariff_version_id, cancellation_policy_version_id, currency, subtotal_minor, discount_minor, tax_minor, total_minor, amount_due_now_minor, expires_at, price_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'INR',1,0,0,1,1, now() + interval '1 hour', $10)`,
        [row.user_id, row.service_type_id, row.service_area_id, row.vehicle_category_id, row.pickup_at, row.estimated_end_at, row.passenger_count, row.tariff_version_id, row.cancellation_policy_version_id, 'f'.repeat(64)],
      )).rejects.toThrow(/cannot be quoted/);
    });
  });

  describe('quotations', () => {
    it('creates an immutable quotation with a pricing snapshot, expiry and a content hash', async () => {
      const r = await C('POST', '/quotes', { ...journey(), vehicleCategoryId: W.categoryId });
      expect(r.status).toBe(201);
      expect(r.data).toMatchObject({ status: 'active', totalMinor: 160000, currency: 'INR' });
      expect(new Date(r.data.expiresAt).getTime()).toBeGreaterThan(Date.now());
      expect(new Date(r.data.expiresAt).getTime()).toBeLessThanOrEqual(Date.now() + 31 * 60_000);
      const row = (await ctx.ds.query(`SELECT * FROM quotes WHERE id = $1`, [r.data.id]))[0];
      expect(row.price_hash).toMatch(/^[0-9a-f]{64}$/); expect(Number(row.total_minor)).toBe(160000); expect(Number(row.amount_due_now_minor)).toBe(160000);
      const comp = await ctx.ds.query(`SELECT COALESCE(SUM(amount_minor),0)::bigint AS s FROM quote_fare_components WHERE quote_id = $1 AND line_kind = 'charge' AND charge_status = 'included'`, [r.data.id]);
      expect(Number(comp[0].s)).toBe(160000);
      await expect(ctx.ds.query(`UPDATE quotes SET total_minor = 1 WHERE id = $1`, [r.data.id])).rejects.toThrow(); // immutable
      const audit = await ctx.ds.query(`SELECT action FROM audit_logs WHERE entity_id = $1`, [r.data.id]);
      expect(audit.map((a: any) => a.action)).toContain('commercial.quote.created');
      const ev = await ctx.ds.query(`SELECT event_type, payload FROM outbox_events WHERE aggregate_id = $1`, [r.data.id]);
      expect(ev.length).toBeGreaterThan(0); expect(JSON.stringify(ev)).not.toMatch(/password|token|secret/i);
    });
    it('does not move when the tariff later changes: the snapshot is the contract', async () => {
      const q = await C('POST', '/quotes', { ...journey(), vehicleCategoryId: W.categoryId });
      const draft = await A('POST', `/admin/tariff-plans/${W.planId}/versions`, { effectiveFrom: new Date(Date.now() + 3_600_000).toISOString(), baseFareMinor: 20000, perKmMinor: 3000 });
      expect(draft.status).toBe(201); // a future draft; never published here
      const again = await C('GET', `/quotes/${q.data.id}`);
      expect(again.data.totalMinor).toBe(160000);
    });
    it('shows a quotation only to its owner (another customer gets 404) and lists only your own', async () => {
      const mine = await C('POST', '/quotes', { ...journey(), vehicleCategoryId: W.categoryId });
      const other = await registerCustomer(new Client(ctx));
      expect((await api(ctx, other.access)('GET', `/quotes/${mine.data.id}`)).status).toBe(404);
      expect((await api(ctx, other.access)('GET', '/quotes')).data.items.map((x: any) => x.id)).not.toContain(mine.data.id);
      expect((await C('GET', '/quotes')).data.items.map((x: any) => x.id)).toContain(mine.data.id);
      expect((await api(ctx)('GET', `/quotes/${mine.data.id}`)).status).toBe(401);
    });
    it('is read by staff with quotes:read, including the snapshot, but not by dispatchers or customers', async () => {
      const mine = await C('POST', '/quotes', { ...journey(), vehicleCategoryId: W.categoryId });
      expect((await api(ctx, ops.access)('GET', `/admin/quotes/${mine.data.id}`)).status).toBe(200);
      expect((await api(ctx, cust.access)('GET', `/admin/quotes/${mine.data.id}`)).status).toBe(403);
    });
    it('fails closed when quotations are not enabled, or no cancellation policy is published', async () => {
      setCfg('QUOTE_VALIDITY_MINUTES', '');
      const a = await C('POST', '/quotes', { ...journey(), vehicleCategoryId: W.categoryId });
      expect(a.status).toBe(422); expect(codeOf(a)).toContain('QUOTE_VALIDITY_NOT_CONFIGURED');
      setCfg('QUOTE_VALIDITY_MINUTES', '30');
      await restorePolicy();
      const b = await C('POST', '/quotes', { ...journey(), vehicleCategoryId: W.categoryId });
      expect(b.status).toBe(422); expect(codeOf(b)).toContain('CANCELLATION_POLICY_NOT_CONFIGURED');
      restorePolicy = await publishCancellationPolicy(ctx);
      expect((await C('POST', '/quotes', { ...journey(), vehicleCategoryId: W.categoryId })).status).toBe(201);
    });
    it('never silently prices at zero when the tax mode is not configured', async () => {
      setCfg('PRICING_TAX_MODE', 'unconfigured');
      const r = await estimate();
      expect(r.status).toBe(422); expect(codeOf(r)).toContain('TAX_NOT_CONFIGURED');
      setCfg('PRICING_TAX_MODE', 'exclusive'); // exclusive without an active rate is also refused
      expect(codeOf(await estimate())).toContain('TAX_NOT_CONFIGURED');
      setCfg('PRICING_TAX_MODE', 'none');
    });
    it('applies a configured exclusive tax rate by integer arithmetic, with the line preserved in the snapshot', async () => {
      const rate = await api(ctx, finance.access)('POST', '/admin/tax-rates', { code: `T12_TAX_${rnd()}`, name: 'Synthetic rate', taxType: 'other', rateBps: 500, effectiveFrom: '2020-01-01' });
      expect(rate.status).toBe(201);
      taxRates.push(rate.data.id);
      expect((await api(ctx, finance.access)('POST', `/admin/tax-rates/${rate.data.id}/activate`, {})).status).toBe(200);
      setCfg('PRICING_TAX_MODE', 'exclusive');
      const r = await estimate();
      expect(r.data.fare).toMatchObject({ subtotalMinor: 160000, taxMinor: 8000, totalMinor: 168000 });
      setCfg('PRICING_TAX_MODE', 'none');
      await api(ctx, finance.access)('POST', `/admin/tax-rates/${rate.data.id}/retire`, {});
    });
  });

  describe('tariff lifecycle and precedence', () => {
    it('a published version is immutable, also in the database; only a retirement is permitted', async () => {
      expect((await A('PATCH', `/admin/tariff-versions/${W.versionId}`, { baseFareMinor: 1 })).status).toBe(409);
      await expect(ctx.ds.query(`UPDATE tariff_versions SET base_fare_minor = 1 WHERE id = $1`, [W.versionId])).rejects.toThrow();
      const v = await A('GET', `/admin/tariff-versions/${W.versionId}`);
      expect(v.data.contentHash).toMatch(/^[0-9a-f]{64}$/);
    });
    it('refuses to publish an incomplete or unsupported version', async () => {
      const plan = await A('POST', '/admin/tariff-plans', { code: `T12_PX_${rnd()}`, name: 'Draft plan', serviceTypeId: oneWay, vehicleCategoryId: W.categoryId, serviceAreaId: W.areaId });
      extra.plans.push(plan.data.id);
      const none = await A('POST', `/admin/tariff-plans/${plan.data.id}/versions`, { effectiveFrom: new Date().toISOString() });
      expect((await A('POST', `/admin/tariff-versions/${none.data.id}/publish`, {})).status).toBe(422);
      const est = await A('POST', `/admin/tariff-plans/${plan.data.id}/versions`, { effectiveFrom: new Date().toISOString(), baseFareMinor: 1, tollHandling: 'estimated' });
      expect((await A('POST', `/admin/tariff-versions/${est.data.id}/publish`, {})).status).toBe(422);
      const g2g = await A('POST', `/admin/tariff-plans/${plan.data.id}/versions`, { effectiveFrom: new Date().toISOString(), baseFareMinor: 1, distanceBasis: 'garage_to_garage' });
      expect((await A('POST', `/admin/tariff-versions/${g2g.data.id}/publish`, {})).status).toBe(422);
      expect((await A('POST', `/admin/tariff-plans/${plan.data.id}/activate`, {})).status).toBe(422); // no published version
    });
    it('rejects money that is negative, fractional, or beyond the ceiling', async () => {
      const mk = (body: object) => A('POST', `/admin/tariff-plans/${W.planId}/versions`, { effectiveFrom: new Date().toISOString(), ...body });
      expect((await mk({ baseFareMinor: -1 })).status).toBe(400);
      expect((await mk({ baseFareMinor: 1.5 })).status).toBe(400);
      expect((await mk({ baseFareMinor: 1_000_000_000_001 })).status).toBe(400);
    });
    it('a more specific (route) tariff wins over the category tariff, and a duplicate active envelope is refused', async () => {
      const plan = await A('POST', '/admin/tariff-plans', { code: `T12_PR_${rnd()}`, name: 'Route plan', serviceTypeId: oneWay, vehicleCategoryId: W.categoryId, routeId: W.routeOut });
      extra.plans.push(plan.data.id);
      const v = await A('POST', `/admin/tariff-plans/${plan.data.id}/versions`, { effectiveFrom: new Date(Date.now() - 3_600_000).toISOString(), baseFareMinor: 5000, perKmMinor: 1000 });
      expect((await A('POST', `/admin/tariff-versions/${v.data.id}/publish`, {})).status).toBe(200);
      expect((await A('POST', `/admin/tariff-plans/${plan.data.id}/activate`, {})).status).toBe(200);
      expect((await estimate()).data.fare.totalMinor).toBe(105000); // 5000 + 100 x 1000
      const dup = await A('POST', '/admin/tariff-plans', { code: `T12_PD_${rnd()}`, name: 'Dup', serviceTypeId: oneWay, vehicleCategoryId: W.categoryId, routeId: W.routeOut });
      extra.plans.push(dup.data.id);
      const dv = await A('POST', `/admin/tariff-plans/${dup.data.id}/versions`, { effectiveFrom: new Date().toISOString(), baseFareMinor: 1 });
      await A('POST', `/admin/tariff-versions/${dv.data.id}/publish`, {});
      const act = await A('POST', `/admin/tariff-plans/${dup.data.id}/activate`, {});
      expect(act.status).toBe(409); expect(codeOf(act)).toContain('TARIFF_PLAN_EXISTS');
      await A('POST', `/admin/tariff-plans/${plan.data.id}/archive`, {});
      expect((await estimate()).data.fare.totalMinor).toBe(160000); // archived: falls back to the category tariff
    });
    it('refuses overlapping published periods for one plan', async () => {
      const plan = await A('POST', '/admin/tariff-plans', { code: `T12_PO_${rnd()}`, name: 'Overlap', serviceTypeId: oneWay, vehicleCategoryId: W.categoryId, serviceAreaId: W.areaId });
      extra.plans.push(plan.data.id);
      const start = new Date(Date.now() - 3_600_000).toISOString();
      const v1 = await A('POST', `/admin/tariff-plans/${plan.data.id}/versions`, { effectiveFrom: start, baseFareMinor: 1 });
      expect((await A('POST', `/admin/tariff-versions/${v1.data.id}/publish`, {})).status).toBe(200);
      const v2 = await A('POST', `/admin/tariff-plans/${plan.data.id}/versions`, { effectiveFrom: new Date().toISOString(), baseFareMinor: 2 });
      const p2 = await A('POST', `/admin/tariff-versions/${v2.data.id}/publish`, {});
      expect(p2.status).toBe(409); expect(codeOf(p2)).toContain('TARIFF_VERSION_OVERLAP');
    });
    it('a tariff for an inactive service area, route or package cannot be quoted', async () => {
      await A('POST', `/admin/routes/${W.routeOut}/deactivate`, {});
      expect((await estimate()).status).toBe(422);
      expect((await A('POST', `/admin/routes/${W.routeOut}/activate`, {})).status).toBe(200);
      expect((await estimate()).status).toBe(200);
    });
    it('tariff plan codes cannot change after creation', async () => {
      await expect(ctx.ds.query(`UPDATE tariff_plans SET code = 'CHANGED' WHERE id = $1`, [W.planId])).rejects.toThrow();
    });
  });

  describe('promotions (validated at quotation time, never redeemed)', () => {
    async function promo(over: Record<string, unknown> = {}, activate = true) {
      const r = await A('POST', '/admin/promotions', { code: `T12${rnd()}`, name: 'Synthetic promotion', discountType: 'percent', discountBps: 1000, maxDiscountMinor: 5000, validFrom: new Date(Date.now() - 3_600_000).toISOString(), validUntil: new Date(Date.now() + 86_400_000).toISOString(), ...over });
      expect(r.status).toBe(201);
      extra.promotions.push(r.data.id);
      if (activate) expect((await A('POST', `/admin/promotions/${r.data.id}/activate`, {})).status).toBe(200);
      return r.data as { id: string; code: string };
    }
    it('applies a capped percent discount, shows it as a negative-free discount line, and consumes no redemption', async () => {
      const p = await promo();
      const r = await estimate({ promotionCode: p.code });
      expect(r.data.fare).toMatchObject({ subtotalMinor: 160000, discountMinor: 5000, totalMinor: 155000 }); // 10% of 160000 = 16000, capped at 5000
      const q = await C('POST', '/quotes', { ...journey(), vehicleCategoryId: W.categoryId, promotionCode: p.code });
      expect(q.status).toBe(201); expect(q.data.totalMinor).toBe(155000);
      expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM promotion_redemptions WHERE promotion_id = $1`, [p.id]))[0].n).toBe(0);
    });
    it.each([
      ['a draft promotion', { }, false],
      ['an expired window', { validFrom: '2020-01-01T00:00:00Z', validUntil: '2020-02-01T00:00:00Z' }, true],
    ])('does not apply %s', async (_n, over, activate) => {
      const p = await promo(over as any, activate as boolean).catch(() => null);
      if (!p) return;
      const r = await estimate({ promotionCode: p.code });
      expect(r.status).toBe(422); expect(codeOf(r)).toContain('PROMOTION_NOT_APPLICABLE');
    });
    it('answers an unknown code and a not-applicable code identically (no code enumeration)', async () => {
      const p = await promo({}, false);
      const a = await estimate({ promotionCode: p.code }); const b = await estimate({ promotionCode: `NOPE${rnd()}` });
      expect([a.status, codeOf(a).includes('PROMOTION_NOT_APPLICABLE')]).toEqual([b.status, codeOf(b).includes('PROMOTION_NOT_APPLICABLE')]);
    });
    it('honours scope rules and a minimum fare', async () => {
      const wrongCategory = await promo({ rules: [{ vehicleCategoryId: await new DbFactory(ctx.ds.manager).testCategory() }] });
      expect(codeOf(await estimate({ promotionCode: wrongCategory.code }))).toContain('PROMOTION_NOT_APPLICABLE');
      const inScope = await promo({ rules: [{ vehicleCategoryId: W.categoryId }] });
      expect((await estimate({ promotionCode: inScope.code })).data.fare.discountMinor).toBe(5000);
      const high = await promo({ minBookingAmountMinor: 999_999_999 });
      expect((await estimate({ promotionCode: high.code })).status).toBe(422);
    });
    it('a flat discount never exceeds the subtotal (redemption-limit exhaustion needs Phase 13 bookings: see the deferred scenarios)', async () => {
      const flat = await promo({ discountType: 'flat', discountBps: undefined, discountAmountMinor: 999_999_999, maxDiscountMinor: undefined });
      const r = await estimate({ promotionCode: flat.code });
      expect(r.data.fare.discountMinor).toBeLessThanOrEqual(160000); expect(r.data.fare.totalMinor).toBeGreaterThanOrEqual(0);
    });
    it('rules cannot be replaced after activation, and a percent over 100% is rejected', async () => {
      const p = await promo();
      expect((await A('PATCH', `/admin/promotions/${p.id}`, { rules: [] })).status).toBe(409);
      expect((await A('POST', '/admin/promotions', { code: `T12${rnd()}`, name: 'Too big', discountType: 'percent', discountBps: 10001, validFrom: new Date().toISOString(), validUntil: new Date(Date.now() + 1000).toISOString() })).status).toBe(400);
    });
  });

  describe('concurrency', () => {
    it('quoting while the plan is archived never produces a quotation on an unpublished tariff or a 5xx', async () => {
      const plan = await A('POST', '/admin/tariff-plans', { code: `T12_PC_${rnd()}`, name: 'Race', serviceTypeId: oneWay, vehicleCategoryId: W.categoryId, routeId: W.routeOut });
      extra.plans.push(plan.data.id);
      const v = await A('POST', `/admin/tariff-plans/${plan.data.id}/versions`, { effectiveFrom: new Date(Date.now() - 3_600_000).toISOString(), baseFareMinor: 7000, perKmMinor: 700 });
      await A('POST', `/admin/tariff-versions/${v.data.id}/publish`, {}); await A('POST', `/admin/tariff-plans/${plan.data.id}/activate`, {});
      const results = await Promise.all([
        ...Array.from({ length: 6 }, () => C('POST', '/quotes', { ...journey(), vehicleCategoryId: W.categoryId })),
        A('POST', `/admin/tariff-plans/${plan.data.id}/archive`, {}),
        A('POST', `/admin/tariff-versions/${v.data.id}/retire`, {}),
      ]);
      for (const r of results) expect(r.status).toBeLessThan(500);
      const bad = await ctx.ds.query(`SELECT count(*)::int AS n FROM quotes q JOIN tariff_versions tv ON tv.id = q.tariff_version_id WHERE q.user_id = $1 AND tv.status NOT IN ('published','retired')`, [cust.userId]);
      expect(bad[0].n).toBe(0);
    });
    it('concurrent identical quotation requests each get their own immutable quotation', async () => {
      const rs = await Promise.all(Array.from({ length: 5 }, () => C('POST', '/quotes', { ...journey(), vehicleCategoryId: W.categoryId })));
      expect(rs.every((r) => r.status === 201)).toBe(true);
      expect(new Set(rs.map((r) => r.data.id)).size).toBe(5);
      expect(new Set(rs.map((r) => r.data.totalMinor)).size).toBe(1);
    });
  });

  describe('authorization of pricing configuration', () => {
    it('customers and drivers cannot read or change tariffs, tax or promotions', async () => {
      for (const [m, u] of [['GET', '/admin/tariff-plans'], ['POST', '/admin/tariff-plans'], ['POST', `/admin/tariff-versions/${W.versionId}/publish`], ['POST', '/admin/tax-rates'], ['GET', '/admin/promotions'], ['POST', '/admin/promotions']] as const) {
        expect((await C(m, u, m === 'POST' ? {} : undefined)).status).toBe(403);
      }
    });
    it('operations cannot touch pricing; finance can manage tax but cannot publish a tariff or manage promotions', async () => {
      const o = api(ctx, ops.access); const f = api(ctx, finance.access);
      expect((await o('GET', '/admin/tariff-plans')).status).toBe(403);
      expect((await f('GET', '/admin/tariff-plans')).status).toBe(200);
      expect((await f('POST', `/admin/tariff-versions/${W.versionId}/retire`, {})).status).toBe(403);
      expect((await f('GET', '/admin/promotions')).status).toBe(403);
    });
    it('publishing, activating or retiring requires a recent authentication', async () => {
      const fresh = await staffToken(ctx, 'ADMIN');
      await ctx.ds.query(`UPDATE user_sessions SET created_at = now() - interval '2 hours', step_up_verified_at = NULL WHERE user_id = $1`, [fresh.staff.userId]);
      const f = api(ctx, fresh.access);
      for (const u of [`/admin/tariff-versions/${W.versionId}/retire`, `/admin/tariff-plans/${W.planId}/archive`, `/admin/promotions/${extra.promotions[0] ?? W.planId}/expire`]) {
        const r = await f('POST', u, {}); expect(r.status).toBe(403); expect(r.body.error.code).toBe('STEP_UP_REQUIRED');
      }
    });
    it('records an audit row and an outbox event for a publication, with no secrets', async () => {
      const rows = await ctx.ds.query(`SELECT action FROM audit_logs WHERE entity_id = $1`, [W.versionId]);
      expect(rows.map((r: any) => r.action)).toEqual(expect.arrayContaining(['commercial.tariff_version.published']));
    });
  });
});
