# Financial and inventory integrity

Reviewed before Phase 9. Every invariant is classified by who enforces it:

- **[DB]** enforced by a constraint, trigger or function on every writer, whatever the application does.
- **[TX]** holds only if the service performs the steps inside one transaction; the database makes a violation fail or roll back but cannot force the steps to be grouped.
- **[APP]** future application-service rule; the database offers data and indexes but no guard.

Evidence is in `test/database/integrity-review.db-spec.ts`, `bookings-inventory.db-spec.ts`, `payments-billing.db-spec.ts` and `hardening.db-spec.ts`.

## Inventory

| Invariant | Layer | Mechanism |
|---|---|---|
| Sold units never exceed pool capacity | [DB] | `fn_allocate_inventory_hold` locks the pool row (`FOR UPDATE`) and counts the peak concurrent holds and reservations in the requested window; `SB001` when exhausted, `SB003` when no pool |
| A hold is converted at most once | [DB] | `fn_convert_hold_to_reservation` locks the hold row; `SB002`, `SB004` on misuse; unique `hold_id` on reservations |
| One active hold per booking (per change request) | [DB] | partial unique index `uq_inventory_holds_one_active_per_booking_change` |
| One confirmed reservation per booking | [DB] | partial unique index `uq_inventory_reservations_one_confirmed_per_booking` |
| Expired holds stop counting | [DB] | capacity counting ignores holds past `expires_at`; `fn_reclaim_expired_holds` marks them |
| Released or cancelled reservations free capacity | [DB] | only `confirmed` reservations count; `released` requires `released_at` |
| No vehicle or driver double-booking | [DB] | GiST exclusion constraints on `availability_blocks` and `booking_assignments`, ranges are half-open |
| Rescheduling keeps the original until the replacement is confirmed | [TX] | the replacement is a second hold tied to a `booking_change_requests` row; the original stays `confirmed`. The swap (release original, convert replacement) must be one transaction. The one-confirmed-per-booking index makes a swap that forgets to release fail loudly |
| A failed replacement leaves the original untouched | [TX] | the failed hold raises inside its own statement; tested that the original reservation is still `confirmed` |
| Rollback undoes allocation | [TX] | holds are ordinary rows; tested that a rolled back transaction leaves no hold and capacity is available again |
| Reclaim job runs | [APP] | `fn_reclaim_expired_holds` exists; the scheduler that calls it is Phase 16 or later |

## Payments, refunds, allocations

| Invariant | Layer | Mechanism |
|---|---|---|
| Money is `bigint` paise, never a float | [DB] | `bigint` columns; non-negative checks; currency format checks |
| No unsafe `Number` conversion | [APP] with a [DB]-side guard | the ORM transformer returns native `bigint` and throws `RangeError` on an unsafe integer (`bigint.transformer.spec.ts`); values above 2^53 round-trip exactly (tested) |
| A capture is allocated to exactly one booking, never above its amount | [DB] | unique `payment_transaction_id` on `payment_allocations` plus `fn_check_payment_allocation` (locks the capture row) |
| Only a succeeded inbound capture can be allocated; currency must match the booking | [DB] | same trigger |
| Cumulative refunds never exceed the capture, even in parallel | [DB] | `fn_check_refund_limit` locks the capture row, `fn_check_refund_transaction_limit` locks the refund row |
| Duplicate provider transaction | [DB] | unique `(provider, provider_transaction_id)` |
| Duplicate webhook | [DB] | unique `(provider, event_id)` on `webhook_events`; the handler must treat the unique violation as "already received" ([APP]) |
| Idempotent client retries | [DB] storage / [APP] logic | `idempotency_records` unique `(scope, actor, key)`; no interceptor exists yet |
| Snapshots preserve history | [DB] | quote, fare components, policy snapshots and booking totals are append-only or locked once confirmed |
| Fare totals equal the sum of components | [DB] | deferred constraint triggers on quotes and bookings (checked at commit) |
| Booking totals match the accepted quote | [DB] | `fn_check_booking_matches_quote` locks the quote row |

### Correction made during this review

`fn_check_payment_allocation` compares one allocation with its capture. A cumulative check would only matter if a capture could have several allocations; the schema deliberately allows exactly one (unique index), so no cumulative sum is needed and none was added. Split payments across bookings are therefore **not supported by the current model**. If the business needs them, that is a forward migration that drops the unique index and adds the cumulative sum under the existing row lock. This is recorded as awaiting business confirmation.

## Journals and the ledger

| Invariant | Layer | Mechanism |
|---|---|---|
| A journal balances **per currency** | [DB] | deferred constraint trigger `trg_ledger_journal_balance` (checked at commit); a journal with debits in one currency and credits in another is rejected (tested) |
| Entries are never edited or deleted | [DB] | append-only triggers |
| A posting is not duplicated | [DB] | unique `dedupe_key` |
| All entries of a journal are inserted in one transaction | [TX] | the deferred check runs at commit, so it only sees the full journal if the service inserts it in one transaction |

See [ledger-architecture.md](ledger-architecture.md).

## Invoice numbering (gap-free) and its cost

`fn_next_invoice_number` increments a counter row per sequence with `UPDATE ... RETURNING`, so the increment commits or rolls back with the invoice. A rolled back invoice therefore does not consume a number (tested). This gives a gap-free series, which some tax regimes require.

**Trade-off:** the sequence row is locked until the issuing transaction ends, so all invoice issuance for one sequence is serialised. Throughput is bounded by the transaction time of the slowest issuer, and a slow or stuck transaction blocks every other issuer of that series.

Mitigations the application must follow:

1. Issue the number as the **last** step of the transaction, after items and tax components are built, so the lock is held briefly.
2. Never call an external service inside that transaction.
3. Set `lock_timeout` for the issuing transaction so a blocked issuer fails fast instead of queuing.
4. If volume ever demands it, partition sequences (per financial year, per branch) rather than switching to a gapped `SEQUENCE`. Whether gaps are acceptable is a tax decision awaiting business confirmation.

## Lock order and deadlocks

Row locks taken by the database functions (each takes exactly one lock itself):

| Function | Lock |
|---|---|
| `fn_check_booking_matches_quote` | `quotes` row |
| `fn_allocate_inventory_hold` | `inventory_pools` row |
| `fn_convert_hold_to_reservation` | `inventory_holds` row |
| `fn_check_payment_allocation` | `payment_transactions` row |
| `fn_check_refund_limit` | `payment_transactions` row |
| `fn_check_refund_transaction_limit` | `refunds` row |
| `fn_next_invoice_number` | invoice sequence row |

Convention for services: **quote → inventory pool → inventory hold → booking → payment transaction → refund → invoice sequence**, and within a level, ascending primary key when several rows of the same kind are locked.

This convention reduces deadlock risk. **It does not make deadlocks impossible.** Foreign key checks take `FOR KEY SHARE` locks on referenced rows, exclusion-constraint and unique-index checks wait on concurrent inserters, deferred triggers fire at commit time in an order the service does not control, and a service that deviates from the order (or a future function that locks in a different order) can still deadlock. PostgreSQL detects a deadlock and aborts one transaction with `40P01`. Services must therefore:

- retry `40P01` and `40001` for idempotent operations only, with an idempotency key, bounded attempts and jitter;
- never hold these locks across a network call;
- keep transactions short.

Concurrency tests that exist: parallel holds on one pool (never oversold), parallel refunds (never above the capture), parallel invoice numbers (unique, gap-free), parallel allocations of one capture (exactly one wins), exclusion-constraint races on drivers and vehicles. There is no test that proves absence of deadlocks, and none is claimed.
