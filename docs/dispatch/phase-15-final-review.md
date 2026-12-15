# Phase 15 final review

Date: 2026-12-14. Scope: dispatch, assignments, trips, pickup verification, completion evidence, support, safety. Local only: nothing committed, pushed or deployed; the VPS was not touched.

**Verdict: PASS WITH DEFERRED ITEMS.** Development is complete and verified. This is **not** production readiness: licence-class mappings, the pickup key, several business policies and Phase 20 testing are outstanding (below).

## Delivered
| Batch | Result |
|---|---|
| 15.1 Dispatch queue and readiness | built, 11 blocker codes, 3 warnings |
| 15.2 Matching | built, deterministic, explained |
| 15.3 Assign / reassign / withdraw, Phase 13 cancel and reschedule hooks | built, real concurrency tests |
| 15.4 Driver accept / reject, optional expiry worker | built; worker off, no default window |
| 15.5-15.7 Trip lifecycle, pickup code, completion evidence | built; no money, no bypass |
| 15.8 Support | built; attachments deferred (DX-20) |
| 15.9 Safety | built; internal queue only, no emergency-service contact |

## Numbers
| Item | Result |
|---|---|
| Migrations | 42 (one new: `1796004200000-DispatchOperations`); the 41 earlier migrations and checksums unchanged |
| Generator | `db:generate:check` ok, 318 files, 16 migrations, 168 entities |
| New API operations | 56 (dispatch 9, driver assignments 4, trips 13, support 13, safety 17); documented total 296 + 56 = 352 |
| Permissions / mappings | 108 / 318, unchanged; no seed change |
| Build, `tsc` | clean |
| Unit tests | 217 passed (26 suites; was 211, +6) |
| Database tests | 219 passed (23 suites; was 209, +10: `dispatch-phase15.db-spec.ts`; the `hardening` spec counts were updated for migration 42) |
| E2E tests | 740 passed across 54 suites in the 2026-12-14 full matrix (was 676, +64: dispatch 23, trips 18, support-safety 16, Swagger contract 7). The three closure suites below (23 tests) were **not** in that count |
| Unique total | 1,176 from the 2026-12-14 matrix (217 + 219 + 740, baseline 1,096) **+ 23 closure tests = 1,199**. The matrix was not re-run on 2026-12-15 (see the closure section for what was) |
| Failed / skipped | 0 / 0 in the final state (see the note below) |
| `npm audit --omit=dev` | 0 vulnerabilities; no dependency added |
| Docker | postgres and redis healthy |
| `git diff --check` | clean |
| Secrets, keys, uploads | none in changed or untracked files; `PICKUP_OTP_KEY` is commented out in `.env.example`; the test key lives only in `test/support/auth-env.ts` |
| Migration 42 | applied, reverted and re-applied on a scratch database; scratch dropped; dev database untouched |

**Run note (honest record).** The full E2E matrix (one suite at a time) had one failure: `test/fleet/driver-admin.e2e-spec.ts` exceeded a 60 s test timeout while the host was short of memory. It is unrelated to Phase 15 code (a Phase 11 suite). Re-run alone it passed 15/15, and the Phase 15-adjacent regression suites passed in an earlier sequential run. The 740 count uses that re-run for this suite. A flaky history-ordering test found during Phase 15 was fixed (history rows now use `clock_timestamp()`, DX-26) and passed on repeated runs. The first full-matrix attempt was interrupted when the machine paused; it was discarded and re-run in full.

## Closure validation (2026-12-15, executed, one suite at a time)
Nothing below is taken from documentation: each item was run in this session against the local Postgres 16 / Redis 7 containers.

| Requirement | Evidence (executed) | Result |
|---|---|---|
| Reschedule through the booking API with an active assignment and a pre-start trip | `test/dispatch/reschedule-integration.e2e-spec.ts` (quote, booking, payment, confirmation, assignment, acceptance, then `POST /bookings/{id}/reschedule`): assignment withdrawn with reason, trip back to `scheduled`, full history kept, one confirmed reservation, no money moved, audit and outbox written | passed |
| Rollback keeps the original assignment, trip and inventory | same suite: refusal paths (no inventory, past time, no change) and an injected failure in the **last** step (a database trigger rejecting the `booking.rescheduled` outbox row) after the booking had already moved; booking, trip, reservations, assignment and change request are identical afterwards and the fault trigger is removed | passed |
| Payment-dependent reschedule keeps the original commitment until the replacement is secured | same suite: change in `pending_payment` leaves booking, trip, assignment and reservations untouched; `applyChange` with an unpaid fee is refused (`PAYMENT_INSUFFICIENT`) and closes nothing. **Added today:** once the fee is allocated, the change applies atomically and the old commitment is replaced | passed (7/7) |
| Pickup code absent from logs | `test/dispatch/pickup-security.e2e-spec.ts` replaces the logger destination, asserts request lines **were** captured (so absence is meaningful), then checks logs, every driver/staff/customer response, database rows, audit, outbox, trip events and Redis keys, through a wrong-then-right flow | passed (9/9) |
| Migration 42 fresh install, revert, re-apply on a disposable database | scratch database `sb_travels_m42_test`: fresh install of all 42 migrations; revert to 41 (all four columns and three functions removed); phase-14-shaped rows seeded (3 trips, 2 assignments, 1 SOS); apply over data; revert with data; re-apply (nothing pending); an incompatible row (a started trip with no verified pickup) made the migration abort and left schema 41; scratch database dropped | passed |
| Critical assignment concurrency and transactional rollback | `test/dispatch/assignment-concurrency.e2e-spec.ts` (accept versus reassign, withdraw versus start, suspended driver or vehicle, cancelled booking, injected audit/outbox failure on assign and on reassign leaving the original live) plus `dispatch.e2e-spec.ts` (same-driver, same-vehicle, same-booking races) | passed (7/7 and 23/23) |

Defect found and fixed while validating: a type error in `pickup-security.e2e-spec.ts` (the response recorder was typed without `status`) made `tsc --noEmit` fail although the tests ran; corrected.

### Final checks run on 2026-12-15
| Check | Result |
|---|---|
| `npm run build` | clean |
| `tsc --noEmit` | clean (after the fix above) |
| `npm run db:generate:check` | ok: 318 files, 16 migrations, 168 entities, deterministic |
| `npm audit --omit=dev` | 0 vulnerabilities; no dependency added |
| `git diff --check` | clean |
| Secret and private-file scan of every modified and untracked file | none found (the only match is existing code that *detects* `rzp_live_`); the test-only pickup key lives only in `test/support/auth-env.ts`; `PICKUP_OTP_KEY` is commented out in `.env.example` |
| Unit: `env.validation.dispatch.spec`, `pickup-code.service.spec` | 8 passed |
| Database: `dispatch-phase15.db-spec`, `hardening.db-spec` | 10 passed, 6 passed |
| E2E: reschedule-integration 7, pickup-security 9, assignment-concurrency 7, dispatch 23, trips 18, support-safety 16, swagger-contract 7 | all passed |
| E2E regression for the Phase 13 hooks: `booking` 19, booking `swagger-contract` 4 | all passed |
| Cleanup | `tmp-m42-seed.ts` (self-described temporary fixture, served its purpose in the migration check above) deleted; a leftover empty scratch database `sb_travels_m42verify_test` from the earlier session dropped; the new scratch database dropped |

## Phase 15 tests (targeted)
Dispatch eligibility, matching, assignment, concurrent same-driver / same-vehicle / same-booking conflicts, reassignment atomicity, accept and reject, unauthorized access, invalid trip transitions, pickup expiry, replay, attempt limit and fail-closed key, unauthorized start, duplicate completion, booking-trip consistency, ticket ownership and internal-note confidentiality, safety authorization, audit and outbox behaviour, rollback on failure, and cancel / reschedule integration (cancellation and reschedule hooks tested through the real booking API; see the closure validation).

## Security assessment
* Server owns trip status and times; no client field for either (Swagger test asserts).
* Pickup code derived with a dedicated keyed HMAC, never stored, single use, expiring, attempt-limited, constant-time compared, absent from staff and driver views, logs, audit and events. No bypass endpoint.
* Database guards repeat the hard rules (transitions, eligibility, double-booking, one open SOS), so direct SQL cannot bypass them.
* Support internal notes are excluded in SQL for requesters and never enter events. Emergency contacts are owner-only, read by responders through an audited endpoint.
* Privileged actions need step-up and a reason; every state change writes audit and an outbox event in the same transaction.
* SOS responses and docs state plainly that nothing contacts emergency services.

## Known limitations
1. **Deadlock freedom is not claimed** (`lock-order.md`); 40001/40P01 map to a retriable 409.
2. ~~Reschedule hook only tested through the helper~~ **Closed 2026-12-15**: `reschedule-integration.e2e-spec.ts` reschedules through the booking API (see below). Concurrent reschedule and reassignment beyond the one assign-versus-reschedule race remain Phase 20.
3. ~~Log capture by review only~~ **Closed 2026-12-15**: `pickup-security.e2e-spec.ts` captures the real application logger (including HTTP request lines) and also inspects responses, database rows, audit, outbox, trip events and Redis.
4. No licence-class compatibility rule is seeded, so in production **no pair can be assigned** until the business supplies mappings.
5. Support attachments, live tracking, notification delivery, earnings, invoices and payouts are not built (by instruction).
6. Real BullMQ expiry-worker behaviour is unverified against live Redis timing (worker disabled).
7. Known Phase 11 deferred bug unchanged: `MfaService.status()` returns `requiredForAccount: false` (auth module not touched).

## Outstanding items
| Class | Items |
|---|---|
| Business decisions (register DX-01..DX-26) | acceptance deadline, rejection and reassignment policy, pickup OTP TTL and attempt limits, early / late tolerances, waiting and extra charges, no-show rules, post-pickup cancellation, interrupted-trip handling, support SLAs, safety escalation and responsibility, evidence retention |
| Mandatory before production | set `PICKUP_OTP_KEY`; supply licence-class mappings; jurisdiction compliance for Bike and Scooty (D-29); approve the decisions above; apply migration 42 to the deployed DB after a backup; sync the VPS Dockerfile (the repository copies of `Dockerfile` and `.dockerignore` are empty placeholders; see `deployment-notes.md`) |
| Phase 20 | the scenarios in `phase-15-deferred-test-scenarios.md` |
| Future phases | 16 tracking, 17 notifications and support attachments, 18 billing and payouts, 19 reporting |

## Phase 16 readiness
Ready from the development side. Contracts for Phases 16-19 are in `phase-16-17-18-integration-boundaries.md`. Phase 16 was not started.
