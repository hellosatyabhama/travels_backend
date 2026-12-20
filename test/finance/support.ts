import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { TestCtx, Client } from '../support/auth-app';
import { Cust, Drv, call, newCustomer, newDriver, readyBooking, readyVehicle, staffToken } from '../dispatch/support';
import { partnerUser } from '../notifications/support';
import { PayoutProviderRegistry } from '../../src/modules/payouts/provider/payout-provider';

export { staffToken, newCustomer, newDriver, call };
export const q = (ctx: TestCtx, sql: string, p: unknown[] = []) => ctx.ds.query(sql, p);
export const flag = (ctx: TestCtx, k: string, v: string) => ctx.app.get(ConfigService).set(k, v);
export const mock = (ctx: TestCtx) => ctx.app.get(PayoutProviderRegistry).mock;

export interface Completed { bookingId: string; tripId: string; cust: Cust; drv: Drv; vehicleId: string; assignmentId: string }
/** A real, completed trip made through the HTTP flow (assignment, accept, en route, arrived, pickup code, start, complete). Fictional data. */
export async function completedTrip(ctx: TestCtx, dispatcher: { access: string }, o: { cust?: Cust; partnerId?: string | null; vehiclePartnerId?: string | null; drv?: Drv; startInHours?: number } = {}): Promise<Completed> {
  const cust = o.cust ?? (await newCustomer(ctx));
  const b = await readyBooking(ctx, cust, o.startInHours === undefined ? {} : { startInHours: o.startInHours });
  const drv = o.drv ?? (await newDriver(ctx, { partnerId: o.partnerId ?? null }));
  const veh = await readyVehicle(ctx, b.categoryId, { partnerId: o.vehiclePartnerId ?? null });
  const a = (await call(ctx, dispatcher.access, 'POST', `/admin/dispatch/bookings/${b.bookingId}/assignments`, { driverId: drv.driverId, vehicleId: veh })).data;
  await call(ctx, drv.access, 'POST', `/driver/assignments/${a.id}/accept`);
  const tripId = (await q(ctx, `SELECT id FROM trips WHERE booking_id = $1`, [b.bookingId]))[0].id as string;
  const act = (action: string, body: unknown = {}) => call(ctx, drv.access, 'POST', `/driver/trips/${tripId}/${action}`, body);
  await act('en-route'); await act('arrived');
  const code = (await call(ctx, cust.access, 'GET', `/trips/booking/${b.bookingId}/pickup-code`)).data.code as string;
  await act('start', { code, odometerStartKm: 1000 });
  const done = await act('complete', { odometerEndKm: 1050 });
  if (done.status !== 200) throw new Error(`trip did not complete: ${JSON.stringify(done.body)}`);
  return { bookingId: b.bookingId, tripId, cust, drv, vehicleId: veh, assignmentId: a.id };
}

/** A fleet partner with an active partner-scoped session for a user (membership + partner role), so partner endpoints can be exercised. */
export async function partnerWithUser(ctx: TestCtx): Promise<{ partnerId: string; userId: string; access: string }> {
  const person = await partnerUser(ctx);
  const partnerId = (await q(ctx, `INSERT INTO fleet_partners (partner_type, legal_name, operational_status, approval_status) VALUES ('business', $1, 'active', 'approved') RETURNING id`, [`Test Partner ${randomUUID().slice(0, 6)}`]))[0].id as string;
  await q(ctx, `INSERT INTO fleet_partner_users (partner_id, user_id, membership_role, is_active) VALUES ($1,$2,'owner', true)`, [partnerId, person.userId]);
  const role = (await q(ctx, `SELECT id FROM roles WHERE code = 'FLEET_PARTNER'`))[0].id;
  await q(ctx, `INSERT INTO user_roles (user_id, role_id, partner_id) VALUES ($1,$2,$3)`, [person.userId, role, partnerId]);
  return { partnerId, userId: person.userId, access: person.access };
}
export { Client };

import { EarningsService } from '../../src/modules/earnings/earnings.service';
import { SettlementsService } from '../../src/modules/payouts/settlements.service';
import { PayoutsService } from '../../src/modules/payouts/payouts.service';
import { DestinationsService } from '../../src/modules/payouts/destinations.service';

export type Staff = { staff: { userId: string }; access: string };
/** Publishes a commission policy (10%) once per database. Fictional test value. */
export async function ensureCommission(ctx: TestCtx, maker: Staff): Promise<void> {
  if ((await q(ctx, `SELECT 1 FROM commission_versions WHERE status = 'published' LIMIT 1`)).length) return;
  const e = ctx.app.get(EarningsService);
  const rule = await e.createRule(maker.staff.userId, { code: `S${Date.now() % 1000000}`, name: 'Test default', scope: 'default' }, null);
  const ver = await e.createVersion(maker.staff.userId, rule.id, { commissionBps: 1000, effectiveFrom: '2020-01-01T00:00:00Z' }, null);
  await e.publishVersion(maker.staff.userId, ver.id, null);
}
/** A payout in a chosen status for a freshly completed trip, built through the services (the HTTP flow is covered elsewhere). Staff users must be distinct. */
export async function payoutAt(ctx: TestCtx, who: { dispatcher: Staff; maker: Staff; checker: Staff }, upTo: 'requested' | 'approved' | 'submitted') {
  await ensureCommission(ctx, who.maker);
  const t = await completedTrip(ctx, who.dispatcher);
  const earnings = ctx.app.get(EarningsService); const settlements = ctx.app.get(SettlementsService); const payouts = ctx.app.get(PayoutsService); const dest = ctx.app.get(DestinationsService);
  await earnings.recognize(who.maker.staff.userId, t.tripId, null); await earnings.releaseAvailable(who.maker.staff.userId);
  const owner = { kind: 'driver' as const, id: t.drv.driverId };
  const acct = await dest.create(t.drv.userId, owner, { type: 'upi', holderName: 'Test Driver', upiId: `test${Date.now() % 1000000}@testbank` }, null);
  await dest.verify(who.maker.staff.userId, acct.id, null);
  const st = await settlements.generate(who.maker.staff.userId, owner, null); await settlements.approve(who.checker.staff.userId, st.id, null);
  const p = await payouts.create(who.maker.staff.userId, { settlementId: st.id, payoutAccountId: acct.id }, { requestId: null });
  if (upTo !== 'requested') { await payouts.review(who.checker.staff.userId, p.id, null); await payouts.approve(who.checker.staff.userId, p.id, null); }
  if (upTo === 'submitted') await payouts.submit(who.checker.staff.userId, p.id, null);
  const ref = (await q(ctx, `SELECT payout_reference AS r, idempotency_key AS k FROM payouts WHERE id = $1`, [p.id]))[0];
  return { ...t, payoutId: p.id as string, settlementId: st.id as string, accountId: acct.id as string, key: ref.k as string, reference: ref.r as string };
}

/** A driver with `n` completed trips whose earnings are recognised and available, a verified destination and (optionally) an approved settlement. */
export async function driverWithEarnings(ctx: TestCtx, who: { dispatcher: Staff; maker: Staff; checker: Staff }, n: number, o: { settle?: boolean; accounts?: number } = {}) {
  await ensureCommission(ctx, who.maker);
  const earnings = ctx.app.get(EarningsService); const dest = ctx.app.get(DestinationsService); const settlements = ctx.app.get(SettlementsService);
  const drv = await newDriver(ctx); const trips: Completed[] = [];
  for (let i = 0; i < n; i++) trips.push(await completedTrip(ctx, who.dispatcher, { drv, startInHours: 24 + i * 12 }));
  for (const t of trips) await earnings.recognize(who.maker.staff.userId, t.tripId, null);
  await earnings.releaseAvailable(who.maker.staff.userId, 500);
  const owner = { kind: 'driver' as const, id: drv.driverId };
  const accounts: string[] = [];
  for (let i = 0; i < (o.accounts ?? 1); i++) {
    const a = await dest.create(drv.userId, owner, { type: 'upi', holderName: 'Test Driver', upiId: `t${Date.now() % 1000000}${i}@testbank` }, null);
    await dest.verify(who.maker.staff.userId, a.id, null); accounts.push(a.id);
  }
  let settlementId: string | null = null;
  if (o.settle) { const st = await settlements.generate(who.maker.staff.userId, owner, null); await settlements.approve(who.checker.staff.userId, st.id, null); settlementId = st.id; }
  const ids = (await q(ctx, `SELECT id FROM driver_earnings WHERE driver_id = $1 ORDER BY earned_at, id`, [drv.driverId])).map((r: any) => r.id as string);
  return { drv, owner, trips, accounts, settlementId, earningIds: ids };
}

/**
 * Money contract probe for a real HTTP response body: every `*Minor` property must be a JSON integer (or null), and no money-named property may carry a digit string.
 * Returns the list of violations (empty = compliant) with the JSON path of each.
 */
export function moneyViolations(body: unknown, path = '$'): string[] {
  const out: string[] = [];
  if (Array.isArray(body)) body.forEach((x, i) => out.push(...moneyViolations(x, `${path}[${i}]`)));
  else if (body && typeof body === 'object') {
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      const at = `${path}.${k}`;
      if (/Minor$/.test(k)) { if (v !== null && v !== undefined && !(typeof v === 'number' && Number.isSafeInteger(v) && Math.abs(v) <= 1e15)) out.push(`${at}: ${JSON.stringify(v)} is not a JSON integer within range`); }
      else if (typeof v === 'string' && /^-?[0-9]{4,}$/.test(v) && /(amount|total|net|gross|fee|tax|balance|shortfall|difference|diff|paid|reserved|pending|available|commission|subtotal|discount)/i.test(k)) out.push(`${at}: money-named digit string ${v}`);
      else out.push(...moneyViolations(v, at));
    }
  }
  return out;
}
