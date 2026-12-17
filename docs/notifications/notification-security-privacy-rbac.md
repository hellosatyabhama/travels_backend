# Security, privacy and RBAC

## 1. Boundaries

| Boundary | Control |
|---|---|
| Recipient ownership | Every self-service statement is scoped to the authenticated user; another user's id → 404; a client can never name a recipient (`userId`/`recipient` rejected by validation); sockets join only the server-derived user room |
| Device ownership | Rows touched only via `user_id = caller`; a token moves to the new account on account switch (old row revoked); unique active owner per token enforced by the database |
| Authentication secrets | Never enter general notifications. `auth.*` is a deferred (excluded) event family; the authentication mail path is untouched |
| Provider credentials | Only `SMTP_*` (existing) is read; no credential is returned by any API or logged; provider status exposes `provider, channel, configured, enabled, workerEnabled` only |
| Content | Variables are allow-listed per purpose; lock-screen channels get only lock-screen-safe variables; no OTP, PIN, token, address, coordinate, document number, payment instrument, support note or privacy-stop reason is a variable |
| Push tokens | Encrypted (AES-GCM envelope) + blind index; never returned; plaintext tokens that predate Phase 17 were revoked by the migration |
| Queue payloads | Notification id only; recipient addresses/tokens are resolved at send time |
| Logs | Provider text and rendered bodies are never logged; failures log codes only; existing redaction applies (`device_token.token` registered as a sensitive field) |
| Fail closed | Unconfigured provider → `failed/PROVIDER_DISABLED`; no wording → no notification; no opt-in → no external send; marketing → always denied |
| Realtime | Handshake token only, identity from the verified token, session/account revalidated, per-user connection cap, ids and counters only |

## 2. What is explicitly not done

No bulk campaigns, broadcasts, arbitrary-recipient sends, free-form manual messages, segmentation, scheduled promotions, mass WhatsApp, GPS or location data in any notification, claims about emergency services, or "send to all administrators".

## 3. Audit

`audit_logs` rows (actor, roles, action, entity, id, before/after, reason, correlation id, ip, user agent): `notification.template_version.created|updated|published|retired`, `notification.retried`, `notification.preferences.updated`. Device registration, rotation and removal are recorded in `device_tokens` itself (`revoked_at`, `revoked_reason`: `replaced`, `account_switch`, `user_removed`, `invalid_token`) rather than in `audit_logs`. No body text, token, address or OTP is stored in an audit row (asserted by a test for retry).

## 4. RBAC matrix

Permission audit: existing `notifications:manage_templates` and `notifications:send` (the latter is unused by Phase 17 — there is no send API). Four were added following the existing `resource:action` naming; none duplicates an existing one.

| Permission | New | Meaning | SUPER_ADMIN | ADMIN | OPERATIONS | SUPPORT | others |
|---|---|---|---|---|---|---|---|
| `notifications:read` | yes | list/detail notifications and templates, summary | ✔ | ✔ | ✔ | ✔ | — |
| `notifications:providers_read` | yes | safe provider status | ✔ | ✔ | ✔ | — | — |
| `notifications:manage_templates` | existing | create/edit drafts, preview | ✔ | ✔ | — | — | — |
| `notifications:publish_templates` | yes | publish / retire (step-up) | ✔ | ✔ | — | — | — |
| `notifications:retry` | yes | controlled retry (step-up) | ✔ | ✔ | — | — | — |
| `notifications:send` | existing | not used | ✔ | ✔ | — | ✔ (unchanged) | — |

SUPER_ADMIN and ADMIN receive everything through the existing "all permissions" rule. CUSTOMER, DRIVER, FLEET_PARTNER, DISPATCHER and FINANCE get none. Role allocation beyond least privilege (e.g. whether SUPPORT may retry) is a business decision (D-NOTIF-13) and is **not** granted. Self-service endpoints need only authentication: `FLEET_PARTNER` is a partner-scoped role and ineligible drivers have their permissions filtered, so a permission-gated inbox would lock them out of their own notices.

Seed effect (measured on a freshly migrated and seeded disposable database): permissions 110 → **114** (+4), role-permission mappings 324 → **335** (+11: SUPER_ADMIN 4, ADMIN 4, OPERATIONS 2, SUPPORT 1), roles 9 → 9. Seeding twice changes nothing.

Step-up: publish, retire and retry use the existing `RequireRecentAuth` (recent authentication window); staff MFA is enforced by the existing guards for staff sessions.

## 5. Rate limits

Per-route `@RateLimit` (e.g. list 120/min, mark-read 120/min, read-all 30/min, device registration 20/min, publish/retire/retry 10/min).
