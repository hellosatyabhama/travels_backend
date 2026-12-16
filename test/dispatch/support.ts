import { randomUUID } from 'node:crypto';
import { DbFactory } from '../../src/database/factories/db-factory';
import { Client, TestCtx, registerCustomer, registerDriver } from '../support/auth-app';
import { staffToken } from '../customers/support';

export { staffToken };
export const key = () => `k-${randomUUID()}`;
export const call = (ctx: TestCtx, token: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown, idem: string | null = null) =>
  new Client(ctx).call(method, url, { token, body, headers: idem === null && method !== 'POST' ? undefined : { 'idempotency-key': idem ?? key() } });
export const codeOf = (r: { body: any }): string => String(r.body?.error?.message ?? r.body?.message ?? JSON.stringify(r.body));
export const f = (ctx: TestCtx) => new DbFactory(ctx.ds.manager);
const H = 3_600_000;

export interface Cust { access: string; userId: string; customerId: string }
export async function newCustomer(ctx: TestCtx): Promise<Cust> {
  const c = await registerCustomer(new Client(ctx));
  const p = (await ctx.ds.query(`SELECT id FROM customer_profiles WHERE user_id = $1`, [c.userId]))[0];
  return { access: c.access, userId: c.userId, customerId: p.id };
}

export interface Drv { access: string; userId: string; driverId: string }
/** A driver who can log in AND passes every eligibility check: approved, eligible, licence class with approved rules, approved documents. */
export async function newDriver(ctx: TestCtx, o: { partnerId?: string | null } = {}): Promise<Drv> {
  const d = await registerDriver(new Client(ctx));
  const fac = f(ctx);
  await fac.licenceRules('TESTCLASS');
  const approver = await fac.staff();
  const id = (await ctx.ds.query(`SELECT id FROM driver_profiles WHERE user_id = $1`, [d.userId]))[0].id;
  await ctx.ds.query(
    `UPDATE driver_profiles SET fleet_partner_id = $2, licence_number_encrypted = 'v1:ciphertext', licence_number_hash = $3, licence_number_last4 = '1234', licence_class = 'TESTCLASS', licence_valid_until = CURRENT_DATE + 365,
            approval_status = 'approved', eligibility_status = 'eligible', approved_by = $4, approved_at = now() WHERE id = $1`, [id, o.partnerId ?? null, randomUUID().replace(/-/g, '').padEnd(64, '0'), approver]);
  await fac.approveRequiredDocuments({ driverId: id });
  return { access: d.access, userId: d.userId, driverId: id };
}

export async function readyVehicle(ctx: TestCtx, categoryId: string, o: { partnerId?: string | null; seats?: number } = {}): Promise<string> {
  const fac = f(ctx);
  const v = await fac.vehicle({ categoryId, partnerId: o.partnerId ?? null });
  if (o.seats) await ctx.ds.query(`UPDATE vehicles SET seating_capacity = $2 WHERE id = $1`, [v, o.seats]);
  await fac.approveRequiredDocuments({ vehicleId: v });
  return v;
}

/**
 * A booking that is ready to dispatch: confirmed, advance captured and allocated, a live inventory reservation, a pickup and a drop. Built with the
 * factory (the booking and payment flows themselves are covered by their own suites).
 */
export async function readyBooking(ctx: TestCtx, cust: Cust, o: { startInHours?: number; passengers?: number; categoryId?: string; paid?: number } = {}) {
  return ctx.ds.transaction(async (m) => {
    const fac = new DbFactory(m);
    const quote = await fac.quote({ userId: cust.userId, passengers: o.passengers, categoryId: o.categoryId });
    const bookingId = await fac.booking({ customerId: cust.customerId, quote, passengers: o.passengers });
    // The factory publishes a cancellation policy for every quote and never retires it. Left in force they pile up in the e2e database shared by a run, and any later suite
    // that publishes or uses a policy through the API then fails with CANCELLATION_POLICY_AMBIGUOUS (a correct production guard). The booking keeps its own frozen reference.
    await m.query(`UPDATE policy_versions SET status = 'retired', effective_until = GREATEST(now(), effective_from + interval '1 millisecond') WHERE id = $1`, [quote.policyVersionId]);
    if (o.startInHours !== undefined) {
      const s = new Date(Date.now() + o.startInHours * H).toISOString(); const e = new Date(Date.now() + (o.startInHours + 4) * H).toISOString();
      await m.query(`UPDATE bookings SET scheduled_start_at = $2, scheduled_end_at = $3 WHERE id = $1`, [bookingId, s, e]);
    }
    await m.query(`INSERT INTO booking_stops (booking_id, stop_sequence, stop_type, address, location) VALUES ($1,1,'pickup','Pickup Street 1', ST_SetSRID(ST_MakePoint(77.1,12.9),4326)), ($1,2,'drop','Drop Road 2', ST_SetSRID(ST_MakePoint(77.6,13.1),4326))`, [bookingId]);
    const amount = o.paid ?? 105000;
    if (amount > 0) {
      const order = await fac.paymentOrder(bookingId, amount); const txn = await fac.capture(order, amount);
      await m.query(`INSERT INTO payment_allocations (payment_transaction_id, booking_id, allocation_type, amount_minor) VALUES ($1,$2,'advance',$3)`, [txn, bookingId, amount]);
    }
    const b = (await m.query(`SELECT scheduled_start_at, scheduled_end_at, service_area_id, vehicle_category_id FROM bookings WHERE id = $1`, [bookingId]))[0];
    await m.query(`INSERT INTO inventory_reservations (booking_id, service_area_id, vehicle_category_id, starts_at, ends_at, status) VALUES ($1,$2,$3,$4,$5,'confirmed')`, [bookingId, b.service_area_id, b.vehicle_category_id, b.scheduled_start_at, b.scheduled_end_at]);
    await m.query(`UPDATE bookings SET booking_status = 'confirmed', confirmed_at = now(), payment_status = 'paid' WHERE id = $1`, [bookingId]);
    return { bookingId, categoryId: b.vehicle_category_id as string, areaId: b.service_area_id as string };
  });
}
