# Phase 13 plan: booking and inventory management

Written at the start of Phase 13 from the actual repository (dev database inspected directly). Original binary SRS files are not edited; requirement changes go to `docs/fleet/srs-change-requests.md`.

## 1. Assessment: what exists and what does not

| Area | Schema already present | Application before Phase 13 | Phase 13 work |
|---|---|---|---|
| Bookings | `bookings` (status, payment_status, service_period, immutable commercial snapshot trigger, `fn_generate_reference('SB',10)` default for `booking_number`, one booking per quote `uq_bookings_quote_id`, `trg_bookings_match_quote`, `trg_bookings_capacity`), `booking_fare_components` (append-only), `booking_stops`, `booking_passengers`, `booking_status_history` (append-only), `booking_policy_snapshots` (append-only) | empty generated stubs | creation from a quotation, customer + admin read, status transitions |
| Inventory | **category-level pools**: `inventory_pools(area, category, sellable_units)`, `inventory_holds`, `inventory_reservations`, DB functions `fn_allocate_inventory_hold`, `fn_convert_hold_to_reservation`, `fn_reclaim_expired_holds` (pool row `FOR UPDATE`, peak-overlap capacity check) | stubs | pool administration, evaluator, hold/convert/release services, expiry worker |
| Policies | `policy_definitions`, `policy_versions` (published = locked, no overlapping published per definition), `cancellation_policy_rules`, `rescheduling_policy_rules` (tier exclusion constraints, locked with parent) | none; Phase 12 reads one published cancellation version | administration API (draft, rules, publish, retire) |
| Cancellation | `booking_cancellations`, `cancellation_charges` | stubs | calculation + customer/admin workflow |
| Rescheduling | `booking_change_requests`, `booking_change_items`, `booking_change_history`, `booking_reschedule_requests`, `booking_adjustments`; holds carry `change_request_id` | stubs | request, approval, atomic apply |
| Promotions | `promotion_redemptions(reserved/redeemed/released)`, one per booking | validated at quote time only | reservation, release, limit enforcement |
| Idempotency | `idempotency_records` table + unique `(scope, actor, key)` | **table only: no service** (`IdempotencyModule` says logic arrives later) | implement the service on the existing table |
| Payments | `payment_orders`, `payment_transactions`, `payment_allocations`, refunds | stubs | none; only a documented internal confirmation contract |
| Permissions | `bookings:create/read/read_own/cancel/confirm/update`, `booking_changes:request/approve`, `inventory:read/manage`, `policies:read/manage/publish` | seeded | **none added** |

Binding facts discovered:

* `trg_bookings_match_quote` forces the booking's price columns **including `amount_due_now_minor`** to equal the quote's, so **the quotation is the authority for the advance amount**; the booking copies it.
* Price columns of a booking are immutable; schedule/status columns are not. A price effect of a reschedule is therefore recorded as `booking_adjustments`, never by overwriting the snapshot.
* One quotation can create **one booking ever** (`uq_bookings_quote_id`); a cancelled booking does not reopen its quotation.
* `fn_allocate_inventory_hold` serialises every allocation of one pool by locking the pool row, so capacity cannot be oversold regardless of the number of connections.

## 2. Engineering decisions (D-numbers continue the Phase 12 register as B-n)

| ID | Decision |
|---|---|
| B-1 | Inventory stays **category-level**: a customer buys a category, not a vehicle (`guarantee_type = 'category'`). Vehicle allocation is Phase 15. The pool's `sellable_units` is an operator-set number; **no pool is seeded** and a missing pool fails closed (`INVENTORY_NOT_CONFIGURED`). |
| B-2 | The availability evaluator reports configured units, eligible vehicles (Phase 11 `fn_vehicle_assignment_blockers`, no overlapping availability block), peak held and confirmed units, and `reservableUnits = max(0, min(configured, eligible) - peak)`. The database function remains the authority for the pool ceiling. |
| B-3 | Hold duration is `BOOKING_HOLD_MINUTES` (no default; unset = booking disabled). The payment deadline equals the hold expiry. |
| B-4 | Expiry is **derived and persisted**: a hold or quote past `expires_at` is treated as expired by every query immediately; a worker (`BOOKING_HOLD_EXPIRY_ENABLED`, default off) persists the transition in bounded `SKIP LOCKED` batches, and booking creation first reclaims expired holds of its own pool. |
| B-5 | Booking creation is one transaction: customer, quote and pool locks, D-41 re-check, hold, booking, fare components, stops, status history, promotion reservation, audit, outbox, idempotency result. |
| B-6 | `Idempotency-Key` is **required** on every state-changing booking call; scope is `(operation, actor)`; same key + same fingerprint replays the stored response, different fingerprint is `409 IDEMPOTENCY_KEY_REUSED`, in-flight is `409 IDEMPOTENCY_IN_PROGRESS`; failed attempts store nothing, so a retry runs again. Request bodies are fingerprinted (SHA-256), and only the response is stored. |
| B-7 | Advance payment is `PAYMENT_ADVANCE_MODE` = `unconfigured` (default; quotations fail closed) / `full` / `percent` (`PAYMENT_ADVANCE_BPS`) / `fixed` (`PAYMENT_ADVANCE_FIXED_MINOR`). Applied **when the quotation is created**; the terms are stored with the booking (`payment_terms`). |
| B-8 | Cancellation tiers must cover `0..infinity` hours without gaps to be publishable. The charge is computed from the booking's frozen policy version; it can never exceed the amount actually paid (nothing is paid before Phase 14, so charge and refund are `0` today). Refundable share is `refundable_bps` of (paid - charge). No refund is executed. |
| B-9 | (superseded: see the Phase 13 decision register, B-9) Rescheduling prices the new schedule with a **change quotation** (same journey, new times), records the difference as `booking_adjustments`, holds the new window **before** releasing the old reservation, and never overwrites the booking snapshot. Overlap of the old and new windows counts conservatively (the booking competes with itself). |
| B-10 | Payment confirmation is an **internal** domain operation (`BookingConfirmationService`), not an HTTP endpoint; it verifies captured payments in the database and refuses an expired hold. |
| B-11 | Promotions: reserved at booking creation under the promotion row lock (limit counted over `reserved` + `redeemed`), released on hold expiry or cancellation of an unpaid booking, and finalised to `redeemed` only by Phase 14 on confirmation. A database trigger re-checks limits for any insert. |
| B-12 | A pending-payment booking whose category becomes ineligible is **not** auto-cancelled; confirmation is refused (fail closed) and the hold expires normally. |

## 3. Batches (dependency order)

| Batch | Scope | Depends on |
|---|---|---|
| 13.0 | Assessment, plan, decisions | Phase 12 |
| 13.1 | Cancellation and rescheduling policy administration | 13.0 |
| 13.2 | Phase 12 follow-ups: expiry, round-trip, multi-day, hourly, promotion API tests; `MaintenanceRecordDto.costMinor` | 13.0 |
| 13.3 | Advance-payment terms (quotation authority) | 13.2 |
| 13.4 | Migration 39: usage function, booking D-41/pickup guard, promotion-limit guard, payment terms, status-transition guard | 13.3 |
| 13.5 | Inventory pools, evaluator, hold and reservation services | 13.4 |
| 13.6 | Idempotency service | 13.0 |
| 13.7 | Booking creation from a quotation, customer read APIs | 13.1, 13.3-13.6 |
| 13.8 | Confirmation contract for Phase 14 | 13.7 |
| 13.9 | Cancellation (customer and administrative) | 13.1, 13.7 |
| 13.10 | Rescheduling | 13.1, 13.7, 13.9 |
| 13.11 | Hold expiry processing | 13.5, 13.7 |
| 13.12 | Administrative booking APIs | 13.7 |
| 13.13 | Customer account lifecycle integration | 13.7-13.10 |
| 13.14 | Concurrency and rollback tests, documentation, mobile guide, Phase 14/15 contracts, final verification | all |

## 4. Acceptance and fail-closed rule

A mandatory commercial value that is missing makes the affected operation unavailable with an explicit error: no pool, no hold duration, no advance mode, no published cancellation policy, a cancellation tier gap, or a missing rescheduling policy. Nothing production-like is seeded.
