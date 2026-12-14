# Driver registry, onboarding, review and eligibility (Phases 11.12 - 11.17)

## Identity versus operational approval

A driver signs in as a `users` row (account type `driver`, Phase 9). Everything operational lives in `driver_profiles`. **Authentication status never implies operational approval**: an approved, active account with an unapproved driver profile keeps only the onboarding permissions (`documents:upload_own`, `profile:manage`, `support:create`), enforced from the database on every request.

## Lifecycle

`approval_status`: `pending_documents -> under_review -> approved | changes_requested | rejected`, `approved -> suspended -> approved`. Rules live in `src/modules/drivers/driver-transitions.ts` (pure, unit tested): reasons are mandatory for request-changes, reject, suspend and reinstate; `rejected` is terminal; every change is one transaction (history row, audit row, outbox event). `eligibility_status` (`ineligible|eligible`) is a **cache** of the evaluation below, refreshed inside the transactions that change its inputs.

## Driver self-service (`/driver/...`, driver app)

`GET/PATCH me`, `PUT licence`, `GET document-requirements`, `GET/POST documents`, `GET documents/{id}`, `GET onboarding`, `POST onboarding/submit`, `GET vehicle`, `GET/PUT availability`. The driver is resolved from the session; there is no driver id in any path. The licence number is submitted once (`PUT licence`, only while `pending_documents` or `changes_requested`), stored encrypted with a blind index and only its last four characters are ever returned. `onboarding.state` (`incomplete_profile`, `missing_licence`, `missing_documents`, `documents_rejected`, `ready_to_submit`, `pending_review`, `approved_ineligible`, `approved_eligible`, `suspended`, `rejected`) drives mobile navigation. Submission needs: profile complete (display name, D-47), licence present and unexpired, every required document type uploaded and clean-scanned.

## Admin review (`/admin/drivers/...`)

List (filters, stable sort, page size <= 100), licence lookup by blind index (audited, never free-text), detail with the **live** evaluation, partner change (refused while commitments exist), per-driver document routes (upload on behalf, list, download, start review, approve, reject, rescan) and the five decisions `approve`, `request-changes`, `reject`, `suspend`, `reinstate`. Decisions need `drivers:approve` (OPERATIONS and ADMIN, D-02) and a recent step-up. Approval is refused (422 `DRIVER_APPROVAL_BLOCKED`) while any non-approval blocker remains.

## Eligibility: one evaluation

`fn_driver_eligibility_blockers(driver, on)` (SQL) is the single definition, used by the application (`DriverEligibilityService.evaluate`), by the assignment guards and by the database tests. Blockers: `DRIVER_NOT_FOUND`, `ACCOUNT_NOT_ACTIVE`, `DRIVER_NOT_APPROVED`, `LICENCE_MISSING`, `LICENCE_EXPIRED`, `PARTNER_NOT_OPERATIONAL` (partner not approved and active), `DOCUMENTS_NONCOMPLIANT` (every active required driver document type must be approved, unexpired on the date, and scanned clean against its hash; D-48). Licence-class compatibility is per vehicle (`standing-assignments.md`). `DriverEligibilityService.recompute` refreshes the cache in the same transaction as the change that affects it (approval decision, document decision, sweeper, partner change); a loss of eligibility also switches the driver offline.

## Document review queue and expiry (11.16, 11.17)

`GET /admin/documents?queue=review|awaiting_scan|expiring|expired` (`documents:review`), across partners, vehicles and drivers: filters `ownerKind`, `documentType`, `partnerId`, `withinDays` (1-180, default 30), page size <= 100, order (created or expiry date, id). It returns metadata only (no numbers, hashes or storage details). Expiry is computed from the stored date and today in the business time zone: **correctness never depends on a job**.

The **expiry sweeper** (`FLEET_EXPIRY_SWEEP_ENABLED=false` by default, `..._INTERVAL_MINUTES=60`, `..._BATCH=100`) persists the consequences: approved documents past their date become `expired` (verification row `expired`, audit, `fleet.document.expired`), the driver's cached eligibility is refreshed, drivers whose **licence** date has passed are refreshed, and `fleet.document.expiring` is emitted **once per document and reminder threshold** (`document_types.reminder_days_before_expiry`). One advisory lock allows a single run across instances, each run is bounded, `FOR UPDATE SKIP LOCKED` yields to a reviewer, a second run finds nothing to do. It never cancels or reassigns anything.

## Sensitive data

The licence number is encrypted (AES-256-GCM, record- and field-bound, versioned key) with an HMAC blind index for duplicate detection and lookup; logs, audit rows, events and error responses never contain it (an automated test inspects the emitted log output). A duplicate answers 409 `LICENCE_UNAVAILABLE` without revealing the other driver.

## Decisions

D-47 profile completeness means a display name of at least two characters; D-48 the driver evaluator requires **every** active required driver document type; D-45 the licence normalisation default (8-40 letters and digits) is an approved engineering default, kept central and not a claim of authenticity. D-30 and D-31 stay pending business input (no mapping or jurisdiction requirement is seeded).
