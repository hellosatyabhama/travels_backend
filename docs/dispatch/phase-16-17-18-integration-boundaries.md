# Integration boundaries for Phases 16, 17, 18 and 19

Phase 15 builds the operational record. It sends nothing, tracks nothing and pays nothing.

## Phase 16: live tracking
| Phase 15 provides | Phase 16 must add |
|---|---|
| `trips` with a server-owned lifecycle; `driver_en_route`, `driver_arrived`, `in_progress` mark when tracking is meaningful | location ingestion, storage and retention. The existing tables are `tracking_sessions`, `driver_locations` (monthly partitions by `recorded_at`) and `driver_location_latest`; Phase 15 does not touch them. (An earlier version of this file named a `trip_location_points` table: **no such table exists**.) Phase 16 design: `docs/tracking/` |
| `safety_incidents.location` accepts one explicit snapshot sent by the reporter | attaching the latest tracked point to an incident, if a policy allows it |
| `trip_events` ledger | route deviation and geofence events (not implemented: DX-02) |
| Candidate matching ignores distance | nearest-driver ranking, if the business approves it |
| `DRIVER_OFFLINE_NOW` is informational (DX-12) | a real presence signal |

## Phase 17: notifications
Phase 15 writes events to the transactional outbox with `version: 1`; **no consumer exists**, so they stay pending (the Phase 10 routing rule: an event with no registered consumer is never dispatched or failed). A Phase 17 consumer registers per event type and the pending ones become eligible.

| Event | Suggested recipient |
|---|---|
| `assignment.created` | driver (offer; include `respondBy` when set) |
| `assignment.accepted`, `.rejected`, `.expired`, `.withdrawn`, `booking.reassigned` | dispatch staff; customer on reassignment only if policy says so |
| `trip.en_route`, `trip.driver_arrived` | customer (the pickup code is shown in the app: **never put it in a message payload** unless a channel is approved, DX-05) |
| `trip.pickup_verified`, `trip.started`, `trip.completed`, `trip.exception_recorded` | customer, staff |
| `support.ticket_created`, `.updated`, `.resolved` | requester, support queue. Internal notes publish nothing |
| `safety.incident_reported`, `.escalated`, `.resolved` | safety staff on call. Payloads hold ids and statuses only |

Phase 17 must decide delivery channels and templates. No SMS or WhatsApp provider exists or was invented. Notification delivery for an SOS does not make it an emergency service (DX-15).

## Phase 18: billing, invoices, earnings and payouts
Phase 18 reads, and does not need Phase 15 to change:

* `trip_completion_records` (one per completed trip, unique `completion_idempotency_key`): `final_fare_minor` (copied from `bookings.total_minor`, so it equals what the customer was quoted and paid against), `extra_charges_minor` (**always 0** in Phase 15), `cash_collected_minor` (**always 0**), `final_distance_km`, `final_duration_minutes`, `waiting_minutes`, odometer readings and remarks. Odometer, distance, duration and waiting are **operational evidence, not financial amounts**.
* `bookings.booking_status = 'completed'`, `completed_at`, and `trips.ended_at`.
* `booking_assignments` (driver, vehicle, partner) for earnings attribution.
* Payment, refund and reconciliation data from Phase 14.

Phase 18 must define: invoice content and numbering, ledger entries, commission, driver earnings, partner payouts, GST, treatment of cash collected, any waiting or extra-distance charges (DX-06, DX-07), no-show fees (DX-08), and compensation for an interrupted trip (DX-24).

## Phase 19: reporting
Dispatch KPIs (time to assign, rejection and expiry rates), trip durations, support volumes and safety incidents can read `dispatch_attempts`, `assignment_status_history`, `trip_status_history`, `support_ticket_status_history` and `safety_incident_events`, all append-only. Support SLA reporting needs an approved SLA first (DX-14).
