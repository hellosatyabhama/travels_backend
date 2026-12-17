# Phase 17.1 — Existing architecture and requirements audit

Audited at source revision `97c363e` (Phase 16), working tree clean at the start of Phase 17.

## 1. Requirement documents

The approved source documents named in the brief (API Specification and Backend Implementation Flow, Mobile Apps Feature Flows, Mobile App Navigation Flow, SRS, Master ERD) **are not in the repository**. What exists in the repository and was used instead: the database specification (`scripts/db-gen/spec`, which is the single source for the schema and entities), generated database documentation (`docs/database`), the per-phase documents of Phases 11–16 under `docs/*`, and the code itself. Requirements were therefore classified from those; where an approved business statement could not be found, the item is marked **Deferred business decision** rather than assumed.

## 2. What existed before Phase 17

| Area | State at `97c363e` |
|---|---|
| `src/modules/notifications` | Skeleton: 7 entities, an empty controller and an empty service. No behaviour. |
| Tables | `notification_templates`, `notification_template_versions` (locked once published), `notifications` (unique `dedupe_key`, `outbox_event_id`, `read_at`, inbox/unread indexes), `notification_delivery_attempts`, `notification_preferences`, `device_tokens`, `notification_events` (append only). Migration `1796001400000-Notifications`. |
| Templates | 30 seeded template *definitions* (10 events × in_app/email/push), **no wording** and no published version. |
| Permissions | `notifications:manage_templates`, `notifications:send` only. |
| Device tokens | Raw token stored in plaintext in `device_tokens.token` with a unique index on the plaintext. |
| Authentication e-mail | `modules/auth/mail/auth-mail.service.ts` writes `notifications` rows (`event_type auth.email.*`, channel email) and has its own outbox consumer and worker. Carries verification and reset secrets. |
| Outbox | `OutboxService.publish(manager, …)` (requires a transaction); dispatcher publishes only event types some registered consumer declares; gated by `OUTBOX_DISPATCH_ENABLED` (default false); uses a hard-coded queue prefix. |
| Queues | `QueueModule` with `QUEUE_PREFIX`; `QueueNames.NOTIFICATIONS` existed unused. |
| Real-time | Tracking Socket.IO gateway (the pattern for an authenticated namespace). |
| Providers | SMTP (nodemailer, `SMTP_*`) for authentication mail only. No push, SMS or WhatsApp provider. |
| Consent/legal | `legal_documents` and consent services exist; no marketing or notification consent policy is approved. |

## 3. Real business events (verified against the producers)

`booking.created/confirmed/cancelled/rescheduled/reschedule_requested/expired/reassigned`, `payment.captured`, `refund.requested/approved/rejected/initiated/succeeded/failed`, `assignment.created/accepted/withdrawn/replaced`, `trip.en_route/driver_arrived/pickup_verified/started/completed/cancelled`, `support.ticket_created/ticket_updated` (payload `by` = staff or requester), `safety.incident_reported/escalated/resolved`, `fleet.driver.eligibility_changed`, `fleet.document.expiring/expired`, `customer.status.changed`, `tracking.session_started`. Payload envelope: `version: 1`, `aggregateId`, `occurredAt`.

**Not emitted by any producer** (so not invented): driver/vehicle/document approval or rejection, `payment.failed`, assignment rejected/expired, any booking reminder.

## 4. Gaps and risks found

| # | Finding | Resolution in Phase 17 |
|---|---|---|
| G1 | No orchestration, delivery, inbox, preferences, device or admin behaviour | Implemented |
| G2 | Plaintext push tokens (sensitive operational identifiers) | Encrypted + blind index; existing active plaintext tokens revoked by the migration |
| G3 | Status model had no processing/retry/unknown states | Extended (11 states) with a transition trigger |
| G4 | Hooking a consumer into the global outbox would change semantics for every consumer and depends on `OUTBOX_DISPATCH_ENABLED` | Orchestrator reads `outbox_events` itself; global outbox untouched |
| G5 | Auth e-mail rows live in the same table | `managed` flag separates them; the transition trigger and every query ignore unmanaged rows |
| G6 | No wording exists for any template | Fail closed: no published version, no message |
| G7 | No approved consent policy | External channels are opt-in only; marketing always denied |
| G8 | `FLEET_PARTNER` is a partner-scoped role and ineligible drivers lose permissions, so role-gated self-service would lock them out | Self-service endpoints need authentication only and are scoped to the caller |

## 5. Duplicate responsibilities avoided

No second device registry (existing `device_tokens` extended), no second template store (existing templates/versions), no second outbox, no second queue module, no second SMTP configuration (existing `SMTP_*`), no second encryption scheme (`SensitiveDataService`), no second audit table (`audit_logs`).

## 6. Transactional consistency risks

Outbox event + business change are already one transaction (existing). Notification rows + the processed marker are written in **one** transaction (negative-control tested). Queue publication and WebSocket signals happen only after commit and are best effort; durable state is PostgreSQL.

## 7. Requirement-to-implementation traceability

Class: **A** approved/existing capability, **T** required technical foundation, **P** proposed enhancement, **D** deferred business decision.

| Brief item | Class | Implementation | Evidence |
|---|---|---|---|
| 17.2 central orchestration over the outbox | T | `orchestrator.service.ts`, `notification_event_ledger` | e2e orchestration suite |
| 17.3 event registry | T | `core/registry.ts` (23 rules, 22 purposes, 10 deferred) | unit + e2e |
| 17.3 auth events | A (existing) | untouched, documented as out of scope | audit §2 |
| 17.3 driver/vehicle approval, payment failed, assignment rejected/expired | D | listed in `DEFERRED_EVENTS` | decision register |
| 17.3 safety staff alerts, tracking privacy events | D | deferred (no approved policy) | D-NOTIF-14/15 |
| 17.3 Phase 18 readiness | T | registry is data; add entries only | registry header |
| 17.4 templates (versions, lifecycle, preview, locale) | A+T | `templates.service.ts`, `core/renderer.ts` | unit + e2e |
| 17.5 inbox + read state | A | `inbox.service.ts` | e2e api suite |
| 17.5 `/notifications` namespace | P (implemented) | `notifications.gateway.ts` | e2e socket suite |
| 17.6 push abstraction | T | `delivery/provider.contract.ts`, none+mock | unit + e2e |
| 17.6 live Firebase/APNs | D | not implemented (no approval, no dependency) | D-NOTIF-01 |
| 17.7 device management | A+T | `devices.service.ts` | e2e api suite |
| 17.8 transactional email (SMTP) | T | `smtp-email.provider.ts` (disabled by default) | unit + e2e (mock) |
| 17.9 SMS foundation | T | provider contract, none+mock; no event maps to SMS | D-NOTIF-03/04 |
| 17.10 WhatsApp foundation | T | provider contract, none+mock; webhook requirements documented only | D-NOTIF-05/06 |
| 17.11 preferences/consent | A+T | `preferences.service.ts`, `core/eligibility.ts` | unit + e2e |
| 17.12 reliability | T | claim/lease/backoff/recovery in `delivery/*` | e2e queue + orchestration suites |
| 17.13 admin + RBAC + audit | A+T | `AdminNotificationsController`, 4 new permissions | e2e api + swagger suites |
| 17.14 migration/seed/tests | T | migration 44; db-specs | db-spec suites |
| 17.15 documentation | T | this directory | — |
