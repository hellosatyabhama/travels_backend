# Notification template management

## 1. Model (existing tables reused)

`notification_templates` (stable `code`, `event_type` = purpose, `channel`, `status`) → `notification_template_versions` (`version_number`, `language`, `subject`, `body`, `status draft|published|retired`, `provider_template_ref`, `created_by`, `published_by`, `published_at`). The seeds contain **definitions only** (60 in a freshly seeded database: the original 30 plus 30 for the purposes Phase 17 added); **no wording is shipped**. No marketing, legal or translated text is published automatically.

## 2. Lifecycle

`draft` → `published` → `retired`. Only `published` versions are used for delivery. A database trigger makes a published version immutable (only `published → retired` and `updated_at` may change), at most one version is published per template and language (unique partial index), and version numbers are unique per template and language. Publishing a new version retires the previous published one for that language in the same transaction. A notification stores its rendered title/body and the `template_version_id` it used, so later edits never rewrite an existing notification.

## 3. Administration

| Operation | Permission | Step-up |
|---|---|---|
| list / detail templates | `notifications:read` | no |
| preview | `notifications:manage_templates` | no |
| create draft / edit draft | `notifications:manage_templates` | no |
| publish / retire | `notifications:publish_templates` | **yes** (recent authentication) |

All changes write `audit_logs` (actor, action, target, before/after status, reason, correlation id); bodies are not copied into audit rows. Authoring is refused for a template whose purpose no registered event can use (`TEMPLATE_PURPOSE_NOT_ACTIVE`, e.g. `booking.reminder`).

**Preview** renders with synthetic values only (`sampleVariables`), performs no delivery, creates no notification and no queue job, and returns `valid` plus structured errors (HTTP 200).

## 4. Rendering rules (safe by construction)

Logic-less `{{variable}}` substitution, single pass (a substituted value is never re-interpreted). No expressions, helpers, includes, filesystem or network access, no JavaScript. Validation rejects, with a stable code: `UNKNOWN_VARIABLE`, `MISSING_REQUIRED_VARIABLE`, `INVALID_SYNTAX`, `URL_NOT_ALLOWED` (any URL in a template), `HEADER_INJECTION` and `CONTROL_CHARACTER` (CR/LF, NUL, U+2028/9 in subjects/titles), `TOO_LONG` (per-channel limits, `MAX_LEN`), `MISSING_TITLE`/`TITLE_NOT_SUPPORTED`, `EMPTY_BODY`, `INVALID_VARIABLE_TYPE/VALUE`. HTML output (email) escapes every substituted value. Channels shown on a lock screen may only use variables flagged lock-screen-safe.

## 5. Variable contracts (summary)

Required unless noted. Full definitions are the `variables` of each `PurposeDef` in `core/registry.ts`.

| Purposes | Variables (L = lock-screen safe) |
|---|---|
| booking.confirmed | `bookingNumber` (L); optional `pickupAt` |
| booking.cancelled, booking.expired | `bookingNumber` (L) |
| booking.rescheduled | `bookingNumber` (L); optional `newPickupAt` |
| payment.captured | `amount`; optional `bookingNumber` (L) |
| refund.initiated / processed / failed | `amount` |
| driver.assignment_offered / withdrawn, driver.assigned, driver.arrived, trip.started, trip.completed | `bookingNumber` (L) |
| support.ticket_created / updated | `ticketNumber` (L) |
| tracking.session_started | optional `bookingNumber` (L) |
| safety.incident_resolved, driver.eligibility_changed, document.expiring / expired, account.status_changed | none |

Never available as variables: OTPs, pickup PINs, tokens, addresses, coordinates, document numbers, payment instruments, support/safety free text, rejection evidence.

## 6. Localisation

Resolution order: the recipient's `users.language` (normalised, `LOCALE` pattern) then `en`. If neither has a published version the notification is **not created** (fail closed). Translations are never invented; each language is its own version needing its own approval.
