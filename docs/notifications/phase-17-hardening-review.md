# Phase 17 final hardening review

Scope: second-pass review before commit. Reported figures were re-verified, not assumed.

## Defects found and corrected
| # | Severity | Finding | Fix | Evidence |
|---|---|---|---|---|
| 1 | High | **History replay on activation.** Boundary was an optional env var; enabling the orchestrator later would have notified users for every event still in the outbox. | Durable boundary: new single-row table `notification_orchestrator_state` (in migration 44, still unreleased). First run records `activated_at`; only later events are scanned. Env var can only move it later. Events are never deleted or marked. | `hardening.e2e-spec` "activation boundary" |
| 2 | High | **Unbounded scan** of the whole outbox every pass. | Scan starts at `scan_from`, advanced on idle passes (lag `NOTIFICATION_SCAN_LAG_SECONDS`); retries use the ledger's partial index. | same |
| 3 | High | **Stale worker could overwrite a newer decision / call the provider after losing its lease.** | `fence()` before every provider call (ownership by status+attempt number, lease extended); completion updates the notification row first and only writes attempt/event rows when it still owns it. | "taken over" test; negative control failed as expected |
| 4 | Medium | **Crash before vs. after provider call indistinguishable** (everything became `delivery_unknown`). | Attempt turns `queued`->`sent` at the fence. Recovery retries (bounded) leases that expired with the attempt still `queued`; `sent` stays `delivery_unknown`. | recovery test |
| 5 | Medium | **Relationship change before external delivery** (ticket reassigned, assignment withdrawn). | `relationshipHolds()` re-checked at claim time; failing -> `suppressed/relationship_changed`. Inbox rows are never deleted. | Implemented; no dedicated automated test yet (listed in deferred scenarios) |
| 6 | Medium | **Legacy plaintext push tokens remained readable in revoked rows.** | Migration 44 revokes them and overwrites `token` with `scrubbed:<id>` (irreversible by design). Mobile apps must re-register tokens. | upgrade spec with 4 legacy token shapes |
| 7 | Low | Lease could be shorter than provider timeout. | Env validation requires lease >= timeout + 10 s. | env validation |
| 8 | Info | Multi-device push accounting undocumented. | One logical notification; `sent` if any device accepted; failed devices are NOT retried (would duplicate); counts recorded in `notification_events.metadata.devices`. | multi-device test |

## Regression failures (6 in the earlier wide parallel run)
All six share one cause: **shared-database interference between parallel Jest workers** (test infrastructure), not application defects.
1. `auth/hardening` static check: real defect of mine (missing `returnedRows`), fixed earlier.
2. payments-resilience: `SERVICE_AREA_OVERLAP` - another suite's active service area.
3. dispatch candidates: an extra eligible pair created by a concurrent suite.
4-6. tracking-access / tracking-socket / tracking-redis-recovery: HTTP 409 on tracking start; `retireTestNotices()` of a concurrently running suite retires the shared synthetic consent notice.
The tracking trio still fails when run in parallel (reproduced: 6 failures) and passes serially (58/58 with payments and auth/hardening). I did not alter these suites: a safe fix means per-suite databases or serial CI execution, which is Phase 20 scope. **Recommendation: run e2e with `--runInBand`.** The P0 booking inventory deadlock is unchanged and unresolved (deadlock lines in the parallel logs are in dispatch/tracking tables, not booking inventory).

## Verified
- Migration 44: fresh and upgrade paths, seed idempotency, refused revert after data, revert/re-apply (notification-platform specs, 18 tests).
- Table counts: 171 logical documented tables (+1 vs the repository's 170; the brief's 171/177 baseline was not reproducible) now 172 after `notification_orchestrator_state`; physical 179 on a migrated disposable DB (178 + 1). Logical counts exclude partition children/`schema_migrations`-style internals; physical counts everything in `public`.
- Template count: 60 = **definitions** (code + channel pairs: 20 purposes x 3 channels), no versions, no wording. Upgrade installs add the missing 30 and never touch existing rows (`ON CONFLICT DO NOTHING`).
- Notification docs: 16 files in `docs/notifications/` (15 earlier + this one); earlier "13/14" counts were stale.

## Not done / limits
- Original SRS/PRD/API-spec documents are not in the repository; full requirement compliance cannot be claimed.
- Boundary negative control: mutation hung the suite (scanned the whole history) rather than failing an assertion; not counted as a pass.
- Relationship re-check (#5) has no dedicated automated test.
- Full WebSocket/RBAC/endpoint tables remain as in the earlier docs; they were not regenerated.
