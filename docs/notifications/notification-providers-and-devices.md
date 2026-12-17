# Providers (push, email, SMS, WhatsApp) and device management

## 0. Provider architecture

`ChannelProvider` (`delivery/provider.contract.ts`): `send(request) → ProviderOutcome` where the outcome is one of `accepted` (with a provider reference), `retryable`, `permanent`, `invalid_recipient`, `unknown` (accepted-or-not cannot be known: timeout or lost answer). Selected per channel by `NOTIFICATION_<CHANNEL>_PROVIDER`: `none` (default, **fails closed**: the row becomes `failed/PROVIDER_DISABLED`, nothing is sent), `mock` (deterministic in-memory double for tests; **rejected when `NODE_ENV=production`**), and, for email only, `smtp`. Provider text is never stored or logged (only normalised codes). A provider timeout (`NOTIFICATION_PROVIDER_TIMEOUT_MS`) is classified `unknown`.

| Channel | Architecture | Mock | Real adapter | Enabled by default | Live validation |
|---|---|---|---|---|---|
| In-app | complete | n/a | n/a (database) | on when the orchestrator is on | — |
| Push | contract + disabled + mock | yes | **none** (Firebase/APNs deferred, D-NOTIF-01/02) | no | deferred |
| Email | contract + disabled + mock + SMTP adapter | yes | SMTP (nodemailer, existing `SMTP_*`) — implemented, never exercised against a server | no | deferred |
| SMS | contract + disabled + mock | yes | **none** | no | deferred |
| WhatsApp | contract + disabled + mock | yes | **none** | no | deferred |

## 1. Push and device management

**Provider evaluation:** Firebase Cloud Messaging (Android, and iOS through APNs configured in Firebase) is the proposed provider. It is **not** implemented: it needs an approved Firebase project, credentials and an SDK dependency that have not been approved. The contract is provider-ready.

**Payload rules.** The push payload is `{ notificationId, category, screen, id }` plus a generic title/body rendered only from lock-screen-safe variables. No tokens, OTPs, pickup PINs, payment data, documents, addresses, coordinates or support/safety text can reach it.

**Existing `device_tokens` extended (no competing registry).**

| Column | Purpose |
|---|---|
| `token_encrypted`, `token_last4`, `token_hash` | `SensitiveDataService` envelope + blind index (`device_token.token`); `token` is NULL for new rows and the old plaintext column is only kept (revoked) for rows that predate Phase 17 |
| `provider` | `fcm` / `apns` / `webpush`, validated against `platform` (android→fcm; ios→apns or fcm; web→webpush or fcm; anything else 422 `DEVICE_PROVIDER_MISMATCH`) |
| `auth_session_id` | the login session that registered it (SET NULL) |

Database rules: unique `token_hash` among active rows (one owner per token), at most one active token per `(user_id, device_id)`, tokens either encrypted or revoked-plaintext.

| Operation | Behaviour |
|---|---|
| `POST /notifications/devices` | needs a session. Same user + same token → refreshed (idempotent). Token active for **another** account → that row is revoked (`account_switch`) and re-registered for the caller, so a previous user stops receiving. Same device with a new token → old row revoked `replaced`. Advisory locks serialise concurrent registrations (exactly one active owner) |
| `PUT /notifications/devices/:id/token` | rotation; own device only (404 otherwise) |
| `DELETE /notifications/devices/:id` | revoke `user_removed`; own only; 204 |
| `GET /notifications/devices` | own active devices; **never** returns a token (not even masked) |

**Delivery eligibility of a token:** active, linked to a live (not revoked, not expired) session of a user whose account is active. Logout or session revocation therefore stops pushes without touching the row; suspension and opt-out are checked at send time. Provider `invalid_recipient` → token revoked (`invalid_token`). No token expiry or retention period is defined (D-NOTIF-09).

## 2. Email

Reuses the existing SMTP settings and TLS behaviour; certificate validation is never disabled. The adapter validates the recipient address and subject (no CR/LF), sends text (+ an HTML part generated from escaped text, never from stored markup), allows **no attachments**, and the **recipient is resolved from the verified account** at send time — nothing in an event payload can set or override it. Unverified addresses are never used. Errors map to retryable (connection errors, 4xx), permanent (5xx), invalid recipient (5xx on RCPT) or **unknown** (any error after the message body was sent), without exposing server text. Rendered bodies are not logged. Disabled unless `NOTIFICATION_EMAIL_PROVIDER=smtp` **and** `NOTIFICATION_EMAIL_WORKER_ENABLED=true`.

The authentication e-mail worker is unchanged and independent; verification and reset messages never go through this path.

## 3. SMS

Provider-independent foundation only (disabled/mock, E.164 recipient handling from verified phone numbers, template reference, normalised results). No commercial provider is selected. For India, delivery requires DLT registration (entity, sender id, approved template ids): **none of these is invented here** and none is configurable yet (D-NOTIF-03/04). No event is mapped to SMS. Authentication OTPs stay in the authentication module.

## 4. WhatsApp

Foundation only (disabled/mock). Meta's WhatsApp Business Platform is a candidate but no account is assumed. A real adapter must send only **approved template messages** (template name + language code + ordered parameters), never free-form text, must not assume a customer-service window, and requires channel consent. Account ids, phone-number ids, tokens and template names are not invented (D-NOTIF-05/06).

**Webhook requirements (documented, deliberately not exposed):** when a provider is chosen, status callbacks must (1) verify the provider signature over the raw body, (2) reject replays (timestamp window + stored event id), (3) be idempotent per provider event id, (4) correlate by `notification_delivery_attempts(provider, provider_reference)` (a unique index already exists), (5) apply only forward-moving status changes and tolerate out-of-order events, (6) redact payloads before storing. No generic, unsigned endpoint exists.
