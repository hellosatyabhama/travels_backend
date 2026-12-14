import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import type { ClientContext } from '../../auth/auth.types';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { iso, minor, unprocessable } from '../../commercial/common';
import { addHistory, assertOfferable, mapBookingDbError, paidMinor } from './booking-support';

export interface ConfirmationResult { bookingId: string; alreadyConfirmed: boolean; paidMinor: number; paymentStatus: string }

/**
 * The INTERNAL contract the payment phase calls to confirm a booking. It is deliberately not an HTTP endpoint and accepts no "payment
 * succeeded" flag from anyone: the proof is read from the database (captured money allocated to the booking by payment_allocations).
 *
 * Inside the caller's transaction it: locks the booking, refuses anything but a pending_payment booking (a confirmed one is returned as
 * already confirmed, so retries are safe), requires the amount due now to be covered, requires the inventory hold to be live (a payment that
 * arrives after the hold lapsed is NOT confirmed: the caller must refund or re-book, never oversell), re-checks that the category, service
 * and area are still offerable (a pending booking whose category was withdrawn is not confirmed: fail closed), converts the hold into a
 * confirmed reservation, and turns the reserved promotion use into a redemption. Nothing else is touched.
 */
@Injectable()
export class BookingConfirmationService {
  constructor(private readonly audit: FleetAuditService) {}

  async confirmAfterPayment(m: EntityManager, bookingId: string, ctx: Partial<ClientContext> = {}, actorUserId: string | null = null): Promise<ConfirmationResult> {
    const b = (await m.query(`SELECT * FROM bookings WHERE id = $1 FOR UPDATE`, [bookingId]))[0];
    if (!b) throw new NotFoundException({ message: 'BOOKING_NOT_FOUND: booking not found', code: 'BOOKING_NOT_FOUND' });
    const paid = await paidMinor(m, bookingId);
    if (b.booking_status === 'confirmed') return { bookingId, alreadyConfirmed: true, paidMinor: minor(paid), paymentStatus: b.payment_status };
    if (b.booking_status !== 'pending_payment') throw new ConflictException({ message: `BOOKING_NOT_CONFIRMABLE: the booking is ${b.booking_status}`, code: 'BOOKING_NOT_CONFIRMABLE' });
    if (paid < BigInt(b.amount_due_now_minor) || paid === 0n && BigInt(b.amount_due_now_minor) > 0n) throw unprocessable('PAYMENT_INSUFFICIENT', 'the payment due now has not been received in full');
    const hold = (await m.query(`SELECT id, status, expires_at FROM inventory_holds WHERE booking_id = $1 AND change_request_id IS NULL AND status = 'active' FOR UPDATE`, [bookingId]))[0];
    if (!hold || new Date(hold.expires_at) <= new Date()) throw unprocessable('HOLD_EXPIRED', 'the inventory hold expired before payment was completed: the booking cannot be confirmed');
    await assertOfferable(m, { vehicleCategoryId: b.vehicle_category_id, serviceTypeId: b.service_type_id, serviceAreaId: b.service_area_id });
    const status = paid >= BigInt(b.total_minor) ? 'paid' : 'partially_paid';
    try {
      await m.query(`SELECT fn_convert_hold_to_reservation($1)`, [hold.id]);
      await m.query(`UPDATE bookings SET booking_status = 'confirmed', confirmed_at = now(), payment_status = $2, version = version + 1 WHERE id = $1`, [bookingId, status]);
      await m.query(`UPDATE promotion_redemptions SET status = 'redeemed', redeemed_at = now() WHERE booking_id = $1 AND status = 'reserved'`, [bookingId]);
    } catch (e) { mapBookingDbError(e); }
    await addHistory(m, bookingId, 'pending_payment', 'confirmed', 'system', actorUserId, 'payment received', ctx.requestId);
    await this.audit.record(m, { action: 'booking.confirmed', actorUserId, entityType: 'booking', entityId: bookingId, before: { status: 'pending_payment' }, after: { status: 'confirmed', paymentStatus: status, paidMinor: minor(paid) }, ctx });
    await this.audit.publish(m, 'booking.confirmed', 'booking', bookingId, { bookingNumber: b.booking_number, customerId: b.customer_id, pickupAt: iso(b.scheduled_start_at), vehicleCategoryId: b.vehicle_category_id, serviceAreaId: b.service_area_id, paidMinor: minor(paid), paymentStatus: status });
    return { bookingId, alreadyConfirmed: false, paidMinor: minor(paid), paymentStatus: status };
  }
}
