# Phase 18 — complete technical closure (C01–C15)

HEAD `1e0ffaef4f573e3d5eff22958bf640c938056d15` (Phase 17). Nothing is committed, pushed or deployed. No provider, notification, Observe or development-database change.
This document answers the "complete the outstanding work" request item by item. The longer narrative is in `phase-18-final-verification.md` (sections K, L, M); the measured plans are in `phase-18-query-plans.md`.

## Verdict

**TECHNICALLY CLOSED — for a disabled-feature deployment.** Every mandatory requirement C01–C15 is satisfied or, where stated, bounded with the limit shown. This is **not** production readiness, **not** statutory/tax compliance, and the system remains NOT PRODUCTION READY. What is left is business approval, external provider certification and production-scale testing (section 7), plus the Phase 20 items that were never Phase 18 scope (the booking-inventory deadlock P0).

Defects found and fixed in this round (all new, none previously reported): migration 45 gave the staff invoice list no ordering index (33 ms and 8,637 buffers at 500k invoices; now 0.06 ms and 23); 54 finance operations documented no explicit success response and 23 money properties had no declared pattern (two existing OpenAPI contract suites failed; both pass); a test that exceeded its timeout kept running and changed the payout limits under the next test (cascade of two failures); the migration rollback test's 120 s budget was too thin for 45 migrations. Earlier in the closure: unlimited payouts with unset limits (fixed), legacy payouts could reach the provider (fixed), invoice PDFs had no recovery when the stored object was missing (fixed).

**Monetary API (architecture decision of the final review):** money is a JSON integer of minor units in every finance request and response; the decimal-string decision is superseded (section 6). Internal arithmetic is unchanged (BigInt / BIGINT).

## 1. Requirement-by-requirement

### C01 — Payout limits
* **Original gap:** with `FINANCE_MIN_PAYOUT_MINOR` / `FINANCE_MAX_PAYOUT_MINOR` unset (the default) any amount could be settled and paid.
* **Inspected:** `finance.config.ts`, `finance-support.ts`, `payouts.service.ts`, `settlements.service.ts`, `env.validation.ts`, `.env.example`.
* **Change:** `FinanceConfig.payoutLimits()` is the single source (both required; digits only, `^[1-9][0-9]{0,15}$`, below the supported maximum, min <= max); `requirePayoutLimits()` throws 422 `PAYOUT_LIMITS_UNCONFIGURED` / `PAYOUT_LIMITS_INVALID` before anything is created, claimed or sent (`settlements.service.ts` generate, `payouts.service.ts` create / submit / processOne). Startup validation requires the two variables together. Reads stay available. Already accepted provider transactions are reconciled without the limits (reconciliation never creates an obligation).
* **Tests:** `src/modules/finance/payout-limits.spec.ts` (4); `test/finance/payout-limits.e2e-spec.ts` (14: nine unset / partial / invalid combinations, submit and process blocked with zero provider calls and funds still reserved, reads stay 200, inclusive bounds, disabled switches, legacy payout). This round the file also got a per-test generation guard so a timed-out body cannot alter the limits under the next test.
* **Commands / results:** `npm test` 294/294; `test:e2e:bounded` (isolated, 47 suites) includes it: passed; alone 14/14 in 45 s.
* **Status:** DONE.

### C02 — Refund after payout
* **Original gap:** "refunds after a payout are blocked" was ambiguous.
* **Inspected:** `earnings.service.ts` (`reverse`), `reconciliation.service.ts` (`refundAfterEarning`), the payments and refunds modules (the refunds module is a stub; nothing in payments references earnings, settlements or payouts).
* **Finding:** a customer refund is never blocked or coupled to a beneficiary payout. Only the **staff reversal of an already settled earning** is refused (422 `SETTLED_EARNING_RECOVERY_BLOCKED`, step-up) and it raises one deduplicated `post_settlement_refund` financial exception (key `reverse-settled:<earning>`); no journal, no negative payout, no credit note, no clawback. Reconciliation raises the same exception for a refunded booking whose earning is settled (reported), reserved (reservation untouched) or not yet reserved (placed on hold); the exception text for the reserved case was corrected this round to say it could not be held. Resolution is only `POST /admin/finance/reconciliation/exceptions/:id/resolve` (`finance:resolve_exceptions`, step-up).
* **Tests:** `test/finance/recovery-refunds.e2e-spec.ts` (5): refund rows stay `requested` with their original amount; exception created once; second attempt deduplicated; held / reserved / settled variants.
* **Status:** DONE. Clawback policy remains an open business decision (D-FIN-20/21): no automated recovery exists.

### C03 — Aggregate payout protection
* **Authoritative balance source:** none stored. Eligible balance = the beneficiary's earnings with `status = 'available'` that are in no active `settlement_items` row.
* **Locking:** generate takes `pg_advisory_xact_lock(hashtext('settlement:<beneficiary>'))` then `FOR UPDATE SKIP LOCKED` on the earnings; payout creation locks the settlement row `FOR UPDATE`.
* **Constraints:** `uq_settlement_items_driver_earning_once` / `…_partner_earning_once` (one active item per earning); `uq_payouts_one_live_per_settlement`; `uq_payout_items_driver_earning_once` / `…_partner_earning_once` (migration 1796001200000); trigger `fn_check_payout_change` (payout amount = settlement total); `fn_check_settlement_change` freezes total and item count.
* **Why overdraw is impossible:** every live payout is exactly one settlement, a settlement is a set of earnings, each earning is in at most one active settlement and at most one included payout item, so the sum of live payouts cannot exceed the earnings that were available when generated. Boundaries: generation is one transaction; payout creation is one transaction; the provider call is outside any.
* **Tests:** `test/finance/concurrency.e2e-spec.ts` test 11 (two distinct settlements of one beneficiary, eight simultaneous creates on independent pooled connections, distinct destinations and idempotency keys: exactly two live payouts, sum equals eligible, each earning reserved once, a forged duplicate item or payout is refused by the database). **Negative controls (run, then restored):** dropping the unique item indexes makes test 11 fail; dropping `uq_payouts_one_live_per_settlement` makes it fail.
* **Status:** DONE.

### C04–C06 — Populated legacy financial upgrade
* **Original gap:** no Phase 17 invoice, credit note or earning fixture chain existed.
* **Change / tests:** `test/database/financial-legacy-upgrade.db-spec.ts` (new, 5 tests, database `sb_travels_test_flegacy`) builds legacy rows with direct SQL: billing profile, invoice series, an issued and a draft invoice with items and tax components, a credit note with items, a fleet partner, a completed trip with its completion record, a commission rule/version, three driver earnings (available, settled, pending), a partner earning and legacy ledger lines. It applies migration 45 and compares a value fingerprint of every legacy row before and after (equal), then proves legacy rows cannot bypass the new controls: items cannot be added to issued documents, credit-note cumulative limit / currency / draft-invoice rules, earning immutability and transitions, settlement-item guards, late/updated/deleted ledger lines; rollback is refused once financial records exist. `financial-platform-upgrade.db-spec.ts` (5) additionally loads a legacy payout destination and two legacy payouts.
* **Command / result:** `npm run test:db`: 31 suites, 319 tests passed (these included).
* **Status:** DONE.

### C07 — PDF failure recovery
* **Gap:** missing stored object had no recovery path (found while writing the tests).
* **Change:** `invoice-pdf.service.ts` `read()` regenerates when `storage.exists` is false: a private `retire()` locks the document row, clears `pdf_file_id` only if still linked and soft-deletes the old `stored_files` row, then `ensure()` creates one new file; a checksum mismatch still fails with `DOCUMENT_INTEGRITY_FAILED` (never papered over).
* **Tests:** `test/finance/pdf-recovery.e2e-spec.ts` (6): storage succeeds then the database write fails (trigger-injected) leaves the invoice unchanged and a retry produces exactly one file; compensating delete also failing leaves a detectable orphan (`storage.list`); six concurrent `ensure` calls yield one file and one object; a missing object is regenerated and concurrent readers converge; a checksum mismatch is an integrity failure; a non-issued document gets no PDF.
* **Status:** DONE.

### C08 — Restricted database role
* **Tests:** `test/database/finance-restricted-role.db-spec.ts` (5), throw-away role `sb_test_fin_restricted` in the disposable database `sb_travels_test_role` (dropped afterwards; verified gone): role is neither superuser nor owner; legitimate balanced posting, mirror reversal and exception insert succeed; ledger update, delete, late line, TRUNCATE, DISABLE TRIGGER, DROP TRIGGER, CREATE TABLE, ALTER, DROP, CREATE OR REPLACE FUNCTION, `session_replication_role`, ALTER ROLE and CREATE EXTENSION are refused; the ledger still balances. `GRANT ... TO PUBLIC` only warns in PostgreSQL, so the test asserts that no privilege was granted.
* **Deployment requirement (not changed here):** the application must connect as a non-owner, non-superuser role; an owner or superuser can disable triggers. No privileges of the development or any VPS database were touched.
* **Status:** DONE.

### C09 — Representative-volume query plans
* **Tool:** `scripts/perf/finance-query-plans.ts` (disposable database `sb_travels_test_perf`, dropped afterwards; each tier a freshly migrated database; bulk load with `session_replication_role = replica`, so parent rows are not created and only row volume and key distribution matter; `ANALYZE`; each query run twice, the warm second run reported; `EXPLAIN (ANALYZE, BUFFERS)`). PostgreSQL 16.9. Full plans: `phase-18-query-plans.md`. Re-run: `npx ts-node --transpile-only scripts/perf/finance-query-plans.ts 10000,100000,500000`.
* **Volumes:**
* Tier 10,000: Rows: de=10,000, pe=2,500, j=10,000, l=20,000, inv=10,000, cn=800, s=500, si=500, p=500, pi=500, fx=200 (loaded in 14 s). Largest beneficiary has 2 earnings.
* Tier 100,000: Rows: de=100,000, pe=25,000, j=100,000, l=200,000, inv=100,000, cn=8,000, s=5,000, si=5,000, p=5,000, pi=5,000, fx=2,000 (loaded in 45 s). Largest beneficiary has 20 earnings.
* Tier 500,000: Rows: de=500,000, pe=125,000, j=500,000, l=1,000,000, inv=500,000, cn=40,000, s=25,000, si=25,000, p=25,000, pi=25,000, fx=10,000 (loaded in 203 s). Largest beneficiary has 100 earnings.
* **Results (ms / shared buffers, warm; after the fix below):**

| Query | Area | 10,000 earnings: ms / buffers | 100,000 earnings: ms / buffers | 500,000 earnings: ms / buffers |
|---|---|---:|---:|---:|
| Q01 | earnings: beneficiary balance (available / reserved / paid) | 0.42 / 11 | 0.16 / 64 | 1.09 / 309 |
| Q02 | settlement eligibility (generate): available, unreserved, FOR UPDATE SKIP LOCKED | 0.29 / 2 | 0.05 / 3 | 0.13 / 4 |
| Q03 | driver earnings history (page 1) and count | 0.14 / 4 | 0.10 / 23 | 0.43 / 103 |
| Q03c | driver earnings history count | 0.08 / 4 | 0.08 / 23 | 0.07 / 4 |
| Q04 | fleet partner earnings history (page 1) | 0.14 / 7 | 0.13 / 52 | 0.56 / 256 |
| Q05 | earnings statement (period, 500 lines) | 0.10 / 4 | 0.08 / 12 | 0.11 / 12 |
| Q06 | customer invoice list (page 1) | 0.07 / 3 | 0.07 / 7 | 0.21 / 28 |
| Q06c | customer invoice list count | 0.07 / 3 | 0.04 / 7 | 0.09 / 28 |
| Q07 | staff invoice list by status (page 1) | 0.11 / 22 | 0.06 / 23 | 0.06 / 23 |
| Q08 | ledger: lines of one journal (reversal / read) | 0.09 / 3 | 0.07 / 4 | 0.06 / 4 |
| Q09 | ledger: beneficiary payable (sum of lines) | 0.09 / 4 | 0.10 / 22 | 0.33 / 105 |
| Q10 | payout worker: pending selection | 0.05 / 2 | 0.03 / 6 | 0.05 / 6 |
| Q11 | payout worker: unknown outcome selection | 0.05 / 1 | 0.04 / 6 | 0.10 / 26 |
| Q12 | financial exceptions: open list (page 1) | 0.14 / 5 | 0.06 / 6 | 0.07 / 7 |
| R01 | reconciliation: unbalanced journals | 46.40 / 10219 | 429.06 / 102762 | 2949.03 / 394766 |
| R02 | reconciliation: journals without lines | 19.71 / 597 | 105.72 / 6186 | 400.19 / 6357 |
| R03 | reconciliation: credit notes above invoice total | 7.75 / 311 | 105.47 / 108488 | 337.82 / 187670 |
| R04 | reconciliation: earning without policy snapshot | 8.11 / 305 | 41.60 / 3046 | 154.80 / 96 |
| R05 | reconciliation: earning without journal | 0.10 / 3 | 0.04 / 4 | 0.04 / 4 |
| R06 | reconciliation: duplicate beneficiary (driver + partner for one trip) | 18.38 / 12479 | 70.26 / 75685 | 473.46 / 378422 |
| R07 | reconciliation: settlement total vs items | 1.71 / 18 | 12.79 / 5058 | 81.66 / 25495 |
| R08 | reconciliation: settled earning without a completed payout | 1.26 / 28 | 4.97 / 188 | 30.18 / 899 |
| R09 | reconciliation: reservation held by a failed payout | 0.31 / 13 | 2.20 / 112 | 0.91 / 222 |
| R10 | reconciliation: unknown payouts | 0.04 / 2 | 0.04 / 7 | 0.06 / 27 |
| R11 | reconciliation: provider success but payout not completed | 0.04 / 5 | 0.03 / 5 | 0.04 / 5 |

* **Structural defect found and fixed:** Q07 (staff invoice list ordered newest first) used a bitmap scan on the draft index and a top-N sort of every matching row: 0.37 / 5.25 / **33.11 ms** and 203 / 2,020 / **8,637 buffers** at 10k / 100k / 500k invoices. Migration 45 (unreleased) now creates `ix_invoices_status_time (status, created_at DESC, id)` and `ix_invoices_time (created_at DESC, id)` (dropped by `down()`, added to the generator spec `scripts/db-gen/spec/m12-m13.ts`, lock entry for migration 45 only updated, database docs regenerated: 804 indexes): **0.11 / 0.06 / 0.06 ms and 22 / 23 / 23 buffers**.
* **Reading the rest:** every interactive query (balance, eligibility, histories, invoice list, ledger, payout worker selections, exception list) stays at about a millisecond or less and reads at most a few hundred buffers at 500k earnings. The eleven reconciliation checks are full-table detections by design and grow linearly (R01 unbalanced journals: 28 ms / 418 ms / 2.3 s over 20k / 200k / 1M ledger lines; R02, R03, R06 similar); they are a batch job (`finance:reconcile`), not a request path.
* **Limits (not claimed):** synthetic and uniformly distributed (largest beneficiary has 100 earnings; a beneficiary with 100,000 earnings was not generated); one workstation, one connection, warm cache; no concurrency under load; reconciliation at 10x these volumes (about 25 s for R01) should be chunked or run off-peak, and that is a Phase 20 decision. Not a production-scale performance certification.
* **Status:** DONE for the C09 requirement; production-scale testing remains Phase 20.

### C10 — Bounded Jest execution
* **Historical stall:** one ~56-minute stall in `test/finance/invoices.e2e-spec.ts` with no output and no database locks. **Not reproduced** in dozens of later runs. No root cause is claimed.
* **New observation this round:** one run of 11 suites took 500 s in `payout-limits` (one test hit its 240 s timeout while still progressing, requests at 70–100 ms each); the same suite takes 45–67 s alone and the same ten-suite sequence later took 146 s. The slow window followed the creation and dropping of the 500k-row perf databases. Hypothesis (not proven): checkpoint / WAL I/O pressure on the local PostgreSQL. Not reproduced in two reruns.
* **Safeguards added (no `forceExit`, no weakened assertion):** `scripts/run-bounded.cjs` (hard wall-clock limit, kills the whole process tree, prints the last output lines, exit 124; `npm run test:e2e:bounded`, 60 min); `createAuthApp().close()` is bounded to 30 s and fails with `TEST_TEARDOWN_TIMEOUT`; the stale-body guard in `payout-limits` (a test that timed out can no longer change shared configuration, which is what turned one slow test into two failures); the schema rollback test has its own 300 s budget; every finance test already carries an explicit timeout and bounded barriers.
* **Verification:** `--detectOpenHandles` over the whole 47-suite run: no open handles, no teardown timeouts. The bounded runner was proven separately (a hung child is killed with exit 124; a normal exit code is passed through).
* **Status:** DONE (execution demonstrably bounded; historical root cause unknown).

### C11 — Shared-database fixture isolation
* **Mechanism measured:** `DbFactory.policyVersion()` publishes a cancellation policy for every `quote()` and nothing retires it. After `test/customers/deactivation-blockers` alone, **43 cancellation policies are published and in force** in the shared e2e database; any later suite that creates a quotation through the API fails in `customer.service.ts policies()` with `CANCELLATION_POLICY_AMBIGUOUS` (a correct production guard). `test/dispatch/support.ts` already retires its own.
* **Honest limit:** the exact historical failure (booking, 15 of 19) did **not** reproduce in five orderings I tried under the shared configuration (finance then booking; payments, pricing-quotes, booking; deactivation-blockers then booking; deactivation-blockers then pricing-quotes), because those suites tolerate the leftovers. The leakage itself is measured.
* **Isolation implemented (no production code touched):** `test/support/e2e-isolation.ts` + `test/jest-e2e-isolated.json` (`npm run test:e2e:isolated`, `npm run test:e2e:bounded`): the global setup builds the migrated and seeded template once; every test **file** gets its own database cloned from it (`CREATE DATABASE ... TEMPLATE`, serialised by an advisory lock, name `sb_travels_test_iso_<hash>`, local test hosts only, dropped by the next global setup). The default `npm run test:e2e` is unchanged.
* **Demonstrated:** customers + commercial + booking + payments + finance, 16 suites / 175 tests passed with 16 clones and 0 published policies left in the template; the full regression below, 47 suites / 514 tests, with 47 clones.
* **Status:** DONE. The booking-inventory deadlock is a separate P0 (section 7).

### C12 — Dependency audit
`npm audit --omit=dev` on the final tree: **found 0 vulnerabilities** (re-run after the monetary correction). `package.json` differs from HEAD by two added test scripts only; no dependency and no lockfile change.

### C13 — Credential scan
Final scan of all 120 changed and new files (re-run after the monetary correction) (source, config examples, migrations, tests, scripts, documentation) for private keys, cloud/provider/Slack/GitHub key shapes, JWT-shaped strings and quoted secret assignments: one hit, the commented placeholder `# RAZORPAY_KEY_ID=rzp_test_xxxxxxxxxx` in `.env.example` (not a credential). No `.env` file is part of the tree; the real `.env` is untracked and untouched.

### C14 — Final regression (after the last source change)
| Group | Command | Result |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | clean |
| Production build | `npm run build` | OK |
| Unit (includes migration-lock and env validation) | `npm test` | 34 suites, **294 passed**, 0 failed, 0 skipped |
| Database (finance, upgrade, legacy, restricted role, notification upgrade, schema, spec-consistency, payments, booking, trips, notifications, tracking) | `npm run test:db` | 31 suites, **319 passed**, 0 failed, 0 skipped (run before the last controller/DTO decorator change, which no database test touches) |
| E2E, isolated, bounded, `--detectOpenHandles`: finance, payments and refunds, booking, dispatch and trips, auth and authorization, notifications, outbox, Swagger/OpenAPI contracts | `npm run test:e2e:bounded -- --detectOpenHandles --verbose test/finance test/payments test/booking test/dispatch test/auth test/notifications test/outbox.e2e-spec.ts <4 contract files>` | 47 suites, **514 passed**, 0 failed, 0 skipped, 31 min, no open handles |
| OpenAPI contracts (ten suites: finance, fleet, commercial, booking, dispatch, notifications, payments, tracking, auth, customers) | `test:e2e` shared config | 10 suites, **52 passed** |
| Generator | `npm run db:generate:check` | 327 files deterministic and up to date |
| Database docs | `DB_DATABASE=sb_travels_test_auth npm run db:docs` | regenerated against the migrated disposable database: 179 tables, 804 indexes, 251 triggers, 75 functions, 45 migrations; diff is the two new indexes only |
| Lint | `npm run lint` | 0 errors (existing warnings only) |
| Whitespace | `git diff --check` | clean |

Repeated executions are not unique coverage: the finance suites ran in several groupings this round (alone, with booking, in the full isolated run); the unique counts are 294 unit + 319 database + 514 e2e (the 52 contract tests are inside the 514 and were also run on their own).
Not re-run after the last change: the full project-wide e2e programme beyond the groups listed (the unaffected customers, fleet, commercial and tracking functional suites; customers swagger-security and three contract suites were included).

**Final pass after the monetary API correction (this is the state to be committed):**
| Group | Command | Result |
|---|---|---|
| TypeScript, production build, `db:generate:check` (327 files), `git diff --check` | `tsc`, `npm run build`, `npm run db:generate:check`, `git diff --check` | clean |
| Lint | `npm run lint` | 0 errors (existing warnings only) |
| Unit | `npm test` | 35 suites, **302 passed** (294 + 8 new money-boundary tests), 0 failed, 0 skipped |
| Affected database tests (ledger, legacy upgrade, platform upgrade, restricted role, spec consistency) | `jest --config test/jest-db.json` on those five files | 5 suites, **28 passed** |
| E2E, isolated, bounded, `--detectOpenHandles`: full finance directory (11 suites), payments and refunds, notifications (isolation), commercial pricing (Phase 12 integer money), and the contract suites of commercial, fleet, booking, dispatch, tracking, auth and customers | `npm run test:e2e:bounded -- --detectOpenHandles <paths>` | 30 suites, **264 passed**, 0 failed, 0 skipped, 15 min, no open handles |
| `npm audit --omit=dev` | | 0 vulnerabilities |
| Credential scan | 120 changed / new files | one commented placeholder in `.env.example` only |
Last run on the exact final source (after the final wording / comment edits and the added invoice and credit-note money assertions): `tsc`, build, lint (0 errors), `git diff --check`, `db:generate:check` clean; unit 35 suites / 302 passed; isolated bounded e2e with `--detectOpenHandles`: full finance directory, payments, and the commercial, fleet, booking, dispatch, tracking, auth and customers contract suites = 21 suites, **134 passed**, 0 failed, 0 skipped, no open handles.
Not repeated: the 47-suite programme of the earlier pass; the monetary correction touches only finance serialisation and finance tests (no shared utility, interceptor, pipe or other module contract changed), and every affected regression group above was re-run. The invoices suite was additionally re-run alone after its last assertion change (4 passed).

### C15 — Documentation
This file, `phase-18-final-verification.md` (new section M and corrected statements), `phase-18-query-plans.md` (generated), `phase-18-decisions-and-deferred-tests.md`, `finance-api-inventory.md`.

## 2. Final measured statistics (freshly migrated disposable database)
| Item | Value |
|---|---|
| Migrations | 45 (`1796004500000-FinancialPlatform.ts`, class `FinancialPlatform1796004500000`) |
| Physical tables / documented tables | 186 / 179 |
| Indexes | 804 (164 unique) |
| Database functions (`fn_*`) | 75 |
| Triggers (non-internal, partitions excluded) | 251 |
| SECURITY DEFINER functions | 0 |
| API paths / operations / finance operations | 380 / 463 / 75 |
| Roles / permissions / role-permission mappings | 9 / 125 / 366 |
| New tables | `financial_journals`, `tax_policy_versions`, `settlements`, `settlement_items`, `payout_provider_events`, `financial_exceptions`, `financial_reconciliation_runs` |

## 3. Financial RBAC (exact, from the seeded disposable database)
New permissions (11): `finance:manage_policies`, `finance:reconcile`, `finance:resolve_exceptions`, `invoices:read_own`, `payout_accounts:manage_own`, `payout_accounts:verify`, `payouts:process`, `payouts:read_own`, `payouts:request_own`, `settlements:approve`, `settlements:read`.

New mappings (31):

| Role | New financial permissions | Count |
|---|---|---:|
| ADMIN | `finance:reconcile`, `invoices:read_own`, `payout_accounts:manage_own`, `payouts:read_own`, `payouts:request_own`, `settlements:read` | 6 |
| CUSTOMER | `invoices:read_own` | 1 |
| DRIVER | `payout_accounts:manage_own`, `payouts:read_own`, `payouts:request_own` | 3 |
| FINANCE | `finance:manage_policies`, `finance:reconcile`, `finance:resolve_exceptions`, `payout_accounts:verify`, `payouts:process`, `settlements:approve`, `settlements:read` | 7 |
| FLEET_PARTNER | `payout_accounts:manage_own`, `payouts:read_own`, `payouts:request_own` | 3 |
| SUPER_ADMIN | `finance:manage_policies`, `finance:reconcile`, `finance:resolve_exceptions`, `invoices:read_own`, `payout_accounts:manage_own`, `payout_accounts:verify`, `payouts:process`, `payouts:read_own`, `payouts:request_own`, `settlements:approve`, `settlements:read` | 11 |

Sensitive approvals need the permission, maker-checker separation (requester cannot review or approve a payout, settlement creator cannot approve; database CHECKs) and a recent step-up. `ADMIN` receives the `*_own` self-service permissions because its role is "everything minus an exclusion list"; they are scoped to the caller's own beneficiary identity in code and grant nothing to a non-beneficiary (business-owner call whether to exclude them).

## 4. Deployment configuration manifest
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

Runtime and storage: no new runtime dependency (PDFs use the existing `pdfkit` and the `STORAGE_PROVIDER` abstraction; private object keys under `invoices/`, never public); no new service, queue or scheduled process starts while the switches are off. Migration preflight: take a backup, run on a copy first, confirm `schema_migrations` ends at migration 44, no application instance running migrations concurrently. Seed changes: 11 permissions and 31 mappings (idempotent; repeated seed execution tested). Rollback: `down()` of migration 45 is refused once any journal, settlement, provider event, exception, tax policy, reconciliation run, issued document or processed payout exists; migrations 1–44 and their lock entries are byte-identical to HEAD (only the new migration 45 line was added to `migrations.lock.json`, and its hash was refreshed once for the two invoice indexes because the migration is unreleased).

## 5. The 28 business decisions and their enforceable safe behaviour
Identifiers D-FIN-01..28 are contiguous; none are missing. None is silently approved.

Each row is enforced in code or in the database when the decision is missing; "no logic" means the system simply has no code path for it.

| Decision | Workflow | Configuration prerequisite | Enforcing control | Blocked response | Supporting test | Activation impact |
|---|---|---|---|---|---|---|
| 01 | Revenue / receivable posting | none (not implemented) | no journal classification for revenue exists | none: no code path | `finance-phase18.db-spec` (classification set) | Revenue accounting cannot start |
| 02, 06 | Invoice supplier | supplier billing profile + tax policy | `BillingService.effectiveTaxPolicy` | 422 `TAX_POLICY_MISSING` | `invoices.e2e` "blocks drafting while no tax policy" | No invoice |
| 03, 07 | Taxed invoice | published tax policy; `FINANCE_INVOICE_LEVEL_TAX_ACCEPTED` | `InvoicesService.issue` | 422 `TAX_POLICY_MISSING`, 422 `PER_LINE_TAX_NOT_SUPPORTED` | `invoices.e2e` (end to end) + negative control | No taxed invoice |
| 04 | TDS/TCS | none | no calculation exists | none | n/a | Cannot be computed |
| 05, 08 | Credit note / invoice issuance | `FINANCE_INVOICING_ENABLED` | service flag check; issued-invoice and remaining-amount checks | 422 `FINANCE_INVOICING_DISABLED`, 409/422 limits | `invoices.e2e` credit notes | No documents |
| 09, 13 | Numbering | invoice sequence per series and financial year | `fn_next_invoice_number` | 422 `INVOICE_SEQUENCE_UNCONFIGURED` + exception | `invoices.e2e`, `finance-phase18.db-spec` | No issuance |
| 10 | Retention | none | issued documents are immutable and undeletable (triggers); no deletion job | n/a | `invoices.e2e` immutability | No purge |
| 11 | Rounding | `FINANCE_ROUNDING_MODE` | `EarningsService.recognize`, tax policy | 422 `ROUNDING_POLICY_UNCONFIGURED` | `finance-logic.spec`, lifecycle | No earning |
| 12 | Recognition | `FINANCE_EARNINGS_ENABLED` | service flag | 422 `FINANCE_EARNINGS_DISABLED` | `payout-lifecycle.e2e` | No earning |
| 14 | Compensation model | `FINANCE_COMPENSATION_MODEL` | `recognize` | 422 `COMPENSATION_MODEL_UNCONFIGURED` + exception | `payout-lifecycle.e2e` | No earning |
| 15 | Commission | `FINANCE_COMMISSION_BASIS`, a published commission version | `recognize` | 422 `COMMISSION_BASIS_UNCONFIGURED`, `COMMISSION_POLICY_MISSING` (deduplicated exception that persists) | `payout-lifecycle.e2e`, `beneficiary.e2e` | No earning |
| 16 | Hold / frequency | `FINANCE_EARNING_HOLD_HOURS` | `releaseAvailable` | 422 `EARNING_HOLD_UNCONFIGURED` | `payout-lifecycle.e2e` | Nothing becomes payable |
| 17, 28 | Payout limits | `FINANCE_MIN_PAYOUT_MINOR`, `FINANCE_MAX_PAYOUT_MINOR` (both mandatory, positive whole paise, min <= max) | `requirePayoutLimits` in settlement generation, payout create, submit and process | 422 `PAYOUT_LIMITS_UNCONFIGURED` / `PAYOUT_LIMITS_INVALID`, `BELOW_MINIMUM_PAYOUT` / `ABOVE_MAXIMUM_PAYOUT` | `payout-limits.spec.ts`, `payout-limits.e2e` | **Unset = payouts blocked** (never unlimited) |
| 18, 19 | Allowances, reimbursements, cancellation earnings | none | only completed-trip bills are earnable | 422 `TRIP_NOT_COMPLETED` | `beneficiary.e2e` | Not payable |
| 20, 21 | Refund after earning / after payout | none (no recovery rule) | `releaseAvailable` skips refunded bookings; reconciliation hold + exception; `reverse` of a settled earning refused | 422 `SETTLED_EARNING_RECOVERY_BLOCKED` | `recovery-refunds.e2e` | No clawback |
| 22, 23 | Destinations | staff verification | verified destination required; owner cannot verify | 422/403 | `payout-lifecycle.e2e`, `authorization.e2e` | No payout |
| 24 | Provider | `PAYOUT_PROVIDER` (none or mock; mock refused in production) | provider registry | 422 provider unavailable | `payout-lifecycle.e2e` | No live payout |
| 25 | Failed / unknown payouts | none | fenced record, sweep, reconcile with same key, staff resolve (not requester) | `processing_unknown` / `reconciliation_required` | `recovery-refunds.e2e`, `payout-reliability.e2e` | Manual only |
| 26 | Self-service payouts | `FINANCE_SELF_PAYOUT_REQUESTS_ENABLED` | controller flag | 422 | `payout-lifecycle.e2e` | Staff only |
| 27 | Approval authority | permissions + two people | `MAKER_CHECKER` in service; database trigger; step-up | 403 `MAKER_CHECKER`, 403 `STEP_UP_REQUIRED` | `authorization.e2e`, `finance-phase18.db-spec` | Two people always |

## 6. Monetary REST API contract (approved decision; supersedes the earlier decimal-string decision)

**Decision (architecture review):** every monetary property of the REST API is a **JSON integer of minor units (paise)**, in responses and in requests, exactly the platform contract since Phase 12. The earlier choice of bounded decimal strings, and the narrowed Phase 12 test that tolerated them, are **superseded and removed**: `test/commercial/swagger-contract.e2e-spec.ts` is back to its original form (`git diff` empty).

**Internal exactness is unchanged.** Calculations stay BigInt on PostgreSQL BIGINT columns with exact SQL aggregation (`sum(...)::text`), the approved rounding functions, immutable snapshots, the balanced-journal triggers and provider-specific amounts. Nothing is converted to a JavaScript number except at the API edge.

**Supported technical range:** +-10^15 minor units (`MAX_API_MINOR`, inside `Number.MAX_SAFE_INTEGER` = 9.007e15). This is a representational limit, distinct from the configurable payout limits (`FINANCE_MIN/MAX_PAYOUT_MINOR`), which are policy and unchanged.

**Boundary (one place, no per-controller behaviour):**
* `src/modules/finance/money.ts`: `minorToApi` (BigInt / database string / safe integer -> JSON integer; refuses anything beyond +-10^15, unsafe numbers, fractions and non-integers; never rounds or truncates), `apiToMinor` (request number -> BigInt; only a safe integer in range, sign only where the field is signed; strings, fractions, NaN, Infinity refused) and `serializeMoney` (deep response walker: converts only properties **named `*Minor`**, preserves `null`, leaves bps rates, quantities, identifiers, invoice numbers, provider references and hashes untouched).
* `src/modules/finance/money-response.interceptor.ts` (`@FinanceMoney()` on all nine finance controller classes): runs before the global envelope; an out-of-range value, including an **aggregate** whose parts were each valid, becomes a controlled **422 `AMOUNT_EXCEEDS_API_RANGE`**; the exact figure remains in the ledger and database.
* Inside an exception's `details` only, an out-of-range diagnostic figure is returned as `null` with an explicit `<name>OutOfRange: true`, so one extreme discrepancy cannot make the whole exception list unreadable.
* Requests: DTO validators `@IsInt() @Min(0) @Max(10^15)` refuse strings, fractions and out-of-range values with 400 before any service runs; `minorIn()` re-checks inside the services (controlled 400, never a 500).
* Gap found and closed while inventorying the 75 operations: the earnings **statement totals** used keys `gross`, `commission`, `net` (digit strings that a `*Minor` rule would have missed); they are now `grossMinor`, `commissionMinor`, `netMinor` (the statement is new in Phase 18; no consumer).

**OpenAPI:** every finance money property declares `type: integer`, `format: int64`, `minimum` / `maximum` (`0..1e15`, or `-1e15..1e15` for the signed `adjustmentsMinor` and `netMinor`), correct nullability and an integer example (`src/modules/finance/money-schema.ts`); 21 finance money properties. The 54 explicit typed 2xx responses are untouched (contract test still requires them).

**Examples (actual shapes, integer paise):**
```json
GET /v1/driver/earnings/summary  ->  {"currency":"INR","pendingMinor":0,"onHoldMinor":0,"availableMinor":94500,"reservedMinor":0,"paidMinor":0,"earnings":1}
GET /v1/driver/earnings/statement ->  {"totals":[{"status":"available","trips":1,"grossMinor":105000,"commissionMinor":10500,"netMinor":94500}], "lines":[{"grossMinor":105000,"commissionMinor":10500,"netMinor":94500}]}
POST /v1/admin/finance/commission-rules/{id}/versions  {"commissionBps":100,"flatFeeMinor":500,"effectiveFrom":"2030-01-01T00:00:00Z"}   (flatFeeMinor "500", 1.5 or -1 -> 400)
GET /v1/driver/earnings/summary with a beneficiary whose balance exceeds 10^15 -> 422 {"code":"AMOUNT_EXCEEDS_API_RANGE", ...}
```

**Evidence (all on the final source state):**
| What | Where | Result |
|---|---|---|
| Conversion rules: zero, one unit, normal amount, exact maximum, one beyond, negatives where permitted / prohibited, fractions, invalid strings, unsafe integers, nested / null / non-money keys untouched, an aggregate of 12 valid 9x10^14 parts refused, `details` marker | `src/modules/finance/money-api.spec.ts` | 8 passed |
| Real HTTP: every finance GET (earnings summary / list / statement, settlements, payouts, destinations, commission rules, reconciliation runs and exceptions, a reconciliation run) returns integers; raw response bytes contain `"reservedMinor":<digits>` and no `Minor":"`; one minor unit; exactly 10^15 (exact round trip); two parts of 10^15 -> 422 while the list of valid parts still returns 200; 12 x 9x10^14 (beyond 2^53) -> 422; the exact sum 10800000000000000 still in BIGINT; 10^15+1 refused by the database or the API | `test/finance/money-api.e2e-spec.ts` | 4 passed |
| Requests: `flatFeeMinor` 0, 1, 99999, 10^15, null, omitted -> 201 and stored exactly; 10^15+2, -1, 1.5, 0.1, "100", "1.5", "abc", "", true, {}, [] -> 400 and nothing written; credit-note line amounts 0, 1, 10^15, 105000 reach the service (404 for an unknown invoice), 10^15+2, -1, 1.5, strings, null, missing -> 400 | same file | included above |
| Issued invoice detail and list, customer and staff booking summaries (collected, refunded, pending refund, outstanding totals), staff invoice, credit-note detail (`totalMinor` 42000) are integers | `test/finance/invoices.e2e-spec.ts` | 4 passed |
| Settlement, payout, ledger-backed and reconciliation figures | lifecycle sweep above; `payout-lifecycle` (`availableMinor` 94500, `totalMinor` 94500, `paidMinor` 94500 as numbers); ledger debit / credit totals are enforced in the database (`finance-phase18.db-spec`, unchanged and passing) | passed |
| OpenAPI: every finance `*Minor` is integer / int64 / bounded; Phase 12 contract in its original form; fleet, booking, dispatch, notifications, payments, tracking, auth, customers contracts | `test/finance/swagger-contract.e2e-spec.ts` (5) and the other contract suites | all passed |
| **Negative control 1 (contract):** `BalancesDto.availableMinor` changed back to a string schema | contract suite | **failed** (`type string`, no format, no range, "a pattern means a string contract"); restored, `cmp` identical |
| **Negative control 2 (runtime):** `@FinanceMoney()` removed from `DriverEarningsController` | money-api e2e | **2 failed** (lifecycle sweep and boundary test); restored, `cmp` identical |

**Precision and safeguards not regressed:** unchanged and re-run: balanced / immutable journals and mirror reversals (database tests), payout-limit enforcement, aggregate reservation, settlement uniqueness, legacy payout rejection, provider idempotency, unknown outcome and accept-then-database-failure recovery, invoice numbering, credit-note limits, refund / recovery separation, PDF recovery, RBAC and notification isolation (all in the finance, payments and notifications suites below). No monetary column type, ledger or payment architecture changed.

**Residual note:** a value of exactly 10^15 is the largest the API returns. PostgreSQL JSON built inside SQL (`json_agg`) is parsed by Node before the boundary sees it; any such value above 2^53 would already be inexact when parsed, and it is refused as unsafe (not rounded), which is why the commission-rule listing is covered by the boundary test.

## 7. Remaining genuine dependencies and blockers
* **Business decisions D-FIN-01..28**, including the actual payout limit values, tax presentation, document numbering, commission, clawback and approval authority.
* **No live payout provider.** A real one must support idempotency keys and lookup by key; this is a provider-selection blocker. Real sandbox certification is outstanding.
* **Tax and accounting review**; no statutory compliance is claimed. Per-line tax allocation, advance and receipt documents, voiding invoices and multi-currency are unsupported and blocked or absent, never substituted.
* **Clawback / recovery policy** for refunds after a payout (D-FIN-20/21).
* **P0 booking-inventory deadlock** (Phase 20 blocker, unchanged and not claimed resolved).
* **Production-scale testing** (volume skew, concurrency under load, reconciliation chunking), penetration testing, HTTPS/WSS (Phase 21).
* **Unexplained historical Jest stall** (never reproduced; bounded now, cause unknown).
* **Shared-database default e2e mode** still leaks fixtures between files; use `test:e2e:bounded` / `test:e2e:isolated` for regression runs.
* **Application database role** must be a non-owner, non-superuser role in production (C08).
* **Notifications:** nothing is sent; Phase 17 has no rule for finance events.
