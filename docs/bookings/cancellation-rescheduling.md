# Cancellation and rescheduling (Phase 13)

## 1. Policy administration (Phase 12 follow-up)

`/admin/policies` (prefix `v1`): `policies:read` to view, `policies:manage` to create drafts, **`policies:publish` (ADMIN, SUPER_ADMIN only) plus a recent authentication** to publish or retire.

Lifecycle `draft → published → retired` (existing `policy_versions.status`). A draft is editable (rules replaced as a whole); a **published version is immutable** (database trigger; the API answers `409`). Publishing validates that the tiers start at 0 hours, are contiguous, and the last tier is open-ended (otherwise the policy would leave some booking times without terms), computes a content SHA-256, and takes an advisory lock `policy_publish:<type>`; it refuses (`422 POLICY_OVERLAP`) when **any** published version of the same policy type is already in force for an overlapping period, because Phase 12 quotations fail closed with `CANCELLATION_POLICY_AMBIGUOUS` when more than one applies. Retiring ends a version either now or at a future instant (the version then stays published until that instant so a successor can start without a gap). Bookings freeze the policy **version** and a JSON snapshot of its rules (`booking_policy_snapshots`) at creation, so later publications never change an existing booking's terms.

Tier fields: cancellation `chargeType` (`none | flat | percent_of_total | percent_of_paid`), `chargeAmountMinor`, `chargeBps`, `refundableBps`; rescheduling `isAllowed`, `feeType` (`none | flat | percent_of_total`), `feeAmountMinor`, `feeBps`, `maxReschedules`. **No tier values are seeded or defaulted**: the business supplies them (see the business configuration workbook). A booking can only be made when a cancellation policy is published; a booking without a rescheduling policy cannot be rescheduled (`RESCHEDULING_POLICY_NOT_CONFIGURED`), which fails closed.

## 2. Cancellation

* `GET /bookings/:id/cancellation-preview` (customer, `bookings:read_own`) and `GET /admin/bookings/:id/cancellation-preview` (`bookings:read`): an **estimate** computed from the frozen tiers: hours before pickup, amount paid, charge, refundable amount, eligibility `full | partial | none`.
* `POST /bookings/:id/cancel`: customers use **`booking_changes:request`** (customers have no `bookings:cancel`, which is staff-only), reasons limited to `customer_request` / `other`, only while the pickup is in the future. Staff use `POST /admin/bookings/:id/cancel` (`bookings:cancel` + recent authentication, a reason of 5+ characters is mandatory). Both need an `Idempotency-Key`.
* Calculation (integer paise, `booking-calc.ts`, unit tested): pick the tier containing the hours-before value; charge per the tier; **the charge can never exceed what was actually paid**; refundable = `(paid − charge) × refundableBps / 10000` (half-up). A booking that is only `pending_payment` and unpaid has a zero charge.
* Effects, in one transaction under the booking lock: `booking_cancellations` row, booking `cancelled`, hold `released`, reservation `cancelled` with release time, reserved promotion use `released` (a redeemed use is **not** restored), pending changes `cancelled`, `payment_status = refund_pending` when something is refundable, history, audit, `booking.cancelled` event carrying the charge, refundable amount and the **number of open driver assignments** so operations can react.
* **No refund is executed** and no driver assignment or trip is touched: refund execution is Phase 14, dispatch is Phase 15. A completed, expired, no-show or already cancelled booking answers `409 BOOKING_NOT_CANCELLABLE`.

## 3. Rescheduling

`POST /bookings/:id/reschedule` (`booking_changes:request`, `Idempotency-Key`): body `newPickupAt` only. Rules:

* only a **confirmed** booking can be rescheduled; only one change may be pending (`CHANGE_ALREADY_PENDING`); the new pickup must be in the future and different;
* the **frozen rescheduling tiers** decide whether a change is allowed (`RESCHEDULE_NOT_ALLOWED`), its fee and the maximum number of applied changes (`RESCHEDULE_LIMIT_REACHED`);
* the journey keeps its **duration and original price**; the schedule and the stops' planned times shift together. A fee is recorded as a `booking_adjustments` row (`penalty`); **the price snapshot is never overwritten**;
* offerability is re-checked (D-41) and the **new window is secured first**: availability is evaluated and a hold is allocated for the new interval **while the old reservation still stands** (the booking's own current reservation counts, which is conservative: moving to an overlapping window of a fully-booked category is refused);
* **fee 0**: applied in the same transaction: old reservation `released`, new hold converted to the confirmed reservation, booking moved;
* **fee > 0**: the change request waits in `pending_payment` with its hold; the original dates stay protected and unchanged. The internal `BookingChangeService.applyChange` (called by Phase 14 after verified payment, with `verifyPayment: true`) performs the same swap. If the hold lapses first, the change request `expires` and the booking is untouched.

Any failure rolls back everything, so a booking is never left without inventory. Phase 13 deliberately does **not** reprice a rescheduled journey (a different date may carry a different tariff): re-pricing on reschedule is a business decision recorded as outstanding (workbook).
