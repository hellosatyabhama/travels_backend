# Phase 14 final review

Closed on 2026-12-14. Development and financial-integrity verification is complete for what can be proven without a real provider. **This is not production readiness**: the provider is unconfigured, nothing ran against Razorpay, and business decisions are open.

## Final counts (actual, de-duplicated)

| Suite | Result |
|---|---|
| Unit (26 suites) | **211 passed** (197 + 14 Razorpay contract tests) |
| Database (22 suites, sequential, one process) | **209 passed** (203 + 6 payments) |
| E2E (50 suites, each run individually, one at a time) | **676 passed** (666 in the matrix run + 10 re-run after a test-fixture fix) |
| **Total unique** | **1,096 passed, 0 failed, 0 skipped** |

Repeated runs of the same suite are not added. Migrations: 41 applied, 41 files, lock intact (`migration-lock.spec` is in the unit run). Generator: ok, 318 files. `npm audit --omit=dev`: 0 vulnerabilities. Docker: postgres and redis healthy. `git diff --check` clean. No tracked `.env`, key or upload file. No dependency added (only three `sensitive:*` scripts from 11.12 in `package.json`). No node process remained after any suite.

## The two unexplained E2E failures

**A. `lifecycle-events` outbox routing: root cause found, fixed in the test, not by weakening it.**
Evidence: reproduced deterministically in the batch run (62 passed, 1 failed) with no Jest or node process alive. The e2e database held about 71 routed authentication-mail events still `pending` (the mail worker is off in tests). The test dispatched "the oldest pending routed event" at most 60 times, so older events consumed the loop before its own event was reached. It is an order and backlog dependency, not an orphan process, and Phase 14 added no routed events. Fix: the test now dispatches **its own event by id** (`dispatchOne(e.id)`) and asserts the dispatch happened. The assertion that a handled event reaches its consumer and an unhandled one is never completed is unchanged. Additionally the queue prefix is now configurable (`QUEUE_PREFIX`, default `sb-travels`, unchanged in production) and the tests use `sb-travels-e2e`, so a stray process on the shared Redis can no longer consume test jobs. Verified: the suite passes alone (9/9), in the full per-suite matrix, and the whole batch.

**B. `sensitive-data` document response: root cause found, assertion made precise (not weaker).**
Evidence: the failing check was `expect(JSON.stringify(body)).not.toContain('5432')`, the last four digits of the test document number. It passed alone and in batches, and a probe of 160 responses (40 fresh vehicles x 4 endpoints) produced zero hits, so the data was never leaking; the substring occurs by chance in randomly generated UUIDs and timestamps (a few percent of runs). The check now strips UUIDs and ISO timestamps before looking for the digits, **and** fails on any key naming a last-four, blind, cipher or encrypted field. The plaintext number, `sb1.` ciphertext prefix, column names and licence-number checks are unchanged. A new self-test proves the helper ignores a random identifier but still catches `****5432`, a labelled last-four key and `ref 5432`. Passes (6/6).

## Additional defect found during closure

`document-queue-expiry` failed once (`daysToExpiry` 9, expected 10). Root cause: the database session is UTC but the service measures days in the business time zone (Asia/Kolkata); between 18:30 and 24:00 UTC `CURRENT_DATE` is a day behind. The service is correct and documented; the fixtures were wrong. Fixed by computing "today" in the business time zone in the fixtures (test file only). Passes (10/10). Other suites using `CURRENT_DATE` passed in the same window; they exercise database-side rules, which use the database date by design.

## Corrections confirmed

`UPDATE ... RETURNING` uses `returnedRows` (static check in `hardening.e2e-spec` passes); the Phase 13 booking fixture respects the one-open-payment-order constraint (`booking.e2e-spec` 19/19); the suite that failed to compile after a mid-run edit passes; no `fn_t14*` function or `trg_t14*` trigger exists in the dev, DB-test or E2E databases; no source edit was made while a run was active.

## Razorpay contract verification

See `razorpay-contract-verification.md`. Documented contracts were checked on 2026-12-14. Corrections made: receipt lookup now uses the documented `receipt` filter with an exact re-check; duplicate-receipt answers on orders and refunds are resolved to the existing object (or stay UNKNOWN); and the webhook no longer applies the event payload, it re-reads the payment from the provider. Unsupported operations are documented. Live verification is still deferred.

## Financial integrity review (against code and tests)

| Property | Evidence |
|---|---|
| Server-authoritative amounts; client amounts rejected | `payments.e2e` "derives the amount on the server", "rejects client-supplied amounts" |
| Forged callback cannot confirm; authorized-only cannot confirm | "forged signature, a mismatched order or a payment the provider does not hold confirms nothing" (includes an `authorized` payment) |
| Signatures verified; raw body used | adapter contract tests; "rejects a bad signature before touching anything" |
| Provider status read independently | callback path and (new) webhook path both call `fetchPayment` |
| No duplicate allocation | "callback and webhook racing ... settle exactly once"; DB uniqueness |
| Capture survives local failure | "a settlement that fails after the provider captured the money keeps the evidence and the worker finishes it" |
| Late payment cannot recreate inventory; money held | "captured after the hold expired is never confirmed, opens a recoverable case" |
| Excess / mismatch recorded, never applied | "a captured amount different from the order is never applied"; exception cases |
| Refund cannot exceed captured | "two refund requests ... never exceed", DB spec serialisation test |
| Approval separation | "approver differs from requester" |
| Ambiguous provider operations not retried blindly | "an unknown refund outcome stays reserved"; adapter tests (409/5xx/network = UNKNOWN) |
| Reconciliation cannot rewrite history | "reconciles a day bounded and idempotently ... never rewrites history"; exceptions are never deleted (DB spec) |
| Reschedule payment failure preserves booking | "a reschedule fee is paid through its own order and applies the change only once the money is verified" |
| Credentials not in responses | order response asserted free of secret/webhook material; secrets are never returned by the adapter. **Log exclusion is by design and code review; no log-capture test exists** (listed as deferred) |

No critical defect remains open.

## Migration verification (scratch database, dev database untouched)

Applied all 41 on a fresh scratch database; schema: 76 payment-area constraints, 48 indexes, 50 `fn_` functions, 218 triggers, 179 tables. Reverted 41 (one constraint removed), 40 (11 constraints, 8 indexes, 5 functions, 12 triggers, 1 table removed), 39 (3 functions, 3 triggers removed); `migration:show` then showed 38 applied, 3 pending. Re-applied 39, 40, 41: 41 applied, 0 pending, **identical counts and an identical constraint fingerprint**, and the one-open-order index present. The scratch database was dropped; only `sb_travels`, `sb_travels_test`, `sb_travels_test_auth`, `sb_travels_test_rollback` remain. This closes the migration 39 re-apply check carried over from Phase 13. Dev database: 41 applied, 0 pending.

## Memory

Host: 16 GB, about 1.4-2.8 GB free throughout, 3.9 GB held by Windows memory compression and user applications (not touched). A hung earlier batch (npm and Jest from 23:01, idle for almost an hour) was identified as mine by its command line and stopped by process id; nothing else was stopped. After each suite no node process remained.

## Still open (none of it blocks the development closure)

- **Awaiting provider configuration:** Razorpay account, test then live keys, webhook secret and URL, automatic capture setting (`provider-setup-guide.md`).
- **Deferred production verification:** live order, capture, signature, webhook delivery, refund and idempotency behaviour; real network failures; reconciliation against real settlement data; log-exclusion capture test; real Redis/BullMQ worker verification.
- **Awaiting business confirmation:** `phase-14-decision-register.md` and `business-configuration-workbook.md` items 40-48 (refund timing, fee policy, settlement and tax treatment, excess-payment handling).
- **Production prerequisites:** HTTPS, secrets provisioning, key backup, migration 40 and 41 on the deployed database, VPS Dockerfile synchronisation (`deployment-notes.md`).

## Verdict

**PASS WITH DEFERRED ITEMS.** Every mandatory development and financial-integrity check is complete and no unexplained failure remains. Production readiness is **not** claimed.
