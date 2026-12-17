# Phase 17 test results

All runs on disposable PostgreSQL databases (`sb_travels_test`, `sb_travels_test_auth`, `sb_travels_test_nupgrade` — created and dropped by the tests) and Redis under isolated prefixes (`sb-travels-e2e-notif*`; only those keys were deleted afterwards; no FLUSHALL/FLUSHDB). No real email, SMS, WhatsApp or push was possible or sent (providers are `mock`). The ordinary development database was not touched.

## 1. Phase 17 suites (all executed, all passing)

| Suite | Command | Passed | Failed | Skipped |
|---|---|---:|---:|---:|
| Unit: registry, renderer, eligibility, idempotency, retry/SMTP classification, providers, sensitive-payload filtering (`core/notification-core.spec.ts`) | `npx jest src/modules/notifications` | 33 | 0 | 0 |
| PostgreSQL schema (`notification-platform.db-spec.ts`): constraints, transition trigger, indexes, ledger, token uniqueness | `npm run test:db -- notification-platform` | 10 | 0 | 0 |
| PostgreSQL migration upgrade from the complete Phase 16 schema (`notification-platform-upgrade.db-spec.ts`): data preservation, plaintext-token revocation, seed idempotency, refused revert with data, clean revert/re-apply, atomic failure | `npm run test:db -- notification-platform-upgrade` | 8 | 0 | 0 |
| HTTP: inbox for customer/driver/fleet partner/staff, isolation, pagination, read state + concurrency, preferences, devices, admin RBAC, preview, publish step-up, versions (`api.e2e-spec.ts`) | `npm run test:e2e:notifications` | 27 | 0 | 0 |
| Orchestration and delivery on PostgreSQL: committed events, rollback, atomicity, duplicates, concurrency, fail-closed templates, real producers, opt-in, claim/concurrent workers, retry/exhaust/permanent/unknown/timeout, invalid token, eligibility re-check, disabled provider, email, admin retry (+bounds, opt-out), recovery, ops view (`orchestration-delivery.e2e-spec.ts`) | same | 23 | 0 | 0 |
| WebSocket: missing/invalid/query-string auth, isolation, after-commit only, no text, multi-tab, ignored client events, reconnect, revocation/suspension, caps/disabled (`socket.e2e-spec.ts`) | same | 8 | 0 | 0 |
| Redis/BullMQ on real Redis: publish, duplicate jobs, Redis unreachable, recovery sweep, delayed retry, bounded attempts, permanent failure, worker restart, expired lease, racing attempts, queue depth (`queue.e2e-spec.ts`) | same | 11 | 0 | 0 |
| OpenAPI contract (`swagger-contract.e2e-spec.ts`) | same | 5 | 0 | 0 |
| **Phase 17 e2e total** | `npm run test:e2e:notifications` (serial) | **79** | 0 | 0 |

The notification e2e suites share the orchestrator's global outbox, so they must run serially (`--runInBand`); `npm run test:e2e:notifications` does that. A parallel run produced cross-suite interference (not a product defect).

## 2. Negative controls (protection removed → test must fail → restored)

| Protection removed (temporary local mutation) | Test that caught it | Result |
|---|---|---|
| Recipient ownership (`user_id` scoping in inbox get/mark-read) | api: "answers 404 for another account's notification" (4 failures across the 4 account types) | FAILED as required |
| Notification idempotency (random suffix in `dedupe_key`) | orchestration: "does not duplicate…" | FAILED as required |
| Consent re-check before delivery (eligibility forced `allowed`) | orchestration: "re-checks eligibility just before sending" | FAILED as required |
| Device ownership (`user_id` scoping in device replace/remove) | api: "answers 404 for another account's device" | FAILED as required |
| Unauthorised retry (`@RequirePermissions('notifications:retry')` removed) | orchestration: "lets authorised staff retry…" (SUPPORT must get 403) | FAILED as required |
| Transactional persistence (notification INSERT moved outside the orchestration transaction) | orchestration: "persists … atomically" | FAILED as required |

Each mutation was applied by a script that restored the original bytes in a `finally` block and asserted equality; afterwards the full notification suite ran green (79/79) and a search for the mutation text found nothing. Mutated files are untracked/new, so equality was checked by the script rather than by `git diff`.

## 3. Existing-suite impact (tests updated for Phase 17 facts)

`auth-phase9` (permissions 110→114, mappings 324→335), `tracking-phase16` and `tracking-phase16-concurrency` (same totals; the intermediate "tracking permissions removed" state is 112/329), `hardening` (63 `fn_*` functions, 228 application triggers), `fleet-seeds-outbox` (the new ledger FK is CASCADE, notifications stay SET NULL), `tracking/swagger-contract` (388 total operations). These are count/schema expectations changed because Phase 17 legitimately added objects, not assertions weakened.

## 4. Regression runs

| Run | Result |
|---|---|
| Existing unit suites (`npm test`) | 31 suites, 275 tests, all passed |
| `test:db` full suite (first, before schema-spec sync) | failures only in the count/schema specs listed above and `spec-consistency`/`schema.db-spec` (generator spec not yet updated); fixed; then re-run individually: `spec-consistency, hardening, fleet-seeds-outbox, auth-phase9, notification-platform` 43/43; `schema.db-spec + tracking-phase16` 63/63; `tracking-phase16-concurrency` 13/13. The *entire* `test:db` suite was **not** re-run end to end after those fixes |
| Targeted e2e regression, parallel (auth, outbox, dispatch incl. support/safety, tracking, booking, payments, support, rate-limit, infrastructure, app: 37 suites, 445 tests) | 31 suites passed; **6 failed (28 tests)**: 1 was my own static-check violation (`RETURNING` must use `returnedRows`), fixed; 5 (payments-resilience, dispatch, tracking-access, tracking-redis-recovery, tracking-socket) failed only under parallel execution |
| The 6 failed suites re-run serially after the fix | auth/hardening 17/17; payments-resilience, dispatch, tracking-access, tracking-redis-recovery, tracking-socket: all passed (80 tests across the other five + hardening in the first serial run) |
| Booking inventory concurrency deadlock (P0) | **Did not appear** in this run. That does **not** resolve it: it is nondeterministic and remains an open production blocker; no booking test was skipped or weakened and no booking code was changed |

Not re-run after the final `returnedRows` refactor: the wider regression suites (the refactor touches only notification files; the notification suites and the static check were re-run).

## 5. Technical validation

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npm run build` | succeeded |
| `npm run lint` | 0 errors; warnings only (pre-existing plus 2 intentional `no-control-regex` in the template/SMTP validators and test-style warnings) |
| `npm run db:generate:check` | ok (319 files deterministic and up to date) |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `git diff --check` | clean |
| Dependencies | none added; `package.json` only gained the script `test:e2e:notifications`; lockfile unchanged |
| Historical migrations | unchanged (`migrations.lock.json` only gained the hash of migration 44) |
| Secret scan of new code/docs/env example | no credentials; only placeholders and test words |
| Swagger | 316 paths / 388 operations (baseline 295 / 365): +21 / +23, all 23 notification operations |
| Environment defaults | every `NOTIFICATION_*` variable defaults to off/none; the application and the existing suites start with them unset |

## 6. Not executed (do not read as passed)

All real-provider, real-device, multi-instance, load, soak, retention, disaster-recovery and penetration scenarios (see `phase-17-deferred-test-scenarios.md`); a full end-to-end re-run of every historical suite (reserved for Phase 20).

## 7. Observed oddity

One run of the notification Swagger suite did not exit for several minutes (jest kept waiting) and then completed; the identical test exited normally on every other run (also with `--forceExit`). Not reproduced; treated as an environmental hang, flagged here for honesty.
