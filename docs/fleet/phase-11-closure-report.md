# Phase 11 closure report

Verdict: **PASS WITH DEFERRED ITEMS**. Development of Phase 11 (fleet, vehicles, drivers) is complete and verified against the final codebase. It is **not production-ready**: the items in "Deferred" below are mandatory before launch or need business input.

## 1. Final verification (final codebase, run sequentially)

| Check | Result |
|---|---|
| `npm run build` | pass |
| Unit | **153** passed, 21 suites |
| Database | **186** passed, 19 suites |
| E2E | **540** passed, 42 suites, 0 failed, 0 skipped (two complete passes, see below) |
| **Unique total** | **879** passed (153 + 186 + 540), 0 failed, 0 skipped |
| Migrations | 37 applied, 37 locked, checksum protection intact; none changed since the scratch apply/revert/re-apply of #35-#37, which therefore stands |
| Generator | `db:generate:check` ok, 317 files deterministic |
| Role-permission mappings | 318 on a freshly seeded database (the development database still shows 317 until `npm run seed` is re-run: OPERATIONS gains `drivers:approve`) |
| `npm audit --omit=dev` | 0 vulnerabilities |
| Docker | PostgreSQL and Redis healthy |
| `git diff --check` | clean; no `.env`, key or upload tracked (only `.env.example`, empty values); no scratch files left |

### E2E inventory and batches

42 files (`*.e2e-spec.ts`), discovered by the existing Jest config (`test/jest-e2e.json`, unchanged). Each batch is a separate process (`--runInBand --forceExit`), one at a time; no other Node process ran concurrently.

- **Pass 1 (alphabetical, 7 batches of 6 files):** 89, 108, 53, 57, 95, 77, 61 = **540** passed.
- **Pass 2 (reverse order, 6 batches of 7 files, different batch boundaries, to expose order dependence):** 86, 83, 91, 69, 90, 121 = **540** passed.

### Defects found and corrected during closure

1. **Orphaned test process (environment, not application).** The first full E2E run (stopped by the host for low memory) left its Jest process (PID 27036) alive for over an hour. Its BullMQ worker on the shared development Redis queue occasionally took the dispatcher test's job, failed it ("no enabled outbox consumer") and delayed it, so `customer lifecycle events ... the worker hands a job to its consumer` failed intermittently (2 of 11 repeated runs). Diagnostics captured the failing job state (`delayed`, `attemptsMade 2`, failure reason of a foreign worker). I stopped that process (my own); before the fix it failed in 2 of 11 repeated runs (1 of 3, then 1 of 8), afterwards it passed **8 of 8** repeated runs. Eight clean runs reduce but do not prove the absence of other timing sensitivity. Remaining uncertainty: the test shares the development Redis, so any other process running a worker on `sb-travels:outbox-events` could cause the same failure; a dedicated Redis database or queue prefix for tests would remove that and is recommended for Phase 20.
2. Earlier in the phase (recorded in the progress report): an unwrapped `UPDATE ... RETURNING`, fixtures that activated seeded categories, and older tests built against pre-guard behaviour. All fixed without weakening assertions.

## 2. Shared-state isolation

Checked on the e2e database after all runs: 0 disabled triggers, 0 leftover `fn_test_*` functions or `trg_test_*` triggers, all 16 seeded categories still `draft`, Bike and Scooty still `compliance_pending`, 0 non-test licence rules, 0 document policies. Fixtures use private categories (`DbFactory.testCategory()`); the one test that commits a licence-class rule removes it; the fault-injection trigger and function are dropped in a `finally`; tests that disable user triggers re-enable them in `finally`. The reverse-order pass passed with no contamination.

## 3. Checkpoints (actual titles from the revised plan)

| # | Title | Status |
|---|---|---|
| 11.0 | Architecture review and plan | done |
| 11.1 | Fleet foundation and fleet partner administration (merged with original 11.4) | done |
| 11.2 | Secure document engine and malware-scanning abstraction | done (real scanner and qpdf deferred) |
| 11.3 | Vehicle category and catalogue management (revised: nine launch categories incl. Bike/Scooty, 1-16 passengers) | done |
| 11.4 | Fleet partners | merged into 11.1 |
| 11.5 | Document engine, partner documents | delivered in 11.2 |
| 11.6 | Partner addresses (membership provisioning deferred with the portal, D-01) | done |
| 11.7 | Vehicle registry | done |
| 11.8 | Vehicle status lifecycle | done |
| 11.9 | Vehicle photos | done |
| 11.10 | Vehicle documents | done |
| 11.11 | Vehicle compliance evaluation (incl. D-19 partner guard in the assignment function) | done |
| 11.12 | Driver profile (licence encryption) and sensitive-identifier encryption | done (backfill and key provisioning are deployment steps) |
| 11.13 | Driver documents and onboarding submit | done |
| 11.14 | Driver eligibility engine | done |
| 11.15 | Admin driver review | done |
| 11.16 | Document review queue, expiry watch | done |
| 11.17 | Expiry sweeper and reminders | done (disabled by default) |
| 11.18 | Standing driver-vehicle assignments | done |
| 11.19 | Driver availability | done |
| 11.20 | Availability blocks and calendars | done |
| 11.21 | Maintenance records | done |
| 11.22 | Admin search, filters, pagination | verified (existing list endpoints; whitelisted sort, page size cap, id tie-break) |
| 11.23 | Partner read APIs | withdrawn (D-01); asserted absent by a contract test |
| 11.24 | Partner write APIs | withdrawn (D-01) |
| 11.25 | Events, Swagger, documentation | done |
| 11.26 | Final verification and hardening | done (this report) |

So 24 checkpoints are implemented or verified, 2 are withdrawn (11.23/11.24), and 11.4/11.5 are delivered inside other batches. Nothing mandatory was silently dropped.

## 4. Decision status

| Decision | Status |
|---|---|
| D-19 partner operational eligibility | **Implemented and verified** in the database guard (`fn_check_assignment_eligibility`, `fn_check_standing_assignment`) and the API; pending, inactive, suspended, rejected and soft-deleted partners cannot receive new assignments; existing commitments are never touched. Covered by DB tests (per partner status) and the 11.18 e2e (including two real concurrent-transaction tests). Phase 11.18 integration verification completed. |
| Cross-partner assignment | **Implemented**: same-owner rule in the database for standing and booking assignments (`PARTNER_MISMATCH`, mixed platform/partner included); direct inserts and updates are refused by the trigger. |
| D-29 Bike/Scooty | **Restricted**: both `compliance_pending`, draft; nothing activated. Commercial approval pending business/compliance input. |
| D-30 licence compatibility | **Architecture implemented**, fails closed, 0 rules seeded; no driver can be paired until the business approves rules. |
| D-31 document policies | **Architecture implemented**, 0 policies seeded; baseline document-type flags apply. |
| D-35, D-37 | Approved and enforced (lifecycle table; rejected partners read-only). |
| D-41 | Enforced where the assignment context exists (draft never; inactive only for an existing confirmed booking; closed bookings refused). Quote and booking-creation enforcement is scheduled for **Phases 12 and 13**. |
| D-45 | Licence number: central normalization, AES-256-GCM encryption, masked responses (last four), keyed blind index for uniqueness. Format (8-40 alphanumerics) is an **engineering validation rule, not government verification**; awaiting business confirmation. |
| D-47 / D-48 | Profile complete = display name; driver evaluator requires every active required driver document type (engineering defaults). |

## 5. Sensitive data

Encrypted at rest with a dedicated key and a separate blind-index key (`sensitive-data-encryption.md`); no plaintext fallback (unit test: fails closed with no configuration); production startup fails closed without both keys (`env.validation` and its tests); API responses expose masked values only and never ciphertext or blind indexes (Swagger contract test and e2e); audit and outbox payloads carry ids and field names only, and a test inspects actual emitted log output; no key is tracked in Git.

Plaintext rows needing backfill in the **development** database (counts only): partner PAN 0, vehicle document numbers 0, partner document numbers 0, driver document numbers 0; encrypted licences 0 (none without a hash). **The production database was not inspected** and needs its own count before enabling the backfill; none was run, no rotation was run, and legacy plaintext columns were not dropped.

## 6. Documentation delivered

`phase-11-progress.md`, `phase-11-implementation-plan.md`, `phase-11-decision-register.md`, `phase-11-deferred-test-scenarios.md`, `srs-change-requests.md`, `deployment-notes.md`, `lock-order.md`, `standing-assignments.md`, `availability-and-maintenance.md`, `driver-management.md`, `domain-events.md`, `driver-app-api-guide.md` (implemented, admin-only and deferred endpoints, with payloads and onboarding navigation, fictional examples only), `api-inventory.md` (all 109 admin and driver endpoints with permissions and step-up, generated from the controllers), plus the earlier per-feature documents and `docs/database/requirements-traceability.md`. The migration inventory for Phase 11 (13 migrations, #25-#37): DocumentEngine, VehicleCategoryCapacityRange, TwoWheelerCatalogue, CategoryOperatingEligibility, VehiclePhotosAndDocumentPolicies, VehicleGalleryIndexAlignment, AssignmentGuardAlignment, AssignmentBlockersArrayFix, AssignmentGuardCategoryScope, SensitiveIdentifierColumns, DriverEligibilityEvaluator, StandingAssignmentsGuard, AssignmentAvailabilityGuard.

## 7. Deferred (development complete is not commercial or production readiness)

- **Business input:** licence-class mappings (D-30), jurisdiction document requirements (D-31), Bike/Scooty commercial approval (D-29), licence-number format confirmation (D-45), retention periods.
- **Later phases:** booking- and quotation-time category enforcement (Phases 12, 13); partner portal and invitations (D-01).
- **Production prerequisites:** provision encryption and blind-index keys with offline backups; database and storage backups; run migrations #25-#37 and `npm run seed`; sensitive-data backfill after counting production rows; real ClamAV and qpdf; real BullMQ and outbox delivery verification; MFA `requiredForAccount` correction; VPS Dockerfile synchronization; HTTPS and production configuration; production deployment.
- **Phase 20:** load and stress testing, hostile-document tests, dedicated Redis database for tests.

## 8. Phase 12 readiness

Ready to start on approval. Phase 11 provides the category catalogue (draft until activated, operating eligibility separate), the shared eligibility evaluators and `fn_assignment_pair_blockers`, vehicle and driver compliance, availability and the lock-order contract. Phase 12 needs: pricing and service-area inputs (including two-wheelers, D-33), the business decisions above, and must add the D-41 quote-time checks. No blocking implementation issue remains.
