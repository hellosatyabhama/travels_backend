import { ConfigService } from '@nestjs/config';
import { closeOperationsForBooking } from '../../src/modules/dispatch/dispatch-lifecycle';
import { FleetAuditService } from '../../src/modules/fleet/fleet-audit.service';
import { PickupCodeService } from '../../src/modules/trips/pickup-code.service';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { Cust, Drv, call, codeOf, newCustomer, newDriver, readyBooking, readyVehicle, staffToken } from './support';

/** Phase 15.5-15.7: trip lifecycle, pickup verification and completion evidence. Real database; fictional data. */
describe('trips, pickup verification and completion (Phase 15)', () => {
  let ctx: TestCtx;
  let dispatcher: Awaited<ReturnType<typeof staffToken>>; let ops: Awaited<ReturnType<typeof staffToken>>; let support: Awaited<ReturnType<typeof staffToken>>;
  let cust: Cust; let other: Cust;
  const q = (sql: string, p: unknown[] = []) => ctx.ds.query(sql, p);

  beforeAll(async () => {
    ctx = await createAuthApp();
    dispatcher = await staffToken(ctx, 'DISPATCHER'); ops = await staffToken(ctx, 'OPERATIONS'); support = await staffToken(ctx, 'SUPPORT');
    cust = await newCustomer(ctx); other = await newCustomer(ctx);
  });
  afterAll(async () => { await ctx.close(); });

  /** An accepted assignment and its trip. */
  async function accepted(o: { startInHours?: number } = {}) {
    const b = await readyBooking(ctx, cust, o);
    const drv = await newDriver(ctx); const veh = await readyVehicle(ctx, b.categoryId);
    const a = (await call(ctx, dispatcher.access, 'POST', `/admin/dispatch/bookings/${b.bookingId}/assignments`, { driverId: drv.driverId, vehicleId: veh })).data;
    await call(ctx, drv.access, 'POST', `/driver/assignments/${a.id}/accept`);
    const tripId = (await q(`SELECT id FROM trips WHERE booking_id = $1`, [b.bookingId]))[0].id as string;
    return { ...b, drv, veh, assignmentId: a.id as string, tripId };
  }
  const act = (drv: Drv, tripId: string, action: string, body: unknown = {}) => call(ctx, drv.access, 'POST', `/driver/trips/${tripId}/${action}`, body);
  async function arrived(o: { startInHours?: number } = {}) {
    const w = await accepted(o);
    expect((await act(w.drv, w.tripId, 'en-route')).status).toBe(200);
    expect((await act(w.drv, w.tripId, 'arrived')).status).toBe(200);
    const code = (await call(ctx, cust.access, 'GET', `/trips/booking/${w.bookingId}/pickup-code`)).data.code as string;
    return { ...w, code };
  }
  const wrong = (code: string) => (code === '000000' ? '111111' : '000000');

  describe('lifecycle', () => {
    it('follows scheduled → accepted → en route → arrived → in progress → completed, with server timestamps and history', async () => {
      const w = await arrived();
      expect((await q(`SELECT trip_status, arrived_at FROM trips WHERE id = $1`, [w.tripId]))[0].arrived_at).not.toBeNull();
      const s = await act(w.drv, w.tripId, 'start', { code: w.code, odometerStartKm: 1000 });
      expect(s.status).toBe(200); expect(s.data.status).toBe('in_progress'); expect(s.data.startedAt).not.toBeNull();
      const c = await act(w.drv, w.tripId, 'complete', { odometerEndKm: 1120.5, remarks: 'smooth' });
      expect(c.status).toBe(200); expect(c.data.status).toBe('completed'); expect(c.data.actualDistanceKm).toBe(120.5);
      const hist = await q(`SELECT to_status FROM trip_status_history WHERE trip_id = $1 ORDER BY occurred_at, id`, [w.tripId]);
      expect(hist.map((h: any) => h.to_status)).toEqual(['scheduled', 'driver_assigned', 'driver_accepted', 'driver_en_route', 'driver_arrived', 'in_progress', 'completed']);
      expect((await q(`SELECT booking_status FROM bookings WHERE id = $1`, [w.bookingId]))[0].booking_status).toBe('completed');
      expect((await q(`SELECT status FROM booking_assignments WHERE id = $1`, [w.assignmentId]))[0].status).toBe('completed');
      for (const t of ['trip.en_route', 'trip.driver_arrived', 'trip.pickup_verified', 'trip.started', 'trip.completed']) expect(await q(`SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND event_type = $2`, [w.tripId, t])).toHaveLength(1);
    });
    it('refuses out-of-order actions and never accepts a status or a time from the client', async () => {
      const w = await accepted();
      expect(codeOf(await act(w.drv, w.tripId, 'arrived'))).toMatch(/INVALID_TRIP_TRANSITION/);
      expect(codeOf(await act(w.drv, w.tripId, 'start', { code: '123456' }))).toMatch(/INVALID_TRIP_TRANSITION/);
      expect(codeOf(await act(w.drv, w.tripId, 'complete'))).toMatch(/INVALID_TRIP_TRANSITION/);
      const forged = await call(ctx, w.drv.access, 'PATCH', `/driver/trips/${w.tripId}`, { status: 'completed' });
      expect([404, 405]).toContain(forged.status);
      expect((await q(`SELECT trip_status FROM trips WHERE id = $1`, [w.tripId]))[0].trip_status).toBe('driver_accepted');
      expect((await act(w.drv, w.tripId, 'en-route')).status).toBe(200);
      expect((await act(w.drv, w.tripId, 'en-route')).status).toBe(200); // repeating changes nothing
    });
    it('only the assigned driver can act on a trip; other drivers, customers and staff roles without trips:execute cannot', async () => {
      const w = await accepted(); const stranger = await newDriver(ctx);
      expect((await act(stranger, w.tripId, 'en-route')).status).toBe(404);
      expect((await call(ctx, cust.access, 'POST', `/driver/trips/${w.tripId}/en-route`)).status).toBe(403);
      expect((await call(ctx, dispatcher.access, 'POST', `/driver/trips/${w.tripId}/en-route`)).status).toBe(403);
    });
    it('the database transition guard refuses a forbidden direct change and a terminal state is immutable', async () => {
      const w = await arrived();
      await expect(q(`UPDATE trips SET trip_status = 'completed' WHERE id = $1`, [w.tripId])).rejects.toThrow(/cannot move from/i);
      await act(w.drv, w.tripId, 'start', { code: w.code }); await act(w.drv, w.tripId, 'complete', {});
      await expect(q(`UPDATE trips SET trip_status = 'in_progress' WHERE id = $1`, [w.tripId])).rejects.toThrow(/can no longer change|cannot move/i);
    });
  });

  describe('pickup verification', () => {
    it('the code is never stored: the trip row holds only a keyed verifier and admin views expose neither', async () => {
      const w = await arrived();
      const row = (await q(`SELECT start_pin_hash FROM trips WHERE id = $1`, [w.tripId]))[0].start_pin_hash as string;
      expect(row).toMatch(/^[0-9a-f]{64}$/); expect(row).not.toContain(w.code);
      for (const tok of [dispatcher, ops, support]) {
        const d = await call(ctx, tok.access, 'GET', `/admin/trips/${w.tripId}`);
        expect(d.status === 200 || d.status === 403).toBe(true);
        if (d.status === 200) { const text = JSON.stringify(d.data); expect(text).not.toContain(w.code); expect(text).not.toContain(row); expect(d.data.pickupCode.active).toBe(true); }
      }
      expect(JSON.stringify((await call(ctx, w.drv.access, 'GET', `/driver/trips/${w.tripId}`)).data)).not.toContain(w.code); // the driver never sees it either
      expect(await q(`SELECT 1 FROM audit_logs WHERE after_values::text LIKE $1 OR reason LIKE $1`, [`%${w.code}%`])).toHaveLength(0);
      expect(await q(`SELECT 1 FROM outbox_events WHERE payload::text LIKE $1`, [`%"${w.code}"%`])).toHaveLength(0);
    });
    it('only the booking\'s own customer can read the code', async () => {
      const w = await arrived();
      expect((await call(ctx, other.access, 'GET', `/trips/booking/${w.bookingId}/pickup-code`)).status).toBe(404);
      expect((await call(ctx, w.drv.access, 'GET', `/trips/booking/${w.bookingId}/pickup-code`)).status).toBe(403);
      const view = await call(ctx, cust.access, 'GET', `/trips/booking/${w.bookingId}`);
      expect(view.data.driver).toEqual({ firstName: expect.any(String) }); expect(JSON.stringify(view.data)).not.toMatch(/phone|email/i);
    });
    it('a wrong code does not start the trip and counts an attempt; the attempt survives the error', async () => {
      const w = await arrived();
      const r = await act(w.drv, w.tripId, 'start', { code: wrong(w.code) });
      expect(r.status).toBe(409); expect(codeOf(r)).toMatch(/PICKUP_CODE_INVALID/);
      const t = (await q(`SELECT trip_status, pin_attempts FROM trips WHERE id = $1`, [w.tripId]))[0];
      expect(t).toEqual({ trip_status: 'driver_arrived', pin_attempts: 1 });
      expect(await q(`SELECT 1 FROM trip_events WHERE trip_id = $1 AND event_type = 'pin_failed'`, [w.tripId])).toHaveLength(1);
    });
    it('locks after the attempt limit - even the right code is refused - and staff can only re-issue, which resets it', async () => {
      const w = await arrived(); const max = ctx.app.get(PickupCodeService).maxAttempts();
      for (let i = 0; i < max; i++) await act(w.drv, w.tripId, 'start', { code: wrong(w.code) });
      const locked = await act(w.drv, w.tripId, 'start', { code: w.code });
      expect(codeOf(locked)).toMatch(/PICKUP_CODE_LOCKED/);
      expect((await call(ctx, w.drv.access, 'POST', `/admin/trips/${w.tripId}/pickup-code/reissue`, { reason: 'lost' })).status).toBe(403);
      expect((await call(ctx, dispatcher.access, 'POST', `/admin/trips/${w.tripId}/pickup-code/reissue`, { reason: 'lost' })).status).toBe(403); // trips:manage needed
      const re = await call(ctx, ops.access, 'POST', `/admin/trips/${w.tripId}/pickup-code/reissue`, { reason: 'customer lost the code' });
      expect(re.status).toBe(200);
      const fresh = (await call(ctx, cust.access, 'GET', `/trips/booking/${w.bookingId}/pickup-code`)).data.code as string;
      expect(fresh).not.toBe(undefined);
      expect((await act(w.drv, w.tripId, 'start', { code: w.code === fresh ? wrong(fresh) : w.code })).status).toBe(409); // the OLD code does not work (unless equal by chance)
      expect((await act(w.drv, w.tripId, 'start', { code: fresh })).status).toBe(200);
      expect(await q(`SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'trip.pickup_code_reissued'`, [w.tripId])).toHaveLength(1);
    });
    it('an expired code is refused; the customer refreshes it; a valid code cannot be refreshed', async () => {
      const w = await arrived();
      expect(codeOf(await call(ctx, cust.access, 'POST', `/trips/booking/${w.bookingId}/pickup-code/refresh`))).toMatch(/PICKUP_CODE_STILL_VALID/);
      await q(`UPDATE trips SET pin_issued_at = now() - interval '2 hours', pin_expires_at = now() - interval '1 hour' WHERE id = $1`, [w.tripId]);
      expect(codeOf(await act(w.drv, w.tripId, 'start', { code: w.code }))).toMatch(/PICKUP_CODE_EXPIRED/);
      expect(codeOf(await call(ctx, cust.access, 'GET', `/trips/booking/${w.bookingId}/pickup-code`))).toMatch(/PICKUP_CODE_EXPIRED/);
      const fresh = await call(ctx, cust.access, 'POST', `/trips/booking/${w.bookingId}/pickup-code/refresh`);
      expect(fresh.status).toBe(200);
      expect((await act(w.drv, w.tripId, 'start', { code: fresh.data.code })).status).toBe(200);
    });
    it('is single use: after the trip started the code is gone and a replay on a completed trip changes nothing', async () => {
      const w = await arrived();
      expect((await act(w.drv, w.tripId, 'start', { code: w.code })).status).toBe(200);
      const t = (await q(`SELECT start_pin_hash, pin_verified_at FROM trips WHERE id = $1`, [w.tripId]))[0];
      expect(t.start_pin_hash).toBeNull(); expect(t.pin_verified_at).not.toBeNull();
      expect((await act(w.drv, w.tripId, 'start', { code: w.code })).status).toBe(200); // idempotent
      expect((await call(ctx, cust.access, 'GET', `/trips/booking/${w.bookingId}/pickup-code`)).status).toBe(409);
    });
    it('a code of another trip never verifies, and a wrong-format code is a 400', async () => {
      const a = await arrived(); const b = await arrived();
      expect(a.code === b.code ? 409 : (await act(a.drv, a.tripId, 'start', { code: b.code })).status).toBe(409);
      expect((await act(a.drv, a.tripId, 'start', { code: '12ab' })).status).toBe(400);
    });
    it('fails closed when no pickup key is configured', async () => {
      const w = await accepted(); await act(w.drv, w.tripId, 'en-route');
      const c = ctx.app.get(ConfigService) as any; const was = c.get('PICKUP_OTP_KEY'); c.set('PICKUP_OTP_KEY', 'too-short');
      try {
        const r = await act(w.drv, w.tripId, 'arrived');
        expect(r.status).toBe(409); expect(codeOf(r)).toMatch(/PICKUP_VERIFICATION_NOT_CONFIGURED/);
        expect((await q(`SELECT trip_status FROM trips WHERE id = $1`, [w.tripId]))[0].trip_status).toBe('driver_en_route'); // rolled back
      } finally { c.set('PICKUP_OTP_KEY', was); }
    });
  });

  describe('completion', () => {
    it('records operational evidence only: the fare is the booking\'s, extra charges are 0, no money moves', async () => {
      const w = await arrived(); await act(w.drv, w.tripId, 'start', { code: w.code, odometerStartKm: 500 });
      const before = await q(`SELECT count(*)::int AS n FROM payment_orders`); const ledger = await q(`SELECT count(*)::int AS n FROM payment_allocations`);
      const c = await act(w.drv, w.tripId, 'complete', { odometerEndKm: 530, remarks: 'ok', exceptionNote: 'long wait at toll' });
      expect(c.status).toBe(200);
      const rec = (await q(`SELECT final_fare_minor::text AS fare, extra_charges_minor::text AS extra, cash_collected_minor::text AS cash, final_distance_km FROM trip_completion_records WHERE trip_id = $1`, [w.tripId]))[0];
      expect(rec).toEqual({ fare: '105000', extra: '0', cash: '0', final_distance_km: '30.00' });
      expect(await q(`SELECT count(*)::int AS n FROM payment_orders`)).toEqual(before); expect(await q(`SELECT count(*)::int AS n FROM payment_allocations`)).toEqual(ledger);
      expect(await q(`SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'trip.exception_recorded'`, [w.tripId])).toHaveLength(1);
      const extra = await act(w.drv, w.tripId, 'complete', { fareMinor: 1, finalFareMinor: 999999 }); // unknown fields are ignored or refused, never trusted
      expect([200, 400]).toContain(extra.status);
      expect((await q(`SELECT final_fare_minor::text AS fare FROM trip_completion_records WHERE trip_id = $1`, [w.tripId]))[0].fare).toBe('105000');
    });
    it('validates odometer order and range, and completing twice creates one record', async () => {
      const w = await arrived(); await act(w.drv, w.tripId, 'start', { code: w.code, odometerStartKm: 800 });
      expect((await act(w.drv, w.tripId, 'complete', { odometerEndKm: 700 })).status).toBe(422);
      expect((await act(w.drv, w.tripId, 'complete', { odometerEndKm: -5 })).status).toBe(400);
      expect((await act(w.drv, w.tripId, 'complete', { odometerEndKm: 12345678 })).status).toBe(400);
      expect((await q(`SELECT trip_status FROM trips WHERE id = $1`, [w.tripId]))[0].trip_status).toBe('in_progress');
      expect((await act(w.drv, w.tripId, 'complete', { odometerEndKm: 900 })).status).toBe(200);
      expect((await act(w.drv, w.tripId, 'complete', { odometerEndKm: 999 })).status).toBe(200);
      expect(await q(`SELECT 1 FROM trip_completion_records WHERE trip_id = $1`, [w.tripId])).toHaveLength(1);
      expect((await q(`SELECT odometer_end_km::float8 AS e FROM trips WHERE id = $1`, [w.tripId]))[0].e).toBe(900);
      expect(await q(`SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'trip.completed'`, [w.tripId])).toHaveLength(1);
    });
    it('an interrupted trip is staff-only, needs a reason and a recent authentication', async () => {
      const w = await arrived(); await act(w.drv, w.tripId, 'start', { code: w.code });
      expect((await call(ctx, w.drv.access, 'POST', `/admin/trips/${w.tripId}/interrupt`, { reason: 'abandon' })).status).toBe(403);
      expect((await call(ctx, ops.access, 'POST', `/admin/trips/${w.tripId}/interrupt`, {})).status).toBe(400);
      const r = await call(ctx, ops.access, 'POST', `/admin/trips/${w.tripId}/interrupt`, { reason: 'vehicle breakdown on highway' });
      expect(r.status).toBe(200); expect(r.data.status).toBe('interrupted');
      expect(codeOf(await call(ctx, ops.access, 'POST', `/admin/trips/${w.tripId}/interrupt`, { reason: 'again' }))).toMatch(/INVALID_TRIP_TRANSITION/);
      expect(await q(`SELECT 1 FROM trip_completion_records WHERE trip_id = $1`, [w.tripId])).toHaveLength(0);
    });
  });

  describe('booking consistency (Phase 13 hooks)', () => {
    const run = (bookingId: string, kind: 'cancelled' | 'rescheduled') => ctx.ds.transaction((m) => closeOperationsForBooking(m, ctx.app.get(FleetAuditService), bookingId, kind, { type: 'customer', userId: cust.userId }, 'test'));
    it('cancelling a booking withdraws its live assignment and cancels the trip in the same transaction', async () => {
      const w = await accepted();
      const r = await run(w.bookingId, 'cancelled');
      expect(r.withdrawn).toBe(1);
      expect((await q(`SELECT status FROM booking_assignments WHERE id = $1`, [w.assignmentId]))[0].status).toBe('withdrawn');
      expect((await q(`SELECT trip_status FROM trips WHERE id = $1`, [w.tripId]))[0].trip_status).toBe('cancelled');
      expect(await q(`SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'trip.cancelled'`, [w.tripId])).toHaveLength(1);
    });
    it('rescheduling withdraws the assignment, returns the trip to scheduled with the new window and puts the booking back in the queue', async () => {
      const w = await arrived();
      await q(`UPDATE bookings SET scheduled_start_at = scheduled_start_at + interval '3 days', scheduled_end_at = scheduled_end_at + interval '3 days' WHERE id = $1`, [w.bookingId]).catch(() => undefined);
      await run(w.bookingId, 'rescheduled');
      const t = (await q(`SELECT trip_status, current_assignment_id, start_pin_hash, arrived_at FROM trips WHERE id = $1`, [w.tripId]))[0];
      expect(t).toEqual({ trip_status: 'scheduled', current_assignment_id: null, start_pin_hash: null, arrived_at: null });
      const queue = await call(ctx, dispatcher.access, 'GET', `/admin/dispatch/queue?view=awaiting&vehicleCategoryId=${w.categoryId}`);
      expect(queue.data.items.some((i: any) => i.bookingId === w.bookingId)).toBe(true);
    });
    it('a trip in progress refuses both (TRIP_IN_PROGRESS) and nothing changes', async () => {
      const w = await arrived(); await act(w.drv, w.tripId, 'start', { code: w.code });
      await expect(run(w.bookingId, 'cancelled')).rejects.toThrow(/TRIP_IN_PROGRESS/);
      await expect(run(w.bookingId, 'rescheduled')).rejects.toThrow(/TRIP_IN_PROGRESS/);
      expect((await q(`SELECT trip_status FROM trips WHERE id = $1`, [w.tripId]))[0].trip_status).toBe('in_progress');
      const re = await call(ctx, dispatcher.access, 'POST', `/admin/assignments/${w.assignmentId}/cancel`, { reason: 'try' });
      expect(re.status).toBe(409); expect(codeOf(re)).toMatch(/TRIP_IN_PROGRESS/);
    });
  });
});
