import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { DispatchReadinessService } from './dispatch-readiness.service';
import { iso } from './dispatch-dto-support';
import { BUSINESS_DATE, notFoundErr } from './dispatch-support';

export const QUEUE_VIEWS = ['awaiting', 'upcoming', 'assigned', 'reassignment', 'rejected', 'exceptions'] as const;
export type QueueView = (typeof QUEUE_VIEWS)[number];
export const QUEUE_SORTS = ['pickup_asc', 'pickup_desc', 'priority'] as const;

export interface QueueQuery { view: QueueView; serviceAreaId?: string; vehicleCategoryId?: string; from?: string; to?: string; q?: string; sort: (typeof QUEUE_SORTS)[number]; limit: number; offset: number }

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The administrative dispatch queue. Only CONFIRMED bookings appear in the operational views. Every row carries the booking's dispatch readiness
 * (structured blocker codes), the live assignment, the last assignment outcome and the trip status. Reads only: nothing here assigns or changes anything.
 */
@Injectable()
export class DispatchQueueService {
  constructor(private readonly ds: DataSource, private readonly readiness: DispatchReadinessService) {}

  async list(q: QueueQuery): Promise<{ total: number; items: any[] }> {
    const vals: unknown[] = []; const bind = (v: unknown) => { vals.push(v); return `$${vals.length}`; };
    const where: string[] = [];
    const viewSql: Record<QueueView, string> = {
      awaiting: `b.booking_status = 'confirmed' AND la.id IS NULL AND b.scheduled_end_at > now() AND COALESCE(t.trip_status, 'scheduled') NOT IN ('in_progress','completed')`,
      upcoming: `b.booking_status = 'confirmed' AND b.scheduled_start_at >= now()`,
      assigned: `b.booking_status = 'confirmed' AND la.id IS NOT NULL`,
      reassignment: `b.booking_status = 'confirmed' AND la.id IS NULL AND b.scheduled_end_at > now() AND lastA.status IN ('rejected','expired','withdrawn')`,
      rejected: `b.booking_status = 'confirmed' AND la.id IS NULL AND lastA.status IN ('rejected','expired')`,
      exceptions: `b.booking_status = 'confirmed' AND (dr.status = 'escalated'
                     OR EXISTS (SELECT 1 FROM payment_exceptions e WHERE e.booking_id = b.id AND e.status <> 'resolved')
                     OR EXISTS (SELECT 1 FROM booking_change_requests c WHERE c.booking_id = b.id AND c.status IN ('quoted','pending_payment','pending_approval','approved'))
                     OR (la.id IS NOT NULL AND cardinality(fn_assignment_pair_blockers(la.driver_id, la.vehicle_id, ${BUSINESS_DATE('b.scheduled_end_at')}, ${BUSINESS_DATE('now()')})) > 0))`,
    };
    where.push(viewSql[q.view]);
    if (q.serviceAreaId) where.push(`b.service_area_id = ${bind(q.serviceAreaId)}`);
    if (q.vehicleCategoryId) where.push(`b.vehicle_category_id = ${bind(q.vehicleCategoryId)}`);
    if (q.from) where.push(`b.scheduled_start_at >= ${bind(q.from)}::timestamptz`);
    if (q.to) where.push(`b.scheduled_start_at < ${bind(q.to)}::timestamptz`);
    if (q.q) where.push(`b.booking_number ILIKE ${bind(likeEscape(q.q) + '%')} ESCAPE '\\'`);
    const order = q.sort === 'pickup_desc' ? 'b.scheduled_start_at DESC, b.id' : q.sort === 'priority' ? 'COALESCE(dr.priority, 0) DESC, b.scheduled_start_at ASC, b.id' : 'b.scheduled_start_at ASC, b.id';
    const from = `FROM bookings b JOIN vehicle_categories vc ON vc.id = b.vehicle_category_id
        LEFT JOIN LATERAL (SELECT a.id, a.status, a.driver_id, a.vehicle_id, a.respond_by FROM booking_assignments a WHERE a.booking_id = b.id AND a.status IN ('offered','accepted') LIMIT 1) la ON true
        LEFT JOIN LATERAL (SELECT a.status, a.responded_at FROM booking_assignments a WHERE a.booking_id = b.id ORDER BY a.assigned_at DESC, a.id LIMIT 1) lastA ON true
        LEFT JOIN trips t ON t.booking_id = b.id
        LEFT JOIN LATERAL (SELECT r.status, r.priority, r.due_by FROM dispatch_requests r WHERE r.booking_id = b.id AND r.status IN ('open','escalated') LIMIT 1) dr ON true
       WHERE ${where.join(' AND ')}`;
    const total = Number((await this.ds.query(`SELECT count(*) AS n ${from}`, vals))[0].n);
    const rows: any[] = await this.ds.query(
      `SELECT b.id, b.booking_number, b.booking_status, b.payment_status, b.passenger_count, b.scheduled_start_at, b.scheduled_end_at, b.service_area_id, b.vehicle_category_id, vc.code AS category_code,
              la.id AS live_id, la.status AS live_status, la.driver_id, la.vehicle_id, la.respond_by,
              CASE WHEN la.id IS NULL THEN NULL ELSE fn_assignment_pair_blockers(la.driver_id, la.vehicle_id, ${BUSINESS_DATE('b.scheduled_end_at')}, ${BUSINESS_DATE('now()')}) END AS live_blockers,
              lastA.status AS last_status, t.trip_status, dr.status AS request_status, dr.priority, dr.due_by
         ${from} ORDER BY ${order} LIMIT ${bind(q.limit)} OFFSET ${bind(q.offset)}`, vals);
    const ready = await this.readiness.evaluate(rows.map((r) => r.id));
    return {
      total,
      items: rows.map((r) => ({
        bookingId: r.id, bookingNumber: r.booking_number, bookingStatus: r.booking_status, paymentStatus: r.payment_status, passengerCount: r.passenger_count,
        pickupAt: iso(r.scheduled_start_at), endAt: iso(r.scheduled_end_at), serviceAreaId: r.service_area_id, vehicleCategoryId: r.vehicle_category_id, vehicleCategoryCode: r.category_code,
        assignment: r.live_id ? { id: r.live_id, status: r.live_status, driverId: r.driver_id, vehicleId: r.vehicle_id, respondBy: iso(r.respond_by), eligibilityBlockers: r.live_blockers as string[] } : null,
        lastAssignmentOutcome: r.last_status ?? null, tripStatus: r.trip_status ?? null,
        dispatchRequest: r.request_status ? { status: r.request_status, priority: r.priority, dueBy: iso(r.due_by) } : null,
        readiness: { dispatchable: ready.get(r.id)?.dispatchable ?? false, blockers: ready.get(r.id)?.blockers ?? [], warnings: ready.get(r.id)?.warnings ?? [] },
      })),
    };
  }

  /** Everything staff need to dispatch one booking. */
  async detail(bookingId: string) {
    const b = (await this.ds.query(
      `SELECT b.id, b.booking_number, b.booking_status, b.payment_status, b.passenger_count, b.large_luggage_count, b.small_luggage_count, b.scheduled_start_at, b.scheduled_end_at, b.business_timezone,
              b.special_instructions, b.service_area_id, b.service_type_id, b.vehicle_category_id, vc.code AS category_code, vc.name AS category_name
         FROM bookings b JOIN vehicle_categories vc ON vc.id = b.vehicle_category_id WHERE b.id = $1`, [bookingId]))[0];
    if (!b) throw notFoundErr('BOOKING_NOT_FOUND', 'booking not found');
    const [stops, reqs, assigns, trip, ready] = await Promise.all([
      this.ds.query(`SELECT stop_sequence, stop_type, address, planned_at, place_id FROM booking_stops WHERE booking_id = $1 ORDER BY stop_sequence`, [bookingId]),
      this.ds.query(`SELECT r.id, r.status, r.priority, r.due_by, r.requested_at, r.closed_at, r.notes,
                            COALESCE((SELECT json_agg(json_build_object('outcome', x.outcome, 'driverId', x.candidate_driver_id, 'vehicleId', x.candidate_vehicle_id, 'reason', x.reason, 'at', x.occurred_at) ORDER BY x.occurred_at) FROM dispatch_attempts x WHERE x.dispatch_request_id = r.id), '[]'::json) AS attempts
                       FROM dispatch_requests r WHERE r.booking_id = $1 ORDER BY r.requested_at`, [bookingId]),
      this.ds.query(`SELECT a.id, a.status, a.driver_id, a.vehicle_id, a.assigned_at, a.respond_by, a.responded_at, a.rejection_reason, a.reassignment_reason, a.replaced_by_assignment_id, du.display_name AS driver_name, v.registration_number
                       FROM booking_assignments a JOIN driver_profiles d ON d.id = a.driver_id JOIN users du ON du.id = d.user_id JOIN vehicles v ON v.id = a.vehicle_id WHERE a.booking_id = $1 ORDER BY a.assigned_at, a.id`, [bookingId]),
      this.ds.query(`SELECT id, trip_status, arrived_at, started_at, ended_at, current_assignment_id FROM trips WHERE booking_id = $1`, [bookingId]),
      this.readiness.evaluate([bookingId]),
    ]);
    return {
      booking: { id: b.id, bookingNumber: b.booking_number, status: b.booking_status, paymentStatus: b.payment_status, passengerCount: b.passenger_count, largeLuggageCount: b.large_luggage_count, smallLuggageCount: b.small_luggage_count,
        pickupAt: iso(b.scheduled_start_at), endAt: iso(b.scheduled_end_at), businessTimezone: b.business_timezone, specialInstructions: b.special_instructions, serviceAreaId: b.service_area_id, vehicleCategoryId: b.vehicle_category_id, vehicleCategoryCode: b.category_code, vehicleCategoryName: b.category_name },
      stops: stops.map((s: any) => ({ sequence: s.stop_sequence, type: s.stop_type, address: s.address, plannedAt: iso(s.planned_at), placeId: s.place_id })),
      readiness: ready.get(bookingId),
      dispatchRequests: reqs.map((r: any) => ({ id: r.id, status: r.status, priority: r.priority, dueBy: iso(r.due_by), requestedAt: iso(r.requested_at), closedAt: iso(r.closed_at), notes: r.notes, attempts: r.attempts })),
      assignments: assigns.map((a: any) => ({ id: a.id, status: a.status, driverId: a.driver_id, driverName: a.driver_name, vehicleId: a.vehicle_id, registrationNumber: a.registration_number, assignedAt: iso(a.assigned_at), respondBy: iso(a.respond_by), respondedAt: iso(a.responded_at), rejectionReason: a.rejection_reason, reassignmentReason: a.reassignment_reason, replacedByAssignmentId: a.replaced_by_assignment_id })),
      trip: trip[0] ? { id: trip[0].id, status: trip[0].trip_status, arrivedAt: iso(trip[0].arrived_at), startedAt: iso(trip[0].started_at), endedAt: iso(trip[0].ended_at) } : null,
    };
  }
}
