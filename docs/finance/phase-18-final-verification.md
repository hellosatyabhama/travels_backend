# Phase 18 — final hardening verification

Development verification only. **Not production ready.** No tax, statutory-accounting or regulatory compliance is claimed. Original SRS/PRD documents were not available, so nothing here is a requirements-compliance claim.

## A. Executive assessment

**Classification: PASS WITH DEFERRED ITEMS (development), disabled-feature deployment only. (Reconfirmed after the pre-commit closure in section K; the payout-limit defect found there is fixed.)** No known critical financial-integrity defect remains. The booking test-suite failures seen in a combined serial run (section F) are pre-existing fixture interference, not a Phase 18 regression. **Superseded by section M and `phase-18-complete-closure.md`: after the complete technical closure the verdict is TECHNICALLY CLOSED for a disabled-feature deployment (still not production ready).**

Defects found and corrected in this round:

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | High | A resolved or dismissed financial exception kept its dedupe key, so a recurrence of the same unresolved discrepancy was silently absorbed by the closed record and hidden | `FinanceExceptions.raise` now walks exact keys `key`, `key#r1`, …; a closed record stays as history and a new open record is raised when the cause is still present. Exact-key probes only (the first version used a prefix scan; EXPLAIN showed a sequential scan, so it was replaced). |
| 2 | High | A taxed invoice could be issued although tax is only shown at invoice level (no per-line allocation) | `InvoicesService.issue` refuses with 422 `PER_LINE_TAX_NOT_SUPPORTED` unless `FINANCE_INVOICE_LEVEL_TAX_ACCEPTED=true` (default false, new, in `.env.example`, validation and `FinanceConfig`) |
| 3 | Medium | Reconciliation looked at refunds only for `pending/available/settled` earnings, so a held earning with a refund dropped out of the report | `on_hold` is now included; the exception stays visible while the hold stays |
| 4 | Low | Invoice drafting took `FOR SHARE` on the booking row, which blocks ordinary booking updates | Changed to `FOR KEY SHARE` (blocks only key changes/deletes) |

Items that were examined and needed **no** change: the reservation model (below), the lease/fence design, ledger triggers, the outbox payloads.

## B. Financial integrity evidence

### B.1 Reservation and available balance (P0)
There is no stored balance. "Available" is the set of earnings with status `available` that are in no **active** settlement item. Reserving funds is two steps, each guarded by a lock **and** a database constraint:

1. `SettlementsService.generate`: `pg_advisory_xact_lock(hashtext('settlement:<beneficiary>'))`, then earnings `FOR UPDATE SKIP LOCKED`, then insert; `uq_settlement_items_driver_earning_once` / `…_partner_earning_once` make an earning belong to at most one active settlement.
2. `PayoutsService.create`: settlement `FOR UPDATE`, status must be `approved`, destination `FOR SHARE`; `uq_payouts_one_live_per_settlement` and `uq_payout_items_*_once` permit one live payout and one included item per earning; the database trigger requires `payouts.amount_minor` = the settlement total.

Tests (`test/finance/concurrency.e2e-spec.ts`, independent pooled connections started together, no sleeps): six simultaneous generations produce one settlement and every earning once with total = balance; six payout requests with three destinations and different keys produce exactly one live payout reserving exactly the settlement total; reversal vs reservation and vs generation; cancellation vs reservation; completion vs failure vs duplicate completion (one terminal state, one journal, one transaction row, items consumed or released once); definitive failure releases once and the funds can be reserved again; unknown outcome keeps the reservation.

Negative controls (all failed as intended; sources restored byte-identical):
* removing the advisory lock and `SKIP LOCKED` **and** the unique active-item index: the generation test fails (five settlements instead of one);
* removing `uq_payouts_one_live_per_settlement`: the payout-competition test fails.

Repeated runs: the concurrency and reliability suites (15 tests) ran three more times, 3/3 green (repeats are not counted as new tests).

### B.2 Provider accepted, then the database failed (P0)
`test/finance/recovery-refunds.e2e-spec.ts`: `processOne` calls the mock with key `sb-payout-<ref>`; the transaction that records the outcome is made to fail; the mock keeps the operation. Result: one provider call, payout still `processing`, funds still reserved, nothing posted; `processOne` again is refused; after the lease expires `sweepStale` moves it to `processing_unknown`; a late stale completion is rejected by the fence; `reconcileOne` asks the provider with the **same** key and completes it; one journal, one transaction row, one earning settled; a second reconcile and a late duplicate completion change nothing. When the provider cannot confirm the operation the payout stays `processing_unknown`/`reconciliation_required`, funds stay reserved, one exception exists and nothing is re-sent.

**Provider-selection blocker:** a real provider must support an idempotency key on initiation and a lookup of an operation by that key; without both, an ambiguous outcome cannot be recovered safely and the provider must not be used.

### B.3 Refunds and adjustments around earnings (P0)
Same file. Refund before recognition: the earning is created but never released. Refund after recognition: reconciliation puts it on hold and raises one exception (a repeat run adds none). After settlement approval and payout reservation: earning, settlement and reservation untouched, exposure reported. After a successful payout: the earning stays `settled` with its amounts, a reversal is refused (`SETTLED_EARNING_RECOVERY_BLOCKED`, exception persists because it is raised outside the failing transaction), no reversal journal, no negative payout, no credit note, no extra refund. Recovery/clawback remains undecided (D-FIN-21).

(Correction, see K.3: only the staff reversal of a settled earning is blocked. The customer refund workflow is not coupled to earnings, settlements or payouts and is never blocked.) Not exercised as separate cases: a refund exactly while a payout is `processing_unknown` (the exposure query is state-independent for `settled`/`available`, so it is reported the same way, but there is no dedicated test).

### B.4 Ledger at the database boundary (P0)
`test/database/finance-phase18.db-spec.ts` (12 tests, 4 added): unbalanced and empty journals refused at commit; cross-currency line refused; posted headers and lines cannot be updated or deleted; no line can be added by a later transaction; duplicate source key refused; reversal must mirror exactly and only once; a failed transaction leaves no header or line; an amount of 999 999 999 999 999 999 minor units round-trips exactly as text and one above the BIGINT range is refused. There is **no SECURITY DEFINER function** in the schema (checked by query), so there is no `search_path` exposure. The guards are triggers and therefore apply to the table owner; only a superuser (or a role allowed to disable triggers) can bypass them, which is not claimed to be prevented. Direct SQL as a separate low-privilege role was not tested (the test role is the owner).

Amounts: application limit 10^15 minor units (`MAX_MINOR`), money is `BigInt` internally and, since the final architecture review, a JSON integer on the REST API (the earlier decimal-string wire format is superseded; see M.6); currency INR only, two decimals (paise).

### B.5 Invoices, credit notes, numbering, PDF
Existing tests (unchanged, passing): concurrent numbering never repeats or skips (database test), unconfigured series refused with an exception, ownership of invoices/credit notes/PDF, credit-note cap and idempotency under concurrency, immutability after issue. Added: taxed invoice blocked without the presentation acceptance flag (with negative control). Not tested: storage failure after PDF creation (PDF generation is retry-safe by design and is not part of the financial transaction) and orphaned-document handling.

**Document lifecycle supported:** draft invoice → issued invoice → credit notes against it. **Unsupported:** advance/receipt documents, per-line tax allocation, voiding, multi-currency (D-FIN-07, D-FIN-05).

### B.6 Beneficiaries
`test/finance/beneficiary.e2e-spec.ts`: six concurrent recognitions of one trip return one earning, with one beneficiary; changing the vehicle's partner, suspending the driver and editing a draft commission version do not change or redirect the recognised earning; a missing policy leaves one deduplicated exception, no zero earning, across three retries. A beneficiary change after destination change (destinations are snapshotted into the payout) is covered by the payout snapshot, not by a dedicated test.

### B.7 Lock order (documented)
Row/advisory locks taken by Phase 18, in the order they may be nested:
1. `pg_advisory_xact_lock('earning:<trip>')` (recognition) or `('settlement:<beneficiary>')` (generation) or `('tax_policy_versions')`
2. commission rule → commission version (policy publication only)
3. earnings rows (`SKIP LOCKED` for generation/release, plain `FOR UPDATE` for reversal)
4. settlement → payout → payout account (`FOR SHARE`)
5. invoice → credit note
6. financial exception (insert-only, unique key)

No Phase 18 code takes a row lock on `bookings` (except `FOR KEY SHARE` while drafting an invoice), `trips`, `refunds`, `payment_*` or inventory tables, and none of those flows takes a Phase 18 lock, so Phase 18 adds no edge to the booking-inventory lock graph. **The P0 booking-inventory deadlock is unresolved** and remains a Phase 20 blocker.

### B.8 Outbox / Phase 17 boundary
Finance events (`invoice.issued`, `credit_note.issued`, `earning.recognized`, `settlement.approved`, `payout.requested|approved|completed|failed`) are written inside the same transaction as the state change through the existing outbox, carry only `{status}` plus the standard envelope (`version`, `occurredAt`, `aggregateId`), no bank or account data, and appear once per transition (tested). `finance.exception_raised` is a defined constant that is **not** published anywhere. Phase 17 has no rule for any finance event (tested), so nothing is consumed or notified; notification orchestration stays disabled with its earlier activation limits.

## C. Migration evidence
* File: `src/database/migrations/1796004500000-FinancialPlatform.ts` (class `FinancialPlatform1796004500000`). **Not modified in this round**; the lock file differs from HEAD only by the migration 45 entry (+2/−1 lines); migrations 1–44 are unchanged against HEAD (`git diff --name-status HEAD -- src/database/migrations` lists only the lock).
* `test/database/financial-platform-upgrade.db-spec.ts` (5 tests, disposable database): 44 migrations without the seven new tables; filled with reference data, a booking chain with a paid order, a legacy balanced pair of ledger lines and a payout account; migration 45 adds exactly seven tables and no pending migration remains; **row-level hashes** of users, bookings, payment orders, payment transactions and legacy ledger lines are identical before and after; every legacy line received a journal header; the schema after migrate → revert (empty state) → reapply is **identical** to a fresh install (md5 over columns, indexes, constraints, triggers and function bodies); seeding twice gives 9 roles / 125 permissions / 366 mappings and seeds no policy, series, rate or provider; revert is refused once financial data exists and the schema stays intact.
* Fresh install: covered by every database and e2e suite (each migrates an empty database).
* Not covered: upgrade with populated stored files, trips or outbox rows (those tables are not touched by migration 45); populated legacy `driver_earnings`, `payouts` or `invoices` rows (the migration refuses nothing for them because Phase 17 had no writer for those tables, but no such rows were tested).
* Development database `sb_travels` was never migrated: it is still at **42** migrations.

## D. Authorization evidence
`test/finance/authorization.e2e-spec.ts` (5 tests, real HTTP): every sampled admin finance route returns 401 without a valid token and 403 for customer, driver, DISPATCHER and SUPPORT; OPERATIONS is refused payout approval/submit and settlement approval; the requester of a payout (including SUPER_ADMIN) is refused review and approval with `MAKER_CHECKER` while a different SUPER_ADMIN may approve, and the database refuses the same update; approval without recent authentication returns 403 and succeeds after step-up; a driver sees only their own payouts, destinations and earnings, cannot disable another driver's destination, and a customer is refused every driver finance route; self-service responses contain no account number or UPI id (the destination snapshot carries holder name, bank, the public IFSC code and the last four digits); a revoked session returns 401 and a suspended account is refused.

Seeded matrix: 11 new permissions and 31 new mappings (totals 9 roles / 125 permissions / 366 mappings, asserted by database tests); FINANCE and SUPER_ADMIN hold the sensitive ones, `*_own` permissions go to the beneficiary roles only, nothing is granted to ADMIN for approval, OPERATIONS, SUPPORT or DISPATCHER. The 75-operation inventory is generated from the OpenAPI document into `finance-api-inventory.md` and its contract test (steps-up, permissions, no secret fields, 23 notification operations untouched) passes.

Not covered over HTTP: partner-scoped isolation (another partner's id), staff-role change after a token was issued.

## E. Performance evidence
`EXPLAIN` (sequential scans disabled to show which index each query can use) on the disposable test database, which holds a handful of rows (earnings 0, journals 1, ledger lines 2, invoices 0, payouts 0, exceptions 0, settlement items 0). This shows **index availability only**, not cost at volume. **Superseded: representative-volume plans (10k / 100k / 500k earnings, EXPLAIN ANALYZE BUFFERS) are in `phase-18-query-plans.md` and section M.2.**

| Query | Plan |
|---|---|
| Beneficiary available balance | `ix_driver_earnings_driver_status` + anti-join through `uq_settlement_items_driver_earning_once` |
| Ledger aggregation per journal | `ix_financial_ledger_entries_journal` |
| Customer invoice list | `ix_invoices_customer_time` + incremental sort |
| Driver / partner earnings history | `ix_driver_earnings_driver_status` / `ix_fleet_partner_earnings_partner_status`, sort on `earned_at` |
| Pending-earning release | `ix_driver_earnings_driver_status` on status |
| Pending payout selection, stale sweep | `ix_payouts_open` |
| Unknown-payout reconciliation | bitmap on `ix_payouts_open` |
| Open exception listing | bitmap on `ix_financial_exceptions_open` |
| Exception dedupe probe | `uq_financial_exceptions_dedupe_key` |

The one structural defect found was introduced by my own first version of the recurrence lookup (a prefix scan on `dedupe_key`); it was replaced by exact-key probes. Known limits: history queries sort after the index scan (an `(owner, earned_at DESC)` index would help at volume); reconciliation checks cap at 200 rows each. No production-scale claim is made; volume benchmarking is deferred to Phase 20. **Update: the `(owner, earned_at DESC)` concern was measured at volume and is not a problem; the real defect at volume was the staff invoice list ordering (fixed with two indexes in migration 45, M.2).**

## F. Test execution evidence
Commands: `npm test`, `npm run test:db`, `npm run test:e2e -- <paths> --runInBand`, `npx tsc --noEmit`, `npm run build`, `npm run lint`, `npm run db:generate:check`, `npm audit --omit=dev`, `git diff --check`.

| Group | Suites | Passed | Failed | Skipped |
|---|---:|---:|---:|---:|
| Unit (`npm test`) | 33 | 290 | 0 | 0 |
| Database (`npm run test:db`) | 29 | 309 | 0 | 0 |
| Finance e2e, serial, with `--detectOpenHandles` | 8 | 39 | 0 | 0 |
| Regression e2e A (outbox, auth hardening, mfa-rbac, auth swagger, payments, notifications swagger and relationship, tracking and dispatch swagger contracts) | 11 | 99 | 0 | 0 |
| Regression e2e B (trips, assignment concurrency, dispatch, pickup security, support-safety, notifications api / orchestration / cursor / queue) | 9 | 145 | 0 | 0 |
| `test/booking/booking.e2e-spec.ts` alone | 1 | 19 | 0 | 0 |
| Negative controls this round | 4 (aggregate generation guard, live-payout unique index, per-line-tax guard, exception recurrence); sources restored byte-identical | all 4 failed as intended | | |
| Negative controls from the implementation round (not re-run) | 9 (invoice ownership, credit-note limit, payout approval authorization, stale-worker fence, provider idempotency key, ledger balancing, ledger immutability, reversal mirror, duplicate posting) | | | |

New unique tests in this round: 20 e2e (`concurrency` 7, `recovery-refunds` 5, `authorization` 5, `beneficiary` 3) and 4 database tests; the invoice and migration specs gained assertions. Finance e2e went from 19 to 39 tests. The three repeat runs of the concurrency/reliability suites are not additional tests.

**Booking failures in a combined run (existing issue, not Phase 18):** when `booking.e2e` ran after the other nine suites in one serial invocation, 15 of its 19 tests failed with `CANCELLATION_POLICY_AMBIGUOUS` (an earlier suite had left a published cancellation policy in the shared database). Run alone it passes 19/19. The finance suites were not part of that invocation. This is the shared-database fixture interference recorded earlier; the P0 inventory deadlock itself did not appear. Per-suite database isolation is a Phase 20 item. **Update (M.3): the leaking factory policies are measured (43 in force after one suite) and per-file database isolation now exists (`npm run test:e2e:bounded`); the booking-inventory deadlock is unrelated and unchanged.**

**Jest stall investigation:** the single ≈56-minute stall happened once in `test/finance/invoices.e2e-spec.ts` with no output and no database locks. It has not recurred in more than ten later runs of that suite and the others; a full finance run with `--detectOpenHandles` reported no open handle, and every new suite uses bounded barriers (`Promise.allSettled` over awaited promises, per-test timeouts) and `afterAll` application shutdown. The cause is **not established**; no forced exit flag was added. **Update (M.3): execution is now bounded (`scripts/run-bounded.cjs`, bounded teardown, stale-test guard, `--detectOpenHandles` clean over 47 suites); the historical root cause is still unknown.**

Not run: the complete historical e2e matrix and the other tracking/notification e2e suites (Phase 20).

## G. Deployment preparation (disabled-feature deployment)
Expected counts after migration 45 and seeding: **45 migrations; 179 documented / 186 physical tables; 75 functions; 251 triggers; 380 paths / 463 operations (75 finance); 9 roles / 125 permissions / 366 mappings; 60 notification template definitions.** Logical vs physical: the documented set excludes the partition children and infrastructure tables.

Environment (all in `.env.example`; every default keeps the capability off): `FINANCE_LEDGER_POSTING_ENABLED`, `FINANCE_INVOICING_ENABLED`, `FINANCE_INVOICE_LEVEL_TAX_ACCEPTED` (new), `FINANCE_EARNINGS_ENABLED`, `FINANCE_SETTLEMENT_ENABLED`, `FINANCE_SELF_PAYOUT_REQUESTS_ENABLED` (all `false`); `FINANCE_ROUNDING_MODE`, `FINANCE_COMPENSATION_MODEL`, `FINANCE_COMMISSION_BASIS`, `FINANCE_EARNING_HOLD_HOURS`, `FINANCE_MIN_PAYOUT_MINOR`, `FINANCE_MAX_PAYOUT_MINOR` (unset); `PAYOUT_PROVIDER=none` (`mock` is refused in production), `PAYOUT_PROCESSING_ENABLED`, `PAYOUT_WORKER_ENABLED`, `PAYOUT_RECONCILIATION_ENABLED` (`false`); `PAYOUT_LEASE_SECONDS=120`, `PAYOUT_PROVIDER_TIMEOUT_MS=15000`, `PAYOUT_MAX_ATTEMPTS=3`, `PAYOUT_WORKER_INTERVAL_SECONDS=30`.

Runtime: PDFs use the existing PDF dependency and the existing storage abstraction (no new package; `package.json` and the lockfile are unchanged). Rollback: `down()` of migration 45 refuses when any financial record exists; restore from backup is the only path afterwards.

## H. Outstanding decisions and blockers
The register (`phase-18-decisions-and-deferred-tests.md`) now holds **28 decisions, D-FIN-01 … D-FIN-28, contiguous** (the earlier "20 decisions" listing was missing eight identifiers; they were added, nothing renumbered) and a decision-to-enforcement matrix. The payout-limit gap reported earlier (unset limits meant no limit) was a defect and is **fixed** (section K.1): unset, partial or invalid limits now block payouts.

Production blockers: all 28 decisions; no live payout provider (and the idempotency/lookup requirement above); tax and accounting review; per-line tax allocation and other document types; off-server backups of financial data; HTTPS/WSS; the earlier token-revocation finding; the Phase 17 activation limits; the **P0 booking-inventory deadlock**; Phase 20 comprehensive and production-scale testing; Phase 21 hardening.

## I. Working tree
No commit, push or deployment; HEAD `1e0ffaef…`; no real payment, payout, notification or document. The diagnostic helper `.q.cjs` (my untracked three-line query script) was removed; the disposable database `sb_travels_test_fupgrade` was dropped; test Redis keys under `sb-travels-e2e-fin*` were deleted (nothing else touched); `package.json` and the lockfile are unchanged. Tracked changes: 55 files, +2465/−162, plus the new untracked Phase 18 files; the only changed existing migration file is `migrations.lock.json`. Checks: `tsc` clean, build OK, lint 0 errors (existing warnings only), `db:generate:check` OK (327 files), `npm audit --omit=dev` 0 vulnerabilities, `git diff --check` clean, secret-pattern scan of source, tests, docs and `.env.example` found nothing.


## K. Pre-commit closure (focused checks; HEAD still `1e0ffaef4f573e3d5eff22958bf640c938056d15`)

### K.1 Mandatory payout limits — CONFIRMED DEFECT, FIXED
**Confirmed:** `PayoutsService.create` and `SettlementsService.generate` applied a limit only `if (limit !== null)`, so with both variables unset (the default) any amount could be settled and paid. **Fix:** `FinanceConfig.payoutLimits()` (single source) returns the limits or a blocked reason; `requirePayoutLimits()` throws 422 `PAYOUT_LIMITS_UNCONFIGURED` (a limit missing, including a blank value) or `PAYOUT_LIMITS_INVALID`. It is called by: settlement generation, payout creation, payout submission, and `processOne` (before the claim, so the provider is never reached and the payout stays `submitted` with funds reserved). Read-only operations, reconciliation of an already in-flight unknown payout, and `sweepStale` do not call it. Rules: both required; each a positive whole number of paise (`^[1-9][0-9]{0,15}$`, below `MAX_MINOR` = 10^15; no sign, decimal point, exponent, leading zero or zero); `min <= max` (equal is valid). No default is invented. Startup validation (`env.validation.ts`) additionally refuses a partially set pair, zero/negative/decimal/text and `max < min`; both empty still starts (payouts stay blocked), so a disabled-feature deployment boots. Unchanged: every switch default is off; disabling `FINANCE_SETTLEMENT_ENABLED`, `FINANCE_SELF_PAYOUT_REQUESTS_ENABLED` or `PAYOUT_PROCESSING_ENABLED` still blocks first (tested with valid limits).
Tests: `src/modules/finance/payout-limits.spec.ts` (4 unit tests: missing, partial, invalid, valid, startup validation); `test/finance/payout-limits.e2e-spec.ts` (13 tests: 9 invalid/unset/partial configurations x generation + creation with nothing written; submit/process blocked with zero provider calls then completing once limits are restored; reads stay 200; inclusive bounds; disabled switches). The e2e environment (`test/finance/env.ts`) now sets clearly fictional TEST limits (100 / 100000000 paise); they are not defaults anywhere else. Negative control for the guard itself was not run (the unit and e2e tests assert the blocked code directly).

### K.2 Aggregate payout reservation — structurally protected; now directly tested
**Architecture:** a beneficiary can have several settlements at once (generate can be repeated as new earnings become available) and therefore several live payouts. They are disjoint by construction.
* **Authoritative balance source:** none stored. Eligible balance = earnings of the beneficiary with `status = 'available'` that are in no `settlement_items` row with `status = 'active'` (`SettlementsService.generate`).
* **Reservation, step 1 (generate):** `pg_advisory_xact_lock(hashtext('settlement:<beneficiary>'))`, earnings `FOR UPDATE SKIP LOCKED`, insert items; unique partial indexes `uq_settlement_items_driver_earning_once` / `…_partner_earning_once` (one active item per earning). Settlement total and item count are frozen by `fn_check_settlement_change` (items must equal the total at approval; total immutable afterwards).
* **Reservation, step 2 (payout create):** settlement `FOR UPDATE`, status must be `approved`; `payout_items` are copied only from that settlement's active items; `uq_payouts_one_live_per_settlement` (one live payout per settlement), `uq_payout_items_driver_earning_once` / `…_partner_earning_once` (one included item per earning, from migration 1796001200000), and trigger `fn_check_payout_change` (payout amount = settlement total, same beneficiary and currency, immutable).
* **Why overdraw is impossible:** every live payout is exactly one settlement, a settlement is a set of earnings, and each earning is in at most one active settlement and at most one included payout item, so the sum of live payouts <= the sum of earnings that were available when generated. An earning leaves `available` only through reversal (refused while in an active settlement, `EARNING_IN_SETTLEMENT`, raced in tests 5/5b), reconciliation hold (its UPDATE excludes earnings in active settlements) or payout completion.
* **Transaction boundaries:** generation = one transaction; payout creation (insert payout + items + history + audit + outbox) = one transaction; the provider call is outside any transaction.
* **Gap found in the existing evidence:** the earlier six-request test used one settlement, which proves duplicate prevention only. **New test 11** (`concurrency.e2e-spec.ts`): two distinct approved settlements over disjoint earnings, 8 simultaneous payout requests (4 per settlement, 4 distinct destinations, each payout with its own idempotency key, independent pooled connections started together, no sleeps): exactly 2 live payouts, one per settlement, the other 6 `PAYOUT_EXISTS`; sum of live payout amounts equals the eligible balance exactly; each of the 4 earnings is reserved exactly once; a further generation returns `NOTHING_TO_SETTLE`; forged SQL (a second payout for an already reserved settlement; a payout item for an earning reserved by another payout) is refused by the database.
* **Negative controls (run this round, test 11 only):** dropping the unique item indexes (`FIN_NC=aggregate`): the forged duplicate item is accepted and the test fails; dropping `uq_payouts_one_live_per_settlement` (`FIN_NC=payout`): several payouts per settlement are created and the test fails. Controls modify the disposable test database only, no source file.
* **Defect corrected while reviewing:** none in the reservation logic. A reporting inaccuracy was corrected (K.3).

### K.3 Refund after payout — exact behaviour
* **Customer refund:** not blocked and not coupled. Nothing in the refund/payment code reads or writes earnings, settlements or payouts (searched; the refunds module is only a stub and the payments schema has no reference). A refund obligation remains whatever the beneficiary has been paid. Test: all refund rows stay `requested` with their original amount after reconciliation and the refused reversal.
* **Blocked:** only `EarningsService.reverse` of an already **settled** earning (staff action, step-up): 422 `SETTLED_EARNING_RECOVERY_BLOCKED`, one deduplicated financial exception (`post_settlement_refund`, key `reverse-settled:<earning>`), no journal, no negative payout, no credit note. There is no automated beneficiary recovery, settlement adjustment or clawback anywhere (D-FIN-20/21 undecided); the earning, its journal and the payout stay immutable.
* **Reconciliation** raises `post_settlement_refund` for a refunded booking whose earning is settled (reported only), reserved in an active settlement/payout (cannot be held; reservation untouched) or not yet reserved (placed on hold). **Corrected:** the exception text for the reserved case wrongly said the earning "was placed on hold"; it now states it could not be held and that an authorised person must decide, and records `held` in the details. Test assertion added.
* **Resolution:** exceptions are closed only through `POST /admin/finance/reconciliation/exceptions/:id/resolve` (`finance:resolve_exceptions`, FINANCE and SUPER_ADMIN, step-up); a closed record whose cause persists is raised again as a new record (defect 1 above).

### K.4 Finance feature and configuration inventory (all verified against `env.validation.ts`, `FinanceConfig` and the services)
| Variable | Type | Safe default | Mandatory for activation | Affects | Disabled / unconfigured behaviour |
|---|---|---|---|---|---|
| FINANCE_LEDGER_POSTING_ENABLED | boolean | false | yes, for ledger-backed earnings/payout completion | `LedgerService`, earnings, payout completion | 422 `FINANCE_LEDGER_POSTING_DISABLED` when a posting is required; payout completion posts nothing |
| FINANCE_INVOICING_ENABLED | boolean | false | yes | invoice draft, issue, credit notes | 422 `FINANCE_INVOICING_DISABLED` |
| FINANCE_INVOICE_LEVEL_TAX_ACCEPTED | boolean | false | yes, for any taxed invoice | `InvoicesService.issue` | 422 `PER_LINE_TAX_NOT_SUPPORTED` |
| FINANCE_EARNINGS_ENABLED | boolean | false | yes | `EarningsService.recognize` | 422 `FINANCE_EARNINGS_DISABLED`; no earning created |
| FINANCE_SETTLEMENT_ENABLED | boolean | false | yes | `SettlementsService.generate` | 422 `FINANCE_SETTLEMENT_DISABLED` |
| FINANCE_SELF_PAYOUT_REQUESTS_ENABLED | boolean | false | only for beneficiary-initiated requests | driver/partner `POST payouts` | 422 `SELF_PAYOUT_REQUESTS_DISABLED`; staff path unaffected |
| FINANCE_ROUNDING_MODE | enum half_up/floor/ceil | empty | yes | earnings, tax split | 422 `ROUNDING_POLICY_UNCONFIGURED` |
| FINANCE_COMPENSATION_MODEL | enum driver_direct/owner_beneficiary | empty | yes | earnings | 422 `COMPENSATION_MODEL_UNCONFIGURED` + exception |
| FINANCE_COMMISSION_BASIS | enum final_fare/final_fare_excluding_tax | empty | yes | earnings | 422 `COMMISSION_BASIS_UNCONFIGURED` |
| FINANCE_EARNING_HOLD_HOURS | integer 0..99999 string | empty | yes | `releaseAvailable` | 422 `EARNING_HOLD_UNCONFIGURED`; nothing becomes available |
| FINANCE_MIN_PAYOUT_MINOR | positive integer paise string | empty | **yes (new: mandatory)** | settlement generation, payout creation/submission/processing | 422 `PAYOUT_LIMITS_UNCONFIGURED` / `PAYOUT_LIMITS_INVALID` |
| FINANCE_MAX_PAYOUT_MINOR | positive integer paise string, >= min | empty | **yes (new: mandatory; empty is not unlimited)** | same | same |
| PAYOUT_PROVIDER | enum none/mock | none (mock refused in production) | yes, a live provider does not exist | `PayoutProviderRegistry` | `none` = disabled provider: `isAvailable() = false`, nothing is sent |
| PAYOUT_PROCESSING_ENABLED | boolean | false | yes | payout submit, `processOne` | 422 `PAYOUT_PROCESSING_DISABLED`; startup refuses true with provider `none` |
| PAYOUT_WORKER_ENABLED | boolean | false | only for automation | `PayoutWorkerService` (the only finance timer) | no timer is started at `onModuleInit`; startup refuses true with provider `none` |
| PAYOUT_RECONCILIATION_ENABLED | boolean | false | only for automation | worker reconciliation of unknown payouts | not run |
| PAYOUT_LEASE_SECONDS / PAYOUT_PROVIDER_TIMEOUT_MS / PAYOUT_MAX_ATTEMPTS / PAYOUT_WORKER_INTERVAL_SECONDS | integers | 120 / 15000 / 3 / 30 | no | worker and processor tuning | lease must exceed timeout by 10 s (startup check) |

**Disabled-feature deployment cannot** (code inspection plus tests): issue a statutory invoice (invoicing off, plus series, tax policy and the acceptance flag are each separately required); recognise an earning (flag and four policy parameters); create a settlement liability (flag, approved beneficiary, mandatory limits); initiate an external payout (provider `none`, processing off, limits required, startup refuses processing/worker without a provider); call a real provider (none exists; `mock` is refused in production); start a worker (the only finance timer is `PayoutWorkerService.onModuleInit`, guarded by three conditions); or send a notification (Phase 17 has no rule for any finance event, tested, and the orchestrator is off by default). No provider or feature was enabled in this closure.

### K.5 Financial RBAC (verified against `rbac.data.ts` and measured on a freshly migrated disposable database)
New permissions (11): `invoices:read_own`, `finance:manage_policies`, `finance:reconcile`, `finance:resolve_exceptions`, `settlements:read`, `settlements:approve`, `payouts:process`, `payouts:read_own`, `payouts:request_own`, `payout_accounts:manage_own`, `payout_accounts:verify`. New mappings (31): SUPER_ADMIN 11; ADMIN 6 (`finance:reconcile`, `invoices:read_own`, `payout_accounts:manage_own`, `payouts:read_own`, `payouts:request_own`, `settlements:read`); FINANCE 7 (`finance:manage_policies`, `finance:reconcile`, `finance:resolve_exceptions`, `payout_accounts:verify`, `payouts:process`, `settlements:approve`, `settlements:read`); CUSTOMER 1 (`invoices:read_own`); DRIVER 3 and FLEET_PARTNER 3 (`payout_accounts:manage_own`, `payouts:read_own`, `payouts:request_own`). OPERATIONS, SUPPORT and DISPATCHER receive none. ADMIN is explicitly denied `payouts:approve`, `payouts:process`, `settlements:approve`, `payout_accounts:verify`, `finance:manage_policies`, `finance:resolve_exceptions`. Measured totals 9 / 125 / 366 (before: 9 / 114 / 335). Observation for the business owner: ADMIN holds the `*_own` self-service permissions because ADMIN is "everything minus an exclusion list"; they are scoped to the caller's own beneficiary identity in code, so they grant nothing to a non-beneficiary.
Sensitive operations (controller metadata): settlement approve/cancel, payout approve, submit and resolve, destination verify, earning reversal, invoice and credit-note issue, policy publish, invoice-sequence and supplier-profile creation and exception resolution all carry `@RequireRecentAuth()`; requester cannot review/approve a payout and the settlement creator cannot approve it (service check plus database CHECK); `authorization.e2e` verifies the 403/step-up behaviour. No permission was added to make a test pass.

### K.6 Migration and deployment manifest
* File `src/database/migrations/1796004500000-FinancialPlatform.ts`; class `FinancialPlatform1796004500000`; timestamp 1796004500000; migration 45. **Not modified in this closure** (no schema change was needed). Lock file differs from HEAD only by the migration 45 entry; `git diff --name-status HEAD -- src/database/migrations` lists only `migrations.lock.json`, and migrations 1-44 are untouched.
* New tables (7): `financial_journals`, `tax_policy_versions`, `settlements`, `settlement_items`, `payout_provider_events`, `financial_exceptions`, `financial_reconciliation_runs`.
* Measured on a freshly migrated disposable database (`sb_travels_test_auth`): 45 migrations; **186 physical tables / 179 documented**; **75 `fn_*` functions**; **251 triggers** (non-internal, partition children excluded; 257 when partition clones are included); no SECURITY DEFINER function; 9 roles / 125 permissions / 366 mappings; **380 paths / 463 operations, 75 of them finance** (from the generated inventory and the passing contract test); 60 notification template definitions unchanged.
* Runtime dependencies: none new (the lockfile is unmodified; `package.json` differs from HEAD only by the two test scripts `test:e2e:isolated` and `test:e2e:bounded` added in the complete closure). PDFs use the existing `pdfkit` and the existing `STORAGE_PROVIDER` abstraction (private objects, no public URL; the storage backend must be writable by the app). No new service, queue or cron.
* Migration pre-flight: take a backup; confirm the database is at migration 44 (the development database `sb_travels` is still at 42 and was not touched); run migrations, then the seed (idempotent; seeds no policy, series, rate or provider). Seed changes: the 11 permissions and 31 mappings above only.
* Rollback: `down()` is refused once any financial record exists; afterwards restore from backup. The ledger guards are triggers and bind the table owner; superusers can bypass them.
* Environment: section K.4; defaults in `.env.example` (now documents that the payout limits are mandatory).

### K.7 Working tree
HEAD `1e0ffaef...`. 56 tracked files modified plus new untracked Phase 18 paths (22 entries): source (`src/modules/finance`, billing/earnings/invoices/payouts/reconciliation additions and edits, config, seeds, migration 45 and lock), generator specs (`scripts/db-gen/spec/m12-m13.ts`, `index.ts`, new `m17-finance.ts`, `m17-post.ts`), generated database documentation (`docs/database/*`, six files plus domains), finance documentation (`docs/finance/`), tests (`test/finance/` new suite, two new database specs, existing database/tracking specs adjusted for the new counts). `git diff HEAD --shortstat` (tracked only): 55 files, +2478/-162. No unrelated user files were found. The diagnostic `.q.cjs` no longer exists (removed earlier; confirmed absent now). No package, lockfile or migration 1-44 change. NestJS Observe was not installed or linked.

### K.8 Final targeted validation (this closure)
| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npm run build` | OK |
| `npm test` (unit) | 34 suites, 294 passed, 0 failed, 0 skipped (was 33 / 290: +1 suite, +4 tests) |
| `npm run test:db` (finance-phase18, financial-platform-upgrade, notification-platform-upgrade) | 3 suites, 25 passed, 0 failed, 0 skipped |
| Finance e2e, serial, `--detectOpenHandles` (`test/finance`) | 9 suites, 53 passed, 0 failed, 0 skipped; no open handles (was 8 / 39: +13 limits tests, +1 aggregate test) |
| `recovery-refunds` re-run after the added assertions | 5 / 5 |
| Negative controls this round | 2 (unique item indexes removed; one-live-payout index removed): both fail test 11 as intended |
| `npm run db:generate:check` | OK (327 files deterministic and up to date) |
| `npm run lint` | 0 errors (existing warnings only) |
| `git diff --check` | clean |
| `npm audit --omit=dev` | 0 vulnerabilities |
| Secret scan (changed and new files) | no credential found (two textual hits are an `rzp_live_` prefix comparison and a comment) |
Not re-run (not affected): the project-wide regression programme. The P0 booking-inventory deadlock, the unexplained Jest stall and the shared-database fixture interference are unchanged and remain Phase 20 items.

### K.9 Closure classification
**PASS WITH DEFERRED ITEMS (development; disabled-feature deployment only).** The one critical-class defect found (unlimited payouts when limits are unset) is fixed and tested; no known critical financial-integrity defect remains. Not production ready; no statutory accounting, tax or regulatory compliance is claimed. Remaining blockers: the 28 business decisions D-FIN-01..28; mandatory payout limits must be chosen and configured by the business; no live payout provider (idempotency key and lookup by key required); tax and accounting review; per-line tax, receipts and voiding; clawback policy (D-FIN-20/21); off-server backups; HTTPS/WSS; the earlier token-revocation finding; Phase 17 activation limits; the P0 booking-inventory deadlock; Phase 20 production-scale testing; Phase 21 hardening. Not committed, not pushed, not deployed; Phase 19 not started.

## L. Final hardening round (second pass over the 20-point brief)
Most of the brief had already been executed and evidenced in sections A-K; this round re-read the source, searched for gaps instead of repeating passed work, and closed the ones below.

### L.1 Defect found and fixed: legacy payouts could reach the provider
**Finding:** migration 45 leaves any pre-existing `payouts` row with `settlement_id = NULL` and `idempotency_key = NULL`. `PayoutsService.submit` and `processOne` did not require either, so an approved legacy payout could have been submitted and sent with no reservation behind it and a null provider idempotency key (no duplicate protection). Phase 17 had no writer for such rows, so none are expected, but a populated upgrade must fail closed. **Fix:** `submit` refuses (422 `LEGACY_PAYOUT_UNSUPPORTED`) and the processor claim skips a payout lacking a settlement or an idempotency key before any provider call; the payout can only be cancelled. **Tests:** `payout-limits.e2e-spec` "a legacy payout ... can neither be submitted nor processed" (provider calls = 0, status and attempt count unchanged); negative control (both guards removed) fails the test; sources restored byte-identical (`cmp`). **Upgrade test extended:** `financial-platform-upgrade.db-spec` now fills a verified payout destination and two legacy payouts (completed, and approved-never-sent) before migration 45, compares their legacy columns by value after it (unchanged), and asserts seeding adds none.
Still not exercised with populated legacy rows: `invoices`, `credit_notes`, `driver_earnings`, `fleet_partner_earnings` (they need a full trip/billing fixture chain that no factory provides; Phase 17 had no writer for them). The migration adds only nullable or defaulted columns and relaxes invoice number NOT NULLs for those tables, so populated rows are not rejected, but this is code reading, not a test.

### L.2 Brief item map (where each requirement is evidenced, and what is explicitly not done)
| Brief item | Status | Evidence / limit |
|---|---|---|
| 2 inventory | done | tables, functions, triggers, counts: K.6; operations: `finance-api-inventory.md` (generated, 75); state machines and lock order: B.7, K.2, payout comment block |
| 3 aggregate reservation | done | B.1, K.2 (test 11 across settlements, 8 requests, distinct destinations/keys), negative controls (index removal x2 in K.2; lock/SKIP LOCKED + index removal in B.1). Client idempotency keys do not exist: the provider key is derived server side from the payout reference, so "same key" is "same settlement" and "different keys" is "different settlements/destinations", both covered. Repeated: concurrency + reliability suites, 2 further runs, 16/16 each. |
| 4 provider accept then DB failure | done | B.2 (`recovery-refunds.e2e`, 5 tests incl. unconfirmable outcome). Provider-selection blocker recorded. |
| 5 refunds/adjustments | done | B.3, K.3. "While payout processing is unknown" has no dedicated test (exposure query is status-independent for settled/available); stated. |
| 6 ledger | done at the owner role | B.4. The test role owns the tables, so triggers were proven against it; a separate low-privilege role and a superuser bypass were not tested or claimed. No SECURITY DEFINER function exists. |
| 7 invoices/credit notes | partly | B.5. Not tested: storage failure after PDF creation, orphaned documents. Taxed invoices are blocked (`PER_LINE_TAX_NOT_SUPPORTED`); advance/receipt/voiding unsupported and not substituted. |
| 8 beneficiaries | done | B.6 (concurrent recognition, no redirection, missing policy => one deduplicated exception that survives the 422, retries). Payout-destination change is covered by the snapshot design, not a dedicated test. |
| 9 RBAC | done | D, K.5 (seeded matrix verified against the seed source and a migrated database), `authorization.e2e` over real HTTP. Not covered: another partner's id over HTTP, staff role change after token issue. |
| 10 reconciliation | done | `reconciliation` checks capped at 200 rows each, stable dedupe keys, recurrence after resolution (defect 1). |
| 11 query plans | partial | E: EXPLAIN on a near-empty disposable database shows index availability only. No volume run; no claim of performance. Deferred to Phase 20. | **Superseded: measured at volume in M.2.**
| 12 migration lifecycle | done (see L.1 for the populated-legacy limit) | C, upgrade spec (5 tests): fresh, upgrade with a booking chain, paid order, ledger lines, payouts, row-value comparison, idempotent seed, rollback refused with data and allowed when empty, schema identical after reapply, zero pending. Not covered: stored files and outbox rows in that spec (migration 45 does not touch those tables). |
| 13 Jest stall | not reproduced | One ~56 min stall in `test/finance/invoices.e2e-spec.ts`, no output, no DB locks. Since then: more than a dozen further runs of that suite and the whole finance directory, including three with `--detectOpenHandles` (no open handles), plus the repeated runs above. All finance suites use bounded barriers (`Promise.allSettled`) and `ctx.close()` in `afterAll`. Root cause **not established**; recorded as an open limitation, no timeout was widened and no assertion removed. | **Superseded: bounded in M.3.**
| 14 booking deadlock | unchanged | Phase 18 takes no row lock on bookings (except `FOR KEY SHARE` while drafting an invoice), trips, refunds, payment or inventory tables (B.7). **The P0 booking-inventory deadlock is unresolved and remains a Phase 20 blocker.** |
| 15 Phase 17 boundary | done | B.8: finance events transactional, status-only payloads, no bank data, published once; no Phase 17 rule consumes them; the orchestrator stays off. |
| 16 decisions | done | H and the matrix: D-FIN-01..28 are contiguous (28 decisions); the earlier "20" was a stale count. Every mandatory unset decision has an enforcing control and test, including the payout limits (K.1). |
| 17 housekeeping | done | `.q.cjs` is absent; `package.json` and the lockfile have no changes (`git status`); no stray test artifacts in the tree; the disposable databases are recreated by the suites; test Redis keys use the `sb-travels-e2e-fin` prefix. |

### L.3 Final validation after the last source change (the legacy-payout guard)
| Check | Result |
|---|---|
| `npx tsc --noEmit`, `npm run build` | clean / OK |
| `npm test` (unit) | 34 suites, 294 passed, 0 failed, 0 skipped |
| Finance e2e, serial, `--detectOpenHandles` | 9 suites, 54 passed, 0 failed, 0 skipped, no open handles (unique tests: 54; was 53, +1 legacy payout) |
| Database: finance-phase18, financial-platform-upgrade (5 incl. populated legacy payouts), notification-platform-upgrade | 3 suites, 25 passed |
| Repeated runs (not new coverage) | concurrency + payout-reliability, 2 runs x 16 tests, all passed |
| Negative controls this round | legacy-payout guard removed: test fails; earlier this round: unique item indexes removed, one-live-payout index removed: aggregate test fails |
| `db:generate:check`, `git diff --check`, lint | OK / clean / 0 errors (existing warnings) |
| `npm audit --omit=dev`, secret scan | 0 vulnerabilities; no credential found (run before the final guard change; no dependency or credential-bearing file changed since) |
Not re-run (no code path touched): project-wide payment, booking, trip, authentication and notification suites. Counts in K.6 are unchanged by this round (no schema change).

### L.4 Final classification
**PASS WITH DEFERRED ITEMS (development; disabled-feature deployment only).** No known critical financial-integrity defect remains after the two fixes of the closure (mandatory payout limits, legacy payout guard). Not production ready; no tax, statutory-accounting or regulatory compliance is claimed. Blockers unchanged: the 28 business decisions, no live provider (idempotency key plus lookup required), tax/accounting review, per-line tax, clawback policy, the P0 booking-inventory deadlock, the unexplained Jest stall, shared-database test fixtures, volume query-plan validation, HTTPS/WSS, Phase 17 activation limits, Phase 20 and 21 work. Not committed, pushed or deployed; Phase 19 not started.


## M. Complete technical closure (C01–C15)

The per-requirement record (gap, files, changes, tests, commands, results, status), the final statistics, the RBAC matrix, the configuration manifest and the 28-decision enforcement matrix are in **`docs/finance/phase-18-complete-closure.md`**. This section records what changed in this report as a result.

### M.1 Defects found and fixed in the closure
* Unlimited payouts with unset limits (K.1); legacy payouts could reach the provider (L.1).
* Invoice PDF whose stored object is missing had no recovery: now regenerated, the old file row retired; integrity failures still fail.
* Migration 45 gave the staff invoice list no ordering index: `ix_invoices_status_time`, `ix_invoices_time` added (see M.2).
* 54 finance operations documented no explicit success response (the fleet and commercial OpenAPI contract suites failed on 4 driver routes and on the money rule; the finance contract had accepted a `default` answer as success). Every finance operation now documents a typed 2xx (`FinanceObject`, PDF as binary) and the finance contract demands it; the money properties declare a bounded digit pattern (`money-schema.ts`) and the Phase 12 contract accepts a `*Minor` string only with that pattern. **Superseded (M.6): the wire format is integers; the decimal-string pattern and the narrowed Phase 12 test were removed.**
* A test that timed out kept running and changed the payout limits under the next test; guarded.
* The migration rollback test budget (120 s) was too thin for 45 migrations (about 60 s alone, 132 s under load): 300 s for that test only.

### M.2 Volume plans
Synthetic data at 10k / 100k / 500k earnings (up to 1M ledger lines, 500k invoices), PostgreSQL 16.9. Every interactive query stays near a millisecond; the reconciliation checks are full-table batch detections growing linearly (R01: 28 ms, 418 ms, 2.3 s). The invoice list defect: 33.11 ms and 8,637 buffers before, 0.06 ms and 23 after. Limits: synthetic and uniform, one connection, warm cache; no production-scale claim.

### M.3 Jest and fixtures
The ~56 minute stall is still unexplained and unreproduced. Bounded execution, bounded teardown, the stale-test guard and a clean `--detectOpenHandles` run over 47 suites are in place. Per-file database isolation (`test/support/e2e-isolation.ts`) removes cross-suite fixture leakage; the historical booking failure itself did not reproduce in five orderings, but the leakage (43 published cancellation policies after one suite) is measured.

### M.4 Final validation on the last source state
`tsc` clean; build OK; unit 34 suites / 294 passed; database 31 suites / 319 passed; e2e (isolated, bounded, open-handle detection) 47 suites / 514 passed in 31 minutes; ten OpenAPI contract suites 52 passed; `db:generate:check` OK (327 files); lint 0 errors; `git diff --check` clean; `npm audit --omit=dev` 0 vulnerabilities; credential scan of 117 files: one commented placeholder only. 0 failed, 0 skipped everywhere.

### M.5 Classification
**TECHNICALLY CLOSED — for a disabled-feature deployment.** Not production ready; no tax, statutory or regulatory compliance is claimed. Open: the 28 business decisions, a live payout provider, clawback policy, production-scale tests, the P0 booking-inventory deadlock (Phase 20), the unexplained historical Jest stall. Nothing is committed, pushed or deployed.

### M.6 Monetary REST API contract (final architecture decision)
Supersedes the decimal-string wire format. Every finance money property is a JSON integer of minor units (+-10^15, `format: int64`, explicit range, signed only for `adjustmentsMinor` / `netMinor`); requests accept JSON integers only (strings, fractions, negatives and out-of-range values: 400); a response value beyond the range, including an aggregate of valid parts, is a controlled 422 `AMOUNT_EXCEEDS_API_RANGE`; exception `details` show `null` plus `...OutOfRange: true` instead. Internal arithmetic stays BigInt / BIGINT. One boundary: `money.ts` (`minorToApi`, `apiToMinor`, `serializeMoney`) and `money-response.interceptor.ts` (`@FinanceMoney()` on all nine finance controllers). The Phase 12 contract test is restored to its original form; the finance contract test now requires integer / int64 / bounded money; two negative controls (string schema, boundary removed) fail as required and were restored. Evidence, examples and the file list: `phase-18-complete-closure.md`, section 6. Final state: unit 35 suites / 302 passed; affected database 5 suites / 28 passed; isolated e2e 30 suites / 264 passed with no open handles; 0 failed, 0 skipped.
