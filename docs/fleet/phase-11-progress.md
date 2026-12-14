# Phase 11 progress

Last updated: checkpoint 11.26 (final). Earlier: checkpoint 11.8 (operating eligibility, partner addresses, vehicle registry and lifecycle). Update this file after every batch.

## Baseline

- HEAD `8c59cac` (Phase 10, deployed to the Hostinger VPS), clean working tree at the start of 11.0.
- PostgreSQL and Redis healthy, 24 applied migrations, 538 tests passing at the end of Phase 10 (not re-run in 11.0, no code changed).
- Decisions on record: schema is the source of truth; no booking, pricing, payment, dispatch or trip logic in this phase; comprehensive integration, security, performance and system testing is Phase 20.

## Batch status

| Batch | Scope | Status |
|---|---|---|
| 11.0 | Architecture review and plan | **done, awaiting your review** |
| 11.1 | Fleet foundation **and fleet partner administration** (merged with original 11.4) | **done, awaiting your review** |
| 11.2 | Secure document engine and malware-scanning abstraction (partner documents end to end; vehicle/driver reuse the engine) | **done, awaiting your review** |
| 11.3 | Vehicle category and catalogue management (admin), revised for Bike/Scooty and 1-16 passengers | **done (revised), awaiting your review** |
| 11.4 | Fleet partners | merged into 11.1 |
| 11.5 | Document engine, partner documents | delivered in 11.2 |
| 11.6 | Partner addresses (membership provisioning deferred with the portal, D-01) | **done, awaiting review** |
| 11.7 | Vehicle registry | **done, awaiting review** |
| 11.8 | Vehicle status lifecycle (activation gate, history, commitments) | **done, awaiting review** |
| 11.9 | Vehicle photos (migration DB-1) | done |
| 11.10 | Vehicle documents | done |
| 11.11 | Vehicle compliance evaluation | done |
| 11.12 | Driver profile (licence encryption) | done |
| 11.13 | Driver documents and onboarding submit | done |
| 11.14 | Driver eligibility engine | done |
| 11.15 | Admin driver review | done |
| 11.16 | Document review queue, expiry watch | done |
| 11.17 | Expiry sweeper and reminders | done |
| 11.18 | Standing driver-vehicle assignments | done (D-19 and cross-partner integration verified) |
| 11.19 | Driver availability | done |
| 11.20 | Availability blocks and calendars | done |
| 11.21 | Maintenance records | done |
| 11.22 | Admin search, filters, pagination | verified (existing lists; see below) |
| 11.23 | Partner read APIs | **withdrawn (D-01)** |
| 11.24 | Partner write APIs | **withdrawn (D-01)** |
| 11.25 | Events, Swagger, documentation | done |
| 11.26 | Final verification and hardening | see final verification |

## Findings from 11.0 (summary)

1. The five fleet modules are generated entities plus 4-line stubs; the schema is complete and strongly constrained. No migration is required to start.
2. `driver_profiles.eligibility_status` is a stored flag that nothing computes; Phase 11 owns it (11.14).
3. Gaps that are not enforced by the database: vehicle seats vs category capacity, same-partner assignment, one file linked to several documents, PDF handling, upload endpoint, vehicle photo gallery, invitation table.
4. PAN and `document_number` are plaintext columns (masking and access control required, see D-14).
5. `OPERATIONS` cannot approve drivers, vehicles or partners under the current seed (D-02).
6. Document expiry is enforced by date comparison inside `fn_check_assignment_eligibility`, so the expiry job (11.17) is hygiene and notification, not the safety control.

## Known deferred issue (not part of Phase 11)

**Authentication: `requiredForAccount: false` on an enrolled staff account.** Observed on the deployed system: MFA enrolment and challenge enforcement work, but the MFA status response reports `requiredForAccount: false`. Code review shows `MfaService.status()` returns the hard-coded literal `false` for every account (`src/modules/auth/services/mfa.service.ts:251`, contract `auth/dto/responses.dto.ts:45`). Not reproduced in 11.0. No enforcement bypass identified. The authentication module is deliberately not modified in Phase 11. Fix later: derive the value from account type and `AUTH_STAFF_MFA_REQUIRED`, add a regression test. Owner: authentication maintenance, before the admin web client relies on the field.

## Open decisions

The register `phase-11-decision-register.md` covers D-01 to D-19. Approved: D-01, D-02, D-05 (rule), D-07, D-09, D-12, D-14 (principles). D-04 (launch catalogue, configurable) and D-19 (partner lifecycle principles) were approved after 11.1. **Open:** D-20 (PDF structural validation), D-21 (ClamAV trial on the VPS), D-22 (document metadata kept), D-23 (retention), D-24 (orphan delete mode); partner suspended/inactive is not yet enforced by the assignment database guard (see the register).

## Verification log

| Date | Batch | Checks | Result |
|---|---|---|---|
| 2026-12-12 | 11.0 | repository review only; no code or schema change; no tests run | n/a |
| 2026-12-12 | 11.1 | `tsc --noEmit` clean; unit 94 pass (90 + 4 new transition tests); `test/fleet/partners.e2e-spec.ts` 21 pass; affected existing suites pass: db `auth-phase9` (seed count updated 315 to 316), `fleet-seeds-outbox`, `spec-consistency` (27); e2e `infrastructure`, `auth/hardening` (incl. the `returnedRows` static scan), `auth/swagger`, `auth/mfa-rbac`, `auth/security`, `customers/admin` (69); `db:generate:check` ok (314 files) | pass. Full three-suite run deferred to 11.26 / Phase 20 per the verification strategy |

## 11.1 delivery notes
- Files: see the 11.1 report; new module code lives under `src/modules/fleet/` (`fleet-audit.service.ts`, `fleet-db-errors.ts`, `dto/partner.dto.ts`, `partners/*`), tests under `test/fleet/`.
- Seed: one idempotent role-permission mapping (`OPERATIONS` to `fleet:approve`), applied to the development database with `npm run seed`. **The deployed database needs `npm run seed` (or the equivalent deployment step) after deploying this code**, otherwise operations staff cannot approve partners.
- One existing test expectation was changed on purpose: `test/database/auth-phase9.db-spec.ts` asserted the seed baseline of 315 role-permission mappings; it now asserts 316 with the reason in the test name. No test was removed or weakened otherwise.
- No migration, no new environment variable, no new dependency in 11.1.

## 11.2 delivery notes
- **Database:** one forward migration `DocumentEngine1796002400000` (8 scan-evidence columns on `stored_files`, 6 checks, `ix_stored_files_scan_due`, unique `file_id` on the three document tables, functions `fn_stored_files_guard` and `fn_document_file_guard` with pinned `search_path`, 4 triggers). Spec updated (`m02-m04.ts`, `m05-fleet.ts`) so the generator and the spec-vs-database test stay consistent; lock updated for the new file only (existing hashes unchanged). Fresh initialisation (25 migrations), revert and re-apply verified on a scratch database (dropped afterwards). `npm run db:docs` regenerated `docs/database/*`.
- **Existing tests touched on purpose (not weakened):** `test/database/hardening.db-spec.ts` counts functions (25 to 27) and application triggers (187 to 191) that the migration adds. The shared database test factory `approveRequiredDocuments` (src/database/factories/db-factory.ts) now creates the files of approved documents with the right category and a clean, hash-bound scan, because the database now refuses anything else; its two dependent tests pass unchanged. `test/support/auth-env.ts` sets the test scanner and a 1 s scan timeout for e2e runs.
- **New environment variables** (all optional, secure defaults, documented in `.env.example`): `DOCUMENT_SCANNER_PROVIDER` (default `none`), `DOCUMENT_MAX_FILE_BYTES`, `DOCUMENT_IMAGE_*`, `CLAMAV_HOST/PORT`, `DOCUMENT_SCAN_*`, `DOCUMENT_ORPHAN_*` (off, report mode), `DOCUMENT_RETENTION_DAYS` (unset). **No new dependency**, no new permission, no seed change.
- **Auth module:** untouched.
- **Verification (essential only):** `tsc --noEmit` clean; unit 114 pass (94 + 20 new: ClamAV protocol 6, file validator 6, scanner selection 4, env validation 3, plus transition spec unchanged); `test/fleet` e2e 48 pass (21 partners + 27 documents); `test:db` 124 pass (including spec-vs-database and hardening guards); `test/customers`, `test/auth/hardening` (incl. the `returnedRows` static scan), `test/auth/swagger`, `test/infrastructure` pass; `db:generate:check` ok (314 files); `npm audit --omit=dev`: 0 vulnerabilities; `git diff --check` clean. The full e2e suite was not run (strategy: only affected suites).
- **Not verified:** ClamAV against a real daemon (only a protocol-faithful fake), real-host memory/latency, the outbox router delivering `scan_requested` through BullMQ end to end (tests call the consumer directly and assert the consumer is registered), orphan sweep against the real filesystem (fake storage), PDF structure beyond the heuristics.

## 11.3 delivery notes
- **Implemented:** `GET/POST /admin/vehicle-categories`, `GET/PATCH /admin/vehicle-categories/{id}`, `POST .../activate`, `POST .../deactivate` (see `vehicle-category-management.md`). Code under `src/modules/fleet/categories/` and `src/modules/fleet/dto/category.dto.ts`, wired in `FleetModule` (the generated `vehicle-categories` module stays an empty stub, so the generator is not bypassed). Reusable capacity contract for 11.8 in `category-rules.ts`.
- **Database:** one forward migration `VehicleCategoryCapacityRange1796002500000` (nullable `min_passenger_capacity` + check). Spec/entity/docs/lock updated, 26 migrations. Fresh init, revert and re-apply verified on a scratch database (dropped). **Revision (two-wheelers):** second forward migration `TwoWheelerCatalogue1796002600000` (range 1-16, classes `motorcycle`/`scooter`), idempotent seed adds nine launch categories as draft (16 seeded in total, `SEATER_*` untouched), luggage gate removed. Now 27 migrations. **No permission change, no environment variable, no dependency; the deployed database needs `npm run migration:run` and then `npm run seed`.**
- **Seeded placeholders preserved** (a DB test and an e2e test assert the seven `SEATER_*` rows unchanged and the nine launch rows draft). D-25/D-26/D-28 resolved; D-29 to D-33 (two-wheeler regulatory/compliance) open.
- **Verification (essential):** `tsc --noEmit` clean; unit 4 new (`category-rules.spec.ts`); e2e `test/fleet/vehicle-categories.e2e-spec.ts` 19 pass; regression `test/fleet` (partners 21, documents 27, categories 19) + `test/auth/hardening` + `test/auth/swagger` = 88 pass; `test:db` 124 pass (spec-vs-database and hardening counts unchanged); `db:generate:check` ok (314 files); `db:lock` 26 migrations; `git diff --check` clean. Full e2e/unit suites were not re-run (only affected suites, per instruction).
- **Not verified:** vehicle registration against the contract (batch 11.8 does not exist yet); bookings re-validation on capacity change (deliberately not done); public catalogue.
- **Blocking gate for 11.26 (D-19 follow-up):** partner status in `fn_check_assignment_eligibility`.

### 11.3 revision verification (essential)
`tsc --noEmit` clean; unit 8 pass in `src/modules/fleet` (category rules incl. 1-passenger cases); e2e `vehicle-categories` 22 pass (incl. two-wheeler, class/capacity CHECKs, one-passenger quote guard); regression `test/fleet` + `test/auth/hardening` + `test/auth/swagger` 91 pass; `test:db` 124 pass (seed test now expects 16 categories); `db:generate:check` ok (314 files); `db:lock` 27 migrations (24 earlier hashes unchanged); fresh init of 27 migrations, revert of the last three and re-apply verified on a scratch database (dropped). Not run: full unit/e2e suites (affected suites only, Phase 20 covers the rest).

## Checkpoint 11.8 notes
- **Operating eligibility (D-29):** migration `CategoryOperatingEligibility1796002700000`; `operating_eligibility` is separate from `status`; endpoint `POST /admin/vehicle-categories/{id}/operating-eligibility` (step-up, reason, audited, evented). Two-wheeler classes start `compliance_pending`.
- **Partner addresses (11.6):** `/admin/partners/{id}/addresses` (list, create, update, soft delete); `fleet:read` / `fleet:manage`; one primary per type under a partner row lock with the unique index as backstop; rejected partners are read-only; coordinates are unverified (longitude first, SRID 4326); no address text in audit or events.
- **Vehicle registry (11.7):** `/admin/vehicles` list/detail/register/update; active category required; seats within the category's passenger range (1-16, driver or rider excluded) using `lockCategoryForVehicle` (`FOR SHARE`) and `seatingFitsCategory`; registration normalised and unique among live vehicles; partner not rejected/suspended; ownership immutable; created `pending_approval`.
- **Vehicle lifecycle (11.8):** `POST /{id}/status` (inactive, maintenance, suspended, retired; reason mandatory; step-up) and `POST /{id}/activate` (`vehicles:approve`, step-up, document gate and seating re-check); status history append-only; retirement blocked by future commitments, other moves report them; `GET /{id}/status-history`.
- **Seed:** `OPERATIONS` gains `vehicles:approve` (317 mappings).
- **Verification:** `tsc` clean; unit 125 pass (120 before; the new `vehicle-rules.spec.ts` adds 4, the fifth is not attributed); new e2e `partner-addresses` 7, `vehicles` 18, `vehicle-categories` 25; `test/fleet` + `auth/hardening` + `auth/swagger` regression and `test:db` 124 passed; `db:generate:check` ok; migration lock 28; scratch database: fresh 28 migrations, revert and re-apply of the last one clean.
- **Corrected a latent assertion** in `test/fleet/documents.e2e-spec.ts`: it expected `23505` for a partner file inserted into `vehicle_documents`, but that branch only runs when `vehicles` has rows (it never ran before); the guard checks the file category first and raises `23514`.
- **Still open:** D-19 follow-up (partner status in `fn_check_assignment_eligibility`, batch 11.18, blocking for Phase 11 completion), D-29 to D-31 compliance content, D-35 confirmation.

## Checkpoint 11.10 (vehicle photos, vehicle documents, compliance policies)
- **11.9:** `vehicle_photos` gallery (`vehicle-photo-management.md`); shared `ImageProcessingModule`; env `VEHICLE_PHOTO_*`.
- **11.10:** vehicle document routes on the shared engine; `VehicleComplianceService`; `vehicle_document_policies` (D-31) with admin API; activation gate now consumes the evaluation; rejected-partner/retired-vehicle read-only rules; `GET /admin/vehicles/{id}/compliance`.
- **Migrations:** `VehiclePhotosAndDocumentPolicies1796002800000` plus forward correction `VehicleGalleryIndexAlignment1796002900000` (30 total). The first was already locked, so the architecture-guard findings (two redundant FK indexes; file uniqueness modelled as unique index) were fixed forward, not by editing it.
- **Existing test updated deliberately:** `vehicles.e2e-spec.ts` detail-key list gains `commercialEligibility`. `hardening.db-spec.ts` counts: 29 functions, 195 triggers.
- **Fifth unit test:** per-file `it(` counts of the new Phase 11 specs total 31; unit suite is now 127 tests / 19 suites. I could not attribute the earlier 5-test gap to a single file (the stated 120 baseline predates `it.each` expansions in the new specs); recorded as reconciled by suite count, not by name.
- **documents.e2e-spec:** added two independent tests: same-file reuse and wrong file category.
- **Verification:** tsc clean; unit 127; e2e photos 11, compliance/documents/policies 15, `test/fleet` 126 (7 suites), profile-picture + auth hardening + swagger 52; `test:db` 124; generator ok (316 files); fresh scratch-DB migrate, revert of both new migrations and re-apply ok; `npm audit --omit=dev` 0; `git diff --check` clean.
- **Still open:** D-19 guard; D-29/D-30/D-31 content; D-35 confirmation; real ClamAV/qpdf/BullMQ; number encryption (11.12); MFA `requiredForAccount`; VPS Dockerfile sync.

## Checkpoint 11.11 (assignment guard alignment, D-19)
- **Migrations (33 total):** `AssignmentGuardAlignment1796003000000` (four shared SQL evaluation functions; `fn_check_assignment_eligibility` replaced), forward corrections `AssignmentBlockersArrayFix1796003100000` (array literal defect found by the first tests) and `AssignmentGuardCategoryScope1796003200000` (catalogue `status` is not an assignment condition). None of the 30 earlier migrations was touched.
- **Application:** `VehicleComplianceService` reads requirements, blocking list and commercial verdict from those functions; activation lock order is now category, partner, vehicle.
- **Docs:** `assignment-eligibility.md` (conditions, precedence, lock order, existing commitments).
- **Tests:** `assignment-guard.db-spec.ts` 20, `assignment-eligibility.e2e-spec.ts` 12; `hardening.db-spec.ts` function count 33.
- **Still open:** 11.18 integration verification of D-19; D-29/D-30/D-31 content; no cross-partner rule exists in the database; real ClamAV/qpdf/BullMQ; number encryption (11.12); MFA `requiredForAccount`; VPS Dockerfile sync.

## Checkpoint 11.12 (sensitive identifier encryption)
- **Delivered:** `src/infrastructure/sensitive/` (keyring, field registry, `SensitiveDataService`, `SensitiveMaintenanceService`, global module); migration `SensitiveIdentifierColumns1796003300000` (34 total); `sensitive:keygen|backfill|rotate` commands; env `SENSITIVE_*`; Pino redaction; partner PAN now masked from `pan_last4`.
- **Nothing sensitive is collected yet:** no endpoint accepts PAN, document or licence numbers; no plaintext exists in development (0 rows). No backfill was executed.
- **Tests added:** unit 14 (`sensitive-data.service.spec.ts`), DB 8 (`sensitive-data.db-spec.ts`), e2e 5 (`sensitive-data.e2e-spec.ts`). Updated: `partners.e2e-spec.ts` (PAN seeded encrypted), env validation specs (production fixtures), `vehicles.e2e-spec.ts` (race assertion no longer relies on transaction-start timestamps).
- **Catalogue-status rules (D-41) recorded;** enforcement gap scheduled for 11.18.
- **Still open:** D-45 licence format; D-46 cross-partner rule (11.18); 11.18 D-19 integration; D-29/D-30/D-31 content; real ClamAV/qpdf/BullMQ; MFA `requiredForAccount`; VPS Dockerfile sync; production key provisioning; legacy column drop; blind-key rotation job.


## Checkpoint 11.13 - 11.26

Migrations added after 11.12: `1796003400000 DriverEligibilityEvaluator` (#35), `1796003600000 StandingAssignmentsGuard` (#36), `1796003700000 AssignmentAvailabilityGuard` (#37). New table `licence_vehicle_class_rules` (nothing seeded). Functions 40, triggers 198, 317 generated files, 37 locked migrations.

- 11.13-11.15: driver documents, onboarding submit, eligibility evaluator, admin review (`driver-management.md`).
- 11.16-11.17: unified review queue and the expiry sweeper (disabled by default).
- 11.18: standing assignments, same-owner rule, D-30 architecture, D-41 booking-context rule, D-19 end to end (`standing-assignments.md`, `lock-order.md`).
- 11.19-11.21: driver availability, blocks, calendars, maintenance (`availability-and-maintenance.md`).
- 11.22 (verified, no code): vehicle, driver, partner and document lists all validate sort fields, cap page size at 100, use parameterised queries and a deterministic tie-break on id; filters are documented on each list DTO.
- 11.23 / 11.24: withdrawn under D-01. No `/partner/...` route exists; a Swagger contract test asserts it.
- 11.25: `domain-events.md`, `driver-app-api-guide.md`, response DTOs added for vehicle compliance and the driver document list, Swagger contract test (`test/fleet/swagger-contract.e2e-spec.ts`).

Decisions recorded: D-47, D-48, D-49 to D-52 (see the register).


## Final verification (11.26)

| Check | Result |
|---|---|
| `npm run build`, `tsc --noEmit` | clean |
| Unit | 153 passed (21 suites) |
| DB | 186 passed (19 suites), run sequentially after the last code change |
| E2E | **superseded by the closure run:** all 42 suites, 540 tests, passed twice against the final codebase (7 sequential batches in alphabetical order, then 6 batches in reverse order); see `phase-11-closure-report.md` |
| Migrations | 37 applied, locked; fresh apply, revert of #37/#36/#35 and re-apply verified on an empty scratch database (dropped afterwards) |
| Generator | `db:generate:check` OK, 317 files |
| `npm audit --omit=dev` | 0 vulnerabilities |
| Docker | Postgres and Redis healthy |
| `git diff --check` | clean |

Fixes made during verification: `returnedRows` wrapper in `DriverEligibilityService`; `DbFactory.testCategory()` so fixtures stop activating the seeded `SEATER_*` categories in the shared e2e database; seed-count assertion 317 to 318; three older tests now build a real approved, same-partner pair.
