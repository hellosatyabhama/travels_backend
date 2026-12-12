# Account lifecycle

| Operation | Who | Effect | Reversible |
|---|---|---|---|
| Deactivate `POST /me/deactivate` | customer, with step-up and `confirmation: "DEACTIVATE"` | `users.status=disabled`, profile `closed`, all sessions + refresh tokens revoked, history row, audit, outbox `customer.account.deactivated` | staff only (`PATCH /admin/customers/:id/status` → active) |
| Suspend / disable / reactivate | staff (`customers:update`, step-up, reason) | status + profile status + history; sessions revoked unless reactivating | yes |
| Deletion request `POST /me/deletion-request` | customer, step-up | one open row in `account_deletion_requests`, `deletion_requested_at` set, outbox event; **nothing is erased** | cancel while `requested` |
| Erasure | – | **not implemented** | – |

## Eligibility for deactivation (financial dependencies)
Refused with 409 `ACCOUNT_DEACTIVATION_BLOCKED` (nothing is cancelled, nothing changes) while the customer has any booking in `draft|pending_payment|awaiting_confirmation|confirmed`, any refund in `requested|approved|processing`, or a `completed|no_show` booking with `payment_status` `unpaid|partially_paid`. Unpaid carts (`pending_payment`) block until they expire or are cancelled; this is a conservative default awaiting business confirmation. Bookings, payments, refunds, invoices, addresses and audit rows are never modified or deleted.

## Idempotency
Deactivating an already-disabled account at service level returns `alreadyDeactivated: true` without new history. Over HTTP the first success revokes the access token, so an identical retry gets 401 (the account is already inaccessible). Deletion requests are idempotent (200 with the existing request).

## Sign-in afterwards
Login of a non-`active` account returns 403 (Phase 9 behaviour); refresh tokens are revoked.

## Booking dependency note (for Phase booking work)
Booking creation must take the `customer_profiles` row lock (or `FOR SHARE`) before checking `profile_status`, following the documented lock order, so a booking cannot slip in between the eligibility check and deactivation.

## Phase 10.19: deactivation rules (PROVISIONAL business rules)

These blockers are conservative defaults chosen by engineering and **need business confirmation**. They use the statuses the schema really defines and never cancel, refund or settle anything on the customer's behalf.

| Blocker (message) | Condition | Does NOT block |
|---|---|---|
| active bookings | `booking_status` in `draft`, `awaiting_confirmation`, `confirmed` | `completed`, `cancelled`, `expired`, `no_show` |
| bookings awaiting payment | `booking_status = 'pending_payment'` | any other status. **Revisit in Phase 13** when booking expiry/cancellation exists: an unpaid hold should then expire on its own instead of blocking. |
| refunds in progress | `refunds.status` in `requested`, `approved`, `processing`, or a booking with `payment_status = 'refund_pending'` | `succeeded`, `rejected`, `failed`; `refunded`, `partially_refunded` |
| an outstanding balance | `completed` or `no_show` booking with `payment_status` `unpaid` or `partially_paid` | `paid`, `refunded`, `partially_refunded`; cancelled or expired unpaid bookings (nothing is owed) |

A blocked attempt changes nothing (no status change, no revoked session, no history row). The response lists every blocker at once and says nothing was cancelled.

**Deletion request is independent.** `POST /v1/me/deletion-request` is recorded even while deactivation is blocked; it only records the request and changes no account state. No data is erased automatically. Erasure needs retention and financial-obligation review by staff.

**Deactivation vs suspension vs deletion vs erasure** remain four separate operations; see the table above this section.

### Locking contract for Phase 13 (bookings) and Phase 14 (payments, refunds)

Deactivation takes `users` then `customer_profiles` `FOR UPDATE`, evaluates the blockers, and only then changes state, all in one transaction. For the check to be race-free, **every transaction that creates a new obligation must follow the same protocol**:

1. In the SAME transaction as the insert, lock `users` (`FOR SHARE`) then `customer_profiles` (`FOR SHARE`). Always in that order (users, customer_profiles, child rows) to avoid deadlocks.
2. Re-read `users.status` and `customer_profiles.profile_status` after locking; refuse unless both are `active`.
3. Insert the booking, payment order, refund or adjustment in that transaction. Never rely on a status read taken before the transaction.
4. Do not hold the lock across network calls (payment gateway); take it only for the short write.

Outcome: either the new obligation commits first and deactivation is blocked (409), or deactivation commits first and the insert is refused. The forbidden state (an open obligation on a deactivated account) cannot occur. `test/customers/deactivation-blockers.e2e-spec.ts` runs this race 12 times with real concurrency. Payment captures and refund status updates on an EXISTING booking do not need the customer lock: they are already visible to the blocker query.
