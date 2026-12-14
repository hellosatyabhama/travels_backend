# Phase 13 final review: booking and inventory management

**Verdict: PASS WITH DEFERRED NON-BLOCKING ITEMS** for development. **Not ready for commercial operation**: the business configuration listed below is unset, and booking fails closed until it is supplied. Nothing was committed, pushed or deployed; the VPS was not touched.

## Verification (final codebase, run sequentially)

| Check | Result |
|---|---|
| `npm run build` | clean |
| `npm run migration:show` | 39 applied, none pending |
| `npm run db:generate:check` | ok, 317 files deterministic; `db:lock` 39 migrations |
| Unit (`npm test`) | 24 suites, **185 passed** (Phase 12 closure: 167) |
| `npm run test:db` | 21 suites, **203 passed** (197 before; +6 Phase 13 guards; idempotency suite repaired and green) |
| E2E, all 47 suites in 8 sequential batches | **644 passed**, 0 failed, 0 skipped (89, 108, 103, 63, 60, 97, 78, 46) |
| Unique total | **1,032 passed, 0 failed** (185 + 203 + 644); no suite counted twice |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `git diff --check` | clean |
| Docker | PostgreSQL and Redis healthy |
| Secrets / uploads tracked | none found; `package.json` dependencies unchanged |

Phase 13 added 19 booking E2E, 4 Swagger-contract E2E, 6 DB, 17 unit and 2 deactivation E2E tests. Existing assertions were not weakened; changed existing tests: the Phase 12 quotation E2E sets `PAYMENT_ADVANCE_MODE=full` (quotations now fail closed without it), the Swagger contract allow-list entry for `MaintenanceRecordDto.costMinor` was removed after fixing the DTO, and `hardening.db-spec` function/trigger counts rose by 3 each.

### Not verified (stated plainly)

* **Scratch-database revert and re-apply was only partly completed.** On a fresh scratch database all 39 migrations executed, and reverting migration 39 succeeded; the **re-apply step was killed by the system for low memory** and not repeated. The scratch database was dropped. Fresh initialisation of all 39 migrations is, however, exercised by every E2E and DB test run (each builds a fresh database). Re-run revert and re-apply once memory allows.
* No real Redis/BullMQ multi-instance run of the expiry job, no load test, no payment flow (Phase 14), no live provider.

## What was built

See `booking-architecture.md`, `inventory-architecture.md`, `cancellation-rescheduling.md`, `api-inventory.md` (22 routes, no new permissions), `phase-13-decision-register.md` (B-1..B-15), `customer-booking-mobile-guide.md`, `phase-14-15-integration-contracts.md`, `deployment-notes.md`, `phase-13-deferred-test-scenarios.md`. One forward migration (`BookingGuards`, number 39, locked): booking-time D-41 guard, terminal-state guard, promotion-limit guard. No seed changes, no new dependencies, no new permissions (318 role-permission mappings unchanged).

Security highlights: the client sends only a quotation id (prices copied server-side); idempotent writes; ownership answers 404; staff cancellation, pool changes and policy publication need step-up; no HTTP route can confirm a payment or set a status (asserted); inventory cannot be oversold (pool-row lock; real parallel-connection tests); lapsed holds never block inventory or confirm; events carry ids and amounts only.

## Outstanding

| Item | Class |
|---|---|
| Advance-payment mode/value, hold duration, cancellation and rescheduling tiers, pool sizes | Awaiting business; booking fails closed |
| Reschedule re-pricing, restoring a redeemed promotion on cancel, turnaround buffer, maximum advance period, cancellation after pickup | Awaiting business (not implemented, no value invented) |
| Payment capture, confirmation caller, refunds, late-payment refund | Phase 14 (contract documented) |
| Driver/vehicle assignment, assignment-time D-41 for existing commitments, notifying drivers of cancellation | Phase 15 |
| API-level quotes for round trip, multi-day, hourly, package; API promotion exhaustion; fault-injection and race tests; load | Phase 20 (listed in deferred scenarios) |
| Revert/re-apply of migration 39 on a scratch database | Re-run before deployment |
| Real expiry-job run with Redis, real scanner/qpdf/BullMQ, key provisioning, VPS Dockerfile sync, MFA `requiredForAccount` fix, production deploy | Carried from earlier phases |
| Existing deployments issuing quotations must set `PAYMENT_ADVANCE_MODE` (e.g. `full`) | Deployment prerequisite |

## Phase 14 readiness

Ready from the booking side: the confirmation and change-application contracts, lock order, events and idempotency service exist. Blocked only on business inputs above and the payment provider choice.
