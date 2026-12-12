# Authentication API reference

Interactive documentation: `/docs` (Swagger UI) and `/docs-json` when `SWAGGER_ENABLED=true`. All paths are prefixed `/v1`. Responses use the standard envelope. Examples contain no real credentials.

Legend: **P** public (still IP rate limited), **A** access token, **E** enrolment token only, **perm** permission required, **SU** recent step-up (default 5 min).

| Method & path | Auth | Purpose | Notable errors |
|---|---|---|---|
| POST `/auth/customer/register` | P | Email and/or mobile + password. CUSTOMER role only | 400 validation/unknown field, 409 generic conflict, 422 password policy, 429 |
| POST `/auth/driver/register` | P | DRIVER role, pending approval | same |
| POST `/auth/login` | P | email/mobile + password; staff get a restricted MFA token | 401 generic, 403 suspended/unverified staff, 429 |
| POST `/auth/google` | P | Verified Google ID token; creates customer (default) or driver | 401 generic, 404 disabled, 409 email in use (link instead), 400 unverified email |
| POST `/auth/refresh` | P | Rotate refresh token (body for mobile, cookie + CSRF for web) | 401, 403 CSRF, 429 |
| POST `/auth/logout` | P | Idempotent; identifies session by access or refresh token | - |
| POST `/auth/logout-all` | A | Revoke every session | 401 |
| GET `/auth/me` | A | Principal, permissions (from DB), driver eligibility | 401, 403 |
| POST `/auth/email/verification/request` | P | Always 202 | 429 |
| POST `/auth/email/verification/confirm` | P | Token from email | 400 |
| POST `/auth/email/verification/resend` | A | For the signed-in user | 429 |
| POST `/auth/email/change/request` | A + recent step-up | Body `{newEmail}`; always 202; mails a link to the NEW address | 403 `STEP_UP_REQUIRED`, 422, 429 |
| POST `/auth/email/change/confirm` | P | Token from the new mailbox; changes the email and signs out everywhere | 400, 429 |
| POST `/auth/password/forgot` | P | Always 202; verified email + existing password only | 429 |
| POST `/auth/password/reset` | P | Consumes token, replaces password, revokes all sessions, no sign-in | 400, 422 |
| POST `/auth/password/change` | A | Needs current password; revokes other sessions | 401, 422 |
| POST `/auth/step-up` | A | Password / TOTP / recovery code / fresh Google token | 401 |
| GET `/auth/sessions`, `/auth/sessions/current` | A | Own sessions | - |
| DELETE `/auth/sessions/:sessionId`, `/auth/sessions/others` | A | Revoke own sessions (404 for others' ids) | 404 |
| GET `/auth/identities` | A | Methods; claimed vs verified mobile | - |
| POST `/auth/identities/google/link`, DELETE `/auth/identities/google` | A + SU | Link/unlink | 403 `STEP_UP_REQUIRED`, 409 |
| POST `/auth/identities/password/set` | A + SU | Google-only account adds a password | 409 |
| POST/DELETE `/auth/identities/mobile` | A + SU | Claim/release an (unverified) mobile | 409 |
| POST `/auth/mfa/totp/setup`, `/confirm` | E | Staff enrolment | 401 |
| POST `/auth/mfa/challenge/verify` | P (challenge token) | TOTP or recovery code | 401, 429 |
| GET `/auth/mfa/status` | A | Never returns the secret | - |
| POST `/auth/mfa/recovery-codes/regenerate` | A + MFA + SU | New set, old invalidated | 403 |
| POST `/admin/users/:id/mfa/reset` | perm `users:update` + MFA + SU | Admin-assisted reset | 403 |
| POST/DELETE `/admin/users/:id/roles[/:code]` | perm `users:assign_roles` + MFA + SU | Role changes | 403, 404 |
| POST `/admin/mobile-ownership/verify` | perm `users:update` + MFA + SU | Support-verified mobile (`admin_verified`) | 409 |

## Error codes
The existing global filter's codes: `BAD_REQUEST`/`VALIDATION_ERROR` 400, `UNAUTHORIZED` 401, `FORBIDDEN` 403, `STEP_UP_REQUIRED` 403 (client calls `/auth/step-up` then retries), `NOT_FOUND` 404, `CONFLICT` 409, `PAYLOAD_TOO_LARGE` 413, `UNPROCESSABLE_ENTITY` 422 (password policy), `RATE_LIMIT_EXCEEDED` 429 (+ `Retry-After`), `SERVICE_UNAVAILABLE` 503 (rate-limit store down or Argon2 queue full; security-critical calls fail closed).

## Token lifecycle
Access token 15 min (RS256). Refresh token absolute 30 days, single use. See [token-management.md](token-management.md).

## MFA challenge lifecycle
Password success for staff yields a 5 minute `mfa_challenge` token (single use, 5 attempts) or a 15 minute `mfa_enrollment` token. Neither is accepted by any normal endpoint (purpose + audience checked). See [mfa-architecture.md](mfa-architecture.md).

## Web transport
Refresh tokens for `device.platform = "web"` travel only in cookie `sb_rt` (HttpOnly, SameSite=Strict, Path `/v1/auth`, Secure in production). Cookie-authenticated calls require `X-CSRF-Protection: 1` and an `Origin` listed in `CORS_ORIGINS`. Mobile clients use the JSON body and platform secure storage and must serialise refresh calls.

## Email change (Phase 10.19)

**Request** (`POST /auth/email/change/request`, authenticated, `@RequireRecentAuth()`): the new address is normalised and validated; the response is always `202` with the same body whether or not the address is already in use, so it cannot be used to discover accounts. If the address belongs to another account nothing is sent. Otherwise any earlier pending request of the account is superseded (one pending request per user, enforced by a unique index), a single-use token is generated and **only its SHA-256 hash** is stored in `email_change_requests` together with the account, the current address, the intended address and the expiry (`AUTH_EMAIL_CHANGE_TTL_MINUTES`, default 30). The confirmation link goes to the NEW address through the protected auth-mail delivery (token and recipient encrypted in the outbox row, scrubbed after delivery and from the BullMQ job, never logged). If the current address is verified, it receives a notice that a change was requested.

**Confirm** (`POST /auth/email/change/confirm`, public: the token proves control of the new mailbox). In one transaction (locks `users` then `email_change_requests`): the token must be unconsumed, unexpired and still match the account's current address and the intended address, and the intended address must still be free. Then the account email is updated and marked verified, the old `email_password` identity is revoked and (only if the account had one) a new one is created for the new address with the same password hash, pending verification and reset tokens are voided, **every session and refresh token is revoked** (reason `email_changed`), and `email_changed` is audited. Concurrent confirmations: exactly one succeeds. The old address (if it was verified) receives a completion notice. The existing address stays unchanged until this succeeds.

Not affected: Google identities (never linked, moved or merged because of an email change), MFA enrolment (staff must still pass TOTP at the next login; the request needs a fresh step-up, which for staff includes TOTP). Limitations: only accounts that already have an email can change it (mobile-only accounts cannot add one this way); an unverified account holding the target address blocks the change silently (same limitation as registration squatting, resolved by the contact-claim rules in `mobile-ownership.md`).
