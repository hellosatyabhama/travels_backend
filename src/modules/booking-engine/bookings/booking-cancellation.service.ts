import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { returnedRows } from '../../auth/crypto/db-rows';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { IdempotencyService } from '../../../infrastructure/idempotency/idempotency.service';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { badRequest, minor, unprocessable } from '../../commercial/common';
import { computeCancellation, hoursBefore, type FrozenRule } from './booking-calc';
import { addHistory, mapBookingDbError, paidMinor } from './booking-support';
import { BookingService } from './booking.service';
import { closeOperationsForBooking } from '../../dispatch/dispatch-lifecycle';
import type { AdminCancelBookingDto, CancelBookingDto } from './booking.dto';

const OPEN = ['draft', 'pending_payment', 'awaiting_confirmation', 'confirmed'];
const PENDING_CHANGE = ['quoted', 'pending_payment', 'pending_approval', 'approved'];

/**
 * Cancellation. Customers cancel their own bookings (until the pickup); staff cancel any open booking with a reason and a recent
 * authentication. The consequence is computed from the policy FROZEN on the booking, in integer paise. Cancelling releases the inventory hold
 * or reservation, releases a reserved (not yet redeemed) promotion use, cancels pending changes and records the refund ELIGIBILITY for the
 * payment phase; it executes no refund, and it never touches a driver assignment or a trip (operations are told through the event).
 */
@Injectable()
export class BookingCancellationService {
  constructor(private readonly ds: DataSource, private readonly idem: IdempotencyService, private readonly audit: FleetAuditService, private readonly bookings: BookingService) {}

  customerCancel(p: AuthPrincipal, bookingId: string, dto: CancelBookingDto, key: string | undefined, ctx: ClientContext) {
    const code = dto.reasonCode ?? 'customer_request';
    if (code !== 'customer_request' && code !== 'other') throw badRequest('REASON_NOT_ALLOWED', 'customers may only cancel with the reason customer_request or other');
    return this.idem.run({ scope: 'booking.cancel', actorId: p.userId, key, request: { bookingId, code, detail: dto.reasonDetail ?? null } }, async (m) => {
      await this.cancelIn(m, bookingId, { type: 'customer', userId: p.userId }, code, dto.reasonDetail ?? null, ctx);
      return { code: 200, body: await this.bookings.view(m, bookingId), resourceType: 'booking', resourceId: bookingId };
    });
  }

  staffCancel(p: AuthPrincipal, bookingId: string, dto: AdminCancelBookingDto, key: string | undefined, ctx: ClientContext) {
    const code = dto.reasonCode ?? 'ops_unable_to_fulfil';
    return this.idem.run({ scope: 'booking.cancel.staff', actorId: p.userId, key, request: { bookingId, code, detail: dto.reasonDetail } }, async (m) => {
      await this.cancelIn(m, bookingId, { type: 'staff', userId: p.userId }, code, dto.reasonDetail, ctx);
      return { code: 200, body: await this.bookings.view(m, bookingId), resourceType: 'booking', resourceId: bookingId };
    });
  }

  /** Internal operation, shared with any later workflow that must cancel a booking (e.g. payment timeout). Runs inside the caller's transaction. */
  async cancelIn(m: EntityManager, bookingId: string, actor: { type: 'customer' | 'staff' | 'system'; userId: string | null }, reasonCode: string, detail: string | null, ctx: Partial<ClientContext>): Promise<void> {
    const b = (await m.query(
      actor.type === 'customer'
        ? `SELECT b.* FROM bookings b JOIN customer_profiles c ON c.id = b.customer_id WHERE b.id = $1 AND c.user_id = $2 FOR UPDATE OF b`
        : `SELECT b.* FROM bookings b WHERE b.id = $1 FOR UPDATE`, actor.type === 'customer' ? [bookingId, actor.userId] : [bookingId]))[0];
    if (!b) throw new NotFoundException({ message: 'BOOKING_NOT_FOUND: booking not found', code: 'BOOKING_NOT_FOUND' });
    if (!OPEN.includes(b.booking_status)) throw new ConflictException({ message: `BOOKING_NOT_CANCELLABLE: the booking is ${b.booking_status}`, code: 'BOOKING_NOT_CANCELLABLE' });
    const now = new Date((await m.query(`SELECT now() AS n`))[0].n);
    const hours = hoursBefore(new Date(b.scheduled_start_at), now);
    if (actor.type === 'customer' && hours <= 0) throw unprocessable('PICKUP_PASSED', 'the pickup time has passed: contact support');
    const snap = (await m.query(`SELECT snapshot FROM booking_policy_snapshots WHERE booking_id = $1 AND policy_type = 'cancellation'`, [bookingId]))[0]?.snapshot as { rules?: FrozenRule[] } | undefined;
    if (!snap?.rules?.length) throw unprocessable('CANCELLATION_POLICY_MISSING', 'the booking has no cancellation terms on record: contact support');
    const paid = await paidMinor(m, bookingId);
    const calc = computeCancellation(snap.rules, hours, BigInt(b.total_minor), paid);

    try {
      const c = (await m.query(
        `INSERT INTO booking_cancellations (booking_id, reason_code, reason_detail, cancelled_by, cancelled_by_type, policy_version_id, hours_before_pickup, charge_minor, refundable_minor, refund_eligibility, status, requires_approval, cancelled_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'completed',false,now()) RETURNING id`,
        [bookingId, reasonCode, detail, actor.userId, actor.type, b.cancellation_policy_version_id, Math.max(0, Math.round(hours * 100) / 100), calc.chargeMinor.toString(), calc.refundableMinor.toString(), calc.refundEligibility]))[0];
      await m.query(`UPDATE bookings SET booking_status = 'cancelled', cancelled_at = now(), version = version + 1, payment_status = CASE WHEN $2::bigint > 0 AND $3::bigint > 0 THEN 'refund_pending' ELSE payment_status END WHERE id = $1`,
        [bookingId, paid.toString(), calc.refundableMinor.toString()]);
      const holds = returnedRows(await m.query(`UPDATE inventory_holds SET status = 'released', released_at = now() WHERE booking_id = $1 AND status = 'active' RETURNING id`, [bookingId]));
      const resv = returnedRows(await m.query(`UPDATE inventory_reservations SET status = 'cancelled', released_at = now(), release_reason = 'booking_cancelled' WHERE booking_id = $1 AND status = 'confirmed' RETURNING id`, [bookingId]));
      const promo = returnedRows(await m.query(`UPDATE promotion_redemptions SET status = 'released' WHERE booking_id = $1 AND status = 'reserved' RETURNING id`, [bookingId]));
      const changes: any[] = returnedRows(await m.query(`UPDATE booking_change_requests SET status = 'cancelled', version = version + 1 WHERE booking_id = $1 AND status = ANY($2) RETURNING id`, [bookingId, PENDING_CHANGE]));
      for (const ch of changes) await m.query(`INSERT INTO booking_change_history (change_request_id, from_status, to_status, actor_type, actor_user_id, reason) VALUES ($1,NULL,'cancelled',$2,$3,'booking cancelled')`, [ch.id, actor.type, actor.userId]);
      await addHistory(m, bookingId, b.booking_status, 'cancelled', actor.type, actor.userId, detail ?? reasonCode, ctx.requestId);
      // Phase 15: offers and the trip are closed in this same transaction (a started trip refuses the cancellation: decision DX-09)
      const assignments = (await closeOperationsForBooking(m, this.audit, bookingId, 'cancelled', actor, detail ?? reasonCode)).withdrawn;
      await this.audit.record(m, { action: 'booking.cancelled', actorUserId: actor.userId, entityType: 'booking', entityId: bookingId, reason: detail ?? reasonCode,
        before: { status: b.booking_status }, after: { status: 'cancelled', chargeMinor: minor(calc.chargeMinor), refundableMinor: minor(calc.refundableMinor), refundEligibility: calc.refundEligibility }, ctx });
      await this.audit.publish(m, 'booking.cancelled', 'booking', bookingId, {
        bookingNumber: b.booking_number, cancellationId: c.id, cancelledBy: actor.type, reasonCode, chargeMinor: minor(calc.chargeMinor), refundableMinor: minor(calc.refundableMinor), refundEligibility: calc.refundEligibility,
        paidMinor: minor(paid), hadReservation: resv.length > 0, releasedHold: holds.length > 0, releasedPromotion: promo.length > 0, openAssignments: assignments });
    } catch (e) { mapBookingDbError(e); }
  }
}
