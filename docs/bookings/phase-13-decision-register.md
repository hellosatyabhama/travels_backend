# Phase 13 decision register

| ID | Decision | Status |
|---|---|---|
| B-1 | Inventory is promised per **category and service area**; vehicles are assigned in Phase 15 | Approved by plan, implemented |
| B-2 | `reservable = max(0, min(configured pool, eligible vehicles) − peak)`; eligibility reuses Phase 11 functions | Implemented |
| B-3 | Hold duration `BOOKING_HOLD_MINUTES`, no default, fail closed; payment deadline = hold expiry | Implemented, **value awaiting business** |
| B-4 | Expiry derived first, persisted by an optional bounded job (default off) | Implemented, real scheduler run deferred to Phase 20 |
| B-5 | Booking creation is a single transaction | Implemented and verified (rollback test) |
| B-6 | `Idempotency-Key` required on state-changing calls; replay/conflict semantics | Implemented |
| B-7 | Advance payment mode `unconfigured|full|percent|fixed`, applied when the **quotation** is created (trigger forces booking = quote) | Implemented, **value awaiting business** |
| B-8 | Cancellation charge capped by the amount paid; refundable = (paid − charge) × refundableBps | Implemented |
| B-9 | **Reschedule keeps the original price and journey duration and charges only the policy fee** (the plan's "change quotation" repricing was rejected: it would need tariff re-evaluation per new date and a payment difference flow that belongs to Phase 14) | Implemented; **repricing on reschedule is an open business decision** |
| B-10 | Payment confirmation is internal only | Implemented, Swagger test asserts no route |
| B-11 | Promotion reserved at booking, released on expiry/cancel of unpaid, finalised on confirmation; redeemed uses not restored | Implemented |
| B-12 | A pending booking whose category is withdrawn is not auto-cancelled; confirmation refuses it | Implemented |
| B-13 | Customer cancellation and rescheduling use `booking_changes:request` (customers have no `bookings:cancel`) | Implemented, no seed change |
| B-14 | Terminal booking states are final in the database; the full transition graph stays in the application | Implemented (migration 39) |
| B-15 | Policy publication refuses overlap across **all** published versions of the same policy type (stricter than the schema constraint) | Implemented |
| D-41 | Quotation-time (Phase 12) and booking-time (Phase 13) enforcement; assignment-time for existing commitments is Phase 15 | Booking-time **implemented** |
| D-29 | Bike/Scooty remain commercially blocked at booking time | Verified in the DB guard |

## Open business decisions (no value is invented)

Advance-payment mode and value; hold duration; cancellation tiers and charges; rescheduling tiers, fees and limit; whether a reschedule re-prices; whether a redeemed promotion is restored on cancellation; pool sizes per category and area; turnaround buffer between consecutive bookings; minimum lead time and maximum advance booking period; quotation reuse after cancellation; customer cancellation after pickup (currently support-only).
