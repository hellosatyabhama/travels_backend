# Environment configuration, provider checklist and deployment runbook

## 1. Environment variables (all validated in `src/config/env.validation.ts`, safe placeholders in `.env.example`)

Every variable defaults to **off / none**. The application starts and serves the inbox, preferences, devices, templates and admin views with all of them unset.

| Variable | Default | Purpose |
|---|---|---|
| `NOTIFICATION_ORCHESTRATOR_ENABLED` | false | turn outbox events into notifications |
| `NOTIFICATION_EVENTS_SINCE` | empty | Optional ISO time that can only move the activation boundary LATER. The boundary itself is durable: `notification_orchestrator_state.activated_at`, written on the orchestrator's first run. Events created before it (including while the orchestrator was disabled) are never notified and never deleted. |
| `NOTIFICATION_SCAN_LAG_SECONDS` | 3600 | How far an idle scan window trails now (bounded polling). |
| `NOTIFICATION_ORCHESTRATOR_BATCH` / `_EVENT_MAX_ATTEMPTS` | 20 / 6 | events per pass / attempts before an event is marked failed |
| `NOTIFICATION_SOCKET_ENABLED` | false | `/notifications` namespace (single instance) |
| `NOTIFICATION_SOCKET_MAX_CONNECTIONS_PER_USER` / `_REVALIDATE_SECONDS` | 5 / 30 | connection cap / session recheck |
| `NOTIFICATION_PUSH_PROVIDER`, `_SMS_PROVIDER`, `_WHATSAPP_PROVIDER` | none | `none` or `mock` (mock rejected in production) |
| `NOTIFICATION_EMAIL_PROVIDER` | none | `none`, `smtp` (requires `SMTP_HOST` and `SMTP_FROM`), `mock` |
| `NOTIFICATION_PUSH|EMAIL|SMS|WHATSAPP_WORKER_ENABLED` | false | one BullMQ worker per channel |
| `NOTIFICATION_RECOVERY_WORKER_ENABLED` / `_RECOVERY_INTERVAL_SECONDS` | false / 60 | reconciliation sweep |
| `NOTIFICATION_MAX_ATTEMPTS` | 5 | external send attempts |
| `NOTIFICATION_BACKOFF_BASE_MS` / `_BACKOFF_MAX_MS` | 30000 / 3600000 | backoff (max ≥ base) |
| `NOTIFICATION_LEASE_SECONDS` | 120 | claim lease before `delivery_unknown` |
| `NOTIFICATION_PROVIDER_TIMEOUT_MS` | 15000 | provider call timeout → `unknown` |
| `NOTIFICATION_WORKER_CONCURRENCY` | 5 | jobs per worker |
| `NOTIFICATION_ADMIN_RETRY_MAX` | 3 | manual retries per notification |
| `NOTIFICATION_EXTERNAL_DEFAULT_ALLOW` | false | external send without explicit opt-in (leave false: legal decision) |

Queues use `QUEUE_PREFIX` (existing); four new queues `notifications-push|email|sms|whatsapp` with fail-fast Redis options. `OUTBOX_DISPATCH_ENABLED` is **not** touched and not required.

No credentials are introduced. SMTP credentials remain the existing `SMTP_*` variables.

## 2. Provider configuration checklist (nothing below is done)

| Item | Needed from | Status |
|---|---|---|
| Push: approved provider; Firebase project, service account, APNs key/certificate; SDK dependency approval | business + platform owner | not decided |
| Email: production SMTP host, TLS mode, credentials, sender domain (SPF/DKIM/DMARC) | platform owner | not provided |
| SMS: provider; India DLT principal-entity registration, sender id, approved template ids | business + legal | not decided |
| WhatsApp: provider/BSP, business account, phone-number id, approved templates per language | business | not decided |
| Webhook signing secrets and public HTTPS URL (HTTPS/WSS itself is a Phase 21 item) | platform owner | n/a |
| Published wording for every template (and each language) | business/legal/support | not written |
| Consent and mandatory-communication policy | legal | not decided |

## 3. Deployment runbook (prepared, **not executed**)

Perform only on an approved window; nothing here was run against the VPS.

1. **Revision check:** `git rev-parse HEAD` equals the reviewed Phase 17 commit; working tree clean.
2. **Health baseline:** existing services healthy; note current smoke results (27 HTTP + 4 Engine.IO checks at Phase 16).
3. **Back up configuration:** copy the server `.env` aside (do not print it).
4. **Compatibility:** confirm the database is at migration 43 (`schema_migrations`) and PostgreSQL/PostGIS/Redis versions match.
5. **Build the Docker image;** validate it starts with the *current* `.env` (all new variables absent ⇒ everything off).
6. **Backup:** full database dump; restore it into a scratch database and verify row counts for users, bookings, payments, notifications, device tokens.
7. **Final pre-migration backup** immediately before maintenance.
8. **Maintenance:** stop the backend (workers included).
9. **Migrate:** run migration 44 (it revokes active plaintext device tokens — devices must re-register on next app start; expected and intentional). Verify 44 migrations and exactly one more table than before (`notification_event_ledger`).
10. **RBAC sync:** run the reference seed; verify 9 roles, 114 permissions, 335 mappings, 60 template definitions; run it twice to confirm no change.
11. **Deploy and start the backend** with all `NOTIFICATION_*` unset.
12. **Verify Swagger:** 316 paths / 388 operations; the 23 notification operations present.
13. **HTTP smoke:** existing 27 checks plus: unauthenticated `GET /v1/notifications` → 401; a test customer `GET /v1/notifications` → 200 empty; `GET /v1/notifications/unread-count` → `{unread:0}`; `GET /v1/admin/notifications/providers` as an authorised admin → every channel `enabled:false`.
14. **WebSocket smoke:** existing Engine.IO checks; `/notifications` handshake refused with `NOTIFICATIONS_DISABLED`.
15. **Disabled-provider verification:** confirm no notification worker started (logs) and Redis shows no `notifications-*` jobs.
16. **Closure:** record revision, counts and results. Enabling anything (orchestrator, socket, a provider, a worker) is a *separate*, approved change: set `NOTIFICATION_EVENTS_SINCE` to the go-live time, publish approved wording, enable the orchestrator first (in-app only), then one provider and its worker at a time.

**Rollback:** do **not** run `migration:revert` after notifications exist (it refuses). Before any real use, revert is clean. After use, restore the pre-migration backup.
