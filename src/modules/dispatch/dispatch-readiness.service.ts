import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import { cfgBool } from './dispatch-support';

export const CLOSED_BOOKING = ['cancelled', 'expired', 'completed', 'no_show'];
const PENDING_CHANGE = ['quoted', 'pending_payment', 'pending_approval', 'approved'];

export interface Readiness {
  bookingId: string;
  dispatchable: boolean;
  /** Reasons the booking cannot be assigned right now. Stable codes. */
  blockers: string[];
  /** Things staff should know that do not stop an assignment. */
  warnings: string[];
  indicators: {
    bookingStatus: string; paymentStatus: string; totalMinor: string; amountDueNowMinor: string; paidMinor: string; balanceMinor: string;
    hasInventoryReservation: boolean; liveAssignmentId: string | null; liveAssignmentStatus: string | null; tripStatus: string | null;
    passengerCount: number; categoryPassengerCapacity: number; categoryOperatingEligibility: string;
  };
}

/**
 * Dispatch eligibility of a BOOKING, from authoritative database facts only. A payment that exists does not make a booking dispatchable: the
 * advance must be satisfied by captured money allocated to the booking price, the reservation must be live, the schedule must be in the future,
 * no booking change may be pending, and the category must be operable. Driver and vehicle eligibility is a separate question (see matching).
 * Money is integer paise returned as strings. Nothing here writes.
 */
@Injectable()
export class DispatchReadinessService {
  constructor(private readonly ds: DataSource, private readonly cfg: ConfigService) {}

  async evaluate(bookingIds: string[], m?: EntityManager): Promise<Map<string, Readiness>> {
    const out = new Map<string, Readiness>();
    if (!bookingIds.length) return out;
    const run = (m ?? this.ds).query.bind(m ?? this.ds);
    const rows: any[] = await run(
      `SELECT b.id, b.booking_status, b.payment_status, b.passenger_count, b.scheduled_end_at, b.total_minor::text AS total_minor, b.amount_due_now_minor::text AS due_now_minor,
              vc.operating_eligibility, vc.passenger_capacity,
              COALESCE((SELECT SUM(a.amount_minor) FROM payment_allocations a WHERE a.booking_id = b.id), 0)::text AS paid_minor, -- the same definition as booking confirmation (paidMinor)
              EXISTS (SELECT 1 FROM inventory_reservations r WHERE r.booking_id = b.id AND r.status = 'confirmed') AS has_reservation,
              EXISTS (SELECT 1 FROM booking_change_requests c WHERE c.booking_id = b.id AND c.status = ANY($2)) AS change_pending,
              EXISTS (SELECT 1 FROM booking_stops s WHERE s.booking_id = b.id AND s.stop_type = 'pickup' AND (s.place_id IS NOT NULL OR s.address IS NOT NULL OR s.location IS NOT NULL)) AS has_pickup,
              EXISTS (SELECT 1 FROM booking_stops s WHERE s.booking_id = b.id AND s.stop_type = 'drop') AS has_drop,
              EXISTS (SELECT 1 FROM payment_exceptions e WHERE e.booking_id = b.id AND e.status <> 'resolved') AS payment_case_open,
              la.id AS live_id, la.status AS live_status, t.trip_status, (b.scheduled_end_at <= now()) AS schedule_passed
         FROM bookings b JOIN vehicle_categories vc ON vc.id = b.vehicle_category_id
         LEFT JOIN LATERAL (SELECT a.id, a.status FROM booking_assignments a WHERE a.booking_id = b.id AND a.status IN ('offered','accepted') LIMIT 1) la ON true
         LEFT JOIN trips t ON t.booking_id = b.id
        WHERE b.id = ANY($1)`, [bookingIds, PENDING_CHANGE]);
    const requireFull = cfgBool(this.cfg, 'DISPATCH_REQUIRE_FULL_PAYMENT');
    for (const r of rows) {
      const blockers: string[] = []; const warnings: string[] = [];
      const paid = BigInt(r.paid_minor); const total = BigInt(r.total_minor); const due = BigInt(r.due_now_minor);
      const balance = total > paid ? total - paid : 0n;
      if (CLOSED_BOOKING.includes(r.booking_status)) blockers.push('BOOKING_CLOSED');
      else if (r.booking_status !== 'confirmed') blockers.push('BOOKING_NOT_CONFIRMED');
      if (paid < due || (due > 0n && paid === 0n)) blockers.push('ADVANCE_NOT_SATISFIED');
      if (requireFull && balance > 0n) blockers.push('BALANCE_OUTSTANDING'); else if (balance > 0n) warnings.push('BALANCE_OUTSTANDING');
      if (!r.has_reservation) blockers.push('INVENTORY_RESERVATION_MISSING');
      if (r.change_pending) blockers.push('BOOKING_CHANGE_PENDING');
      if (r.schedule_passed) blockers.push('SCHEDULE_PASSED');
      if (!r.has_pickup) blockers.push('PICKUP_DETAILS_MISSING');
      if (!r.has_drop) warnings.push('DESTINATION_MISSING');
      if (r.passenger_count > r.passenger_capacity) blockers.push('PASSENGERS_EXCEED_CATEGORY_CAPACITY');
      if (r.operating_eligibility !== 'eligible') blockers.push('CATEGORY_COMPLIANCE_PENDING');
      if (r.trip_status === 'in_progress') blockers.push('TRIP_IN_PROGRESS');
      if (r.payment_case_open) warnings.push('PAYMENT_CASE_OPEN');
      out.set(r.id, {
        bookingId: r.id, dispatchable: blockers.length === 0, blockers, warnings,
        indicators: {
          bookingStatus: r.booking_status, paymentStatus: r.payment_status, totalMinor: r.total_minor, amountDueNowMinor: r.due_now_minor, paidMinor: r.paid_minor, balanceMinor: balance.toString(),
          hasInventoryReservation: r.has_reservation, liveAssignmentId: r.live_id ?? null, liveAssignmentStatus: r.live_status ?? null, tripStatus: r.trip_status ?? null,
          passengerCount: r.passenger_count, categoryPassengerCapacity: r.passenger_capacity, categoryOperatingEligibility: r.operating_eligibility,
        },
      });
    }
    return out;
  }
}
