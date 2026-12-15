# Integration contracts for Phase 14 (payments) and Phase 15 (dispatch)

> **Update (Phase 14 delivered):** the payment items below are implemented as described in `docs/payments/` (settlement calls `BookingConfirmationService`; fee payments call `BookingChangeService.applyChange`; refunds follow `booking.cancelled`). Events are still pending until an outbox consumer registers.

## Phase 14: payments, confirmation, refunds

Phase 13 delivers the **booking side**; Phase 14 must only call these internal contracts.

1. **Confirmation:** inside its own transaction, after recording a captured `payment_transactions` row and its `payment_allocations` row (`allocation_type` `advance`/`full`, `amount_minor > 0`), call `BookingConfirmationService.confirmAfterPayment(manager, bookingId)`. It re-reads the proof from the database, so a forged callback cannot confirm anything. Outcomes: confirmed, `alreadyConfirmed` (safe retry), or an error: `PAYMENT_INSUFFICIENT`, `HOLD_EXPIRED`, `BOOKING_NOT_CONFIRMABLE`, `CATEGORY_NOT_OFFERABLE` (refund path: **Phase 14 must refund a captured payment that cannot be confirmed**, and must not retry forever).
2. **Rescheduling fee:** allocate the payment with `allocation_type = 'change'` against an order whose `change_request_id` is the pending change, then call `BookingChangeService.applyChange(manager, changeId, actor, ctx, { verifyPayment: true })`.
3. **Payment deadline:** the booking's `paymentDeadline` is the hold expiry; Phase 14 must not accept an order for a booking whose hold is lapsed and must show the same deadline.
4. **Refunds:** `booking.cancelled` carries `chargeMinor`, `refundableMinor`, `refundEligibility`; `bookings.payment_status = refund_pending` marks money owed. Phase 14 creates the refund rows, executes them and moves `payment_status` to `partially_refunded`/`refunded`. Phase 13 never writes a refund. A **redeemed promotion** use is not restored on cancel: Phase 14/business decides.
5. **Lock order:** follow `inventory-architecture.md` section 5: booking row first. Customer deactivation takes the customer lock FOR UPDATE; keep creating financial obligations under FOR SHARE of the customer profile.
6. **Idempotency:** use `IdempotencyService` (scope per operation and actor) for every payment-initiating call; webhooks use the provider event id as the idempotency key.
7. **Events:** consume `booking.created` (start the payment window), `booking.expired` (close the order), `booking.cancelled` (refund), `booking.rescheduled`. Events stay `pending` in the outbox until a consumer registers; no event is discarded.
8. Still pending from the business: advance mode and value, hold duration, cancellation/rescheduling tiers, payment-gateway provider, refund timelines.

## Phase 15: dispatch

* A confirmed booking holds a **category-level reservation**, not a vehicle. Dispatch assigns a driver and vehicle through `booking_assignments`, guarded by the Phase 11 assignment eligibility functions and the partner/driver/vehicle checks (D-19, D-41 for existing commitments).
* **D-41 for existing commitments:** a booking confirmed before its category became inactive remains fulfilable if the current vehicle, driver, partner, document and operating eligibility conditions all pass. Phase 13 does not need to cancel or touch it; dispatch must not treat catalogue status as an assignment blocker for a confirmed booking, but must still refuse operating-ineligible categories (Bike and Scooty until approved).
* On `booking.cancelled`, the event carries `openAssignments`; dispatch must withdraw offers and notify the driver (Phase 13 does not touch assignments or trips).
* On `booking.rescheduled`, existing assignments overlapping the new window must be re-validated; the availability guard (`fn_check_assignment_eligibility`) already refuses overlaps.
* A reservation can be moved to a specific vehicle without changing inventory counts.

## Phase 15 outcome (implemented 2026-12-14; see `docs/dispatch/`)

* **Cancellation.** `BookingCancellationService.cancelIn` now calls `closeOperationsForBooking(..., 'cancelled')` inside the booking transaction: live assignments become `withdrawn` (reason `booking_cancelled`), the trip becomes `cancelled`, the open dispatch request closes, with history, audit and `assignment.withdrawn` events. Cancellation is refused with `TRIP_IN_PROGRESS` while the trip is running. The `booking.cancelled` event still carries `openAssignments` for information.
* **Rescheduling.** `BookingChangeService.applyChange` calls the same helper with `'rescheduled'` after the window changes: live assignments are withdrawn and the booking returns to the dispatch queue (the new window must be re-validated by a person; there is no automatic reassignment). Refused while the trip is in progress.
* **Dispatch.** Readiness is computed from the booking, its allocations (the same "paid" sum as confirmation), its category reservation and pending changes. A payment that merely exists does not make a booking dispatchable.
* **Reservation to vehicle.** Still not done: the category-level reservation is left untouched by assignment (inventory counts do not change when a driver and vehicle are assigned).
* **Completion.** A completed trip sets the booking `completed` with `completed_at`; no money moves. Phase 18 reads `trip_completion_records`.
* **Customer display.** `GET /v1/trips/booking/{bookingId}` shows the driver's first name and the vehicle after the driver accepts.
