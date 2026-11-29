# Ledger architecture

## What it is

`financial_ledger_entries` is an **operational financial subledger**: an append-only record of money movements the platform has caused (customer payments, refunds, driver earnings, platform fees, payouts, adjustments). It is **not a general ledger**. It has no chart of accounts, no fiscal periods, no trial balance and makes no statement about tax filing or statutory reporting.

Its purpose is to make the platform's own money flows explainable and reconcilable: every paise that moved can be traced to a journal, and every journal balances.

## Structure

- A **journal** is a set of entries sharing a `journal_id`. It is the unit of posting.
- An **entry** has an `account_type`, an owner (`driver_id`, `fleet_partner_id` or `customer_id`, none for platform accounts), a `direction` (`debit` or `credit`), a positive `amount_minor` (bigint paise), a `currency`, an `entry_type`, optional `trip_id` and `booking_id` references, a `bill_version`, a free-text `description`, `posted_at` and a unique `dedupe_key`.
- Amounts are always positive; the sign comes from `direction`.

## Posting semantics

1. A service inserts **all** entries of a journal in one transaction.
2. The deferred constraint trigger `trg_ledger_journal_balance` runs at commit. For every currency in the journal, total debits must equal total credits; otherwise the transaction aborts with "unbalanced by ...". A journal that balances in total but not per currency is rejected (a defect fixed in `HardenSchema`, tested).
3. `dedupe_key` is unique, so retrying a posting after a timeout cannot double-post. The service derives the key from the business event (for example `payment:<transaction id>:capture`).
4. Entries are immutable once written: an append-only trigger blocks `UPDATE` and `DELETE`. `TRUNCATE` is not blocked by a trigger; it is withheld from the runtime role by privileges (a mandatory pre-production task, see [database-security.md](../security/database-security.md)).

## Accounts

An entry identifies its account by **`account_type` + owner reference** (platform, customer, driver, fleet partner, and so on), not by a chart-of-accounts code. Entries for different owners are separate "accounts" for reconciliation. There is no balance column; a balance is derived by summing entries, with the sign taken from `direction` and the convention of the account type.

**No chart of accounts exists, and none is invented.** Account codes, normal balances per account type, and a mapping to the company's accounting system are accounting decisions that have not been confirmed. Introducing numbered accounts now would encode guesses into an immutable table.

## Settlement relationships

Entries link to the operational records that explain them through `booking_id`, `trip_id` and the owner columns; payment, refund, earnings and payout tables carry their own foreign keys to bookings and trips. `reconciliation_items` records differences between provider settlement data and platform records for investigation; it never edits the ledger.

## Adjustments and reversals

The ledger is never edited. A mistake is corrected by posting a **new journal** with `entry_type = 'adjustment'` or a reversing journal (the same lines with directions swapped) that references the original journal, together with a reason. The original stays visible. Who may post adjustments is an authorisation rule ([APP]); the database guarantees only that the result balances and is traceable.

## Integrity layers

| Property | Layer |
|---|---|
| Balance per currency, checked at commit | [DB] |
| Immutability and no duplicates | [DB] |
| Whole journal in one transaction | [TX] |
| Which journal a business event must produce | [APP] |
| Reconciliation against the provider | [APP] |

## Future accounting integration (Phase 18)

Open decisions, deferred and **not** designed here: whether finance needs a true general ledger or an export to an external accounting package; chart of accounts and account codes; GST treatment and tax-ledger accounts; commission percentages and recognition; payout rules and timing; fiscal period closing; multi-currency translation. The recommended path is to **export** from this subledger to the accounting system through a mapping table added at that time, rather than turn the subledger into a general ledger, unless finance states a requirement that forces it.

No commission percentage, GST rate, account code or payout rule appears anywhere in the schema, seeds or tests; they are business inputs.
