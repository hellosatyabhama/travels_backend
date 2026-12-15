import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { returnedRows } from '../../auth/crypto/db-rows';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { IdempotencyService } from '../../../infrastructure/idempotency/idempotency.service';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { iso, minor, unprocessable } from '../../commercial/common';
import { InventoryService } from '../inventory/inventory.service';
import { computeReschedule, hoursBefore, type FrozenRule } from './booking-calc';
import { assertOfferable, mapBookingDbError } from './booking-support';
import { BookingService } from './booking.service';
import { closeOperationsForBooking } from '../../dispatch/dispatch-lifecycle';
import type { RescheduleBookingDto } from './booking.dto';

const PENDING = ['quoted', 'pending_payment', 'pending_approval', 'approved'];

/**
 * Rescheduling a CONFIRMED booking to a new pickup time. The journey keeps its duration, its route and its quoted price; only the schedule
 * moves. The policy frozen on the booking decides whether the change is allowed and what it costs.
 *  - no fee: the change is applied in the same transaction.
 *  - a fee: a change request waits in `pending_payment` holding the NEW window; the old reservation stays untouched until the payment phase
 *    calls applyChange() after verified payment. No payment is simulated here.
 * The new window is secured BEFORE the old one is released, in one transaction, so a failure always leaves the original booking exactly as it was.
 * The booking's own current reservation still counts while the new window is checked (conservative: moving onto an overlapping window of a
 * fully-booked category is refused). A change is never priced again: the original price snapshot is not touched.
 */
@Injectable()
export class BookingChangeService {
  constructor(
    private readonly ds: DataSource, private readonly config: ConfigService, private readonly idem: IdempotencyService, private readonly audit: FleetAuditService,
    private readonly inventory: InventoryService, private readonly bookings: BookingService,
  ) {}

  reschedule(p: AuthPrincipal, bookingId: string, dto: RescheduleBookingDto, key: string | undefined, ctx: ClientContext) {
    return this.idem.run({ scope: 'booking.reschedule', actorId: p.userId, key, request: { bookingId, newPickupAt: new Date(dto.newPickupAt).toISOString(), note: dto.note ?? null } }, async (m) => {
      const changeId = await this.requestIn(m, p, bookingId, dto, ctx);
      return { code: 201, body: await this.bookings.view(m, bookingId), resourceType: 'booking_change_request', resourceId: changeId };
    });
  }

  private async requestIn(m: EntityManager, p: AuthPrincipal, bookingId: string, dto: RescheduleBookingDto, ctx: ClientContext): Promise<string> {
    const b = (await m.query(`SELECT b.* FROM bookings b JOIN customer_profiles c ON c.id = b.customer_id WHERE b.id = $1 AND c.user_id = $2 FOR UPDATE OF b`, [bookingId, p.userId]))[0];
    if (!b) throw new NotFoundException({ message: 'BOOKING_NOT_FOUND: booking not found', code: 'BOOKING_NOT_FOUND' });
    if (b.booking_status !== 'confirmed') throw new ConflictException({ message: `BOOKING_NOT_RESCHEDULABLE: only a confirmed booking can be rescheduled (this one is ${b.booking_status})`, code: 'BOOKING_NOT_RESCHEDULABLE' });
    if (!b.rescheduling_policy_version_id) throw unprocessable('RESCHEDULING_POLICY_NOT_CONFIGURED', 'this booking cannot be rescheduled: no rescheduling policy applied when it was made');
    const snap = (await m.query(`SELECT snapshot FROM booking_policy_snapshots WHERE booking_id = $1 AND policy_type = 'rescheduling'`, [bookingId]))[0]?.snapshot as { rules?: FrozenRule[] } | undefined;
    if (!snap?.rules?.length) throw unprocessable('RESCHEDULING_POLICY_NOT_CONFIGURED', 'this booking has no rescheduling terms on record');
    if ((await m.query(`SELECT 1 FROM booking_change_requests WHERE booking_id = $1 AND status = ANY($2) LIMIT 1`, [bookingId, PENDING])).length)
      throw new ConflictException({ message: 'CHANGE_ALREADY_PENDING: another change to this booking is still in progress', code: 'CHANGE_ALREADY_PENDING' });

    const now = new Date((await m.query(`SELECT now() AS n`))[0].n);
    const oldStart = new Date(b.scheduled_start_at); const oldEnd = new Date(b.scheduled_end_at);
    const newStart = new Date(dto.newPickupAt); const newEnd = new Date(newStart.getTime() + (oldEnd.getTime() - oldStart.getTime()));
    if (newStart <= now) throw unprocessable('PICKUP_PASSED', 'the new pickup time must be in the future');
    if (newStart.getTime() === oldStart.getTime()) throw unprocessable('NO_CHANGE', 'the new pickup time is the same as the current one');
    const hours = hoursBefore(oldStart, now);
    const calc = computeReschedule(snap.rules, hours, BigInt(b.total_minor));
    if (!calc.allowed) throw unprocessable('RESCHEDULE_NOT_ALLOWED', 'this booking can no longer be rescheduled under its terms');
    if (calc.maxReschedules != null) {
      const done = Number((await m.query(`SELECT count(*) AS n FROM booking_change_requests WHERE booking_id = $1 AND change_type = 'reschedule' AND status = 'applied'`, [bookingId]))[0].n);
      if (done >= calc.maxReschedules) throw unprocessable('RESCHEDULE_LIMIT_REACHED', `this booking has already been rescheduled the maximum number of times (${calc.maxReschedules})`);
    }
    await assertOfferable(m, { vehicleCategoryId: b.vehicle_category_id, serviceTypeId: b.service_type_id, serviceAreaId: b.service_area_id });
    const resv = (await m.query(`SELECT id FROM inventory_reservations WHERE booking_id = $1 AND status = 'confirmed' FOR UPDATE`, [bookingId]))[0];
    if (!resv) throw new ConflictException({ message: 'BOOKING_NOT_RESCHEDULABLE: the booking holds no confirmed inventory', code: 'BOOKING_NOT_RESCHEDULABLE' });

    const avail = await this.inventory.evaluate(m, { areaId: b.service_area_id, categoryId: b.vehicle_category_id, start: newStart, end: newEnd });
    if (!avail.poolConfigured) throw unprocessable('INVENTORY_NOT_CONFIGURED', 'this category is not open for booking in this area');
    if (avail.reservableUnits < 1) throw new ConflictException({ message: 'INVENTORY_UNAVAILABLE: no vehicle of this category can be promised for the new dates', code: 'INVENTORY_UNAVAILABLE' });

    const fee = calc.feeMinor;
    const minutes = fee > 0n ? this.bookings.holdMinutes() : 60;
    const holdExpiry = new Date((await m.query(`SELECT LEAST(now() + ($1::int * interval '1 minute'), $2::timestamptz) AS t`, [minutes, newStart]))[0].t);
    try {
      const ch = (await m.query(
        `INSERT INTO booking_change_requests (booking_id, requested_by, requested_by_type, change_type, status, requires_approval, price_difference_minor, amount_due_minor, refund_due_minor, expires_at)
         VALUES ($1,$2,'customer','reschedule','quoted',false,0,$3,0,$4) RETURNING id`, [bookingId, p.userId, fee.toString(), fee > 0n ? holdExpiry : null]))[0];
      const holdId = await this.inventory.allocateHold(m, { bookingId, areaId: b.service_area_id, categoryId: b.vehicle_category_id, start: newStart, end: newEnd, expiresAt: holdExpiry, changeRequestId: ch.id });
      await m.query(`INSERT INTO booking_reschedule_requests (change_request_id, original_reservation_id, new_hold_id, original_start_at, original_end_at, new_start_at, new_end_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [ch.id, resv.id, holdId, oldStart, oldEnd, newStart, newEnd]);
      await m.query(`INSERT INTO booking_change_items (change_request_id, item_type, old_value, new_value) VALUES ($1,'pickup_at',$2::jsonb,$3::jsonb)`, [ch.id, JSON.stringify({ pickupAt: oldStart.toISOString() }), JSON.stringify({ pickupAt: newStart.toISOString() })]);
      await m.query(`INSERT INTO booking_change_history (change_request_id, from_status, to_status, actor_type, actor_user_id, reason) VALUES ($1,NULL,'quoted','customer',$2,$3)`, [ch.id, p.userId, dto.note ?? null]);
      await this.audit.record(m, { action: 'booking.reschedule_requested', actorUserId: p.userId, entityType: 'booking', entityId: bookingId, after: { changeRequestId: ch.id, feeMinor: minor(fee) }, ctx });
      if (fee === 0n) await this.applyChange(m, ch.id, { type: 'customer', userId: p.userId }, ctx);
      else {
        await m.query(`UPDATE booking_change_requests SET status = 'pending_payment', version = version + 1 WHERE id = $1`, [ch.id]);
        await m.query(`INSERT INTO booking_change_history (change_request_id, from_status, to_status, actor_type, actor_user_id, reason) VALUES ($1,'quoted','pending_payment','system',NULL,'awaiting payment of the rescheduling fee')`, [ch.id]);
        await this.audit.publish(m, 'booking.reschedule_requested', 'booking', bookingId, { changeRequestId: ch.id, bookingNumber: b.booking_number, feeMinor: minor(fee), paymentDeadline: iso(holdExpiry) });
      }
      return ch.id;
    } catch (e) { mapBookingDbError(e); }
  }

  /**
   * Applies a change whose requirements are met (no fee, or the fee verified paid). Internal: the payment phase calls it inside its own
   * transaction. Secures the new window first, then releases the old reservation, then moves the booking; any failure rolls all of it back.
   */
  async applyChange(m: EntityManager, changeId: string, actor: { type: 'customer' | 'staff' | 'system'; userId: string | null }, ctx: Partial<ClientContext>, opts: { verifyPayment?: boolean } = {}): Promise<void> {
    const head = (await m.query(`SELECT booking_id FROM booking_change_requests WHERE id = $1`, [changeId]))[0];
    if (!head) throw new NotFoundException({ message: 'CHANGE_NOT_FOUND: change request not found', code: 'CHANGE_NOT_FOUND' });
    const b = (await m.query(`SELECT * FROM bookings WHERE id = $1 FOR UPDATE`, [head.booking_id]))[0];
    const ch = (await m.query(`SELECT * FROM booking_change_requests WHERE id = $1 FOR UPDATE`, [changeId]))[0];
    if (!PENDING.includes(ch.status)) throw new ConflictException({ message: `CHANGE_NOT_APPLICABLE: the change is ${ch.status}`, code: 'CHANGE_NOT_APPLICABLE' });
    if (b.booking_status !== 'confirmed') throw new ConflictException({ message: `BOOKING_NOT_RESCHEDULABLE: the booking is ${b.booking_status}`, code: 'BOOKING_NOT_RESCHEDULABLE' });
    const r = (await m.query(`SELECT * FROM booking_reschedule_requests WHERE change_request_id = $1`, [changeId]))[0];
    if (opts.verifyPayment && BigInt(ch.amount_due_minor) > 0n) {
      const paid = BigInt((await m.query(
        `SELECT COALESCE(SUM(a.amount_minor), 0)::text AS n FROM payment_allocations a JOIN payment_transactions t ON t.id = a.payment_transaction_id JOIN payment_orders o ON o.id = t.payment_order_id
          WHERE o.change_request_id = $1 AND a.allocation_type = 'change'`, [changeId]))[0].n);
      if (paid < BigInt(ch.amount_due_minor)) throw unprocessable('PAYMENT_INSUFFICIENT', 'the rescheduling fee has not been paid in full');
    }
    const hold = (await m.query(`SELECT id, status, expires_at FROM inventory_holds WHERE id = $1 FOR UPDATE`, [r.new_hold_id]))[0];
    if (!hold || hold.status !== 'active' || new Date(hold.expires_at) <= new Date()) throw unprocessable('HOLD_EXPIRED', 'the reserved new dates were released because the change was not completed in time');
    await assertOfferable(m, { vehicleCategoryId: b.vehicle_category_id, serviceTypeId: b.service_type_id, serviceAreaId: b.service_area_id });
    const released = returnedRows(await m.query(`UPDATE inventory_reservations SET status = 'released', released_at = now(), release_reason = 'rescheduled' WHERE id = $1 AND status = 'confirmed' RETURNING id`, [r.original_reservation_id]));
    if (!released.length) throw new ConflictException({ message: 'BOOKING_NOT_RESCHEDULABLE: the booking no longer holds its original reservation', code: 'BOOKING_NOT_RESCHEDULABLE' });
    await m.query(`SELECT fn_convert_hold_to_reservation($1)`, [r.new_hold_id]);
    const delta = new Date(r.new_start_at).getTime() - new Date(r.original_start_at).getTime();
    await m.query(`UPDATE bookings SET scheduled_start_at = $2, scheduled_end_at = $3, version = version + 1 WHERE id = $1`, [b.id, r.new_start_at, r.new_end_at]);
    await m.query(`UPDATE booking_stops SET planned_at = planned_at + ($2::bigint * interval '1 millisecond') WHERE booking_id = $1 AND planned_at IS NOT NULL`, [b.id, delta]);
    // Phase 15: a live assignment was made for the OLD window; it is withdrawn so the guards re-validate the new one (decision DX-19). A started trip refuses.
    await closeOperationsForBooking(m, this.audit, b.id, 'rescheduled', actor, 'booking_rescheduled');
    if (BigInt(ch.amount_due_minor) > 0n)
      await m.query(`INSERT INTO booking_adjustments (booking_id, change_request_id, adjustment_type, amount_minor, currency, reason, created_by) VALUES ($1,$2,'penalty',$3,$4,'rescheduling fee',$5)`, [b.id, changeId, ch.amount_due_minor, b.currency, actor.userId]);
    await m.query(`UPDATE booking_change_requests SET status = 'applied', applied_at = now(), version = version + 1 WHERE id = $1`, [changeId]);
    await m.query(`INSERT INTO booking_change_history (change_request_id, from_status, to_status, actor_type, actor_user_id, reason) VALUES ($1,$2,'applied',$3,$4,NULL)`, [changeId, ch.status, actor.type, actor.userId]);
    await this.audit.record(m, { action: 'booking.rescheduled', actorUserId: actor.userId, entityType: 'booking', entityId: b.id, before: { pickupAt: iso(r.original_start_at) }, after: { pickupAt: iso(r.new_start_at), feeMinor: minor(ch.amount_due_minor) }, ctx });
    await this.audit.publish(m, 'booking.rescheduled', 'booking', b.id, { bookingNumber: b.booking_number, changeRequestId: changeId, oldPickupAt: iso(r.original_start_at), newPickupAt: iso(r.new_start_at), feeMinor: minor(ch.amount_due_minor) });
  }
}
