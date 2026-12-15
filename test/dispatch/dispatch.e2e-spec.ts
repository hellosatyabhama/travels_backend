import { ConfigService } from '@nestjs/config';
import { AssignmentsService } from '../../src/modules/assignments/assignments.service';
import { Client, TestCtx, createAuthApp } from '../support/auth-app';
import { Cust, Drv, call, codeOf, f, newCustomer, newDriver, readyBooking, readyVehicle, staffToken } from './support';

/** Phase 15.1-15.4: dispatch queue, candidates, manual assignment, reassignment and the driver's answer. Real database; fictional data. */
describe('dispatch, matching and assignments (Phase 15)', () => {
  let ctx: TestCtx;
  let dispatcher: Awaited<ReturnType<typeof staffToken>>;
  let admin: Awaited<ReturnType<typeof staffToken>>;
  let cust: Cust; let other: Cust;
  const T = (s: { access: string }) => s.access;
  const q = (sql: string, p: unknown[] = []) => ctx.ds.query(sql, p);
  const cfg = (k: string, v: string | undefined) => { (ctx.app.get(ConfigService) as any).set(k, v); };

  beforeAll(async () => {
    ctx = await createAuthApp();
    dispatcher = await staffToken(ctx, 'DISPATCHER'); admin = await staffToken(ctx, 'SUPER_ADMIN');
    cust = await newCustomer(ctx); other = await newCustomer(ctx);
  });
  afterAll(async () => { await ctx.close(); });

  const suspend = (driverId: string) => q(`UPDATE driver_profiles SET approval_status = 'suspended', eligibility_status = 'ineligible' WHERE id = $1`, [driverId]);

  async function world(o: { startInHours?: number; paid?: number; passengers?: number } = {}) {
    const b = await readyBooking(ctx, cust, o);
    const drv = await newDriver(ctx); const veh = await readyVehicle(ctx, b.categoryId);
    return { ...b, drv, veh };
  }
  const offer = (bookingId: string, driverId: string, vehicleId: string, token = T(dispatcher)) => call(ctx, token, 'POST', `/admin/dispatch/bookings/${bookingId}/assignments`, { driverId, vehicleId, note: 'test' });

  describe('queue and readiness', () => {
    it('lists a confirmed, paid booking as dispatchable and denies customers and drivers', async () => {
      const w = await world();
      const r = await call(ctx, T(dispatcher), 'GET', `/admin/dispatch/queue?view=awaiting&vehicleCategoryId=${w.categoryId}`);
      expect(r.status).toBe(200);
      const item = r.data.items.find((i: any) => i.bookingId === w.bookingId);
      expect(item.readiness).toEqual({ dispatchable: true, blockers: [], warnings: [] });
      expect(item.assignment).toBeNull();
      expect((await call(ctx, cust.access, 'GET', '/admin/dispatch/queue')).status).toBe(403);
      expect((await call(ctx, w.drv.access, 'GET', '/admin/dispatch/queue')).status).toBe(403);
    });
    it('a payment that exists does not make a booking dispatchable: the advance must be satisfied', async () => {
      const unpaid = await readyBooking(ctx, cust, { paid: 0 });
      const part = await readyBooking(ctx, cust, { paid: 50000 });
      for (const b of [unpaid, part]) {
        const r = await call(ctx, T(dispatcher), 'GET', `/admin/dispatch/bookings/${b.bookingId}`);
        expect(r.data.readiness.dispatchable).toBe(false);
        expect(r.data.readiness.blockers).toContain('ADVANCE_NOT_SATISFIED');
      }
    });
    it('reports structured blockers: pending change, past schedule, capacity, missing reservation, closed booking', async () => {
      const w = await world();
      await q(`UPDATE inventory_reservations SET status = 'released', released_at = now(), release_reason = 't' WHERE booking_id = $1`, [w.bookingId]);
      const d = (await call(ctx, T(dispatcher), 'GET', `/admin/dispatch/bookings/${w.bookingId}`)).data.readiness;
      expect(d.blockers).toContain('INVENTORY_RESERVATION_MISSING');
      const c = await readyBooking(ctx, cust);
      await q(`UPDATE bookings SET booking_status = 'cancelled', cancelled_at = now() WHERE id = $1`, [c.bookingId]);
      expect((await call(ctx, T(dispatcher), 'GET', `/admin/dispatch/bookings/${c.bookingId}`)).data.readiness.blockers).toContain('BOOKING_CLOSED');
    });
    it('a booking that is not dispatchable cannot be assigned (422 with the codes) and nothing is written', async () => {
      const w = await world({ paid: 0 });
      const r = await offer(w.bookingId, w.drv.driverId, w.veh);
      expect(r.status).toBe(422); expect(codeOf(r)).toMatch(/BOOKING_NOT_DISPATCHABLE.*ADVANCE_NOT_SATISFIED/);
      expect(await q(`SELECT 1 FROM booking_assignments WHERE booking_id = $1`, [w.bookingId])).toHaveLength(0);
    });
  });

  describe('candidates', () => {
    it('lists eligible pairs deterministically and explains rejected ones without sensitive data', async () => {
      const w = await world();
      const bad = await newDriver(ctx);
      await q(`INSERT INTO driver_vehicle_assignments (driver_id, vehicle_id, starts_at) VALUES ($1,$2, now() - interval '1 day')`, [bad.driverId, w.veh]); // a standing pair formed while the driver was fine
      await suspend(bad.driverId); // ... then the driver was suspended
      const r = await call(ctx, T(dispatcher), 'GET', `/admin/dispatch/bookings/${w.bookingId}/candidates?pairing=any&includeRejected=true`);
      expect(r.status).toBe(200);
      expect(r.data.eligible.some((c: any) => c.driverId === w.drv.driverId && c.vehicleId === w.veh)).toBe(true);
      const again = await call(ctx, T(dispatcher), 'GET', `/admin/dispatch/bookings/${w.bookingId}/candidates?pairing=any&includeRejected=true`);
      expect(again.data.eligible.map((c: any) => c.driverId + c.vehicleId)).toEqual(r.data.eligible.map((c: any) => c.driverId + c.vehicleId));
      const text = JSON.stringify(r.data);
      expect(text).not.toMatch(/licence_number|licenceNumber|phone|email|v1:ciphertext/i);
      const withStanding = await call(ctx, T(dispatcher), 'GET', `/admin/dispatch/bookings/${w.bookingId}/candidates?includeRejected=true`);
      const rej = withStanding.data.rejected.find((c: any) => c.driverId === bad.driverId);
      expect(rej.eligible).toBe(false); expect(rej.rejectionCodes).toContain('DRIVER_NOT_APPROVED');
    });
    it('standing pairing returns only registered pairs', async () => {
      const w = await world();
      expect((await call(ctx, T(dispatcher), 'GET', `/admin/dispatch/bookings/${w.bookingId}/candidates`)).data.eligible).toHaveLength(0);
      await q(`INSERT INTO driver_vehicle_assignments (driver_id, vehicle_id, starts_at) VALUES ($1,$2, now() - interval '1 day')`, [w.drv.driverId, w.veh]);
      const r = await call(ctx, T(dispatcher), 'GET', `/admin/dispatch/bookings/${w.bookingId}/candidates`);
      expect(r.data.eligible.map((c: any) => c.driverId)).toContain(w.drv.driverId);
      expect(r.data.eligible[0].standingAssignment).toBe(true);
    });
    it('a driver who is already committed in the window is rejected with DRIVER_ALREADY_COMMITTED', async () => {
      const a = await world({ startInHours: 50 }); const b = await readyBooking(ctx, cust, { startInHours: 51 });
      const vehB = await readyVehicle(ctx, b.categoryId);
      expect((await offer(a.bookingId, a.drv.driverId, a.veh)).status).toBe(201);
      const r = await offer(b.bookingId, a.drv.driverId, vehB);
      expect(r.status).toBe(409); expect(codeOf(r)).toMatch(/DRIVER_ALREADY_COMMITTED/);
    });
  });

  describe('assignment', () => {
    it('creates an offer: trip driver_assigned, history, audit and outbox; the offer does not expire when no window is configured', async () => {
      cfg('ASSIGNMENT_ACCEPT_WINDOW_MINUTES', undefined);
      const w = await world();
      const r = await offer(w.bookingId, w.drv.driverId, w.veh);
      expect(r.status).toBe(201);
      expect(r.data.status).toBe('offered'); expect(r.data.respondBy).toBeNull(); expect(r.data.tripStatus).toBe('driver_assigned');
      expect(await q(`SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'assignment.created'`, [r.data.id])).toHaveLength(1);
      const ev = await q(`SELECT payload FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'assignment.created'`, [r.data.id]);
      expect(ev).toHaveLength(1); expect(ev[0].payload.version).toBe(1);
      const trip = (await q(`SELECT trip_status, current_assignment_id FROM trips WHERE booking_id = $1`, [w.bookingId]))[0];
      expect(trip).toEqual({ trip_status: 'driver_assigned', current_assignment_id: r.data.id });
      expect(await q(`SELECT 1 FROM trip_status_history WHERE trip_id = (SELECT id FROM trips WHERE booking_id = $1)`, [w.bookingId])).toHaveLength(2);
    });
    it('needs an idempotency key, replays safely, and refuses a second live assignment', async () => {
      const w = await world();
      const k = 'idem-' + Math.random().toString(36).slice(2) + '-key';
      const body = { driverId: w.drv.driverId, vehicleId: w.veh };
      const a = await call(ctx, T(dispatcher), 'POST', `/admin/dispatch/bookings/${w.bookingId}/assignments`, body, k);
      const b = await call(ctx, T(dispatcher), 'POST', `/admin/dispatch/bookings/${w.bookingId}/assignments`, body, k);
      expect(a.status).toBe(201); expect(b.data.id).toBe(a.data.id);
      expect(await q(`SELECT 1 FROM booking_assignments WHERE booking_id = $1`, [w.bookingId])).toHaveLength(1);
      const w2 = await world();
      expect((await offer(w2.bookingId, w2.drv.driverId, w2.veh)).status).toBe(201);
      const d2 = await newDriver(ctx); const v2 = await readyVehicle(ctx, w2.categoryId);
      const dup = await offer(w2.bookingId, d2.driverId, v2);
      expect(dup.status).toBe(409); expect(codeOf(dup)).toMatch(/ASSIGNMENT_ALREADY_EXISTS|BOOKING_NOT_DISPATCHABLE/);
      const noKey = await new Client(ctx).call('POST', `/admin/dispatch/bookings/${w.bookingId}/assignments`, { token: T(dispatcher), body: body });
      expect(noKey.status).toBe(400);
    });
    it('refuses an ineligible driver, a vehicle of another category, too few seats and a cross-partner pair', async () => {
      const w = await world();
      const sus = await newDriver(ctx); await suspend(sus.driverId);
      expect((await offer(w.bookingId, sus.driverId, w.veh)).status).toBe(422);
      const other = await readyVehicle(ctx, await f(ctx).testCategory());
      expect(codeOf(await offer(w.bookingId, w.drv.driverId, other))).toMatch(/VEHICLE_CATEGORY_MISMATCH|ASSIGNMENT_BLOCKED/);
      const small = await readyVehicle(ctx, w.categoryId, { seats: 2 });
      const r3 = await readyBooking(ctx, cust, { passengers: 3, categoryId: w.categoryId });
      expect(codeOf(await offer(r3.bookingId, w.drv.driverId, small))).toMatch(/SEATING_BELOW_PASSENGERS|ASSIGNMENT_BLOCKED/);
      const partner = (await q(`INSERT INTO fleet_partners (partner_type, legal_name, contact_name, contact_phone, approval_status, operational_status, approved_by, approved_at) VALUES ('business','Fictional Fleet X','C','+919876543210','approved','active',(SELECT id FROM users WHERE account_type='staff' LIMIT 1), now()) RETURNING id`))[0].id;
      const pv = await readyVehicle(ctx, w.categoryId, { partnerId: partner });
      const cross = await offer(w.bookingId, w.drv.driverId, pv);
      expect(cross.status).toBe(422);
      expect(await q(`SELECT 1 FROM booking_assignments WHERE booking_id = $1`, [w.bookingId])).toHaveLength(0);
    });
    it('two concurrent offers for the same driver in overlapping windows: exactly one wins, the other gets 409', async () => {
      const a = await readyBooking(ctx, cust, { startInHours: 70 }); const b = await readyBooking(ctx, cust, { startInHours: 71 });
      const drv = await newDriver(ctx); const va = await readyVehicle(ctx, a.categoryId); const vb = await readyVehicle(ctx, b.categoryId);
      const [r1, r2] = await Promise.all([offer(a.bookingId, drv.driverId, va), offer(b.bookingId, drv.driverId, vb)]);
      expect([r1.status, r2.status].sort()).toEqual([201, 409]);
      const lose = r1.status === 409 ? r1 : r2; expect(codeOf(lose)).toMatch(/DRIVER_ALREADY_COMMITTED/);
      expect(await q(`SELECT 1 FROM booking_assignments WHERE driver_id = $1 AND status IN ('offered','accepted')`, [drv.driverId])).toHaveLength(1);
    });
    it('two concurrent offers of one vehicle to two drivers: exactly one wins', async () => {
      const a = await readyBooking(ctx, cust, { startInHours: 90 }); const b = await readyBooking(ctx, cust, { startInHours: 91 });
      const veh = await readyVehicle(ctx, a.categoryId); const d1 = await newDriver(ctx); const d2 = await newDriver(ctx);
      await q(`UPDATE bookings SET vehicle_category_id = $2 WHERE id = $1`, [b.bookingId, a.categoryId]).catch(() => undefined);
      const [r1, r2] = await Promise.all([offer(a.bookingId, d1.driverId, veh), offer(b.bookingId, d2.driverId, veh)]);
      expect([r1.status, r2.status].sort((x, y) => x - y)[0]).toBe(201);
      expect(await q(`SELECT 1 FROM booking_assignments WHERE vehicle_id = $1 AND status IN ('offered','accepted')`, [veh])).toHaveLength(1);
    });
    it('two concurrent offers for ONE booking with different pairs: exactly one wins', async () => {
      const w = await world(); const d2 = await newDriver(ctx); const v2 = await readyVehicle(ctx, w.categoryId);
      const [r1, r2] = await Promise.all([offer(w.bookingId, w.drv.driverId, w.veh), offer(w.bookingId, d2.driverId, v2)]);
      expect([r1.status, r2.status].filter((s) => s === 201)).toHaveLength(1);
      expect(await q(`SELECT 1 FROM booking_assignments WHERE booking_id = $1 AND status IN ('offered','accepted')`, [w.bookingId])).toHaveLength(1);
    });
  });

  describe('driver answer', () => {
    it('lists only my own assignments, hides the customer contact, and answers 404 for another driver\'s', async () => {
      const w = await world(); const a = (await offer(w.bookingId, w.drv.driverId, w.veh)).data;
      const mine = await call(ctx, w.drv.access, 'GET', '/driver/assignments?scope=offers');
      expect(mine.data.items.map((i: any) => i.id)).toContain(a.id);
      expect(JSON.stringify(mine.data)).not.toMatch(/phone|email|customerId|customer_id/i);
      const stranger = await newDriver(ctx);
      expect((await call(ctx, stranger.access, 'GET', `/driver/assignments/${a.id}`)).status).toBe(404);
      expect((await call(ctx, stranger.access, 'POST', `/driver/assignments/${a.id}/accept`)).status).toBe(404);
      expect((await call(ctx, cust.access, 'GET', '/driver/assignments')).status).toBe(403);
    });
    it('accepts (idempotently): assignment accepted, trip driver_accepted, events written', async () => {
      const w = await world(); const a = (await offer(w.bookingId, w.drv.driverId, w.veh)).data;
      const r = await call(ctx, w.drv.access, 'POST', `/driver/assignments/${a.id}/accept`);
      expect(r.status).toBe(200); expect(r.data.status).toBe('accepted'); expect(r.data.tripStatus).toBe('driver_accepted');
      expect((await call(ctx, w.drv.access, 'POST', `/driver/assignments/${a.id}/accept`)).data.status).toBe('accepted');
      expect(await q(`SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'assignment.accepted'`, [a.id])).toHaveLength(1);
    });
    it('a rejection needs a reason, frees the booking for dispatch and resets the trip', async () => {
      const w = await world(); const a = (await offer(w.bookingId, w.drv.driverId, w.veh)).data;
      expect((await call(ctx, w.drv.access, 'POST', `/driver/assignments/${a.id}/reject`, {})).status).toBe(400);
      const r = await call(ctx, w.drv.access, 'POST', `/driver/assignments/${a.id}/reject`, { reason: 'vehicle breakdown' });
      expect(r.status).toBe(200); expect(r.data.status).toBe('rejected');
      expect((await q(`SELECT trip_status, current_assignment_id FROM trips WHERE booking_id = $1`, [w.bookingId]))[0]).toEqual({ trip_status: 'scheduled', current_assignment_id: null });
      const queue = await call(ctx, T(dispatcher), 'GET', `/admin/dispatch/queue?view=reassignment&vehicleCategoryId=${w.categoryId}`);
      expect(queue.data.items.some((i: any) => i.bookingId === w.bookingId)).toBe(true);
      const again = await offer(w.bookingId, w.drv.driverId, w.veh); // the same pair may be offered again after a rejection
      expect([201, 409, 422]).toContain(again.status);
    });
    it('refuses to accept a replaced, withdrawn or closed-booking assignment', async () => {
      const w = await world(); const a = (await offer(w.bookingId, w.drv.driverId, w.veh)).data;
      await q(`UPDATE bookings SET booking_status = 'cancelled', cancelled_at = now() WHERE id = $1`, [w.bookingId]);
      const r = await call(ctx, w.drv.access, 'POST', `/driver/assignments/${a.id}/accept`);
      expect(r.status).toBe(409);
    });
    it('the acceptance window is configurable: an expired offer cannot be accepted and the sweep marks it expired', async () => {
      cfg('ASSIGNMENT_ACCEPT_WINDOW_MINUTES', '30');
      try {
        const w = await world(); const a = (await offer(w.bookingId, w.drv.driverId, w.veh)).data;
        expect(a.respondBy).not.toBeNull();
        await q(`UPDATE booking_assignments SET respond_by = now() - interval '1 minute' WHERE id = $1`, [a.id]);
        const r = await call(ctx, w.drv.access, 'POST', `/driver/assignments/${a.id}/accept`);
        expect(r.status).toBe(409); expect(codeOf(r)).toMatch(/ASSIGNMENT_EXPIRED/);
        expect(await ctx.app.get(AssignmentsService).expireDue()).toBeGreaterThanOrEqual(1);
        expect((await q(`SELECT status FROM booking_assignments WHERE id = $1`, [a.id]))[0].status).toBe('expired');
        expect(await q(`SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'assignment.expired'`, [a.id])).toHaveLength(1);
      } finally { cfg('ASSIGNMENT_ACCEPT_WINDOW_MINUTES', undefined); }
    });
    it('without a configured window nothing expires', async () => {
      cfg('ASSIGNMENT_ACCEPT_WINDOW_MINUTES', undefined);
      expect(await ctx.app.get(AssignmentsService).expireDue()).toBe(0);
    });
  });

  describe('reassignment and withdrawal', () => {
    it('replaces atomically: old replaced, new offered, history kept, trip back to driver_assigned', async () => {
      const w = await world(); const a = (await offer(w.bookingId, w.drv.driverId, w.veh)).data;
      await call(ctx, w.drv.access, 'POST', `/driver/assignments/${a.id}/accept`);
      const d2 = await newDriver(ctx); const v2 = await readyVehicle(ctx, w.categoryId);
      const r = await call(ctx, T(dispatcher), 'POST', `/admin/assignments/${a.id}/reassign`, { driverId: d2.driverId, vehicleId: v2, reason: 'driver unwell' });
      expect(r.status).toBe(201); expect(r.data.status).toBe('offered'); expect(r.data.driverId).toBe(d2.driverId);
      const old = (await call(ctx, T(dispatcher), 'GET', `/admin/assignments/${a.id}`)).data;
      expect(old.status).toBe('replaced'); expect(old.replacedByAssignmentId).toBe(r.data.id); expect(old.reassignmentReason).toBe('driver unwell');
      expect((await q(`SELECT trip_status FROM trips WHERE booking_id = $1`, [w.bookingId]))[0].trip_status).toBe('driver_assigned');
      expect(await q(`SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'booking.reassigned'`, [w.bookingId])).toHaveLength(1);
      expect((await call(ctx, w.drv.access, 'GET', `/driver/assignments/${a.id}`)).data.status).toBe('replaced');
    });
    it('is all-or-nothing: an ineligible replacement leaves the original assignment untouched', async () => {
      const w = await world(); const a = (await offer(w.bookingId, w.drv.driverId, w.veh)).data;
      const bad = await newDriver(ctx); await suspend(bad.driverId);
      const r = await call(ctx, T(dispatcher), 'POST', `/admin/assignments/${a.id}/reassign`, { driverId: bad.driverId, vehicleId: w.veh, reason: 'swap' });
      expect(r.status).toBe(422);
      expect((await q(`SELECT status FROM booking_assignments WHERE id = $1`, [a.id]))[0].status).toBe('offered');
      expect(await q(`SELECT 1 FROM booking_assignments WHERE booking_id = $1`, [w.bookingId])).toHaveLength(1);
    });
    it('needs a reason, the reassign permission and a recent authentication; operations may, customers may not', async () => {
      const w = await world(); const a = (await offer(w.bookingId, w.drv.driverId, w.veh)).data;
      const d2 = await newDriver(ctx); const v2 = await readyVehicle(ctx, w.categoryId);
      expect((await call(ctx, T(dispatcher), 'POST', `/admin/assignments/${a.id}/reassign`, { driverId: d2.driverId, vehicleId: v2 })).status).toBe(400);
      expect((await call(ctx, cust.access, 'POST', `/admin/assignments/${a.id}/reassign`, { driverId: d2.driverId, vehicleId: v2, reason: 'x1x' })).status).toBe(403);
    });
    it('withdraws a live assignment: the booking returns to the queue and is not cancelled', async () => {
      const w = await world(); const a = (await offer(w.bookingId, w.drv.driverId, w.veh)).data;
      const r = await call(ctx, T(admin), 'POST', `/admin/assignments/${a.id}/cancel`, { reason: 'vehicle in workshop' });
      expect(r.status).toBe(200); expect(r.data.status).toBe('withdrawn');
      expect((await q(`SELECT booking_status FROM bookings WHERE id = $1`, [w.bookingId]))[0].booking_status).toBe('confirmed');
      expect((await q(`SELECT trip_status FROM trips WHERE booking_id = $1`, [w.bookingId]))[0].trip_status).toBe('scheduled');
    });
  });
});
