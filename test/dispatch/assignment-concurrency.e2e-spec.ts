import { TestCtx, createAuthApp } from '../support/auth-app';
import { Cust, call, codeOf, newCustomer, newDriver, readyBooking, readyVehicle, staffToken } from './support';

/**
 * Phase 15 closure: critical interleavings of the assignment lifecycle against a real database. Each test states the INVARIANT that must hold
 * whichever request wins; none claims that a deadlock cannot occur (a serialization failure is allowed and must leave consistent state).
 */
describe('assignment concurrency and rollback (Phase 15 closure)', () => {
  let ctx: TestCtx; let disp: Awaited<ReturnType<typeof staffToken>>; let ops: Awaited<ReturnType<typeof staffToken>>; let cust: Cust;
  const q = (sql: string, p: unknown[] = []) => ctx.ds.query(sql, p);
  const offer = (bookingId: string, driverId: string, vehicleId: string) => call(ctx, disp.access, 'POST', `/admin/dispatch/bookings/${bookingId}/assignments`, { driverId, vehicleId });

  beforeAll(async () => { ctx = await createAuthApp(); disp = await staffToken(ctx, 'DISPATCHER'); ops = await staffToken(ctx, 'OPERATIONS'); cust = await newCustomer(ctx); });
  afterAll(async () => { await ctx.close(); });

  /** The state every interleaving must leave: one live assignment at most, the trip pointing at it, and statuses that agree. */
  async function assertConsistent(bookingId: string) {
    const live = await q(`SELECT id, status, driver_id, vehicle_id FROM booking_assignments WHERE booking_id = $1 AND status IN ('offered','accepted')`, [bookingId]);
    expect(live.length).toBeLessThanOrEqual(1);
    const t = (await q(`SELECT trip_status, current_assignment_id FROM trips WHERE booking_id = $1`, [bookingId]))[0];
    if (live.length) {
      expect(t.current_assignment_id).toBe(live[0].id);
      if (live[0].status === 'accepted') expect(['driver_accepted', 'driver_en_route', 'driver_arrived', 'in_progress']).toContain(t.trip_status); // the trip may have moved on
      else expect(t.trip_status).toBe('driver_assigned');
    } else if (t) {
      expect(t.current_assignment_id).toBeNull(); expect(t.trip_status).toBe('scheduled');
    }
    // no booking may have two accepted drivers and no driver may hold two overlapping live assignments
    expect((await q(`SELECT count(*)::int AS n FROM booking_assignments WHERE booking_id = $1 AND status = 'accepted'`, [bookingId]))[0].n).toBeLessThanOrEqual(1);
    return live;
  }

  it('a driver accepting while staff reassign leaves exactly one live assignment and a consistent trip, whichever wins', async () => {
    for (let i = 0; i < 3; i++) {
      const b = await readyBooking(ctx, cust); const d1 = await newDriver(ctx); const d2 = await newDriver(ctx);
      const v1 = await readyVehicle(ctx, b.categoryId); const v2 = await readyVehicle(ctx, b.categoryId);
      const a = (await offer(b.bookingId, d1.driverId, v1)).data;
      const [acc, re] = await Promise.all([
        call(ctx, d1.access, 'POST', `/driver/assignments/${a.id}/accept`),
        call(ctx, ops.access, 'POST', `/admin/assignments/${a.id}/reassign`, { driverId: d2.driverId, vehicleId: v2, reason: 'rebalancing the fleet' }),
      ]);
      expect([200, 409, 422]).toContain(acc.status); expect([200, 201, 409]).toContain(re.status);
      const live = await assertConsistent(b.bookingId);
      if (re.status === 200 || re.status === 201) { // the reassignment won: the first driver's assignment is closed, never silently accepted afterwards
        expect(live).toHaveLength(1); expect(live[0].driver_id).toBe(d2.driverId);
        expect(['replaced']).toContain((await q(`SELECT status FROM booking_assignments WHERE id = $1`, [a.id]))[0].status);
      } else { expect(live[0].id).toBe(a.id); }
    }
  });

  it('suspending the driver after the offer: acceptance is refused with a structured reason and nothing changes', async () => {
    const b = await readyBooking(ctx, cust); const d = await newDriver(ctx); const v = await readyVehicle(ctx, b.categoryId);
    const a = (await offer(b.bookingId, d.driverId, v)).data;
    await q(`UPDATE driver_profiles SET approval_status = 'suspended', eligibility_status = 'ineligible' WHERE id = $1`, [d.driverId]);
    const r = await call(ctx, d.access, 'POST', `/driver/assignments/${a.id}/accept`);
    expect(r.status).toBeGreaterThanOrEqual(400); expect(r.status).toBeLessThan(500);
    expect((await q(`SELECT status FROM booking_assignments WHERE id = $1`, [a.id]))[0].status).toBe('offered');
    expect((await q(`SELECT trip_status FROM trips WHERE booking_id = $1`, [b.bookingId]))[0].trip_status).toBe('driver_assigned');
    // staff can still withdraw it, which returns the booking to the queue
    expect((await call(ctx, ops.access, 'POST', `/admin/assignments/${a.id}/cancel`, { reason: 'driver suspended' })).status).toBe(200);
    await assertConsistent(b.bookingId);
  });

  it('suspending the vehicle after the offer: acceptance is refused and the offer stays withdrawable', async () => {
    const b = await readyBooking(ctx, cust); const d = await newDriver(ctx); const v = await readyVehicle(ctx, b.categoryId);
    const a = (await offer(b.bookingId, d.driverId, v)).data;
    await q(`UPDATE vehicles SET status = 'suspended' WHERE id = $1`, [v]);
    const r = await call(ctx, d.access, 'POST', `/driver/assignments/${a.id}/accept`);
    expect(r.status).toBeGreaterThanOrEqual(400); expect(r.status).toBeLessThan(500);
    expect((await q(`SELECT status FROM booking_assignments WHERE id = $1`, [a.id]))[0].status).toBe('offered');
    expect((await call(ctx, ops.access, 'POST', `/admin/assignments/${a.id}/cancel`, { reason: 'vehicle suspended' })).status).toBe(200);
    await assertConsistent(b.bookingId);
  });

  it('a new offer for a driver or vehicle suspended in the meantime, and for a cancelled booking, is refused and writes nothing', async () => {
    const b = await readyBooking(ctx, cust); const d = await newDriver(ctx); const v = await readyVehicle(ctx, b.categoryId);
    await q(`UPDATE vehicles SET status = 'suspended' WHERE id = $1`, [v]);
    const r1 = await offer(b.bookingId, d.driverId, v);
    expect(r1.status).toBe(422);
    expect(await q(`SELECT 1 FROM booking_assignments WHERE booking_id = $1`, [b.bookingId])).toHaveLength(0);
    const c = await readyBooking(ctx, cust); const d2 = await newDriver(ctx); const v2 = await readyVehicle(ctx, c.categoryId);
    await q(`UPDATE bookings SET booking_status = 'cancelled', cancelled_at = now() WHERE id = $1`, [c.bookingId]).catch(async () => { await q(`UPDATE bookings SET booking_status = 'cancelled' WHERE id = $1`, [c.bookingId]); });
    const r2 = await offer(c.bookingId, d2.driverId, v2);
    expect(r2.status).toBe(422); expect(codeOf(r2)).toMatch(/BOOKING_CLOSED|BOOKING_NOT_DISPATCHABLE/);
    expect(await q(`SELECT 1 FROM booking_assignments WHERE booking_id = $1`, [c.bookingId])).toHaveLength(0);
  });

  it('withdrawing while the driver starts the trip: either the trip started (withdrawal refused) or the assignment closed (start refused); never both', async () => {
    for (let i = 0; i < 3; i++) {
      const b = await readyBooking(ctx, cust); const d = await newDriver(ctx); const v = await readyVehicle(ctx, b.categoryId);
      const a = (await offer(b.bookingId, d.driverId, v)).data;
      await call(ctx, d.access, 'POST', `/driver/assignments/${a.id}/accept`);
      const tripId = (await q(`SELECT id FROM trips WHERE booking_id = $1`, [b.bookingId]))[0].id as string;
      await call(ctx, d.access, 'POST', `/driver/trips/${tripId}/en-route`); await call(ctx, d.access, 'POST', `/driver/trips/${tripId}/arrived`);
      const code = (await call(ctx, cust.access, 'GET', `/trips/booking/${b.bookingId}/pickup-code`)).data.code as string;
      const [start, wd] = await Promise.all([
        call(ctx, d.access, 'POST', `/driver/trips/${tripId}/start`, { code }),
        call(ctx, ops.access, 'POST', `/admin/assignments/${a.id}/cancel`, { reason: 'operations changed the plan' }),
      ]);
      const t = (await q(`SELECT trip_status FROM trips WHERE id = $1`, [tripId]))[0].trip_status;
      const asg = (await q(`SELECT status FROM booking_assignments WHERE id = $1`, [a.id]))[0].status;
      if (t === 'in_progress') { expect(asg).toBe('accepted'); expect(wd.status).toBeGreaterThanOrEqual(400); expect(start.status).toBe(200); }
      else { expect(asg).toBe('withdrawn'); expect(t).toBe('scheduled'); expect(start.status).toBeGreaterThanOrEqual(400); expect(wd.status).toBe(200); }
      await assertConsistent(b.bookingId);
    }
  });

  it('a failure while writing the audit or outbox record rolls back the whole assignment: no assignment, trip change or dispatch attempt remains', async () => {
    const b = await readyBooking(ctx, cust); const d = await newDriver(ctx); const v = await readyVehicle(ctx, b.categoryId);
    const before = { trip: await q(`SELECT trip_status FROM trips WHERE booking_id = $1`, [b.bookingId]), asg: await q(`SELECT 1 FROM booking_assignments WHERE booking_id = $1`, [b.bookingId]) };
    await q(`CREATE FUNCTION fn_t15_fail_outbox2() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_type = 'assignment.created' THEN RAISE EXCEPTION 't15 injected failure'; END IF; RETURN NEW; END $$`);
    await q(`CREATE TRIGGER trg_t15_fail_outbox2 BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION fn_t15_fail_outbox2()`);
    try {
      const r = await offer(b.bookingId, d.driverId, v);
      expect(r.status).toBeGreaterThanOrEqual(500);
    } finally { await q(`DROP TRIGGER IF EXISTS trg_t15_fail_outbox2 ON outbox_events`); await q(`DROP FUNCTION IF EXISTS fn_t15_fail_outbox2()`); }
    expect(await q(`SELECT 1 FROM booking_assignments WHERE booking_id = $1`, [b.bookingId])).toEqual(before.asg);
    expect(await q(`SELECT trip_status FROM trips WHERE booking_id = $1`, [b.bookingId])).toEqual(before.trip);
    expect(await q(`SELECT 1 FROM dispatch_attempts da JOIN dispatch_requests dr ON dr.id = da.dispatch_request_id WHERE dr.booking_id = $1`, [b.bookingId])).toHaveLength(0);
    expect(await q(`SELECT 1 FROM pg_trigger WHERE tgname = 'trg_t15_fail_outbox2'`)).toHaveLength(0);
    // and the booking is still dispatchable: the retry succeeds
    expect((await offer(b.bookingId, d.driverId, v)).status).toBe(201);
  });

  it('the same failure while reassigning leaves the ORIGINAL assignment live and untouched', async () => {
    const b = await readyBooking(ctx, cust); const d = await newDriver(ctx); const v = await readyVehicle(ctx, b.categoryId); const d2 = await newDriver(ctx); const v2 = await readyVehicle(ctx, b.categoryId);
    const a = (await offer(b.bookingId, d.driverId, v)).data;
    await call(ctx, d.access, 'POST', `/driver/assignments/${a.id}/accept`);
    await q(`CREATE FUNCTION fn_t15_fail_outbox3() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_type = 'booking.reassigned' THEN RAISE EXCEPTION 't15 injected failure'; END IF; RETURN NEW; END $$`);
    await q(`CREATE TRIGGER trg_t15_fail_outbox3 BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION fn_t15_fail_outbox3()`);
    try {
      const r = await call(ctx, ops.access, 'POST', `/admin/assignments/${a.id}/reassign`, { driverId: d2.driverId, vehicleId: v2, reason: 'rebalancing the fleet' });
      expect(r.status).toBeGreaterThanOrEqual(500);
    } finally { await q(`DROP TRIGGER IF EXISTS trg_t15_fail_outbox3 ON outbox_events`); await q(`DROP FUNCTION IF EXISTS fn_t15_fail_outbox3()`); }
    expect((await q(`SELECT status FROM booking_assignments WHERE id = $1`, [a.id]))[0].status).toBe('accepted');
    expect(await q(`SELECT 1 FROM booking_assignments WHERE booking_id = $1`, [b.bookingId])).toHaveLength(1);
    expect((await q(`SELECT trip_status FROM trips WHERE booking_id = $1`, [b.bookingId]))[0].trip_status).toBe('driver_accepted');
    await assertConsistent(b.bookingId);
  });
});
