import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { DispatchReadinessService } from './dispatch-readiness.service';
import { notFoundErr } from './dispatch-support';

export interface Candidate {
  driverId: string; driverName: string; vehicleId: string; registrationNumber: string; vehicleModel: string | null; seatingCapacity: number;
  standingAssignment: boolean; sameServiceArea: boolean;
  eligible: boolean; /** why the pair cannot be assigned (empty when eligible) */ rejectionCodes: string[]; /** informational, never a rejection */ flags: string[];
}

/**
 * Eligible driver and vehicle candidates for one booking (Phase 15.2). It READS the shared Phase 11 evaluation (fn_assignment_pair_blockers: driver,
 * vehicle, documents, partner, licence class, category) and adds only the time-dependent facts that evaluation does not cover: overlapping live
 * assignments, availability blocks, declared weekly hours and seating against the passengers. The database trigger repeats every hard rule at
 * assignment time, so a candidate list is advice, not a reservation.
 *
 * Deterministic: pairs with a standing driver-vehicle assignment first, then vehicles based in the booking's service area, then driver creation time
 * and ids. There is NO nearest-driver logic and no scoring (live location belongs to Phase 16). A pair across two different owners is never a candidate.
 */
@Injectable()
export class DispatchMatchingService {
  constructor(private readonly ds: DataSource, private readonly readiness: DispatchReadinessService) {}

  async candidates(bookingId: string, o: { pairing: 'standing' | 'any'; includeRejected: boolean; limit: number }) {
    const b = (await this.ds.query(`SELECT id, vehicle_category_id, service_area_id, passenger_count, scheduled_start_at, scheduled_end_at FROM bookings WHERE id = $1`, [bookingId]))[0];
    if (!b) throw notFoundErr('BOOKING_NOT_FOUND', 'booking not found');
    const rows: any[] = await this.ds.query(
      `WITH pairs AS (
         SELECT d.id AS driver_id, du.display_name AS driver_name, d.created_at AS driver_created, d.availability_status, v.id AS vehicle_id, v.registration_number, v.model, v.seating_capacity,
                (dva.id IS NOT NULL) AS standing, (v.service_area_id IS NOT DISTINCT FROM $3::uuid) AS same_area,
                fn_assignment_pair_blockers(d.id, v.id, ($5::timestamptz AT TIME ZONE 'Asia/Kolkata')::date, (now() AT TIME ZONE 'Asia/Kolkata')::date) AS pair_blockers,
                EXISTS (SELECT 1 FROM booking_assignments a WHERE a.driver_id = d.id AND a.status IN ('offered','accepted') AND a.booking_id <> $1 AND a.period && tstzrange($4::timestamptz, $5::timestamptz, '[)')) AS driver_busy,
                EXISTS (SELECT 1 FROM booking_assignments a WHERE a.vehicle_id = v.id AND a.status IN ('offered','accepted') AND a.booking_id <> $1 AND a.period && tstzrange($4::timestamptz, $5::timestamptz, '[)')) AS vehicle_busy,
                EXISTS (SELECT 1 FROM availability_blocks ab WHERE ab.status = 'active' AND ab.kind IN ('maintenance','operator_block','leave','temporary_unavailability') AND ab.driver_id = d.id AND ab.period && tstzrange($4::timestamptz, $5::timestamptz, '[)')) AS driver_blocked,
                EXISTS (SELECT 1 FROM availability_blocks ab WHERE ab.status = 'active' AND ab.kind IN ('maintenance','operator_block','leave','temporary_unavailability') AND ab.vehicle_id = v.id AND ab.period && tstzrange($4::timestamptz, $5::timestamptz, '[)')) AS vehicle_blocked,
                CASE WHEN NOT EXISTS (SELECT 1 FROM driver_availability da WHERE da.driver_id = d.id AND da.validity @> ($4::timestamptz AT TIME ZONE 'Asia/Kolkata')::date) THEN NULL
                     WHEN ($4::timestamptz AT TIME ZONE 'Asia/Kolkata')::date <> ($5::timestamptz AT TIME ZONE 'Asia/Kolkata')::date THEN NULL
                     ELSE EXISTS (SELECT 1 FROM driver_availability da WHERE da.driver_id = d.id AND da.validity @> ($4::timestamptz AT TIME ZONE 'Asia/Kolkata')::date
                                   AND da.day_of_week = EXTRACT(DOW FROM ($4::timestamptz AT TIME ZONE 'Asia/Kolkata'))::int
                                   AND da.start_time <= ($4::timestamptz AT TIME ZONE 'Asia/Kolkata')::time AND da.end_time >= ($5::timestamptz AT TIME ZONE 'Asia/Kolkata')::time) END AS in_window,
                EXISTS (SELECT 1 FROM driver_availability da WHERE da.driver_id = d.id AND da.validity @> ($4::timestamptz AT TIME ZONE 'Asia/Kolkata')::date) AS has_windows
           FROM driver_profiles d JOIN users du ON du.id = d.user_id
           JOIN vehicles v ON v.vehicle_category_id = $2 AND v.deleted_at IS NULL
           LEFT JOIN driver_vehicle_assignments dva ON dva.driver_id = d.id AND dva.vehicle_id = v.id AND dva.status = 'active'
          WHERE d.deleted_at IS NULL
            AND (dva.id IS NOT NULL OR ($6::boolean AND d.fleet_partner_id IS NOT DISTINCT FROM v.fleet_partner_id AND v.status = 'active' AND d.approval_status = 'approved' AND d.eligibility_status = 'eligible'))
       )
       SELECT *, (cardinality(pair_blockers) = 0 AND NOT driver_busy AND NOT vehicle_busy AND NOT driver_blocked AND NOT vehicle_blocked AND in_window IS NOT FALSE AND seating_capacity >= $7) AS eligible
         FROM pairs ORDER BY eligible DESC, standing DESC, same_area DESC, driver_created, driver_id, vehicle_id LIMIT $8`,
      [bookingId, b.vehicle_category_id, b.service_area_id, b.scheduled_start_at, b.scheduled_end_at, o.pairing === 'any', b.passenger_count, o.limit * 4]);
    const all: Candidate[] = rows.map((r) => {
      const codes: string[] = [...(r.pair_blockers as string[])];
      if (r.driver_busy) codes.push('DRIVER_ALREADY_COMMITTED');
      if (r.vehicle_busy) codes.push('VEHICLE_ALREADY_COMMITTED');
      if (r.driver_blocked) codes.push('DRIVER_BLOCKED');
      if (r.vehicle_blocked) codes.push('VEHICLE_BLOCKED');
      if (r.in_window === false) codes.push('OUTSIDE_DECLARED_AVAILABILITY');
      if (r.seating_capacity < b.passenger_count) codes.push('SEATING_BELOW_PASSENGERS');
      const flags: string[] = [];
      if (r.availability_status !== 'online') flags.push('DRIVER_OFFLINE_NOW');
      if (!r.has_windows) flags.push('AVAILABILITY_NOT_DECLARED');
      else if (r.in_window === null) flags.push('MULTI_DAY_AVAILABILITY_NOT_CHECKED');
      return {
        driverId: r.driver_id, driverName: r.driver_name, vehicleId: r.vehicle_id, registrationNumber: r.registration_number, vehicleModel: r.model ?? null, seatingCapacity: r.seating_capacity,
        standingAssignment: r.standing, sameServiceArea: r.same_area, eligible: codes.length === 0, rejectionCodes: codes, flags,
      };
    });
    const eligible = all.filter((c) => c.eligible).slice(0, o.limit);
    const rejected = o.includeRejected ? all.filter((c) => !c.eligible).slice(0, o.limit) : [];
    const ready = (await this.readiness.evaluate([bookingId])).get(bookingId)!;
    return { bookingId, booking: { dispatchable: ready.dispatchable, blockers: ready.blockers, warnings: ready.warnings }, pairing: o.pairing, eligible, rejected };
  }
}
