# Customer mobile guide: bookings (Phase 13)

Builds on `docs/commercial/customer-mobile-integration-guide.md` (search, estimate, quotation). Base path `/v1`. Responses use the standard envelope `{ success, data, meta }`; errors `{ success:false, error:{ code, message } }`. **Nothing here is production-configured**: until the business sets the advance-payment policy, hold duration, inventory pools and policies, the calls below answer the fail-closed codes listed. No payment is taken by this API: Phase 14 adds paying.

## Flow

1. `POST /quotes` → quotation (Phase 12). Keep `quote.id` and `expiresAt`.
2. Generate one **Idempotency-Key** per user action (a UUID is fine) and **reuse it when retrying** the same action after a timeout or lost response.
3. `POST /bookings` with header `Idempotency-Key` and body `{ "quoteId": "<uuid>", "specialInstructions": "optional, max 500" }`.
   * `201` → booking `status: "pending_payment"`, `paymentStatus: "unpaid"`, `amountDueNowMinor` (what to pay now), `paymentDeadline` (pay by this instant or it lapses), `hold { status, expiresAt, lapsed }`, `cancellationConditions` (tiers, in hours before pickup) and `cancellationAcknowledgement` (show it before the customer books).
   * Retrying with the same key and the same body returns the same booking; the same key with a different body is `409 IDEMPOTENCY_KEY_REUSED`.
4. Show a countdown to `paymentDeadline`. When it passes, the booking becomes `expired` (poll `GET /bookings/:id`; `hold.lapsed: true` means lapsed even before the status updates). A lapsed booking cannot be paid: create a new quotation.
5. After payment (Phase 14) the booking becomes `confirmed`, `paymentStatus` `partially_paid` or `paid`.

## Other calls

* `GET /bookings?status=&page=&limit=` and `GET /bookings/:id`: own bookings only (someone else's id is `404`).
* `GET /bookings/:id/cancellation-preview` → `{ cancellable, reason, hoursBeforePickup, paidMinor, chargeMinor, refundableMinor, refundEligibility: full|partial|none, estimate: true }`. Show it before confirming a cancel.
* `POST /bookings/:id/cancel` (Idempotency-Key) body `{ "reasonCode": "customer_request", "reasonDetail": "optional" }` → the booking with `cancellation`. **A refund is not executed or promised by this call**; show "refund eligible: ₹X" using `refundableMinor` and `refundEligibility` only.
* `POST /bookings/:id/reschedule` (Idempotency-Key) body `{ "newPickupAt": "2027-02-01T09:30:00+05:30" }` → `201` booking. If `changes[0].status` is `applied` it is done; if `pending_payment`, `changes[0].amountDueMinor` must be paid before `changes[0].expiresAt` (Phase 14) and **the original time stays valid** until then.

## Display rules

* Amounts are integers in paise: divide by 100 for rupees, never float arithmetic. Times: show in `Asia/Kolkata`.
* Booking statuses to render: `pending_payment`, `confirmed`, `cancelled`, `expired`, `completed`, `no_show`. Unknown future statuses must degrade to a neutral label.
* Never cache `paymentDeadline`; re-read the booking.
* Do not show vehicle, driver or partner details: this phase assigns none (a category is promised, not a vehicle).

## Errors you must handle

`409 INVENTORY_UNAVAILABLE` (offer other dates), `422 INVENTORY_NOT_CONFIGURED` / `BOOKING_HOLD_NOT_CONFIGURED` / `PAYMENT_ADVANCE_NOT_CONFIGURED` (service not available yet), `422 QUOTE_EXPIRED` (re-quote), `409 QUOTE_ALREADY_BOOKED`, `422 CATEGORY_NOT_OFFERABLE` (offer another category), `422 PICKUP_PASSED`, `409 BOOKING_NOT_CANCELLABLE`, `409 BOOKING_NOT_RESCHEDULABLE`, `422 RESCHEDULE_NOT_ALLOWED`, `409 CHANGE_ALREADY_PENDING`, `429` rate limits (10 writes per minute).
