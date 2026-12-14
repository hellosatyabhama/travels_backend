import { EntityManager } from 'typeorm';
import { ConflictException } from '@nestjs/common';
import { unprocessable } from '../../commercial/common';

export type Actor = 'customer' | 'driver' | 'staff' | 'system';

/** Appends to the append-only booking status history. */
export async function addHistory(m: EntityManager, bookingId: string, from: string | null, to: string, actor: Actor, actorUserId: string | null, reason: string | null, correlationId?: string | null): Promise<void> {
  await m.query(`INSERT INTO booking_status_history (booking_id, from_status, to_status, actor_type, actor_user_id, reason, correlation_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [bookingId, from, to, actor, actorUserId, reason, correlationId ?? null]);
}

/** Captured money allocated to the booking (paise). Nothing is allocated before the payment phase, so this is 0 today. */
export async function paidMinor(m: EntityManager, bookingId: string): Promise<bigint> {
  return BigInt((await m.query(`SELECT COALESCE(SUM(amount_minor), 0)::text AS n FROM payment_allocations WHERE booking_id = $1`, [bookingId]))[0].n);
}

/**
 * Booking-time D-41: a category, service type and service area must still be commercially offerable. Takes share locks in the global order
 * (category, service type, service area). Existing confirmed bookings are never re-checked here: only NEW commercial activity is.
 */
export async function assertOfferable(m: EntityManager, b: { vehicleCategoryId: string; serviceTypeId: string; serviceAreaId: string }): Promise<void> {
  const c = (await m.query(`SELECT status, operating_eligibility FROM vehicle_categories WHERE id = $1 AND deleted_at IS NULL FOR SHARE`, [b.vehicleCategoryId]))[0];
  if (!c || c.status !== 'active' || c.operating_eligibility !== 'eligible') throw unprocessable('CATEGORY_NOT_OFFERABLE', 'this vehicle category is not currently available for booking');
  const t = (await m.query(`SELECT status FROM service_types WHERE id = $1 FOR SHARE`, [b.serviceTypeId]))[0];
  if (!t || t.status !== 'active') throw unprocessable('SERVICE_TYPE_NOT_OFFERABLE', 'this service is not currently available for booking');
  const a = (await m.query(`SELECT status FROM service_areas WHERE id = $1 AND deleted_at IS NULL FOR SHARE`, [b.serviceAreaId]))[0];
  if (!a || a.status !== 'active') throw unprocessable('SERVICE_AREA_NOT_OFFERABLE', 'this service area is not currently available for booking');
}

/** Maps trigger violations of the Phase 13 guards to domain errors. Anything else is rethrown untouched. */
export function mapBookingDbError(e: any): never {
  const msg = String(e?.message ?? '');
  if (e?.code === 'SB005') throw unprocessable('PROMOTION_LIMIT_REACHED', 'this promotion has reached its usage limit');
  if (e?.code === 'SB006') throw unprocessable('PROMOTION_CUSTOMER_LIMIT_REACHED', 'you have already used this promotion the maximum number of times');
  if (e?.code === '23000' && /promotion .* is not currently redeemable/.test(msg)) throw unprocessable('PROMOTION_NOT_VALID', 'the promotion on this quotation is no longer valid');
  if (e?.code === '23000' && /cannot be booked/.test(msg)) throw unprocessable('NOT_OFFERABLE', 'the booking is no longer commercially offerable');
  if (e?.code === '23000' && /is not in the future/.test(msg)) throw unprocessable('PICKUP_PASSED', 'the pickup time has passed');
  if (e?.code === '23000' && /cannot change status/.test(msg)) throw new ConflictException({ message: 'BOOKING_FINAL: the booking is in a final state and cannot change', code: 'BOOKING_FINAL' });
  if (e?.code === '23505' && /uq_bookings_quote_id/.test(msg)) throw new ConflictException({ message: 'QUOTE_ALREADY_BOOKED: this quotation has already been used for a booking', code: 'QUOTE_ALREADY_BOOKED' });
  throw e;
}
