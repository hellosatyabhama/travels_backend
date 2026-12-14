# Phase 11: implementation plan (Fleet, Vehicles and Drivers)

Companion to `phase-11-architecture-review.md` (decision ids D-xx and database ids DB-x refer to that document). Status of each batch is tracked in `phase-11-progress.md`.

## Ground rules for every batch

- Reuse tables, enums, permissions, guards, `PartnerAccessService`, `SecretBoxService`, storage, outbox registry and the Phase 10 patterns. No duplicate table, permission or service.
- Applied migrations and the SHA-256 lock are never edited. A schema change is a forward migration with spec, entity, docs, deterministic generation, a regression test and an isolated rollback/reapply check.
- Authentication module untouched, except the one additive crypto exception recorded in the review (section 6).
- Every write endpoint runs in one transaction that also writes the audit row and the versioned outbox event; lock order `users, fleet_partners, driver_profiles or vehicles, children`.
- Every partner-scoped query filters by partner id taken from the route and verified by `PartnerAccessService`.
- No booking, pricing, payment, dispatch, trip or tracking behaviour. Fleet code never creates `hold`, `booked` or `buffer` blocks.
- Verification per batch (comprehensive testing is Phase 20): `npx tsc --noEmit`; targeted unit tests; the specific database constraint or concurrency tests the batch introduces; affected module e2e tests; `npm run db:generate:check` and `migration:show` if the schema or spec changed; regression run of the Phase 9 and 10 suites that touch shared code. A full three-suite run happens in 11.26 only (and before any commit).
- After each batch: update `phase-11-progress.md`. Stop for review at the points marked **REVIEW**.

## Changes after approval of 11.0

- **11.1 as delivered** = the shared foundation needed by every later batch (`FleetAuditService`, DB-error mapping, status-transition table pattern, module wiring) **plus fleet partner administration** (the scope of the original 11.4). Original 11.4 is therefore merged into 11.1. Partner addresses and partner documents are not in 11.1; addresses move to the slot of 11.6, documents stay with 11.5.
- **D-01 (admin-managed):** batches **11.23 and 11.24 are withdrawn**. **11.6 (partner membership provisioning)** is deferred together with the portal, because no partner accounts are provisioned in this release; the partner-scoped authorization infrastructure from Phase 9 remains in place and untouched.
- **D-12:** 11.2 now includes a reusable malware-scanning abstraction (ClamAV adapter written but not deployed, quarantine until a scan succeeds, a failed or timed-out scan never marks a file clean, scanning separate from administrative verification), PDF/JPEG/PNG validation, configurable retention, and a written proposal for any PDF parsing dependency before it is installed.
- **D-02:** `drivers:approve` and `vehicles:approve` are added to `OPERATIONS` in 11.15 and 11.8 respectively (idempotent seed, existing permissions only).
- **Sensitive data:** the PAN/document-number/licence encryption migration strategy is in the decision register; its first implementation is sequenced with 11.12.
- **11.2 as delivered:** the document engine and malware-scanning abstraction with partner documents end to end (upload, quarantine, scan, review, supersede, audited download, rescan, orphan report). The owner-kind parameter lets 11.5 (partner KYC set), 11.10 (vehicle documents) and 11.13 (driver documents) add only their own endpoints and rules. `document_number` and its encryption stay with 11.12.
- Status after 11.2: see `phase-11-progress.md`.

## Batches (original numbering)

### Foundation

**11.1 Fleet foundation.** Shared fleet building blocks: `FleetAuditService` (audit_logs + versioned outbox events, sanitised, ids only, modelled on `CustomerAuditService`), event name and payload contract (`fleet.*`, `vehicle.*`, `driver.*`, `document.*`, version 1, envelope written last), error codes (`DRIVER_NOT_APPROVED`, `DOCUMENT_EXPIRED`, `PARTNER_NOT_FOUND` ...), pagination/sort helpers, status-transition helper (table-driven, rejects illegal moves), SQLSTATE mapping (`23P01` to 409, `23505` to 409, `23514` to 422), request-scope partner helper wrapping `PartnerAccessService`. Module wiring for fleet, vehicles, drivers, documents, availability. Verification: compile, unit tests for the transition helper and SQLSTATE mapping, event-contract test.

**11.2 Secure file intake for documents and photos.** Depends on D-12. Generic upload service in `uploads` (authenticated, per-owner), reusing storage and `stored_files`: category/owner match, size limit, MIME + extension + signature validation, randomised keys, `scan_status = 'skipped'` reported truthfully, one-link-per-file check. Move or share `ProfileImageProcessor` so vehicle photos use the same sharp pipeline (extract to a shared infrastructure provider, customers module keeps working unchanged). PDF validation per D-12 (structure only, rejection of embedded scripts/launch actions; a parser dependency only with your approval). Extend the orphan cleanup categories to `drivers`, `vehicles`, `documents` with the existing grace period. Verification: unit tests for validators, e2e for upload/ownership/oversize/forged type, orphan test.

### Catalogue and partners

**11.3 Vehicle categories (admin) - delivered, see `vehicle-category-management.md`; category image and public catalogue deferred (D-27).** `GET/POST/PATCH /admin/vehicle-categories`, features, `draft -> active -> inactive` with a completeness gate (class, luggage, capacity), category image through 11.2. `vehicle_categories:manage`. Seed rows stay draft. Verification: e2e CRUD and gate, capacity CHECK, duplicate code.

**11.4 Fleet partners (admin).** `GET/POST/PATCH /admin/partners`, addresses (one primary per type), approval and operational status transitions with mandatory reason and step-up (`fleet:approve`), PAN/GSTIN masking, GSTIN uniqueness 409. Status changes recorded in audit (no history table). Suspension marks the partner unavailable for new assignments (D-15). Verification: transition matrix test, constraint tests (`active_requires_approval`), masking test.

**11.5 Document engine and partner documents.** The generic `DocumentService` for the three document tables: requirements per owner type from `document_types`, submit (owner and file validation), supersede-on-approve in one transaction (`one_approved_per_type`), approve/reject with reason, `document_verifications` rows, expiry computation, review queue query. Partner documents are the first consumer (`documents:review`). Verification: concurrency test (two approvals), supersede test, review-complete CHECK, verification trail append-only.

**11.6 Partner membership provisioning (admin).** `POST/DELETE /admin/partners/{id}/members` through `PartnerAccessService.addMemberWithRole/revokeRole/endMembership` only, with step-up and audit. No public registration. Verification: trigger cases (wrong account type, ending membership with live roles), cross-partner denial.

### Vehicles

**11.7 Vehicle registry (admin).** `GET/POST/PATCH /admin/vehicles`: registration normalisation (D-06), unique live registration 409, category and service-area validation, seats >= category capacity (D-05), partner link (platform-owned when null), `pending_approval` on create, soft delete refusal while the vehicle has future commitments. Verification: validation matrix, uniqueness, capacity rule, cross-partner linking denial.

**11.8 Vehicle status lifecycle.** `POST /admin/vehicles/{id}/status`: allowed transitions table, reason required for suspend/retire/maintenance, activation gate (compliance from 11.11), row lock, `vehicle_status_history` row, event. Retire/suspend blocked or flagged while future assignments exist (D-16). Verification: transition matrix, concurrent status change (one wins), history append-only.

**11.9 Vehicle photos.** DB-1 forward migration `vehicle_photos` (decision D-07), upload through 11.2 with the sharp pipeline, primary photo, ordering, delete with compensation, signed or authenticated read (no storage path in responses). Verification: migration regression and rollback/reapply, pipeline reuse tests, ownership.

**11.10 Vehicle documents.** Submit and review wiring for `vehicle_documents` on the 11.5 engine, partner and admin submit paths, requirements endpoint per vehicle, masked document numbers. Verification: type/owner checks, expiry date rules (`requires_expiry`), file reuse rejection.

**11.11 Vehicle compliance evaluation.** One `VehicleComplianceService` answering "which required documents are missing, expired or expiring" (same predicate as `fn_check_assignment_eligibility`, evaluated at a given date), used by activation, calendars and the admin view. Test that the service and the database trigger agree on a matrix of cases.

### Drivers

**11.12 Driver profile.** `GET/PATCH /driver/me`, licence capture (encrypt with SecretBox purpose `driver-licence`, keyed HMAC, last four, class, issue and validity dates), DOB handling, masking, editable-field allow-list, `fleet_partner_id` never client-set. The additive crypto change from the review. Verification: encryption round trip and AAD binding, hash uniqueness 409, no plaintext in logs/audit/outbox, mass-assignment rejection.

**11.13 Driver documents and onboarding submit.** `GET /driver/document-requirements`, `GET/POST /driver/documents`, `POST /driver/onboarding/submit` (`pending_documents -> under_review` only with licence data and the required documents submitted, matching the `review_requires_licence` CHECK), `changes_requested` resubmission loop. Uses only `DRIVER_ONBOARDING_PERMISSIONS`. Verification: pending driver cannot reach operational endpoints, submit gate, cross-driver document access denied.

**11.14 Driver eligibility engine.** `DriverEligibilityService.recompute(m, driverId)`: eligible only when approved, licence valid, required blocking documents approved and unexpired; writes `eligibility_status`, reason and a history row; called inside the transactions that change approval, documents, licence or suspension. Returns blocking documents for the `DOCUMENT_EXPIRED` response. Authentication code is not modified. Verification: recompute matrix incl. the `eligible_requires_approval` CHECK, race with the assignment trigger.

**11.15 Admin driver review.** `GET /admin/drivers`, `GET /admin/drivers/{id}`, `POST .../approve|reject|request-changes|suspend|reinstate` with reason, step-up, `drivers:approve` (D-02), transition table, history, eligibility recompute, session impact none (authentication unaffected), events. Verification: transition matrix, two admins deciding at once, masked output, audit and event contract.

### Documents operations

**11.16 Review queue and expiry watch.** `GET /admin/documents?status=under_review|expiring`, approve/reject endpoints for all three owner types, filters, stable pagination, partner-scoped variants. Verification: queue ordering, permission denial for non-reviewers.

**11.17 Expiry sweeper and reminders.** Scheduled, advisory-lock-protected job (pattern of the profile picture cleanup, default disabled): sets `expired`, writes verification rows, recomputes driver eligibility and vehicle compliance, emits `document.expiring` and `document.expired` events per `reminder_days_before_expiry` (idempotent per document and threshold). Correctness never depends on the job, because the database trigger compares dates directly. Verification: time-travel tests, repeated run, concurrent run, retry.

### Assignments and availability

**11.18 Standing driver-vehicle assignments.** `POST/DELETE /admin/drivers/{id}/vehicle-assignments`, `GET /driver/vehicle` (vehicle and its document status), `default_vehicle_id` kept consistent, same-partner rule (D-09), exclusion violations as 409 with the conflicting window. Verification: overlap tests (driver and vehicle), cross-partner denial, ended assignment frees the slot.

**11.19 Driver availability.** `PUT /driver/availability` (online/offline) gated by eligibility with `DRIVER_NOT_APPROVED` and `DOCUMENT_EXPIRED` (blocking documents listed); going offline never touches committed work and returns the list of upcoming commitments when bookings exist (empty until Phase 13). Recurring weekly windows (`driver_availability`, local time, one window per day). History rows. Verification: gating matrix, window overlap constraint, invalid time ranges.

**11.20 Availability blocks and calendars.** `POST/DELETE /admin/availability-blocks` for `maintenance`, `operator_block`, `leave`, `temporary_unavailability` only; `GET /admin/vehicles/{id}/calendar` and the driver equivalent, with `from`/`to` bounded to a maximum range. Conflict with existing booked windows returns 409 with the conflicting kinds (no customer data). Permission decision for dispatcher vs operations recorded. Verification: exclusion conflicts, release semantics (`released_consistent`), forbidden kinds, range bounds.

**11.21 Maintenance records.** CRUD on `vehicle_maintenance_records`; scheduling creates the mirrored `maintenance` block in the same transaction, cancel/complete releases it, overlapping window rejected; coupling with vehicle status per D-10. Verification: mirror consistency, concurrent scheduling, rollback.

### Search, partner scope, closure

**11.22 Admin search, filters and pagination.** Vehicles, drivers, partners, documents: validated sort fields, deterministic ordering, page-size ceiling, parameterised queries, no N+1, filters for status, partner, category, service area, document health. Indexes only if query plans justify them (DB-5). Verification: SQL-injection attempts, pagination stability, query-plan check on representative data.

**11.23 Partner-scoped read APIs (scope per D-01).** `GET /partner/vehicles`, `/partner/drivers`, calendars, document status, all through `PartnerAccessService`; foreign ids answer 404 identically to missing ids; gated by `fleet_partners.self_service_enabled`. Verification: cross-partner denial for every endpoint, disabled partner, removed member, revoked role.

**11.24 Partner-scoped write APIs (scope per D-01).** Propose a vehicle (`pending_approval`, admin activates), submit vehicle/driver documents, create and release own blocks, link own driver to own vehicle; no category, status or approval changes; membership role (`owner`/`manager` write, `staff` read plus blocks). Verification: privilege boundaries, cross-partner writes, step-up where required.

**11.25 Events, Swagger and documentation.** Finalise event contracts and consumer list (notifications Phase 17, dispatch Phase 15), Swagger for every endpoint (explicit response DTOs, error codes, examples without real data), RBAC and seed consistency check (apply D-02 seed change if approved, idempotent), requirements traceability update, domain docs under `docs/fleet/` (architecture, API, vehicles, drivers, documents, availability, authorization, events, testing).

**11.26 Final verification and hardening.** Sequential: build, `migration:show`, `db:generate:check`, unit, e2e, `test:db`, `npm audit --omit=dev`, `docker compose ps`, `git diff --check`, `git status --short`; confirm no secrets or uploaded files tracked; fresh initialisation and rollback/reapply for every new migration on a disposable database; final review document with counts, outstanding decisions, production configuration (new env variables, enabling the expiry sweeper, document scanning decision) and a verdict. No commit, push or deployment without your instruction.

## Review points

- **REVIEW A** after 11.2: file intake design and D-12 outcome.
- **REVIEW B** after 11.6: partner foundations and isolation.
- **REVIEW C** after 11.15: driver approval and eligibility (the business-critical part).
- **REVIEW D** after 11.21: availability and maintenance.
- Final review after 11.26.

## Configuration and migrations expected

New environment variables (all with safe defaults, validated): document upload limits and allowed types, licence HMAC key (or reuse of the SecretBox identifier key), expiry sweeper (`FLEET_EXPIRY_SWEEP_ENABLED` default false, interval, batch size), maximum calendar range. Expected forward migrations: DB-1 (`vehicle_photos`) in 11.9; DB-4 only if D-01 requires invitations; any index from 11.22 with evidence.

- **11.3 as delivered:** category CRUD, search, activate/deactivate and the 1-16 passenger capacity range (new nullable minimum); revised to a nine-category launch catalogue with Bike and Scooty (two-wheeler classes, zero luggage allowed, no mandatory AC), seeded as drafts alongside the seven preserved `SEATER_*` placeholders plus the reusable vehicle-registration contract. **Mandatory follow-up recorded (D-19):** extend the assignment eligibility guard with partner status in the association/eligibility batch (11.18 or eligibility service); it blocks Phase 11 completion.
- **Plan impact of two-wheelers:** 11.8 (vehicles) validates seating against the category range (1-16); 11.10 (vehicle documents) and 11.12-11.15 (drivers) must not assume car-only documents or licence classes: the regulatory answers (D-29 to D-31) gate activation of BIKE/SCOOTY, not the build. No new batch was added; self-drive, on-demand bike-taxi and automatic dispatch stay out of scope (D-32).

## Checkpoint 11.8 status
11.6 (partner addresses), 11.7 (vehicle registry) and 11.8 (vehicle lifecycle) are delivered; 11.5 was delivered inside 11.2. Next: 11.9 vehicle photos (migration `vehicle_photos`), 11.10 vehicle documents (with the D-31 class/jurisdiction applicability mapping), 11.11 compliance service (wraps `missingVehicleDocuments`), then the driver batches. The D-19 partner-status assignment guard is mandatory in 11.18.


- **11.11 as delivered (replaces the compliance-service scope above):** assignment guard alignment and D-19 enforcement in the database and application via shared SQL functions (`assignment-eligibility.md`). The D-19 integration verification stays in 11.18.

- **11.12 as delivered:** sensitive identifier encryption (`sensitive-data-encryption.md`). Driver onboarding batches will call `SensitiveDataService.protect()` and `maskIdentifier()` rather than add their own cryptography.
