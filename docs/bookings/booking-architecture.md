# Booking architecture (Phase 13)

Hand-written module `src/modules/booking-engine/` (raw SQL in transactions, like the fleet and commercial modules). It is the only code that creates, cancels, reschedules or confirms a booking. Nothing in it takes payment, picks a vehicle or driver, or dispatches.

## 1. Lifecycle and transition matrix

Database statuses (`bookings.booking_status`): `draft`, `pending_payment`, `awaiting_confirmation`, `confirmed`, `completed`, `cancelled`, `expired`, `no_show`. No status was added.

| From | To | Who / what moves it | Phase |
|---|---|---|---|
| (none) | `pending_payment` | `POST /bookings` (customer) | 13 |
| `pending_payment` | `confirmed` | **internal** `BookingConfirmationService.confirmAfterPayment` after captured money covers the advance | 13 contract, 14 caller |
| `pending_payment` | `expired` | hold expiry (`HoldExpiryService`) | 13 |
| `pending_payment`, `confirmed` | `cancelled` | customer cancel, staff cancel | 13 |
| `confirmed` | `completed`, `no_show` | trip execution | 15/16 |
| `draft`, `awaiting_confirmation` | any | not used by Phase 13 (no code path creates these) | n/a |
| `completed`, `cancelled`, `expired`, `no_show` | anything | **refused by the database** (`fn_check_booking_terminal`, "cannot change status") | 13 |

The database enforces: terminal states are final, a new booking or a move to `confirmed` needs an offerable category/area/service type and a future pickup (`fn_check_booking_commercial`, booking-time D-41), the price snapshot is immutable (Phase 8), and a booking's prices equal its quotation's (`trg_bookings_match_quote`). The full transition graph is **not** duplicated in the database because earlier phases' fixtures legitimately jump statuses; the application services are the only writers and each checks its own precondition under the booking row lock.

## 2. Creation (`POST /bookings`, permission `bookings:create`)

One transaction, one `Idempotency-Key`:

1. lock the customer profile (FOR SHARE; account deactivation takes FOR UPDATE, so deactivation and booking serialise) and require `profile_status = active`;
2. lock the quotation FOR UPDATE and require: owned by the caller, still `active`, not expired, pickup still in the future, not already booked;
3. booking-time D-41: category active **and** operationally eligible (Bike and Scooty stay blocked), service type active, service area active (`assertOfferable`, share locks in the global order);
4. re-validate the promotion (FOR UPDATE) when the quotation carries one;
5. evaluate inventory (see `inventory-architecture.md`) and fail with `INVENTORY_NOT_CONFIGURED` / `INVENTORY_UNAVAILABLE`;
6. insert the booking (copies the quotation's price columns and the policy version ids), the fare components and stops from the quotation snapshot, and the frozen policy snapshots (`booking_policy_snapshots`, the customer's acknowledgement);
7. allocate the inventory hold (`fn_allocate_inventory_hold`, locks the pool row);
8. reserve the promotion use (`promotion_redemptions.status = reserved`, trigger enforces limits under the promotion row lock);
9. mark the quotation `accepted` (one booking per quotation: `uq_bookings_quote_id`);
10. status history, audit row, outbox event `booking.created`, idempotency record.

A failure anywhere rolls everything back: no booking without a hold, no hold without a booking, no consumed quotation without a booking. **The client sends only `quoteId` (and optional special instructions).** Any price, status or amount field is rejected by the whitelist validation (400).

## 3. Price snapshot integrity

Prices are copied byte for byte from the quotation; the Phase 12 snapshot is the contract. The advance (`amountDueNowMinor`) was fixed when the quotation was created from `PAYMENT_ADVANCE_MODE` and is stored in the quotation snapshot; changing the setting later never changes an existing quotation or booking. A reschedule never overwrites the snapshot (see `cancellation-rescheduling.md`).

## 4. Idempotency

`src/infrastructure/idempotency/idempotency.service.ts` on the existing `idempotency_records` table. The record is inserted **in the same transaction as the work**; a concurrent duplicate waits on the unique index and then replays the stored response, or reruns if the first attempt rolled back. Only a SHA-256 fingerprint of the request is stored (never the body). Same key + different request = `409 IDEMPOTENCY_KEY_REUSED`; lock timeout = `409 IDEMPOTENCY_IN_PROGRESS`; missing/invalid key = `400 IDEMPOTENCY_KEY_REQUIRED` / `IDEMPOTENCY_KEY_INVALID`. Scope is `(operation, actor)`. TTL `IDEMPOTENCY_TTL_HOURS` (default 24).

## 5. Quotation consumption

`quotes.status` becomes `accepted` in the booking transaction. An accepted quotation cannot be booked again (`QUOTE_ALREADY_BOOKED`), also after the booking is cancelled or expired: the customer requests a new quotation. Expiry is derived (`expires_at <= now()` is `QUOTE_EXPIRED` immediately, with or without a job).

## 6. Promotions

Reserved at booking creation (counts toward `total_redemption_limit` and `per_user_limit` together with `redeemed`), **released** on hold expiry or cancellation of an unpaid booking, **finalised** (`redeemed`) by the confirmation contract. A redeemed use is not restored by a cancellation: refunding a discount is a business decision that belongs to Phase 14. The limit trigger (`fn_check_promotion_redemption`) locks the promotion row, so parallel redemptions of the last use admit exactly one (DB test).

## 7. Confirmation contract (internal)

`BookingConfirmationService.confirmAfterPayment(manager, bookingId, ctx?, actorUserId?)`. **There is no HTTP endpoint and no client-supplied "paid" flag**; the proof is read from `payment_allocations`. It requires `pending_payment`, captured allocations ≥ `amount_due_now_minor`, a live active hold (a payment arriving after the hold lapsed is **not** confirmed: `HOLD_EXPIRED`; Phase 14 must refund or re-book), and re-checks offerability (a category withdrawn after booking blocks confirmation: fail closed). It converts the hold into a confirmed reservation, sets `confirmed` and `payment_status` (`partially_paid` or `paid`), finalises the promotion use, writes history, audit and `booking.confirmed`. Replays return `alreadyConfirmed: true`.

## 8. Account lifecycle

Account deactivation (Phase 10) is blocked by `pending_payment` bookings, active bookings, in-flight refunds and, new in Phase 13, **pending booking changes**. Deactivation never cancels anything. Booking creation takes the customer lock FOR SHARE and deactivation FOR UPDATE, which is the shared locking contract Phase 14 must keep.

## 9. Audit and events

Audit actions (all `booking.*`): `created`, `cancelled`, `confirmed`, `expired`, `reschedule_requested`, `rescheduled`, `reschedule_expired`; policy actions `commercial.policy.created|version_created|version_updated|published|end_dated|retired`; inventory `commercial.inventory_pool.changed`. Outbox events (aggregate `booking`): `booking.created`, `booking.confirmed`, `booking.cancelled`, `booking.expired`, `booking.rescheduled`, `booking.reschedule_requested`. Payloads carry ids, the booking number and amounts only: no names, phone numbers, addresses, tokens or free text. They stay pending until a consumer registers (Phase 10 outbox routing).
