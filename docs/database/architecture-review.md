# Pre-Phase-9 architecture review

Scope: schema complexity, triggers and functions, indexes. Method: catalog queries against the live database (`pg_constraint`, `pg_index`, `pg_trigger`, `pg_proc`) and a read of every function body. Corrections are in migration `1796001700000-HardenSchema` and are covered by `test/database/hardening.db-spec.ts`.

The review brief was cut off partway through section 3 (indexes), so sections beyond that were not available. Nothing outside sections 1 to 3 was reviewed.

## Corrections made

| # | Finding | Why it was wrong or unnecessary | Fix |
|---|---|---|---|
| C1 | Ledger balance check summed all currencies together | 100 INR debit plus 100 USD credit passed as balanced | `fn_check_journal_balance` now groups by currency |
| C2 | Ten money columns carried both `>= 0` (`_fmt`) and `> 0` (`_pos`) checks | The weaker check is implied by the stronger one | Dropped the ten `_fmt` checks |
| C3 | Three GiST indexes on `search_requests.pickup_location`, `booking_stops.location`, `customer_addresses.location` | No planned query is spatial on these columns. Service-area membership uses the `service_areas.boundary` index. `search_requests` is written on every search | Dropped; easy to re-add if a query needs one |
| C4 | `fn_*` functions had no pinned `search_path` | A role able to create objects in an earlier schema could shadow tables or functions | All 21 now `SET search_path = public, pg_temp` |
| C5 | Documentation counted 182 triggers | One belongs to the PostGIS topology extension, not this application | Application triggers: 181. The docs generator now filters to the `public` schema |

## Indexes (695 reported; 692 after C3)

- **Exact duplicates:** none.
- **Redundant by primary key or unique constraint:** none.
- **Prefix-redundant btree indexes** (including partial indexes with the same predicate): none. Foreign-key indexes are only generated when no existing index already leads with the column. A database test now keeps it that way.
- **Foreign-key coverage:** every foreign key column leads an index (existing test).
- **High-write tables:** `financial_ledger_entries` has 8, `refresh_tokens` 6, `authentication_events` 5, `audit_logs` 5, `driver_locations` 4 per partition. These serve known lookups (dedupe key, token hash, user and time). Re-check with `pg_stat_user_indexes` after a month of real traffic and drop any index whose `idx_scan` is zero. That is the only evidence that settles it, and the application does not exist yet.
- **Widest tables:** `bookings` 15, `booking_assignments` 13, `quotes` 13. Many of these are FK indexes and partial uniques that enforce rules. They are write-light compared with reads.
- **Spatial (8 left):** `places`, `service_areas`, `driver_location_latest` (including the `geography` cast variant for metre distance), `cities`, `fleet_partner_addresses`, `safety_incidents`. The last three are low volume and plausible for nearest-X queries, so they stay.

## Triggers (181) and functions (21)

| Purpose | Function | Triggers | Notes |
|---|---|---|---|
| Timestamp maintenance | `fn_set_updated_at` | 104 | BEFORE UPDATE, row level, no side effects |
| Audit protection and append-only | `fn_forbid_mutation` | 52 (41 block UPDATE and DELETE, 11 block DELETE only) | Cheap, raises immediately |
| State-transition enforcement | `fn_forbid_locked_change` | 8 | Published or issued rows become immutable except listed columns and transitions. Uses `to_jsonb(NEW) - allowed`, acceptable only because these tables are low volume |
| Locked-parent protection | `fn_forbid_child_change_when_locked` | 3 | Reads the parent's status by dynamic SQL |
| Immutable columns | `fn_forbid_column_change` | 2 | Booking and quote commercial snapshot |
| Financial integrity | `fn_check_fare_totals` (2, deferred), `fn_check_journal_balance` (1, deferred), `fn_check_payment_allocation`, `fn_check_refund_limit`, `fn_check_refund_transaction_limit` | 5 | Lock the parent row, then sum |
| Inventory capacity | `fn_check_category_capacity` (2), `fn_allocate_inventory_hold`, `fn_convert_hold_to_reservation`, `fn_reclaim_expired_holds` | 2 triggers plus 3 callable functions | Callable functions are the only entry for holds |
| Business invariants | `fn_check_assignment_eligibility`, `fn_check_booking_matches_quote`, `fn_check_review_eligibility`, `fn_check_user_role_assignment` | 4 | Validation only |
| Numbering and utilities | `fn_next_invoice_number`, `fn_generate_reference`, `fn_create_driver_location_partition` | 0 | Callable |

**Checks and results**

- **Recursion:** none. No `fn_check_*` function writes data, and `fn_set_updated_at` only changes `NEW`.
- **SECURITY DEFINER:** none. All functions run with the caller's rights, so triggers cannot be used to escalate privileges.
- **Lock order:** a single order is used everywhere. Inventory takes the pool row. Payments take `payment_transactions`, then `refunds`, then `refund_transactions` takes only its `refunds` row. Allocation also takes `payment_transactions` first. There is no path that locks in the reverse direction, so a lock cycle cannot form. Invoice numbering locks one sequence row and holds it until commit by design (this is what makes numbers gap-free, and it serialises issuance per series).
- **Hidden side effects:** none. `fn_reclaim_expired_holds` is the only function that updates rows other than the one being written, and it is explicitly called. Capacity correctness does not depend on it, because allocation ignores expired holds.
- **Per-row cost:** the ledger balance trigger runs per inserted entry (a journal of N entries costs N small sums). Journals have a handful of entries, so it stays.
- **Transaction assumptions:** the deferred triggers (fare totals, ledger balance) require the header and all lines in one transaction. See [transaction boundaries](../architecture/transaction-boundaries.md).

**Known gaps accepted, not fixed**

1. `TRUNCATE` bypasses row triggers, so append-only tables are protected only against `UPDATE` and `DELETE`. Adding 52 statement triggers adds complexity; revoking `TRUNCATE` from the application role closes it. See [database security](../security/database-security.md).
2. `fn_check_journal_balance` does not verify that a journal's entries share a single owner or booking.
3. Invoice numbers are formatted `prefix/financial_year/zero-padded value`, so a sequence prefix that already ends in `/` produces a double slash. Configure prefixes without one.

## Schema complexity

- **Circular dependencies:** none in migration order. Four deliberate late foreign keys are created in migration 16.
- **Duplicate relationships:** none (no two foreign keys share columns and target).
- **Foreign-key deletion behaviour:** 314 RESTRICT, 35 SET NULL, 29 CASCADE. No SET NULL column is NOT NULL. All cascades are parent to owned child (tokens, credentials, preferences, rule rows, stops, passengers, role mappings). None reaches financial or audit tables. `booking_*` children cascade from `bookings`, but `bookings` rejects DELETE by trigger, so the cascade is inert. That is intentional redundancy and left in place.
- **SET NULL on `published_by` and `approved_by` columns:** on locked rows this would fail, because locked rows are immutable. That effectively prevents hard-deleting a user who published a version. Users are soft-deleted, so this is the intended behaviour.
- **JSONB (26 columns):** all hold either a provider payload (`provider_metadata`, webhook and event payloads, idempotent response), an immutable snapshot (`pricing_snapshot`, policy snapshot, buyer and issuer snapshots), a rule expression (`conditions`) or a value of unknown shape (`setting_versions.value`, `notifications.data`). None holds data that is joined or filtered by in normal flows, so none should be columns.
- **Overlapping entities worth watching (not changed):**
  - `booking_notes` and `administrative_notes` both carry notes about a booking. They differ in visibility semantics (`booking_notes.visibility`) and the latter supports other subjects. Consolidate in a later phase if the application ends up treating them identically.
  - `fleet_partner_users` (membership) and `user_roles.partner_id` (permission scope) both describe a user's link to a partner. They answer different questions, but Phase 9 must keep them consistent in one service so they cannot disagree.
  - `search_sessions` is minimal. Keep it unless Phase 9 shows search requests need no session.
- **Not removed:** no business entity was dropped to reduce the table count.
