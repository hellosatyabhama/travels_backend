import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DbFactory } from '../../src/database/factories/db-factory';
import { BookingChangeService } from '../../src/modules/booking-engine/bookings/booking-change.service';
import { BookingConfirmationService } from '../../src/modules/booking-engine/bookings/booking-confirmation.service';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { World, api, at, buildWorld, retireWorld, rnd, serviceTypeId, staffToken } from '../commercial/support';
import { Drv, newDriver, readyVehicle } from './support';

/**
 * Phase 15 closure: booking RESCHEDULING through the real booking API while an assignment and a trip exist.
 * Quote -> booking -> captured payment -> confirmation -> assignment -> driver acceptance -> trip, then a customer reschedule.
 * Synthetic amounts only (fare 160000 paise, advance 25%). Policy values are test fixtures, never seeded.
 */
describe('rescheduling with a live assignment and trip (Phase 15 closure)', () => {
  let ctx: TestCtx;
  let admin: Awaited<ReturnType<typeof staffToken>>; let disp: Awaited<ReturnType<typeof staffToken>>;
  let A: ReturnType<typeof api>; let W: World; let oneWay: string;
  let cust: Awaited<ReturnType<typeof registerCustomer>>;
  const policyVersions: string[] = [];
  const cfg = () => ctx.app.get(ConfigService);
  const setCfg = (k: string, v: string) => { (cfg() as any).set(k, v); };
  const key = () => `k-${randomUUID()}`;
  const call = (token: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, body?: unknown, idem: string | null = '') =>
    new Client(ctx).call(method, url, { token, body, headers: idem === null ? undefined : { 'idempotency-key': idem || key() } });
  const codeOf = (r: { body: any }) => JSON.stringify(r.body?.error ?? r.body);
  const q = (sql: string, p: unknown[] = []) => ctx.ds.query(sql, p);
  const f = () => new DbFactory(ctx.ds.manager);

  async function publishPolicy(type: 'cancellation' | 'rescheduling', rules: Record<string, unknown>[]) {
    const def = await A('POST', '/admin/policies', { code: `T15_${type.slice(0, 4).toUpperCase()}_${rnd()}`, policyType: type, name: `Synthetic ${type}` });
    const v = await A('POST', `/admin/policies/${def.data.id}/versions`, { effectiveFrom: new Date(Date.now() - 86_400_000).toISOString(), rules });
    expect((await A('POST', `/admin/policies/versions/${v.data.id}/publish`, {})).status).toBe(200);
    policyVersions.push(v.data.id);
  }
  const journey = (hours: number) => ({ serviceTypeId: oneWay, pickupPlaceId: W.pickupId, dropPlaceId: W.dropId, pickupAt: at(hours), passengerCount: 3, vehicleCategoryId: W.categoryId });
  /** A confirmed, advance-paid booking made through the public API. */
  async function confirmedBooking(hours = 96) {
    expect((await A('PUT' as any, '/admin/inventory/pools', { serviceAreaId: W.areaId, vehicleCategoryId: W.categoryId, sellableUnits: 6 })).status).toBeLessThan(300);
    const qt = await new Client(ctx).call('POST', '/quotes', { token: cust.access, body: journey(hours) });
    if (qt.status !== 201) throw new Error(`quote: ${JSON.stringify(qt.body)}`);
    const b = await call(cust.access, 'POST', '/bookings', { quoteId: qt.data.id });
    if (b.status !== 201) throw new Error(`booking: ${JSON.stringify(b.body)}`);
    const id = b.data.id as string;
    const order = await f().paymentOrder(id, 40000); const tx = await f().capture(order, 40000);
    await q(`INSERT INTO payment_allocations (payment_transaction_id, booking_id, allocation_type, amount_minor) VALUES ($1,$2,'advance',$3)`, [tx, id, 40000]);
    await q(`UPDATE payment_orders SET status = 'paid' WHERE id = $1`, [order]);
    await ctx.ds.transaction((m) => ctx.app.get(BookingConfirmationService).confirmAfterPayment(m, id));
    return id;
  }
  /** Assigns a fresh eligible driver and vehicle through the dispatch API; the driver accepts, so a trip exists. */
  async function assigned(bookingId: string, accept = true): Promise<{ drv: Drv; assignmentId: string; vehicleId: string }> {
    const drv = await newDriver(ctx); const vehicleId = await readyVehicle(ctx, W.categoryId);
    const a = await call(disp.access, 'POST', `/admin/dispatch/bookings/${bookingId}/assignments`, { driverId: drv.driverId, vehicleId });
    if (a.status !== 201) throw new Error(`assign: ${JSON.stringify(a.body)}`);
    if (accept) expect((await call(drv.access, 'POST', `/driver/assignments/${a.data.id}/accept`)).status).toBe(200);
    return { drv, assignmentId: a.data.id, vehicleId };
  }
  const booking = async (id: string) => (await q(`SELECT booking_status, scheduled_start_at, scheduled_end_at, version FROM bookings WHERE id = $1`, [id]))[0];
  const trip = async (id: string) => (await q(`SELECT id, trip_status, current_assignment_id, scheduled_start_at, start_pin_hash FROM trips WHERE booking_id = $1`, [id]))[0];
  const reservations = async (id: string) => (await q(`SELECT status FROM inventory_reservations WHERE booking_id = $1`, [id])).map((x: any) => x.status).sort();
  const money = async (id: string) => (await q(`SELECT (SELECT COALESCE(sum(amount_minor),0)::text FROM payment_allocations WHERE booking_id = $1) AS paid, (SELECT count(*)::int FROM payment_orders WHERE booking_id = $1) AS orders, (SELECT count(*)::int FROM refunds r JOIN payment_transactions t ON t.id = r.payment_transaction_id JOIN payment_orders o ON o.id = t.payment_order_id WHERE o.booking_id = $1) AS refunds`, [id]))[0];

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN'); disp = await staffToken(ctx, 'DISPATCHER'); A = api(ctx, admin.access);
    oneWay = await serviceTypeId(ctx, 'OUTSTATION_ONE_WAY');
    W = await buildWorld(ctx, admin.access, 3);
    for (let i = 0; i < 3; i++) {
      const vehicleId = await f().vehicle({ categoryId: W.categoryId });
      await q(`UPDATE vehicles SET service_area_id = $2 WHERE id = $1`, [vehicleId, W.areaId]);
      await f().approveRequiredDocuments({ vehicleId });
    }
    cust = await registerCustomer(new Client(ctx));
    setCfg('PRICING_TAX_MODE', 'none'); setCfg('QUOTE_VALIDITY_MINUTES', '30'); setCfg('PAYMENT_ADVANCE_MODE', 'percent'); setCfg('PAYMENT_ADVANCE_BPS', '2500'); setCfg('BOOKING_HOLD_MINUTES', '30');
    await publishPolicy('cancellation', [
      { minHoursBeforePickup: 0, maxHoursBeforePickup: 24, chargeType: 'percent_of_total', chargeBps: 5000, refundableBps: 10000 },
      { minHoursBeforePickup: 24, maxHoursBeforePickup: null, chargeType: 'none', refundableBps: 10000 },
    ]);
    await publishPolicy('rescheduling', [
      { minHoursBeforePickup: 0, maxHoursBeforePickup: 24, isAllowed: false, feeType: 'none' },
      { minHoursBeforePickup: 24, maxHoursBeforePickup: 72, isAllowed: true, feeType: 'flat', feeAmountMinor: 5000 },
      { minHoursBeforePickup: 72, maxHoursBeforePickup: null, isAllowed: true, feeType: 'none', maxReschedules: 4 },
    ]);
  });
  afterAll(async () => {
    for (const k of ['PRICING_TAX_MODE', 'QUOTE_VALIDITY_MINUTES', 'BOOKING_HOLD_MINUTES', 'PAYMENT_ADVANCE_BPS']) setCfg(k, '');
    setCfg('PAYMENT_ADVANCE_MODE', 'unconfigured'); setCfg('PRICING_TAX_MODE', 'unconfigured');
    await q(`UPDATE policy_versions SET status = 'retired', effective_until = GREATEST(now(), effective_from + interval '1 millisecond') WHERE id = ANY($1::uuid[]) AND status = 'published'`, [policyVersions]).catch(() => undefined);
    await q(`UPDATE inventory_pools SET is_active = false WHERE service_area_id = $1`, [W.areaId]).catch(() => undefined);
    await retireWorld(ctx, admin.access, W).catch(() => undefined);
    await ctx.close();
  });

  it('a free reschedule withdraws the assignment, returns the trip to scheduled, keeps every history row and consistent inventory, and moves no money', async () => {
    const id = await confirmedBooking(96);
    const { drv, assignmentId } = await assigned(id);
    const before = await booking(id); const moneyBefore = await money(id);
    expect((await trip(id)).trip_status).toBe('driver_accepted');

    const newPickup = at(120); // computed once: at() is relative to now
    const r = await call(cust.access, 'POST', `/bookings/${id}/reschedule`, { newPickupAt: newPickup });
    expect(r.status).toBe(201);

    const after = await booking(id);
    expect(new Date(after.scheduled_start_at).getTime()).toBe(new Date(newPickup).getTime());
    expect(new Date(after.scheduled_end_at).getTime() - new Date(after.scheduled_start_at).getTime()).toBe(new Date(before.scheduled_end_at).getTime() - new Date(before.scheduled_start_at).getTime()); // duration kept
    expect(after.booking_status).toBe('confirmed');
    // the old assignment is closed with its reason, history intact
    const a = (await q(`SELECT status, reassignment_reason FROM booking_assignments WHERE id = $1`, [assignmentId]))[0];
    expect(a).toEqual({ status: 'withdrawn', reassignment_reason: 'booking_rescheduled' });
    expect((await q(`SELECT to_status FROM assignment_status_history WHERE assignment_id = $1 ORDER BY occurred_at, id`, [assignmentId])).map((x: any) => x.to_status)).toEqual(['offered', 'accepted', 'withdrawn']);
    // the pre-start trip waits for a driver again for the new window; its history is preserved; the driver no longer sees it as live
    const t = await trip(id);
    expect(t).toMatchObject({ trip_status: 'scheduled', current_assignment_id: null, start_pin_hash: null });
    expect(new Date(t.scheduled_start_at).getTime()).toBe(new Date(after.scheduled_start_at).getTime());
    expect((await q(`SELECT to_status FROM trip_status_history WHERE trip_id = $1 ORDER BY occurred_at, id`, [t.id])).map((x: any) => x.to_status)).toEqual(['scheduled', 'driver_assigned', 'driver_accepted', 'scheduled']);
    expect((await call(drv.access, 'GET', `/driver/assignments?scope=upcoming`)).data.items.some((i: any) => i.id === assignmentId)).toBe(false);
    // inventory: exactly one confirmed reservation for the new window, the old one released; no active hold left behind
    expect(await reservations(id)).toEqual(['confirmed', 'released']);
    expect(await q(`SELECT 1 FROM inventory_holds WHERE booking_id = $1 AND status = 'active'`, [id])).toHaveLength(0);
    // money is untouched by a free change
    expect(await money(id)).toEqual(moneyBefore);
    // audit and outbox in the same transaction
    expect(await q(`SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'booking.rescheduled'`, [id])).toHaveLength(1);
    expect(await q(`SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'assignment.withdrawn'`, [assignmentId])).toHaveLength(1);
    expect(await q(`SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'booking.rescheduled'`, [id])).toHaveLength(1);
    expect((await q(`SELECT payload FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'assignment.withdrawn'`, [assignmentId]))[0].payload).toMatchObject({ reason: 'booking_rescheduled' });
    // the booking is back in the dispatch queue and can be assigned again for the NEW window
    const again = await assigned(id);
    expect((await q(`SELECT starts_at FROM booking_assignments WHERE id = $1`, [again.assignmentId]))[0].starts_at.getTime()).toBe(new Date(after.scheduled_start_at).getTime());
    expect((await trip(id)).trip_status).toBe('driver_accepted');
  });

  it('a reschedule that fails changes nothing: the assignment, trip, booking and inventory stay exactly as they were', async () => {
    const id = await confirmedBooking(96);
    const { assignmentId } = await assigned(id);
    const snap = async () => ({ b: await booking(id), t: await trip(id), res: await reservations(id), a: (await q(`SELECT status FROM booking_assignments WHERE id = $1`, [assignmentId]))[0].status, m: await money(id) });
    const before = await snap();
    // 1. no vehicle can be promised for the new dates
    await q(`UPDATE inventory_pools SET sellable_units = 0 WHERE service_area_id = $1`, [W.areaId]);
    const noRoom = await call(cust.access, 'POST', `/bookings/${id}/reschedule`, { newPickupAt: at(130) });
    expect(noRoom.status).toBe(409); expect(codeOf(noRoom)).toContain('INVENTORY_UNAVAILABLE');
    await q(`UPDATE inventory_pools SET sellable_units = 6 WHERE service_area_id = $1`, [W.areaId]);
    // 2. the new time is in the past, 3. the new time equals the current one
    expect(codeOf(await call(cust.access, 'POST', `/bookings/${id}/reschedule`, { newPickupAt: at(-5) }))).toContain('PICKUP_PASSED');
    expect(codeOf(await call(cust.access, 'POST', `/bookings/${id}/reschedule`, { newPickupAt: new Date(before.b.scheduled_start_at).toISOString() }))).toContain('NO_CHANGE');
    expect(await snap()).toEqual(before);
    expect(await q(`SELECT 1 FROM booking_change_requests WHERE booking_id = $1`, [id])).toHaveLength(0);
  });

  it('a failure in the middle of applying the change (after the booking was already moved) rolls everything back, including the swapped inventory', async () => {
    const id = await confirmedBooking(96);
    const { assignmentId } = await assigned(id);
    const before = { b: await booking(id), t: await trip(id), res: await reservations(id) };
    // make the LAST step fail: an audit/outbox failure must undo the whole reschedule
    await q(`CREATE FUNCTION fn_t15_fail_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_type = 'booking.rescheduled' THEN RAISE EXCEPTION 't15 injected failure'; END IF; RETURN NEW; END $$`);
    await q(`CREATE TRIGGER trg_t15_fail_outbox BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION fn_t15_fail_outbox()`);
    try {
      const r = await call(cust.access, 'POST', `/bookings/${id}/reschedule`, { newPickupAt: at(120) });
      expect(r.status).toBeGreaterThanOrEqual(500);
    } finally {
      await q(`DROP TRIGGER IF EXISTS trg_t15_fail_outbox ON outbox_events`); await q(`DROP FUNCTION IF EXISTS fn_t15_fail_outbox()`);
    }
    expect(await booking(id)).toEqual(before.b);
    expect(await trip(id)).toEqual(before.t);
    expect(await reservations(id)).toEqual(before.res);
    expect((await q(`SELECT status FROM booking_assignments WHERE id = $1`, [assignmentId]))[0].status).toBe('accepted');
    expect(await q(`SELECT 1 FROM booking_change_requests WHERE booking_id = $1`, [id])).toHaveLength(0);
    expect(await q(`SELECT 1 FROM pg_trigger WHERE tgname = 'trg_t15_fail_outbox'`)).toHaveLength(0); // the fault injection is gone
  });

  it('a reschedule that needs a fee leaves the original assignment, trip, dates and inventory untouched until the fee is verified', async () => {
    const id = await confirmedBooking(48);
    const { assignmentId } = await assigned(id);
    const before = { b: await booking(id), t: await trip(id), res: await reservations(id) };
    const r = await call(cust.access, 'POST', `/bookings/${id}/reschedule`, { newPickupAt: at(60) });
    expect(r.status).toBe(201);
    const ch = (await q(`SELECT id, status, amount_due_minor FROM booking_change_requests WHERE booking_id = $1`, [id]))[0];
    expect(ch).toMatchObject({ status: 'pending_payment', amount_due_minor: '5000' });
    expect(await booking(id)).toEqual(before.b);
    expect(await trip(id)).toEqual(before.t);
    expect((await q(`SELECT status FROM booking_assignments WHERE id = $1`, [assignmentId]))[0].status).toBe('accepted');
    expect((await reservations(id))).toEqual(before.res); // the new window is only HELD, not reserved
    // the unpaid fee cannot apply the change, and the failed attempt closes nothing
    await expect(ctx.ds.transaction((m) => ctx.app.get(BookingChangeService).applyChange(m, ch.id, { type: 'system', userId: null }, {}, { verifyPayment: true }))).rejects.toThrow(/PAYMENT_INSUFFICIENT/);
    expect((await q(`SELECT status FROM booking_assignments WHERE id = $1`, [assignmentId]))[0].status).toBe('accepted');
    expect((await trip(id)).trip_status).toBe('driver_accepted');
    // the driver can still run the assignment in the meantime
    expect((await call(disp.access, 'GET', `/admin/assignments/${assignmentId}`)).data.status).toBe('accepted');
  });

  it('once the fee is paid the change applies atomically: the old commitment is replaced, the new window secured, and the booking is dispatchable again', async () => {
    const id = await confirmedBooking(48);
    const { assignmentId } = await assigned(id);
    const newPickup = at(60);
    expect((await call(cust.access, 'POST', `/bookings/${id}/reschedule`, { newPickupAt: newPickup })).status).toBe(201);
    const ch = (await q(`SELECT id, amount_due_minor FROM booking_change_requests WHERE booking_id = $1`, [id]))[0];
    // the fee is captured and allocated to the change (synthetic amounts; the Phase 14 payment flow itself is tested elsewhere)
    const order = (await q(`INSERT INTO payment_orders (booking_id, purpose, amount_minor, currency, provider, provider_order_id, change_request_id) VALUES ($1,'change',$2,'INR','testpay',$3,$4) RETURNING id`, [id, ch.amount_due_minor, `order_${rnd()}`, ch.id]))[0].id;
    const tx = await f().capture(order, Number(ch.amount_due_minor));
    await q(`INSERT INTO payment_allocations (payment_transaction_id, booking_id, allocation_type, amount_minor) VALUES ($1,$2,'change',$3)`, [tx, id, ch.amount_due_minor]);
    await ctx.ds.transaction((m) => ctx.app.get(BookingChangeService).applyChange(m, ch.id, { type: 'system', userId: null }, {}, { verifyPayment: true }));
    expect(new Date((await booking(id)).scheduled_start_at).getTime()).toBe(new Date(newPickup).getTime());
    expect((await q(`SELECT status FROM booking_change_requests WHERE id = $1`, [ch.id]))[0].status).toBe('applied');
    expect((await q(`SELECT status FROM booking_assignments WHERE id = $1`, [assignmentId]))[0].status).toBe('withdrawn');
    expect(await trip(id)).toMatchObject({ trip_status: 'scheduled', current_assignment_id: null });
    expect(await reservations(id)).toEqual(['confirmed', 'released']);
  });

  it('cannot bypass the trip-start restriction: once the trip is in progress a reschedule is refused and nothing moves', async () => {
    const id = await confirmedBooking(96);
    const { drv } = await assigned(id);
    const t0 = await trip(id);
    // run the trip to in_progress through the driver API (code read as the customer)
    expect((await call(drv.access, 'POST', `/driver/trips/${t0.id}/en-route`)).status).toBe(200);
    expect((await call(drv.access, 'POST', `/driver/trips/${t0.id}/arrived`)).status).toBe(200);
    const code = (await call(cust.access, 'GET', `/trips/booking/${id}/pickup-code`)).data.code as string;
    expect((await call(drv.access, 'POST', `/driver/trips/${t0.id}/start`, { code })).status).toBe(200);
    const before = { b: await booking(id), res: await reservations(id), t: (await trip(id)).trip_status };
    const r = await call(cust.access, 'POST', `/bookings/${id}/reschedule`, { newPickupAt: at(130) });
    expect(r.status).toBe(409); expect(codeOf(r)).toContain('TRIP_IN_PROGRESS');
    expect(await booking(id)).toEqual(before.b);
    expect(await reservations(id)).toEqual(before.res);
    expect((await trip(id)).trip_status).toBe('in_progress');
    expect(await q(`SELECT 1 FROM booking_change_requests WHERE booking_id = $1 AND status = 'applied'`, [id])).toHaveLength(0);
  });

  it('concurrent assignment and rescheduling never leave a live assignment for a window the booking no longer has', async () => {
    for (let i = 0; i < 4; i++) {
      const id = await confirmedBooking(200 + i * 40); // its own window: the test world has a fixed number of vehicles
      const drv = await newDriver(ctx); const vehicleId = await readyVehicle(ctx, W.categoryId);
      const target = at(222 + i * 40); // computed once: at() is relative to now
      const [assign, resched] = await Promise.all([
        call(disp.access, 'POST', `/admin/dispatch/bookings/${id}/assignments`, { driverId: drv.driverId, vehicleId }),
        call(cust.access, 'POST', `/bookings/${id}/reschedule`, { newPickupAt: target }),
      ]);
      expect([201, 409, 422]).toContain(assign.status);
      expect([201, 409]).toContain(resched.status);
      const b = await booking(id);
      const live = await q(`SELECT id, starts_at, ends_at FROM booking_assignments WHERE booking_id = $1 AND status IN ('offered','accepted')`, [id]);
      expect(live.length).toBeLessThanOrEqual(1);
      for (const a of live) { expect(new Date(a.starts_at).getTime()).toBe(new Date(b.scheduled_start_at).getTime()); expect(new Date(a.ends_at).getTime()).toBe(new Date(b.scheduled_end_at).getTime()); }
      const t = await trip(id);
      if (t) {
        expect(new Date(t.scheduled_start_at).getTime()).toBe(new Date(b.scheduled_start_at).getTime());
        if (live.length) expect(t.current_assignment_id).toBe(live[0].id); else expect(t.current_assignment_id).toBeNull();
      }
      const res = await reservations(id);
      expect(res.filter((s: string) => s === 'confirmed')).toHaveLength(1); // one confirmed reservation, always
      if (resched.status === 201) expect(new Date(b.scheduled_start_at).getTime()).toBe(new Date(target).getTime());
    }
  });
});
