# Admin fleet partner management (Phase 11.1)

Platform staff only. Partner self-service, driver invitations and partner addresses and documents are not part of this batch (addresses and documents follow in later batches). All routes are under `/v1/admin/partners`, require authentication, and answer the standard response envelope.

| Method and path | Permission | Step-up | Purpose |
|---|---|---|---|
| `GET /admin/partners` | `fleet:read` | no | search, filter, sort, paginate (masked) |
| `POST /admin/partners` | `fleet:manage` | no | create (`pending` / `inactive`) |
| `GET /admin/partners/{id}` | `fleet:read` | no | detail, full contacts, **audited** (`fleet.partner.viewed`) |
| `PATCH /admin/partners/{id}` | `fleet:manage` | no | partial update (see below) |
| `POST /admin/partners/{id}/approve` | `fleet:approve` | yes | `pending -> approved` |
| `POST /admin/partners/{id}/reject` | `fleet:approve` | yes | `pending -> rejected` (reason) |
| `POST /admin/partners/{id}/activate` | `fleet:approve` | yes | `approved + inactive -> active` |
| `POST /admin/partners/{id}/deactivate` | `fleet:approve` | yes | `approved + active -> inactive` (reason) |
| `POST /admin/partners/{id}/suspend` | `fleet:approve` | yes | `approved -> suspended`, operationally suspended (reason) |
| `POST /admin/partners/{id}/reinstate` | `fleet:approve` | yes | `suspended -> approved`, operationally inactive (reason) |

Roles after the Phase 11.1 seed: `SUPER_ADMIN` and `ADMIN` hold all three permissions; `OPERATIONS` holds `fleet:read` and `fleet:approve` (it can review and decide but not create or edit; confirm this is intended). No other role holds any fleet permission.

## Fields
Create: `partnerType` (individual|business), `legalName`, `tradeName?`, `gstin?` (format only), `contactName`, `contactEmail?`, `contactPhone` (normalised to E.164, Indian numbers may omit +91). Update: any of `legalName`, `tradeName`, `gstin`, `contactName`, `contactEmail`, `contactPhone`; `null` clears optional fields; an update that changes nothing is a no-op. Rejected with 400 (global whitelist): `approvalStatus`, `operationalStatus`, `selfServiceEnabled`, `approvedBy`, `pan`, `partnerType` on update, ids and timestamps.

Status reasons: 5 to 500 characters, mandatory for reject, deactivate, suspend and reinstate. They live in the audit row only, never in the event.

## Search
`q` (2+ chars: legal, trade or contact name contains; GSTIN prefix), `partnerType`, `approvalStatus`, `operationalStatus`, `createdFrom`, `createdTo`, `sortBy` (`createdAt|legalName|approvalStatus|operationalStatus`), `sortOrder`, `page`, `limit` (1 to 100, default 20; `ADMIN_LIST_MAX_PAGE_SIZE` can lower the ceiling). Ordering always ends with the partner id so pages are stable. No index was added: the table is small and the existing partial index on `approval_status` serves the common filter; revisit with query plans in the search batch.

## Masking
Lists: e-mail `o***@domain`, phone `+91******22`. Detail: full e-mail and phone. PAN: never in full anywhere (`******234F` when a value exists; the API cannot set one). GSTIN is shown in full (a business identifier).

## Errors
`400` validation or `REASON_REQUIRED` / `NO_CHANGES`; `401`; `403` permission or `STEP_UP_REQUIRED`; `404 PARTNER_NOT_FOUND`; `409 PARTNER_GSTIN_IN_USE`, `409 PARTNER_INVALID_TRANSITION` (message names the allowed actions); `500` generic.

## Audit and events
Audit rows (`audit_logs`, entity `fleet_partner`): `fleet.partner.created|updated|viewed|approved|rejected|suspended|reinstated|activated|deactivated`, with actor, correlation id, field names or states, optional reason. Never names, contacts, GSTIN or PAN.

Events (outbox, aggregate `fleet_partner`, written in the same transaction, version 1): `fleet.partner.created` (`partnerId, partnerType, approvalStatus, operationalStatus`), `fleet.partner.updated` (`partnerId, fields[]`), `fleet.partner.status_changed` (`partnerId, action, approvalFrom, approvalTo, operationalFrom, operationalTo`). Envelope keys `version`, `aggregateId`, `occurredAt`. No consumer exists yet, so the events stay `pending` (not lost, not retried). Intended consumers: notifications (Phase 17), dispatch eligibility (Phase 15: assignment must check `operational_status = 'active'`).

## Concurrency
Status changes and updates lock the partner row (`FOR UPDATE`) and run in one transaction with the audit row and the event; two simultaneous decisions on one partner produce one success and 409s. The unique live-GSTIN index is the arbiter of duplicates (translated to 409).
