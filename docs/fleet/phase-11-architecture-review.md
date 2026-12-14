# Phase 11.0: architecture review (Fleet, Vehicles and Drivers)

> **Update after approval of 11.0.** D-01 (admin-managed, partner portal and invitations deferred), D-02 (operations and administrators approve) and D-12 (PDF/JPEG/PNG, quarantine, ClamAV abstraction, no external scanning) were approved, together with the additional decisions on eligibility, capacity, cross-partner association, file reuse, photo gallery and sensitive data. The authoritative, current register is `phase-11-decision-register.md`; section 9 below is the original recommendation and is superseded where the two differ. Because of D-01, the partner-facing endpoints in sections 4 and 5 (DB-4 invitations) are out of scope for this release. Deployment facts supplied after the review are in `deployment-notes.md`.

Status: review only. No business functionality, migration, seed or permission has been changed. Nothing was committed, pushed or deployed.

Baseline verified at the start of the review: HEAD `8c59cac` (Phase 10), clean working tree, 24 applied migrations, 538 tests recorded as passing at the end of Phase 10 (not re-run in 11.0, the code has not changed).

Sources read: the repository (db-gen specs `m05-fleet.ts`, `m02-m04.ts`, cross-domain and AuthReadiness migrations, seeds, Phase 9 authorization code, Phase 10 media/outbox/audit code, docs under `docs/`), and the original requirements: `Travel_Booking_Platform_Requirements.docx`, `Travel_Mobile_Apps_Feature_Flows.docx`, the Mobile App Navigation Flow and the API Specification PDF (sections 10 and 11 to 12). Where the schema and the SRS differ, the schema is the source of truth and the difference is recorded below.

## 1. Existing architecture assessment

**The database layer is complete and constraint-rich; the application layer is empty.** Migration `FleetDriversVehicles` (frozen, batch 8.4) created every table Phase 11 needs. The five NestJS modules `fleet`, `vehicles`, `drivers`, `documents` and `availability` (plus `vehicle-categories` and `assignments`) contain generated entities and enums only. Each controller and service is a 4-line stub, so there is no endpoint, DTO, service or test for any of them. Phase 11 is therefore almost entirely application work: services, DTOs, controllers, state machines, and the cross-table rules the database does not enforce.

What the platform already provides and Phase 11 must reuse rather than rebuild:

| Capability | Where | Use in Phase 11 |
|---|---|---|
| Global guard chain, `@RequirePermissions`, `@RequireRecentAuth`, `@RequireDriverEligibility`, `@Public` | `auth/authorization/guards`, `decorators` | all endpoints |
| `AuthorizationService.driverEligibility()` reads `driver_profiles.approval_status` and `eligibility_status` | `authorization.service.ts:40` | the **only** place authentication-side code reads driver state; Phase 11 writes the two columns, Phase 9 keeps reading them |
| Pending drivers see only `DRIVER_ONBOARDING_PERMISSIONS` (`documents:upload_own`, `profile:manage`, `support:create`) | `authorization.service.ts:10` | onboarding endpoints must use exactly these permissions |
| `PartnerAccessService.resolve(principal, partnerId, perms)` (membership + partner-scoped role, partner comes from the route, 403 never reveals existence) and `assertPlatformOrPartner` | `auth/authorization/partner-access.service.ts` | every partner-scoped read or write; also the **only writer** of `fleet_partner_users` and partner `user_roles` |
| `SecretBoxService` AES-256-GCM with key versions and per-purpose HKDF subkeys, plus an HMAC identifier key | `auth/crypto/secret-box.service.ts` | licence number encryption and keyed hashing |
| `AuthAuditService` for security events | `auth/audit` | role and membership changes only |
| Audit pattern: `audit_logs` row + versioned outbox event written in the caller's transaction | `customers/customer-audit.service.ts` | template for a `FleetAuditService` |
| `OutboxConsumerRegistry`: the dispatcher publishes only event types that a consumer declares; unconsumed events stay `pending` | `infrastructure/outbox` (Phase 10.19) | fleet events can be emitted before their consumers exist without being lost or retried |
| Private storage (`StorageProvider`, categories include `drivers`, `vehicles`, `documents`), `stored_files` metadata, `scan_status` | `infrastructure/storage`, `uploads` entities | document and photo storage |
| Image sanitising (`ProfileImageProcessor`: sharp decode, re-encode, EXIF removal, bounded concurrency) | `customers/media/image-processor.ts` | vehicle photos (must be moved or shared, see section 6) |
| Lock-protected scheduled job pattern (`pg_try_advisory_lock`, grace, batches, backoff, graceful shutdown) | `customers/media/profile-picture-cleanup.service.ts` | document expiry sweeper |
| Pagination DTO, response envelope, exception filters, correlation ids, rate limiter | shared | all list endpoints |
| `DbFactory` test fixtures (`vehicle`, `driver`, `approveRequiredDocuments`, `bookingChain`) | `database/factories` | targeted tests |

**Not found, so not assumed:** an upload endpoint (`UploadsController` is empty; the API spec's `upload_id` flow does not exist yet), PDF handling anywhere in the media code, a partner-portal API, a vehicle photo gallery, a driver invitation table, a document expiry job, and any code that computes `driver_profiles.eligibility_status`.

## 2. Entity and database readiness matrix

R = ready to use as is. G = gap or caution. "Enforced" means by the database.

| Table | Entity/enums | Key constraints already enforced | Readiness | Notes |
|---|---|---|---|---|
| `fleet_partners` | yes | GSTIN and PAN format CHECKs, `active_requires_approval`, `approved_has_actor`, unique live GSTIN | R | **PAN is stored in plaintext** (`pan varchar(10)` with a format CHECK, flagged `sec`). Mask in all responses and gate reads by permission; encrypting it would conflict with the CHECK (decision D-14). No status-history table: transitions go to `audit_logs` only. |
| `fleet_partner_users` | yes | unique (partner, user); trigger requires a `fleet_partner` account and forbids ending membership while partner-scoped roles remain | R | only `PartnerAccessService` may write it |
| `fleet_partner_addresses` | yes | one primary per (partner, type), GiST on `location` | R | coordinates use the Phase 10 lon/lat SRID 4326 convention |
| `fleet_partner_documents` | yes | document CHECKs (validity order, review complete, rejection reason), `one_approved_per_type` partial unique | R | shared doc engine |
| `document_types` | yes, seeded (11 rows) | unique code, owner type | G | the seeded `is_required` and `blocks_assignment_when_expired` flags are engineering placeholders; see D-03 |
| `vehicles` | yes | registration format `^[A-Z0-9]{6,20}$`, unique live registration, year 1990-2100, seats 4-16, status list | G | **no DB link between `seating_capacity` and the category's `passenger_capacity`** (API spec says "approved capacity at least the category's"); **no `approved_capacity` column** (`seating_capacity` plays that role); **no gallery** (only `primary_photo_file_id`); **no per-vehicle amenities** (features live on `vehicle_category_features`) |
| `vehicle_documents` | yes | as above; `file_id` not unique | G | the same file could be attached to several documents, an application check is required (batch 11.2) |
| `vehicle_status_history` | yes, append-only | trigger forbids update/delete | R | no transition rules in the DB |
| `vehicle_maintenance_records` | yes | `scheduled_end > scheduled_start` | G | mirror into `availability_blocks` is an application duty (same transaction) |
| `driver_profiles` | yes | `eligible_requires_approval`, `approved_has_actor`, licence all-or-none, `review_requires_licence`, unique live licence hash, rating range | G | **`eligibility_status` is a stored flag nothing computes**; `default_vehicle_id` and `fleet_partner_id` are not checked against each other; Phase 9 registration inserts a bare row (`user_id` only) in `pending_documents` |
| `driver_documents` | yes | as above | R | |
| `driver_status_history` | yes, append-only | | R | one table for approval, eligibility and availability changes |
| `driver_vehicle_assignments` | yes | two GiST exclusion constraints: no overlapping active assignment per driver or per vehicle | G | no same-partner rule |
| `driver_availability` | yes | day 0-6, time order, GiST one window per driver/day/validity | R | recurring weekly windows in `Asia/Kolkata` |
| `availability_blocks` | yes | `one_resource`, `hold_has_expiry`, `booking_kinds_need_booking`, `released_consistent`, exclusion `no_overlap` (active blocks of different identity cannot overlap on one resource) | R | creating a maintenance or operator block over an existing booked period fails with an exclusion violation that the API must translate into a 409 listing the conflict |
| `document_verifications` | yes, append-only | exactly one subject | R | review trail |
| `vehicle_categories`, `vehicle_category_features` | yes, seeded 7 draft placeholders (`SEATER_4,6,7,8,10,12,16`) | capacity 4-16, code format | G | seed rows are `draft`/`other` class; luggage, class and amenities are business decisions (D-04) |
| `stored_files` | yes | storage key CHECK, categories `vehicle_document`, `driver_document`, `partner_document`, `vehicle_photo` ... | R | `scan_status` must stay truthful (`skipped`) until a scanner exists |
| `audit_logs`, `outbox_events` | yes | append-only, secret-key CHECK | R | |
| `booking_assignments` + trigger `fn_check_assignment_eligibility` | yes | requires driver `eligible`, vehicle `active`, all required and blocking documents approved and unexpired at **trip end date** | R | this is the dispatch-time safety net. It does **not** check capacity vs passengers or same-partner, see section 6 |

Existing database tests touching these tables: `bookings-inventory`, `fleet-seeds-outbox`, `auth-phase9`, `auth-readiness`, `identity`. Constraint behaviour is already covered; Phase 11 adds targeted tests only where it introduces a rule.

## 3. Existing functionality versus missing functionality

| Area | Exists | Missing (Phase 11 scope) |
|---|---|---|
| Fleet partners | table, entity, membership trigger, `PartnerAccessService` (grant, revoke, end membership) | admin CRUD, approval/suspension lifecycle, address management, document submission and review, team provisioning endpoint, partner profile |
| Vehicle categories | table, 7 draft seed rows, `vehicle_categories:manage` | admin CRUD and features, draft to active gate |
| Vehicles | table, history table | registry CRUD, validation and normalisation, category-capacity rule, status machine with reasons, photos, documents, compliance evaluation, search |
| Driver profile | bare row created at registration | profile read/update, encrypted licence capture, onboarding submit, admin review decisions, eligibility computation, masking |
| Documents | tables, seeded types, review trail table | secure upload, submit, supersede, review queue, approve/reject, expiry sweep and reminders, requirements endpoint |
| Availability | tables, exclusion constraints | driver online/offline, recurring windows, manual blocks (maintenance, operator, leave), calendars with conflicts |
| Maintenance | table | CRUD, calendar mirroring, completion |
| Assignments (standing) | table, exclusion constraints | admin assign/end, `GET /driver/vehicle`, default vehicle |
| Partner scope | infrastructure | partner-facing endpoints and isolation tests (scope decision D-01) |
| Events | outbox, registry | fleet event contracts and audit service |

Out of scope and untouched: bookings, pricing, payments, dispatch, trips, tracking, notifications, payout accounts (the SRS onboarding step "payout details" belongs to the payments phase; Phase 11 only reports it as an open onboarding item), earnings, reviews, ratings.

## 4. Required APIs and authorization mapping

Paths follow the API specification (`/v1/admin/...`, `/v1/driver/...`, `/v1/partner/...`). **No new permission is required**; the seeded set is sufficient, with three seeding gaps listed under "Authorization findings".

### Admin (platform staff, step-up where marked S)

| Endpoint | Permission | Notes |
|---|---|---|
| `GET/POST/PATCH /admin/vehicle-categories[/{id}]`, features | `vehicle_categories:manage` (read via `catalogue:read`) | activation validates complete data (S) |
| `GET/POST/PATCH /admin/partners[/{id}]`, `/addresses` | `fleet:read`, `fleet:manage` | status changes `fleet:approve` (S), reason required |
| `POST /admin/partners/{id}/documents`, review | `fleet:manage`, `documents:review` | |
| `POST/DELETE /admin/partners/{id}/members` | `fleet:manage` + step-up | calls `PartnerAccessService` only; never writes the tables directly |
| `GET/POST/PATCH /admin/vehicles[/{id}]` | `vehicles:read`, `vehicles:manage` | |
| `POST /admin/vehicles/{id}/status` | `vehicles:manage`; activate/suspend/retire `vehicles:approve` | reason, history row |
| `GET/POST /admin/vehicles/{id}/documents`, photos | `vehicles:manage` | |
| `GET /admin/vehicles/{id}/calendar` | `availability:manage` or `vehicles:read` | |
| `POST/DELETE /admin/availability-blocks` | `availability:manage` | manual kinds only |
| `*/admin/maintenance` | `vehicles:manage`, `availability:manage` | |
| `GET /admin/drivers`, `GET /admin/drivers/{id}` | `drivers:read` | masked by default, no full licence number via API (D-14) |
| `POST /admin/drivers/{id}/approve|reject|request-changes|suspend|reinstate` | `drivers:approve` + step-up | reason, history, eligibility recompute |
| `POST/DELETE /admin/drivers/{id}/vehicle-assignments` | `drivers:manage` | |
| `GET /admin/documents?status=` queue, `POST /admin/documents/{id}/approve|reject` | `documents:review` | |

### Driver (own data only; pending drivers limited to `DRIVER_ONBOARDING_PERMISSIONS`)

| Endpoint | Permission | Eligibility required |
|---|---|---|
| `GET/PATCH /driver/me`, `GET /driver/document-requirements`, `GET/POST /driver/documents`, `POST /driver/onboarding/submit`, document upload | `profile:manage`, `documents:upload_own` | no (onboarding) |
| `GET /driver/vehicle` | `documents:upload_own`/own-profile rule | no (read-only, shows document status) |
| `PUT /driver/availability` (online/offline) | `availability:manage_own` | **yes**, returns `403 DRIVER_NOT_APPROVED` or `403 DOCUMENT_EXPIRED` with the blocking documents |

Ownership is resolved from the principal's `user_id` to `driver_profiles`; a driver id is never accepted from the client for self-service calls.

### Partner (only if D-01 enables the portal; every call resolves partner context from the route through `PartnerAccessService`)

`partner_fleet:read` for GET endpoints, `partner_fleet:manage` for writes. The SRS and API specification distinguish partner admin from partner staff, but only **one** partner role is seeded. Plan: derive the distinction from `fleet_partner_users.membership_role` (`owner`/`manager` may write; `staff` read-only plus blocks) and keep the seeded role as the permission carrier, so no new role is needed.

### Authorization findings

1. `OPERATIONS` holds `vehicles:manage`, `drivers:manage`, `documents:review` but **not** `drivers:approve`, `vehicles:approve`, `fleet:approve` or `vehicle_categories:manage`. The API specification says operations approve drivers and documents; the seed currently leaves driver approval to `ADMIN`/`SUPER_ADMIN` only. Decision D-02. No seed change before the decision.
2. `DISPATCHER` has `availability:manage` and read permissions only; it must not create maintenance blocks, so blocks require `vehicles:manage` or a separate check (decided in batch 11.20).
3. There is no permission for reading sensitive driver fields. Recommended: never return the full licence number, DOB or PAN through any API (last four only), so none is needed. Revisit only if staff must read them.

## 5. Required database changes

Preliminary assessment. Nothing is created until its batch, each as a forward migration with spec, entity, docs and regression tests, the migration lock updated, and an isolated rollback/reapply check.

| ID | Change | Needed? | Recommendation |
|---|---|---|---|
| DB-1 | `vehicle_photos` (vehicle, file, display order, is_primary, caption) so VEH-02's "photos" can be a gallery; keep `primary_photo_file_id` as the cover | likely, decision D-07 | add; one forward migration in batch 11.9 |
| DB-2 | Trigger or constraint: `vehicles.seating_capacity >= category.passenger_capacity` | optional | enforce in the service first; add a trigger only if D-05 confirms the rule is invariant |
| DB-3 | Same-partner consistency for `driver_vehicle_assignments` and `driver_profiles.default_vehicle_id` | optional | service rule plus test; trigger only if D-09 makes it invariant |
| DB-4 | Driver invitation table (`POST /partner/drivers/invitations`) | only if the portal and invitations are in scope (D-01) | defer unless D-01 says yes |
| DB-5 | Index additions for admin search (name, status, document expiry) | measure first | use existing partial indexes; add only with query plans (same discipline as Phase 10) |
| DB-6 | Outbox retention | none for Phase 11 | already recorded in Phase 10 |

No change to `vehicle_status_history`, `driver_status_history`, `document_verifications`, `availability_blocks` or the assignment trigger is anticipated.

## 6. Security and concurrency considerations

**Isolation.** Partner data is isolated by the route-derived partner id plus `PartnerAccessService.resolve`; services additionally filter every query by `fleet_partner_id`. A partner user must never be able to supply a different partner id, learn whether another partner's record exists (404 for foreign records, same body as missing), or switch context. Platform staff reach partner data through platform permissions, never by impersonation. Tests: cross-partner read, write, block, document and assignment attempts per entity.

**Driver approval is separate from authentication.** Approval and eligibility change only through the admin review service. `eligibility_status = 'eligible'` is set only inside one transaction that has verified approval, the licence, and the required valid documents (`DriverEligibilityService`). Any event that can invalidate eligibility (document rejected, expired or superseded, licence date passed, suspension) recomputes it in the same transaction. Authentication keeps reading the two columns through `driverEligibility()` and is not modified.

**Lock order (all fleet writes):** `users` (when touched), then `fleet_partners`, then `driver_profiles` or `vehicles`, then their documents, assignments, blocks. Any code that already holds a customer or booking lock follows the Phase 10 contract in `docs/customers/account-lifecycle.md`. Status changes use `SELECT ... FOR UPDATE` on the row, validate the transition, update, and write the history row in the same transaction.

**Concurrency points specific to this phase:**
- Document approval versus a second approval of the same type: the partial unique index `one_approved_per_type` makes the loser fail; the service supersedes the previous approved document in the same transaction first.
- Two admins deciding the same document or driver: row lock plus status precondition, loser gets 409.
- Overlapping standing assignments and overlapping blocks: the exclusion constraints are authoritative; map SQLSTATE `23P01` to a 409 that lists the conflicting window without leaking other tenants' data.
- Maintenance window and a concurrent booking hold: the exclusion constraint decides. Fleet code never creates `hold`, `booked` or `buffer` blocks; those belong to Phases 13 and 15.
- Eligibility recompute racing with an assignment: the database trigger `fn_check_assignment_eligibility` re-checks at assignment time, so a stale flag cannot create an invalid assignment.

**Files.** `stored_files.category` must match the owner type, the uploader must be the owner (or the admin acting for them), and a file may be linked to exactly one document (application check, as the schema does not enforce it). Uploads are written before the database row, so Phase 10's orphan cleanup must be extended to the `drivers`, `vehicles` and `documents` storage categories with the same grace period. `scan_status` stays `skipped` and the API must say so; a malware scanning decision is **mandatory before any production document upload** (it was deferred to Phase 11 in the Phase 10 review). Re-encoding images (vehicle photos) is not a scan. The current media code handles JPEG and PNG only; driver and vehicle documents are normally PDF, so a PDF policy (accept or not, validation, active content) is required (D-12).

**Sensitive data.** Licence number: encrypt with `SecretBoxService` (new purpose, e.g. `driver-licence`, bound to the driver id as AAD), store a keyed HMAC for the unique-live-licence index (a plain SHA-256 of a low-entropy number is reversible by dictionary), store last four. This needs two small, additive changes outside the fleet modules: a new `SecretPurpose` value and an HMAC helper key. They touch `auth/crypto` (a shared helper, not the authentication flow) and are a confirmed dependency, listed in the plan as a pre-approved exception; if you prefer, a separate shared crypto module can wrap the same keys instead. `document_number` is plaintext in the schema: mask in responses (last four) and keep it out of audit payloads and logs. DOB, PAN and licence number never appear in audit values, outbox events, logs or error messages.

**Capacity and category rules.** The service rejects a vehicle whose seating capacity is below its category's passenger capacity, as the API specification requires, and rejects capacity changes on a vehicle that has future bookings (needs the booking tables, so the check is written as a query against `bookings`/`booking_assignments` and tested with fixtures; if unresolved it blocks only when future assignments exist).

**Rate limiting and abuse.** Upload and submit endpoints get per-user and per-IP limits through the existing limiter; admin lists have a hard page-size ceiling; no export endpoint.

## 7. Dependencies on future phases

| Phase | Dependency |
|---|---|
| 12 (catalogue, search) | needs active vehicle categories and category feature labels (public category read is Phase 12) |
| 13 (bookings) and 14 (payments) | must follow the customer locking contract; will create `hold`/`booked`/`buffer` blocks; booking capacity vs `vehicles.seating_capacity` check |
| 14 (payments) | driver `payout_accounts` onboarding step, partner commission/earnings |
| 15 (dispatch, trips) | consumes eligibility, candidates, standing assignments, calendars; the same-partner and capacity rules for candidates |
| 16 (tracking) | driver online/offline heartbeat and automatic offline; partition jobs |
| 17 (notifications) | consumes fleet events (document expiring, approved, rejected, driver approved) through `OutboxConsumerRegistry` |
| 20 (system testing) | full integration, security and performance testing; Phase 11 keeps targeted verification only |
| Deployment | Phase 11 adds forward migrations and new environment variables; the deployed Hostinger VPS needs them applied in order. The repository Dockerfile is still empty, so the deployment procedure is unknown to this review and must be confirmed before Phase 11 is deployed |

## 8. Known deferred issue (recorded, not fixed)

**Deployed authentication response inconsistency.** An enrolled staff account returned `requiredForAccount: false` from the MFA status response although mandatory MFA enrolment and challenge enforcement work correctly.

Finding from code review only (the deployed behaviour was not reproduced in this phase): `MfaService.status()` returns the literal `requiredForAccount: false` for every account (`src/modules/auth/services/mfa.service.ts:251`; response contract `auth/dto/responses.dto.ts:45`). The field therefore never reflects the staff-MFA requirement, while the login and challenge logic enforces MFA independently of this response. Impact is limited to clients that rely on the field to decide whether to show the enrolment prompt. Classification: defect in an informational field, no enforcement bypass identified. Per the Phase 11 instructions the authentication module is **not modified** in Phase 11; the fix (derive the value from account type and `AUTH_STAFF_MFA_REQUIRED`, plus a regression test) is deferred to a later authentication maintenance change and is tracked in `phase-11-progress.md`.

## 9. Outstanding business decisions

Defaults are my recommendation, used for planning only. Nothing below is invented policy: where the SRS or a regulation would decide, the question stays open and the code uses a configurable or conservative behaviour.

| ID | Decision | Needed before | Recommended default |
|---|---|---|---|
| D-01 | Is the fleet-partner portal in Phase 11, or admin-managed partners only? The SRS lists self-service as "Phase 2", the API specification defines `/partner/*`, Phase 9 left it future | 11.6, 11.23-24 | admin-managed partners plus partner read/block endpoints behind `self_service_enabled` (default false); no invitations, no public registration |
| D-02 | Which role approves drivers, vehicles, partners and activates categories (SRS: operations; seed: admin only) | 11.4, 11.15 | grant `drivers:approve` to OPERATIONS via a seed change, keep `fleet:approve` and category management with ADMIN |
| D-03 | Required document set and which block assignment (seeded flags are placeholders; e.g. police verification not required, identity not expiry-blocking) | 11.5, 11.10, 11.14 | keep the seed, confirm with operations |
| D-04 | Category data: vehicle class, luggage allowance, amenities for each placeholder category | 11.3 activation | categories cannot be activated until filled |
| D-05 | Vehicle seating rule: seats >= category capacity only, or exact match; maximum vehicle age | 11.7 | seats >= category capacity; no age limit invented |
| D-06 | Registration number: normalisation only (uppercase, strip spaces and hyphens), no state-format validation | 11.7 | as described; no regulatory regex |
| D-07 | Vehicle photos: gallery with minimum count, or primary photo only | 11.9 | gallery table, no minimum |
| D-08 | Amenities per vehicle or per category | 11.9 | per category (existing) |
| D-09 | May a driver be assigned a vehicle of another partner or of the platform | 11.18 | same partner, or both platform-owned |
| D-10 | Maintenance coupling: does a scheduled window change `vehicles.status` or only block the calendar | 11.21 | calendar block only; status `maintenance` set manually for breakdowns |
| D-11 | Approval criteria and re-approval triggers (licence change, expiry, suspension reinstatement), four-eyes | 11.14-15 | any licence or licence-expiry change returns the driver to `under_review` |
| D-12 | Accepted document file types (PDF?), size limits, malware scanning and retention (rejected, superseded, offboarded) | 11.2 | JPEG/PNG/PDF up to a configured size, scan status `skipped` shown truthfully, retention awaiting legal |
| D-13 | Licence class vs vehicle class eligibility (regulatory) | 11.15 | not enforced; recorded only |
| D-14 | Who may see sensitive fields (licence number, DOB, PAN, document numbers) | 11.12 | masked everywhere, no full-value endpoint |
| D-15 | Partner or driver suspension cascade (suspended partner makes its vehicles and drivers unavailable?) | 11.4 | yes for new assignments, existing bookings go to operations review; no automatic cancellation |
| D-16 | Driver offboarding and vehicle retirement with future bookings | 11.8, 11.15 | blocked while future active assignments exist, mirroring the Phase 10 deactivation principle |
| D-17 | Expiry grace period and reminder schedule (seed has 30 or 15 days) | 11.17 | no grace; reminders per `reminder_days_before_expiry` |
| D-18 | Driver payout details during onboarding | Phase 14 | reported as an open item only |

## 10. Implementation readiness verdict

**READY TO PROCEED, with decisions needed before specific batches.**

- The schema, constraints, RBAC seeds, partner authorization, storage, audit, outbox and test fixtures are sufficient; no blocking schema defect was found and no existing migration needs to change.
- Batches 11.1, 11.3 to 11.5, 11.7, 11.8 and 11.12 onwards can start on the recommended defaults without waiting.
- **Must be decided first:** D-12 (document file types and scanning) before any document upload is built (11.2), and D-01 before partner-facing endpoints (11.23-24). D-02 changes seed data, so it needs approval before 11.15.
- No paid external service is required. One new dependency is not expected (sharp and the storage layer already exist; PDF handling must be decided under D-12 and may need a vetted parser, which would be proposed for approval, not added).
- The deployed-auth issue in section 8 does not block Phase 11.
