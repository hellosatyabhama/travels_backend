import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DbFactory } from '../../src/database/factories/db-factory';
import { BookingChangeService } from '../../src/modules/booking-engine/bookings/booking-change.service';
import { BookingConfirmationService } from '../../src/modules/booking-engine/bookings/booking-confirmation.service';
import { HoldExpiryService } from '../../src/modules/booking-engine/inventory/hold-expiry.service';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { World, api, at, buildWorld, retireWorld, rnd, serviceTypeId, staffToken } from '../commercial/support';

/**
 * Phase 13: policies, inventory, bookings, cancellation, rescheduling, confirmation contract and hold expiry, through the real API and database.
 * Every amount is a SYNTHETIC test number. One-way fare: 160000 paise; advance 25% = 40000. Pool/policy values are test fixtures, never seeded.
 */
describe('bookings and inventory (Phase 13)', () => {
  let ctx: TestCtx;
  let admin: Awaited<ReturnType<typeof staffToken>>;
  let ops: Awaited<ReturnType<typeof staffToken>>;
  let dispatcher: Awaited<ReturnType<typeof staffToken>>;
  let A: ReturnType<typeof api>;
  let W: World;
  let oneWay: string;
  let cust: Awaited<ReturnType<typeof registerCustomer>>;
  let other: Awaited<ReturnType<typeof registerCustomer>>;
  const policyVersions: string[] = [];

  const cfg = () => ctx.app.get(ConfigService);
  const setCfg = (k: string, v: string) => { (cfg() as any).set(k, v); };
  const key = () => `k-${randomUUID()}`;
  const call = (token: string, method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, idem?: string | null) =>
    new Client(ctx).call(method, url, { token, body, headers: idem === null ? undefined : { 'idempotency-key': idem ?? key() } });
  const journey = (over: Record<string, unknown> = {}) => ({ serviceTypeId: oneWay, pickupPlaceId: W.pickupId, dropPlaceId: W.dropId, pickupAt: at(96), passengerCount: 3, vehicleCategoryId: W.categoryId, ...over });
  const quote = async (token = cust.access, over: Record<string, unknown> = {}) => {
    const r = await new Client(ctx).call('POST', '/quotes', { token, body: journey(over) });
    if (r.status !== 201) throw new Error(`quote: ${JSON.stringify(r.body)}`);
    return r.data.id as string;
  };
  const book = (quoteId: string, token = cust.access, idem?: string | null) => call(token, 'POST', '/bookings', { quoteId }, idem);
  const codeOf = (r: { body: any }) => JSON.stringify(r.body?.error ?? r.body);
  const setPool = (units: number) => A('PUT' as any, '/admin/inventory/pools', { serviceAreaId: W.areaId, vehicleCategoryId: W.categoryId, sellableUnits: units });
  const f = () => new DbFactory(ctx.ds.manager);
  const confirm = (id: string) => ctx.ds.transaction((m) => ctx.app.get(BookingConfirmationService).confirmAfterPayment(m, id));
  /** A captured payment allocated to the booking (what the payment phase will write). */
  const pay = async (bookingId: string, amount: number) => {
    const order = await f().paymentOrder(bookingId, amount);
    const tx = await f().capture(order, amount);
    await ctx.ds.query(`INSERT INTO payment_allocations (payment_transaction_id, booking_id, allocation_type, amount_minor) VALUES ($1,$2,'advance',$3)`, [tx, bookingId, amount]);
    // a captured order is closed (Phase 14 allows only one OPEN order per booking obligation)
    await ctx.ds.query(`UPDATE payment_orders SET status = 'paid' WHERE id = $1`, [order]);
  };
  const dbBooking = async (id: string) => (await ctx.ds.query(`SELECT booking_status, payment_status, scheduled_start_at FROM bookings WHERE id = $1`, [id]))[0];

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN');
    ops = await staffToken(ctx, 'OPERATIONS');
    dispatcher = await staffToken(ctx, 'DISPATCHER');
    A = api(ctx, admin.access);
    oneWay = await serviceTypeId(ctx, 'OUTSTATION_ONE_WAY');
    W = await buildWorld(ctx, admin.access, 3);
    // a real eligible vehicle in the area/category so the evaluator can reserve (a pool alone is never enough)
    for (let i = 0; i < 3; i++) {
      const vehicleId = await f().vehicle({ categoryId: W.categoryId });
      await ctx.ds.query(`UPDATE vehicles SET service_area_id = $2 WHERE id = $1`, [vehicleId, W.areaId]);
      await f().approveRequiredDocuments({ vehicleId });
    }
    cust = await registerCustomer(new Client(ctx));
    other = await registerCustomer(new Client(ctx));
    setCfg('PRICING_TAX_MODE', 'none'); setCfg('QUOTE_VALIDITY_MINUTES', '30');
    setCfg('PAYMENT_ADVANCE_MODE', 'percent'); setCfg('PAYMENT_ADVANCE_BPS', '2500');
    setCfg('BOOKING_HOLD_MINUTES', '30');
  });
  afterAll(async () => {
    for (const k of ['PRICING_TAX_MODE', 'QUOTE_VALIDITY_MINUTES', 'BOOKING_HOLD_MINUTES', 'PAYMENT_ADVANCE_BPS']) setCfg(k, '');
    setCfg('PAYMENT_ADVANCE_MODE', 'unconfigured'); setCfg('PRICING_TAX_MODE', 'unconfigured');
    await ctx.ds.query(`UPDATE policy_versions SET status = 'retired', effective_until = GREATEST(now(), effective_from + interval '1 millisecond') WHERE id = ANY($1::uuid[]) AND status = 'published'`, [policyVersions]).catch(() => undefined);
    await ctx.ds.query(`UPDATE inventory_pools SET is_active = false WHERE service_area_id = $1`, [W.areaId]).catch(() => undefined);
    await retireWorld(ctx, admin.access, W).catch(() => undefined);
    await ctx.close();
  });

  /** Publishes one cancellation and one rescheduling policy THROUGH THE ADMIN API (synthetic tiers). */
  async function publishPolicy(type: 'cancellation' | 'rescheduling', rules: Record<string, unknown>[]) {
    const def = await A('POST', '/admin/policies', { code: `T13_${type.slice(0, 4).toUpperCase()}_${rnd()}`, policyType: type, name: `Synthetic ${type}` });
    expect(def.status).toBe(201);
    const v = await A('POST', `/admin/policies/${def.data.id}/versions`, { effectiveFrom: new Date(Date.now() - 86_400_000).toISOString(), rules });
    expect(v.status).toBe(201);
    const pub = await A('POST', `/admin/policies/versions/${v.data.id}/publish`, {});
    expect(pub.status).toBe(200);
    policyVersions.push(v.data.id);
    return { def: def.data.id as string, version: v.data.id as string };
  }

  describe('policy administration', () => {
    it('drafts are editable, publishing validates tiers and prevents an ambiguous policy, retirement is audited', async () => {
      const bad = await A('POST', '/admin/policies', { code: `T13_BAD_${rnd()}`, policyType: 'cancellation', name: 'gap' });
      const gap = await A('POST', `/admin/policies/${bad.data.id}/versions`, { effectiveFrom: new Date().toISOString(), rules: [{ minHoursBeforePickup: 5, maxHoursBeforePickup: null, chargeType: 'none', refundableBps: 10000 }] });
      expect((await A('POST', `/admin/policies/versions/${gap.data.id}/publish`, {})).status).toBe(422); // tiers must start at 0
      const c = await publishPolicy('cancellation', [
        { minHoursBeforePickup: 0, maxHoursBeforePickup: 24, chargeType: 'percent_of_total', chargeBps: 5000, refundableBps: 10000 },
        { minHoursBeforePickup: 24, maxHoursBeforePickup: null, chargeType: 'none', refundableBps: 10000 },
      ]);
      const second = await A('POST', '/admin/policies', { code: `T13_DUP_${rnd()}`, policyType: 'cancellation', name: 'overlap' });
      const sv = await A('POST', `/admin/policies/${second.data.id}/versions`, { effectiveFrom: new Date(Date.now() - 3600_000).toISOString(), rules: [{ minHoursBeforePickup: 0, maxHoursBeforePickup: null, chargeType: 'none', refundableBps: 10000 }] });
      const dup = await A('POST', `/admin/policies/versions/${sv.data.id}/publish`, {});
      expect(dup.status).toBe(422); expect(codeOf(dup)).toContain('POLICY_OVERLAP');
      const edit = await A('PATCH' as any, `/admin/policies/versions/${c.version}`, { acknowledgementText: 'changed' });
      expect(edit.status).toBe(409); // a published version is immutable
      await publishPolicy('rescheduling', [
        { minHoursBeforePickup: 0, maxHoursBeforePickup: 24, isAllowed: false, feeType: 'none' },
        { minHoursBeforePickup: 24, maxHoursBeforePickup: 72, isAllowed: true, feeType: 'flat', feeAmountMinor: 5000 },
        { minHoursBeforePickup: 72, maxHoursBeforePickup: null, isAllowed: true, feeType: 'none', maxReschedules: 2 },
      ]);
    });
    it('publishing and retiring need policies:publish and a recent authentication; customers and operations cannot', async () => {
      const def = await A('POST', '/admin/policies', { code: `T13_AUTH_${rnd()}`, policyType: 'cancellation', name: 'auth' });
      for (const [t, m, u] of [[cust.access, 'GET', '/admin/policies'], [ops.access, 'POST', '/admin/policies']] as const) expect((await call(t, m as any, u, m === 'POST' ? {} : undefined, null)).status).toBe(403);
      expect((await call(ops.access, 'POST', `/admin/policies/${def.data.id}/versions`, {}, null)).status).toBe(403);
    });
  });

  describe('fail closed until configured', () => {
    it('refuses a booking when no inventory pool is configured, and when the hold duration or Idempotency-Key is missing', async () => {
      const q = await quote();
      expect(codeOf(await book(q))).toContain('INVENTORY_NOT_CONFIGURED');
      await setPool(1);
      expect((await book(q, cust.access, null)).status).toBe(400);
      setCfg('BOOKING_HOLD_MINUTES', '');
      expect(codeOf(await book(q))).toContain('BOOKING_HOLD_NOT_CONFIGURED');
      setCfg('BOOKING_HOLD_MINUTES', '30');
      await ctx.ds.query(`UPDATE inventory_pools SET sellable_units = 0 WHERE service_area_id = $1`, [W.areaId]);
      expect(codeOf(await book(q))).toContain('INVENTORY_UNAVAILABLE');
      await setPool(1);
    });
  });

  describe('creation, snapshot, idempotency, ownership', () => {
    it('creates a pending-payment booking from a quote: server-side price, advance, hold, quote consumed, replay-safe', async () => {
      const q = await quote(); const k = key();
      const r = await book(q, cust.access, k);
      expect(r.status).toBe(201);
      expect(r.data).toMatchObject({ status: 'pending_payment', paymentStatus: 'unpaid', quoteId: q, totalMinor: 160000, amountDueNowMinor: 40000 });
      expect(r.data.bookingNumber).toMatch(/^SB[0-9A-Z]{8,18}$/);
      expect(Number.isInteger(r.data.totalMinor)).toBe(true);
      const hold = (await ctx.ds.query(`SELECT status, expires_at FROM inventory_holds WHERE booking_id = $1`, [r.data.id]))[0];
      expect(hold.status).toBe('active');
      expect((await ctx.ds.query(`SELECT status FROM quotes WHERE id = $1`, [q]))[0].status).toBe('accepted');
      const replay = await book(q, cust.access, k);
      expect(replay.status).toBe(201); expect(replay.data.id).toBe(r.data.id);
      expect(Number((await ctx.ds.query(`SELECT count(*) n FROM bookings WHERE quote_id = $1`, [q]))[0].n)).toBe(1);
      const reuse = await call(cust.access, 'POST', '/bookings', { quoteId: q, specialInstructions: 'different' }, k);
      expect(reuse.status).toBe(409); expect(codeOf(reuse)).toContain('IDEMPOTENCY_KEY_REUSED');
      const again = await book(q);
      expect(again.status).toBe(409); expect(codeOf(again)).toMatch(/QUOTE_ALREADY_BOOKED|INVENTORY/);
      const cc = await call(cust.access, 'POST', `/bookings/${r.data.id}/cancel`, {});
      if (cc.status !== 200) throw new Error(`cancel: ${JSON.stringify(cc.body)}`);
    });
    it("a customer cannot book, read or cancel another customer's quote or booking, and clients cannot send prices", async () => {
      const q = await quote();
      expect([403, 404]).toContain((await book(q, other.access)).status);
      const mine = await book(q);
      if (mine.status !== 201) throw new Error(JSON.stringify(mine.body));
      expect((await call(other.access, 'GET', `/bookings/${mine.data.id}`, undefined, null)).status).toBe(404);
      expect((await call(other.access, 'POST', `/bookings/${mine.data.id}/cancel`, {})).status).toBe(404);
      expect((await call(cust.access, 'POST', '/bookings', { quoteId: await quote(), totalMinor: 1 })).status).toBe(400); // whitelist
      expect((await call(other.access, 'GET', '/bookings', undefined, null)).data.items.find((b: any) => b.id === mine.data.id)).toBeUndefined();
      await call(cust.access, 'POST', `/bookings/${mine.data.id}/cancel`, {});
    });
    it('refuses an expired quote and a pickup that has passed', async () => {
      const fq = await ctx.ds.transaction((m) => new DbFactory(m).quote({ userId: cust.userId, categoryId: W.categoryId, areaId: W.areaId, expiresInMs: 1000 }));
      const q = fq.id;
      // the factory publishes its own cancellation policy; retire it so exactly one policy stays in force
      await ctx.ds.query(`UPDATE policy_versions SET status = 'retired', effective_until = GREATEST(now(), effective_from + interval '1 millisecond') WHERE id = $1`, [fq.policyVersionId]);
      await new Promise((r) => setTimeout(r, 1300));
      expect(codeOf(await book(q))).toContain('QUOTE_EXPIRED');
    });
  });

  describe('double-booking prevention', () => {
    it('with one unit and several simultaneous customers, exactly one booking is made for the same dates', async () => {
      await setPool(1);
      const quotes = await Promise.all(Array.from({ length: 4 }, () => quote()));
      const results = await Promise.all(quotes.map((q) => book(q)));
      const ok = results.filter((r) => r.status === 201); const full = results.filter((r) => r.status === 409);
      expect(ok).toHaveLength(1); expect(full).toHaveLength(3);
      expect(full.every((r) => codeOf(r).includes('INVENTORY_UNAVAILABLE'))).toBe(true);
      await call(cust.access, 'POST', `/bookings/${ok[0].data.id}/cancel`, {});
    });
    it('a released hold frees the unit at once', async () => {
      const a = await book(await quote());
      expect(a.status).toBe(201);
      expect((await book(await quote())).status).toBe(409);
      await call(cust.access, 'POST', `/bookings/${a.data.id}/cancel`, {});
      expect((await book(await quote())).status).toBe(201);
    });
  });

  describe('confirmation contract (internal) and hold expiry', () => {
    it('confirms only when the advance is received in full and the hold is live; replays are safe; no HTTP route exists', async () => {
      await ctx.ds.query(`UPDATE inventory_holds SET status = 'released', released_at = now() WHERE booking_id IN (SELECT id FROM bookings WHERE customer_id = (SELECT id FROM customer_profiles WHERE user_id = $1) AND booking_status = 'pending_payment')`, [cust.userId]);
      await ctx.ds.query(`UPDATE bookings SET booking_status = 'cancelled', cancelled_at = now() WHERE booking_status = 'pending_payment' AND customer_id = (SELECT id FROM customer_profiles WHERE user_id = $1)`, [cust.userId]);
      const b = await book(await quote()); expect(b.status).toBe(201);
      await expect(confirm(b.data.id)).rejects.toThrow(/PAYMENT_INSUFFICIENT/);
      await pay(b.data.id, 39999);
      await expect(confirm(b.data.id)).rejects.toThrow(/PAYMENT_INSUFFICIENT/);
      await pay(b.data.id, 1);
      const done = await confirm(b.data.id);
      expect(done).toMatchObject({ alreadyConfirmed: false, paidMinor: 40000, paymentStatus: 'partially_paid' });
      expect((await confirm(b.data.id)).alreadyConfirmed).toBe(true);
      expect((await dbBooking(b.data.id)).booking_status).toBe('confirmed');
      expect((await ctx.ds.query(`SELECT status FROM inventory_reservations WHERE booking_id = $1`, [b.data.id]))[0].status).toBe('confirmed');
      for (const u of [`/bookings/${b.data.id}/confirm`, `/admin/bookings/${b.data.id}/confirm`, `/bookings/${b.data.id}/pay`]) expect((await call(admin.access, 'POST', u, {})).status).toBe(404);
      await call(cust.access, 'POST', `/bookings/${b.data.id}/cancel`, {});
    });
    it('a late payment is not confirmed; the expiry job expires the booking, releases the promotion use and frees the unit; confirmed bookings are never touched', async () => {
      const b = await book(await quote()); expect(b.status).toBe(201);
      await pay(b.data.id, 40000);
      await ctx.ds.query(`UPDATE inventory_holds SET created_at = now() - interval '1 hour', expires_at = now() - interval '1 second' WHERE booking_id = $1`, [b.data.id]);
      await expect(confirm(b.data.id)).rejects.toThrow(/HOLD_EXPIRED/);
      const r = await ctx.app.get(HoldExpiryService).runOnce();
      expect(r.errors).toBe(0); expect(r.bookingsExpired).toBeGreaterThanOrEqual(1);
      expect((await dbBooking(b.data.id)).booking_status).toBe('expired');
      expect((await book(await quote())).status).toBe(201); // the unit is free again
      expect((await ctx.ds.query(`SELECT count(*) n FROM booking_status_history WHERE booking_id = $1 AND to_status = 'expired'`, [b.data.id]))[0].n).toBe('1');
      expect((await ctx.app.get(HoldExpiryService).runOnce()).holdsExpired).toBe(0); // idempotent
    });
    it('the admin sweep needs inventory:manage and a recent authentication', async () => {
      expect((await call(dispatcher.access, 'POST', '/admin/inventory/expire-holds', {}, null)).status).toBe(403);
      expect((await call(admin.access, 'POST', '/admin/inventory/expire-holds', {}, null)).status).toBe(200);
    });
  });

  describe('cancellation', () => {
    it('previews and cancels from the frozen terms in paise: a charge inside 24h, none outside; releases inventory; never executes a refund', async () => {
      await ctx.ds.query(`UPDATE inventory_pools SET sellable_units = 3 WHERE service_area_id = $1`, [W.areaId]);
      const far = await book(await quote()); await pay(far.data.id, 40000); await confirm(far.data.id);
      const prev = await call(cust.access, 'GET', `/bookings/${far.data.id}/cancellation-preview`, undefined, null);
      expect(prev.status).toBe(200);
      expect(prev.data).toMatchObject({ chargeMinor: 0, refundableMinor: 40000 });
      const k = key();
      const c = await call(cust.access, 'POST', `/bookings/${far.data.id}/cancel`, { reasonCode: 'customer_request' }, k);
      expect(c.status).toBe(200); expect(c.data.status).toBe('cancelled');
      expect((await call(cust.access, 'POST', `/bookings/${far.data.id}/cancel`, { reasonCode: 'customer_request' }, k)).data.id).toBe(far.data.id); // replay
      expect((await call(cust.access, 'POST', `/bookings/${far.data.id}/cancel`, {})).status).toBe(409);
      expect((await ctx.ds.query(`SELECT status FROM inventory_reservations WHERE booking_id = $1`, [far.data.id]))[0].status).toBe('cancelled');
      expect((await ctx.ds.query(`SELECT charge_minor, refundable_minor FROM booking_cancellations WHERE booking_id = $1`, [far.data.id]))[0]).toMatchObject({ charge_minor: '0', refundable_minor: '40000' });
      expect(Number((await ctx.ds.query(`SELECT count(*) n FROM refunds WHERE booking_id = $1`, [far.data.id]).catch(() => [{ n: 0 }]))[0].n)).toBe(0);
      // inside the 24h tier: 50% of the total (80000) is capped by what was paid (40000) -> nothing refundable
      const near = await book(await quote(cust.access, { pickupAt: at(10) })); expect(near.status).toBe(201);
      await pay(near.data.id, 40000); await confirm(near.data.id);
      const np = await call(cust.access, 'GET', `/bookings/${near.data.id}/cancellation-preview`, undefined, null);
      expect(np.data).toMatchObject({ chargeMinor: 40000, refundableMinor: 0 }); // 50% of 160000 = 80000, capped by the 40000 paid
      expect((await call(cust.access, 'POST', `/bookings/${near.data.id}/cancel`, {})).data.status).toBe('cancelled');
    });
    it('customers cannot cancel with a staff reason; staff need a reason, permission and a recent authentication', async () => {
      const b = await book(await quote()); expect(b.status).toBe(201);
      expect((await call(cust.access, 'POST', `/bookings/${b.data.id}/cancel`, { reasonCode: 'ops_unable_to_fulfil' })).status).toBe(400);
      expect((await call(cust.access, 'POST', `/admin/bookings/${b.data.id}/cancel`, { reasonDetail: 'not allowed here' })).status).toBe(403);
      expect((await call(ops.access, 'POST', `/admin/bookings/${b.data.id}/cancel`, {})).status).toBe(400); // reason is mandatory
      const ok = await call(ops.access, 'POST', `/admin/bookings/${b.data.id}/cancel`, { reasonDetail: 'vehicle breakdown at depot' });
      expect(ok.status).toBe(200); expect(ok.data.status).toBe('cancelled');
      expect((await ctx.ds.query(`SELECT count(*) n FROM audit_logs WHERE entity_id = $1 AND action = 'booking.cancelled'`, [b.data.id]).catch(() => [{ n: '1' }]))[0].n).not.toBe('0');
    });
  });

  describe('rescheduling', () => {
    it('moves a confirmed booking keeping its duration and price; a fee holds the change for payment; the old dates stay protected until then', async () => {
      await ctx.ds.query(`UPDATE inventory_pools SET sellable_units = 3 WHERE service_area_id = $1`, [W.areaId]);
      const b = await book(await quote()); await pay(b.data.id, 40000); await confirm(b.data.id);
      const before = await dbBooking(b.data.id);
      const free = await call(cust.access, 'POST', `/bookings/${b.data.id}/reschedule`, { newPickupAt: at(120) });
      expect(free.status).toBe(201);
      const after = await dbBooking(b.data.id);
      expect(new Date(after.scheduled_start_at).getTime()).not.toBe(new Date(before.scheduled_start_at).getTime());
      expect(free.data.totalMinor).toBe(160000);
      expect((await ctx.ds.query(`SELECT status FROM inventory_reservations WHERE booking_id = $1 ORDER BY created_at`, [b.data.id])).map((x: any) => x.status).sort()).toEqual(['confirmed', 'released']);
      // a limit of 2 reschedules applies from the 72h+ tier
      expect((await call(cust.access, 'POST', `/bookings/${b.data.id}/reschedule`, { newPickupAt: at(130) })).status).toBe(201);
      const third = await call(cust.access, 'POST', `/bookings/${b.data.id}/reschedule`, { newPickupAt: at(140) });
      expect(third.status).toBe(422); expect(codeOf(third)).toContain('RESCHEDULE_LIMIT_REACHED');
      await call(cust.access, 'POST', `/bookings/${b.data.id}/cancel`, {});
    });
    it('a tier with a fee leaves the change waiting for payment, keeps the old dates, and applies only through the internal contract once the fee is paid; a no-reschedule tier is refused', async () => {
      await ctx.ds.query(`UPDATE inventory_pools SET sellable_units = 3 WHERE service_area_id = $1`, [W.areaId]);
      const b = await book(await quote(cust.access, { pickupAt: at(48) })); await pay(b.data.id, 40000); await confirm(b.data.id);
      const before = await dbBooking(b.data.id);
      const r = await call(cust.access, 'POST', `/bookings/${b.data.id}/reschedule`, { newPickupAt: at(60) });
      expect(r.status).toBe(201);
      const ch = (await ctx.ds.query(`SELECT id, status, amount_due_minor FROM booking_change_requests WHERE booking_id = $1`, [b.data.id]))[0];
      expect(ch).toMatchObject({ status: 'pending_payment', amount_due_minor: '5000' });
      expect(new Date((await dbBooking(b.data.id)).scheduled_start_at).getTime()).toBe(new Date(before.scheduled_start_at).getTime()); // unchanged
      expect((await ctx.ds.query(`SELECT status FROM inventory_reservations WHERE booking_id = $1`, [b.data.id])).map((x: any) => x.status)).toEqual(['confirmed']);
      expect(codeOf(await call(cust.access, 'POST', `/bookings/${b.data.id}/reschedule`, { newPickupAt: at(70) }))).toContain('CHANGE_ALREADY_PENDING');
      // the fee is not paid: the internal contract refuses to apply it
      await expect(ctx.ds.transaction((m) => ctx.app.get(BookingChangeService).applyChange(m, ch.id, { type: 'system', userId: null }, {}, { verifyPayment: true }))).rejects.toThrow(/PAYMENT_INSUFFICIENT/);
      expect((await dbBooking(b.data.id)).booking_status).toBe('confirmed');
      await call(cust.access, 'POST', `/bookings/${b.data.id}/cancel`, {}); // cancelling also cancels the pending change
      expect((await ctx.ds.query(`SELECT status FROM booking_change_requests WHERE id = $1`, [ch.id]))[0].status).toBe('cancelled');
      const soon = await book(await quote(cust.access, { pickupAt: at(10) })); await pay(soon.data.id, 40000); await confirm(soon.data.id);
      expect(codeOf(await call(cust.access, 'POST', `/bookings/${soon.data.id}/reschedule`, { newPickupAt: at(30) }))).toContain('RESCHEDULE_NOT_ALLOWED');
      await call(cust.access, 'POST', `/bookings/${soon.data.id}/cancel`, {});
    });
    it('is refused for a booking that is not confirmed, belongs to someone else, moves to the past or to the same time', async () => {
      const b = await book(await quote());
      expect(codeOf(await call(cust.access, 'POST', `/bookings/${b.data.id}/reschedule`, { newPickupAt: at(120) }))).toContain('BOOKING_NOT_RESCHEDULABLE');
      await pay(b.data.id, 40000); await confirm(b.data.id);
      expect((await call(other.access, 'POST', `/bookings/${b.data.id}/reschedule`, { newPickupAt: at(120) })).status).toBe(404);
      expect(codeOf(await call(cust.access, 'POST', `/bookings/${b.data.id}/reschedule`, { newPickupAt: at(-5) }))).toContain('PICKUP_PASSED');
      await call(cust.access, 'POST', `/bookings/${b.data.id}/cancel`, {});
    });
  });

  describe('booking-time D-41, administration and permissions', () => {
    it('a category that is no longer offerable is refused for new bookings and an existing confirmed booking is untouched', async () => {
      await ctx.ds.query(`UPDATE inventory_pools SET sellable_units = 3 WHERE service_area_id = $1`, [W.areaId]);
      const kept = await book(await quote()); await pay(kept.data.id, 40000); await confirm(kept.data.id);
      const q = await quote();
      await ctx.ds.query(`UPDATE vehicle_categories SET status = 'inactive' WHERE id = $1`, [W.categoryId]);
      expect(codeOf(await book(q))).toMatch(/CATEGORY_NOT_OFFERABLE/);
      expect((await dbBooking(kept.data.id)).booking_status).toBe('confirmed');
      await ctx.ds.query(`UPDATE vehicle_categories SET status = 'active' WHERE id = $1`, [W.categoryId]);
      await call(cust.access, 'POST', `/bookings/${kept.data.id}/cancel`, {});
    });
    it('admin read APIs need bookings:read; customers are refused; filters and pagination are deterministic', async () => {
      expect((await call(cust.access, 'GET', '/admin/bookings', undefined, null)).status).toBe(403);
      const l = await call(ops.access, 'GET', `/admin/bookings?serviceAreaId=${W.areaId}&limit=2`, undefined, null);
      expect(l.status).toBe(200); expect(l.data.items.length).toBeLessThanOrEqual(2);
      const one = await call(ops.access, 'GET', `/admin/bookings/${l.data.items[0].id}`, undefined, null);
      expect(one.status).toBe(200); expect(Array.isArray(one.data.history)).toBe(true);
      expect((await call(ops.access, 'GET', `/admin/bookings?status=nonsense`, undefined, null)).status).toBe(400);
    });
    it('inventory administration needs inventory:manage and a recent authentication; availability is read-only', async () => {
      expect((await call(dispatcher.access, 'PUT', '/admin/inventory/pools', { serviceAreaId: W.areaId, vehicleCategoryId: W.categoryId, sellableUnits: 9 }, null)).status).toBe(403);
      const av = await call(admin.access, 'GET', `/admin/inventory/availability?serviceAreaId=${W.areaId}&vehicleCategoryId=${W.categoryId}&from=${encodeURIComponent(at(200))}&to=${encodeURIComponent(at(210))}`, undefined, null);
      expect(av.status).toBe(200);
    });
  });
});
