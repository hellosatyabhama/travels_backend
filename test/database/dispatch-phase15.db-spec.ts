import { DataSource, EntityManager } from 'typeorm';
import { DbFactory } from '../../src/database/factories/db-factory';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';

/**
 * Phase 15: the database guards of migration 1796004200000 (trip transitions, trip/assignment consistency, pickup-code columns, assignment transitions,
 * one open SOS). They hold against direct SQL, whatever the application does. Every test runs in a rolled-back transaction; fixtures are fictional.
 */
describe('dispatch, trip and safety guards (Phase 15)', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  async function trip(m: EntityManager, f: DbFactory) {
    const b = await f.bookingChain();
    await q(m, `UPDATE bookings SET booking_status = 'confirmed', confirmed_at = now() WHERE id = $1`, [b.bookingId]);
    const t = (await q(m, `INSERT INTO trips (booking_id, scheduled_start_at, scheduled_end_at) SELECT id, scheduled_start_at, scheduled_end_at FROM bookings WHERE id = $1 RETURNING id`, [b.bookingId]))[0].id;
    return { ...b, tripId: t as string };
  }
  async function assignment(m: EntityManager, f: DbFactory, bookingId: string, categoryId: string): Promise<string> {
    const v = await f.vehicle({ categoryId }); await f.approveRequiredDocuments({ vehicleId: v });
    const d = await f.driver(); await f.approveRequiredDocuments({ driverId: d.driverId });
    const staff = await f.staff();
    const w = (await q(m, `SELECT scheduled_start_at s, scheduled_end_at e FROM bookings WHERE id = $1`, [bookingId]))[0];
    return (await q(m, `INSERT INTO booking_assignments (booking_id, driver_id, vehicle_id, assigned_by, starts_at, ends_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [bookingId, d.driverId, v, staff, w.s, w.e]))[0].id;
  }
  const status = (m: EntityManager, id: string, to: string, extra = '') => q(m, `UPDATE trips SET trip_status = '${to}'${extra} WHERE id = $1`, [id]);

  describe('trip transitions', () => {
    it('follows the allowed moves and refuses skipping a step', () => inTx(ds, async (m, f) => {
      const t = await trip(m, f);
      await dbError(m, () => status(m, t.tripId, 'in_progress', ", started_at = now(), pin_verified_at = now(), arrived_at = now()"), /cannot move from/i); // scheduled → in_progress
      await dbError(m, () => status(m, t.tripId, 'completed'), /cannot move from/i);
      await status(m, t.tripId, 'driver_assigned');
      await dbError(m, () => status(m, t.tripId, 'driver_arrived', ', arrived_at = now()'), /cannot move from/i); // assigned → arrived skips accept and en route
      await status(m, t.tripId, 'driver_accepted'); await status(m, t.tripId, 'driver_en_route'); await status(m, t.tripId, 'driver_arrived', ', arrived_at = now()');
      await status(m, t.tripId, 'in_progress', ', started_at = now(), pin_verified_at = now()');
    }));
    it('a started trip must have been pickup-verified, and an arrived one must have an arrival time', () => inTx(ds, async (m, f) => {
      const t = await trip(m, f);
      await status(m, t.tripId, 'driver_assigned'); await status(m, t.tripId, 'driver_accepted'); await status(m, t.tripId, 'driver_en_route');
      await dbError(m, () => status(m, t.tripId, 'driver_arrived'), /ck_trips_arrived_has_time/);
      await status(m, t.tripId, 'driver_arrived', ', arrived_at = now()');
      await dbError(m, () => status(m, t.tripId, 'in_progress', ', started_at = now()'), /ck_trips_started_verified/); // no pickup verification
    }));
    it('terminal states are immutable (completed, cancelled, interrupted)', () => inTx(ds, async (m, f) => {
      const t = await trip(m, f);
      await status(m, t.tripId, 'cancelled');
      await dbError(m, () => status(m, t.tripId, 'scheduled'), /can no longer change/i);
      await dbError(m, () => q(m, `UPDATE trips SET cancel_reason = 'edited' WHERE id = $1`, [t.tripId]), /can no longer change/i);
      await q(m, `UPDATE trips SET updated_at = now() WHERE id = $1`, [t.tripId]); // bookkeeping columns are still allowed
    }));
    it('a trip can return to scheduled before the pickup (reassignment) but never from in progress', () => inTx(ds, async (m, f) => {
      const t = await trip(m, f);
      await status(m, t.tripId, 'driver_assigned'); await status(m, t.tripId, 'driver_accepted'); await status(m, t.tripId, 'scheduled');
      await status(m, t.tripId, 'driver_assigned'); await status(m, t.tripId, 'driver_accepted'); await status(m, t.tripId, 'driver_en_route'); await status(m, t.tripId, 'driver_arrived', ', arrived_at = now()');
      await status(m, t.tripId, 'in_progress', ', started_at = now(), pin_verified_at = now()');
      await dbError(m, () => status(m, t.tripId, 'scheduled'), /cannot move from/i);
      await dbError(m, () => status(m, t.tripId, 'driver_assigned'), /cannot move from/i);
    }));
  });

  describe('pickup-code columns', () => {
    it('a stored verifier needs its issue and expiry times, must be 64 hex characters and must expire after it was issued', () => inTx(ds, async (m, f) => {
      const t = await trip(m, f); const hash = 'a'.repeat(64);
      await dbError(m, () => q(m, `UPDATE trips SET start_pin_hash = $2 WHERE id = $1`, [t.tripId, hash]), /ck_trips_pin_issued_complete/);
      await dbError(m, () => q(m, `UPDATE trips SET start_pin_hash = 'not-hex', pin_issued_at = now(), pin_expires_at = now() + interval '1 hour' WHERE id = $1`, [t.tripId]), /ck_trips_start_pin_hash_fmt/);
      await dbError(m, () => q(m, `UPDATE trips SET start_pin_hash = $2, pin_issued_at = now(), pin_expires_at = now() - interval '1 hour' WHERE id = $1`, [t.tripId, hash]), /ck_trips_pin_window/);
      await dbError(m, () => q(m, `UPDATE trips SET pin_generation = -1 WHERE id = $1`, [t.tripId]), /ck_trips_pin_generation_nonneg/);
      await q(m, `UPDATE trips SET start_pin_hash = $2, pin_issued_at = now(), pin_expires_at = now() + interval '1 hour' WHERE id = $1`, [t.tripId, hash]);
    }));
  });

  describe('trip and assignment consistency', () => {
    it('a trip\'s current assignment must belong to the trip\'s booking', () => inTx(ds, async (m, f) => {
      const a = await trip(m, f); const b = await trip(m, f);
      const other = await assignment(m, f, b.bookingId, b.quote.categoryId);
      await dbError(m, () => q(m, `UPDATE trips SET current_assignment_id = $2 WHERE id = $1`, [a.tripId, other]), /does not belong to booking|assignment/i);
      await q(m, `UPDATE trips SET current_assignment_id = $2 WHERE id = $1`, [b.tripId, other]);
    }));
    it('assignment statuses move only along the allowed paths and a closed assignment cannot be revived', () => inTx(ds, async (m, f) => {
      const t = await trip(m, f); const a = await assignment(m, f, t.bookingId, t.quote.categoryId);
      const to = (id: string, s: string) => q(m, `UPDATE booking_assignments SET status = '${s}'${s === 'rejected' ? ", responded_at = now(), rejection_reason = 'x'" : s === 'accepted' ? ', responded_at = now()' : ''} WHERE id = $1`, [id]);
      await dbError(m, () => to(a, 'completed'), /cannot move from/i); // offered → completed
      await to(a, 'accepted');
      await dbError(m, () => to(a, 'rejected'), /cannot move from|rejection/i); // accepted → rejected: dispatch withdraws instead
      await q(m, `UPDATE booking_assignments SET status = 'withdrawn' WHERE id = $1`, [a]);
      await dbError(m, () => to(a, 'accepted'), /cannot move from/i);
      await dbError(m, () => q(m, `UPDATE booking_assignments SET status = 'offered' WHERE id = $1`, [a]), /cannot move from|eligib|conflicting|overlap/i);
    }));
    it('only one live assignment per booking exists, even with two eligible pairs', () => inTx(ds, async (m, f) => {
      const t = await trip(m, f); await assignment(m, f, t.bookingId, t.quote.categoryId);
      await dbError(m, () => assignment(m, f, t.bookingId, t.quote.categoryId), /one_live_per_booking|duplicate key/i);
    }));
  });

  describe('safety', () => {
    it('one open SOS per user and trip (and per user without a trip); a resolved one frees the slot', () => inTx(ds, async (m, f) => {
      const u = await f.user({ accountType: 'customer' });
      const sos = (trip: string | null) => q(m, `INSERT INTO sos_alerts (user_id, trip_id, status) VALUES ($1,$2,'triggered') RETURNING id`, [u, trip]);
      const a = await sos(null);
      await dbError(m, () => sos(null), /uq_sos_alerts_one_open_per_user_trip|duplicate key/);
      const t = await trip(m, f);
      await sos(t.tripId);
      await dbError(m, () => sos(t.tripId), /uq_sos_alerts_one_open_per_user_trip|duplicate key/);
      await q(m, `UPDATE sos_alerts SET status = 'resolved', acknowledged_by = $2, acknowledged_at = now() WHERE id = $1`, [a[0].id, await f.staff()]);
      await sos(null);
    }));
    it('an acknowledged alert records who and when', () => inTx(ds, async (m, f) => {
      const u = await f.user({ accountType: 'customer' });
      const id = (await q(m, `INSERT INTO sos_alerts (user_id, status) VALUES ($1,'triggered') RETURNING id`, [u]))[0].id;
      await dbError(m, () => q(m, `UPDATE sos_alerts SET status = 'acknowledged' WHERE id = $1`, [id]), /ck_sos_alerts_ack_complete/);
    }));
  });
});
