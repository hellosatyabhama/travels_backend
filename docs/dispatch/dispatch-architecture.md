# Dispatch architecture (Phase 15)

Dispatch is **manual**. A confirmed booking appears in the staff queue; a person chooses a driver and a vehicle; the driver accepts or rejects; the driver then runs the trip. Nothing assigns automatically and nothing tracks location.

```
booking (confirmed, advance paid, reservation live)
   │  readiness (15.1)             staff queue, blocker codes
   ▼
candidates (15.2)                  shared Phase 11 pair rules + time facts
   ▼
assignment offered (15.3)          trip: driver_assigned
   ▼  driver answers (15.4)
accepted ───────────────► trip: driver_accepted → en route → arrived → in progress → completed (15.5-15.7)
rejected / expired / withdrawn / replaced ──► booking back in the queue, trip back to scheduled
```

## Where each rule lives

| Rule | Enforced by |
|---|---|
| Driver and vehicle compatible, documents valid, partner operational, licence class allowed, category operable | `fn_assignment_pair_blockers` (one shared function) read by matching, assignment and the database trigger `trg_booking_assignments_eligibility` |
| No driver or vehicle double-booking | exclusion constraints on `booking_assignments` |
| One live assignment per booking | partial unique index |
| Legal assignment and trip status moves | triggers `trg_booking_assignments_transition`, `trg_trips_transition` (migration 42) |
| Trip belongs to the same booking as its current assignment | `trg_trips_assignment_booking` |
| Started trip was pickup-verified | `ck_trips_started_verified` |
| One open SOS per user and trip | `uq_sos_alerts_one_open_per_user_trip` |
| Friendly codes, readiness, ownership, step-up, audit, events | application services |

The application revalidates so a caller gets a structured code; the database repeats every hard rule so nothing depends on the application being right.

## Modules

| Module | Responsibility |
|---|---|
| `dispatch` | `DispatchReadinessService`, `DispatchQueueService`, `DispatchMatchingService`, admin controller. Reads only. |
| `assignments` | `AssignmentsService` (create, reassign, withdraw, accept, reject, expire), driver controller, optional `AssignmentExpiryWorker`. |
| `trips` | `TripsService`, `PickupCodeService`, driver / customer / admin controllers, `trip-sync.ts` (trip follows the assignment). |
| `support`, `safety` | Services and controllers for tickets and for SOS / incidents / emergency contacts. |
| `dispatch-lifecycle.ts` | `closeOperationsForBooking`: called inside the **booking cancellation** and **reschedule** transactions (Phase 13) so assignments and trips close atomically with the booking. |

## Readiness (booking-level)

Blockers: `BOOKING_NOT_CONFIRMED`, `BOOKING_CLOSED`, `ADVANCE_NOT_SATISFIED` (captured money allocated to the booking is below the amount due now: the same definition booking confirmation uses), `BALANCE_OUTSTANDING` (only when `DISPATCH_REQUIRE_FULL_PAYMENT=true`), `INVENTORY_RESERVATION_MISSING`, `BOOKING_CHANGE_PENDING`, `SCHEDULE_PASSED`, `PICKUP_DETAILS_MISSING`, `PASSENGERS_EXCEED_CATEGORY_CAPACITY`, `CATEGORY_COMPLIANCE_PENDING` (D-29: two-wheelers stay blocked until compliance is verified), `TRIP_IN_PROGRESS`.
Warnings: `BALANCE_OUTSTANDING` (default), `DESTINATION_MISSING`, `PAYMENT_CASE_OPEN`.
A payment that merely exists never makes a booking dispatchable.

## Events (transactional outbox, `version: 1`)

`assignment.created|accepted|rejected|expired|withdrawn|replaced`, `booking.reassigned`, `trip.en_route`, `trip.driver_arrived`, `trip.pickup_verified`, `trip.started`, `trip.completed`, `trip.cancelled`, `trip.exception_recorded`, `support.ticket_created|updated|resolved`, `safety.incident_reported|escalated|resolved`.
Payloads carry ids, statuses and booleans only: never a pickup code, a free-text note, a phone number or an address. Nothing consumes them yet (Phase 17).
