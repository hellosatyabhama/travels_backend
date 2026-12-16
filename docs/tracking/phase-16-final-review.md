# Phase 16 final review (after the hardening pass)

**Classification: PASS WITH DEFERRED ITEMS.** Development-complete and validated locally; **not production-ready** and not activated. Nothing is committed, pushed or deployed; the VPS was not touched; the development database `sb_travels` is still at migration 42 with 0 tracking rows.

Baseline: `master` at `da7e1a9`, all Phase 16 work uncommitted (58 status entries: 38 modified, 1 deleted, 19 untracked paths). The 42 historical migrations are unmodified (lock file: 42 unchanged entries + 1 new).

## Defects found and corrected in the hardening pass
| # | Defect | Correction |
|---|---|---|
| 1 | Socket delivery trusted in-memory state; a permission, case, ownership or account change reached the subscriber's coordinates for up to one revalidation interval | Every location is now re-authorised per subscriber from the database before it is emitted; in-flight ends are dropped (`deliverChecked`) |
| 2 | DISPATCHER could view any trip whose id it knew | Scoped to trips whose current assignment it created (`assigned_by`); never history/close/approve |
| 3 | While disabled, a session that had been active still served its cached/stored coordinates to customers and staff | Disabled mode serves no coordinate; history refused; list empty; privacy stop and close still work |
| 4 | A privacy stop blocked the whole trip, including a replacement driver, and an approval could outlive the assignment | DB trigger scoped to driver + assignment; approval only for the trip's current assignment and an unfinished trip (migration 43 refined; it exists only in disposable, recreated databases) |
| 5 | Cache or broadcast exceptions after the commit would have returned HTTP 500 for an event that was durably stored | Each step isolated; the driver is always told the durable outcome |
| 6 | Phase 15 test helper leaked a published cancellation policy per booking (see below) | Helper retires it |
| 7 | Concurrency tests only checked "some lock wait" | Now observe `pg_blocking_pids(waiter) ∋ holder`, 20 s bound, diagnostic failure message |
| 8 | OpenAPI did not state permissions, step-up or the disabled-mode answer; the Phase 15 swagger test used a regex exclusion | Per-operation `x-required-permission`, `x-step-up`, 401/403 and (driver) 409 documented and asserted; the Phase 15 test now lists exactly the ten Phase 16 operations it excludes |

## Root cause of the combined-suite failures (`CANCELLATION_POLICY_AMBIGUOUS`)
`DbFactory.quote()` publishes a *cancellation policy version* for every quote and never retires it. The Phase 15 dispatch helper `readyBooking()` (used by every dispatch and tracking suite) therefore left one published, in-force policy per booking in the e2e database that all suites of one run share. Reproduction: `npm run test:e2e -- --runInBand test/dispatch/dispatch.e2e test/dispatch/trips` then `SELECT count(*) … policy_type='cancellation' AND status='published'` on `sb_travels_test_auth` = **48**. Any later suite that publishes or uses a policy through the API (booking, payments, reschedule) then correctly hits the production guard. It predates Phase 16 (Phase 15 helper, Phase 15 factory use); Phase 16 suites reused the helper and so also contributed. The production ambiguity guard was not touched; the helper now retires the factory policy right after the booking is created (the booking keeps its frozen reference). Verified: `test/dispatch test/booking test/payments` in **one** invocation: 12 suites, 141 tests, 0 failures.

## Executed validation (this pass; unique tests; not added to the historical 1,199)
| Check | Result |
|---|---|
| `tsc --noEmit`, `npm run build`, `db:generate:check`, `db:lock` | clean; 318 files; 43 locked, 0 historical entries changed |
| Migration lifecycle on disposable DBs | fresh 43 ✔ (spec diff 0), upgrade over seeded Phase 15 rows ✔ (rows unchanged), incompatible data refused ✔, revert refused with data ✔, revert on empty = exact 42 structure ✔, re-apply = fresh ✔, seed twice stable 9/110/324 ✔; scratch DBs dropped |
| Tracking e2e, whole directory (final run) | **9 suites, 86 passed**: spike 5, ingest 14, access 11, socket 15, concurrency 8, swagger 6, **disabled 6**, **hardening 15**, **redis recovery 6** |
| Concurrency db-spec (13 tests) | 6 consecutive runs, **6/6 passed**, including one under 4 CPU-burner processes; no run was discarded |
| Database suites | `npm run test:db`: 25 suites; **272/273 passed, 1 failed** (see flake below); unit tests: 3 suites, 25 passed |
| Phase 15 dispatch alone | 7 suites, 87 passed (earlier in this pass; run again inside the combined run below) |
| Dispatch + booking + payments together | **12 suites, 141 passed** |
| Swagger (tracking + Phase 15) | 2 suites, 13 passed; OpenAPI 295 paths / 365 operations (352 + 13), harness `/probe` routes excluded |
| `npm audit --omit=dev`, `git diff --check` | 0 vulnerabilities; clean |
| Secrets / temp files | none in changed or untracked files |

| Auth/sessions + app, infrastructure, outbox, rate-limit (after all edits) | 16 suites, **217/218 passed, 1 failed**: `admin-cli` › "enforces the password policy…" exceeded its 150 s timeout (the suite took 321 s while other Node processes of another project were running on the machine). Re-run alone: **11/11 passed**. Not retried until green: both outcomes are reported. |

Not run in this pass: customers, fleet and commercial e2e suites (not touched by Phase 16).

## Disclosed failures and flakiness
1. **`bookings-inventory.db-spec.ts` › "lets exactly one of many concurrent bookings claim the same vehicle window"** failed once in one full `test:db` run with `deadlock detected` instead of the expected exclusion-constraint error. Re-run alone 6 times: 5 passed, 1 failed the same way (2 failures in 7 runs overall). It is a Phase 12/13 test of concurrent inserts into an exclusion-constrained table; no Phase 16 object is involved, but I did **not** bisect it against the Phase 15 commit, so "pre-existing" is an inference, not proof. It needs its own fix (accept `40P01` as a legitimate loser, as the production code retries it) and is recorded for Phase 20.
2. The earlier unproven timing flake in the tracking concurrency spec: replaced by the observed-blocking assertion; 6/6 clean runs. Reliability is shown, not proven; sustained contention remains Phase 20.
3. Run-order sensitivity of the tracking suites (shared database): fixed in the previous pass; all nine suites pass in one invocation.
4. The earlier customer-ownership test assumed a booking could change owner: it cannot (`bookings.customer_id` is immutable by trigger); the test now asserts that and tests role removal instead.

## Known limits (unchanged)
Single instance; ~three small reads per subscriber per accepted event (documented cost); real-device clock/background behaviour, load and WebSocket capacity untested (Phase 20); sessions ended by raw SQL without `NOTIFY` can let one more point reach a still-authorised subscriber (not reachable through the application); consent wording, legal basis and retention are not provided.

## Release blockers and test-reliability issues recorded at commit time

### P0 (Phase 20 release blocker): intermittent deadlock in the concurrent-booking inventory test
* **Failing test:** `test/database/bookings-inventory.db-spec.ts` › `concurrency (independent committed connections)` › "lets exactly one of many concurrent bookings claim the same vehicle window".
* **Symptom:** one loser fails with PostgreSQL `deadlock detected` (SQLSTATE 40P01) instead of the expected `ex_availability_blocks_no_overlap` exclusion violation. The test accepts only the exclusion error.
* **Frequency:** 2 failures across 7 reported runs (1 in the full `npm run test:db`; 1 in 6 isolated re-runs; 5 isolated runs passed).
* **Reproduction:** `npm run test:db -- test/database/bookings-inventory` repeated (PowerShell: `1..8 | ForEach-Object { npm run test:db -- test/database/bookings-inventory }`); record every run.
* **Lock-order context:** the booking/inventory path takes row locks and inserts into the exclusion-constrained `availability_blocks`; concurrent inserts of overlapping ranges can wait on each other's index entries. The documented order is in `docs/dispatch/lock-order.md`; the booking-inventory insert order has not been re-audited for this.
* **Origin NOT established:** the test and the code it covers date from Phase 12/13 and Phase 16 changes no booking or inventory object, but the failure was **not bisected against the Phase 15 baseline (`da7e1a9`)**. It must not be classed as pre-existing until that is done.
* **Required before production readiness:** reproduce on `da7e1a9` and on the Phase 16 commit, identify the lock cycle (`log_lock_waits`, `deadlock_timeout` logging), and either make the production path deterministic or confirm it retries 40P01 as a legitimate loser, then correct the test accordingly. No booking or inventory transaction logic was changed in this commit.

### Test reliability: `test/auth/admin-cli.e2e-spec.ts`
"enforces the password policy and the role allow-list; nothing is created" exceeded its 150 s timeout in a 16-suite run (suite 321 s, machine busy with other Node processes). Run alone it passed 11/11. Treated as a timing/resource issue, not a functional defect; not retried until green.

### Security limitation: raw-SQL session termination (Phase 20 verification)
A tracking session ended by direct SQL that bypasses `fn_end_tracking_sessions` issues no `NOTIFY`; at most one further location can then reach a still-otherwise-authorised subscriber until the next sweep. Direct database modification is not a supported application workflow. Phase 20 must verify this bound.

### Deferred requirements (unchanged)
Approved tracking notice and legal basis; approved retention policy; dispatcher team/shift/territory scope; formal approval of privacy-stop resumption authority; HTTPS/WSS; real-device validation; sustained tracking load tests; multi-instance Socket.IO (Redis adapter) support; VPS prerequisites (read-only tracking-table and partition pre-flight, Dockerfile diff, backup and scratch restore).
