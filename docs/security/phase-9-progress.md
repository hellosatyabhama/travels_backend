# Phase 9 progress — Authentication and RBAC

Baseline: `21731af` (Phase 8). Resume from this file if context is lost; do not recreate completed work.

## Decisions fixed in Batch 9.0 (see `authentication-flows.md` for sequence diagrams)

| Topic | Decision |
|---|---|
| Access token | RS256 JWT, 15 min, `kid` header, claims `sub sid iss aud iat exp jti purpose amr mfa`. No roles/permissions/PII in the token. Validated on every request against `user_sessions` + `users` (one indexed read). |
| Refresh token | 256-bit opaque random, SHA-256 hash stored, single use, **absolute** 30 day lifetime bounded by `user_sessions.expires_at` (no sliding extension). |
| Concurrent refresh | Row-locked rotation. A retry of an already-rotated token inside `AUTH_REFRESH_REUSE_GRACE_SECONDS` (10 s) receives the *same* successor from an encrypted Redis grace entry; outside the window it is confirmed reuse and the session/family is revoked. |
| Staff login | Two stage. Password → restricted `mfa_challenge` token (or `mfa_enrollment` token if no TOTP yet) → TOTP/recovery code → session. No session exists before MFA. |
| MFA | Staff only for now (customers/drivers: future optional). TOTP 6 digit/30 s, ±1 step, replay blocked by `last_accepted_time_step`. Secret AES-256-GCM, versioned key. |
| Step-up | `user_sessions.step_up_verified_at`; staff must use TOTP/recovery code, others password (or Google re-auth). Window 5 min. |
| Lockout | No hard account lockout (DoS vector). Bucketed Redis rate limits (IP, identifier+IP, identifier) fail closed. `failed_attempts` kept for telemetry. |
| Account enumeration | Generic responses on login, forgot-password, verification request and registration conflict. |
| Email delivery | Token encrypted into the outbox payload, notification row (no token) persisted in the same transaction, BullMQ processor sends via SMTP or the log/mock adapter. |
| Google | Verified ID token only, subject is the key, never merged by email, customers/drivers only, disabled unless configured. |
| Mobile | Claim ≠ proof. Verified only by `admin_verified`. Never used for recovery. Admin displacement endpoint only against *unverified* holders. |
| Driver | Registration creates identity + `driver_profiles` (`pending_documents`, `ineligible`). Operational permissions are withheld until approved and eligible. |
| Schema changes | One forward migration `AuthPhase9` (licence columns nullable until onboarding; 8 new `authentication_events` types). |

## Batch status

| Batch | Status |
|---|---|
| 9.0 Architecture and flows | done - `authentication-flows.md` |
| 9.1 Password security | done |
| 9.2 / 9.3 Customer and driver registration | done |
| 9.4 Password login | done |
| 9.5 Google Sign-In | done (mock verifier only) |
| 9.6 JWT access tokens | done (RS256) |
| 9.7 Refresh rotation | done |
| 9.8 Email verification | done (outbox + SMTP/capture adapters) |
| 9.9 Recovery and change | done |
| 9.10 Linking and mobile ownership | done |
| 9.11 / 9.12 TOTP, recovery codes, step-up | done |
| 9.13 / 9.14 Sessions, logout | done |
| 9.15 / 9.16 RBAC, partner scope | done |
| 9.17 Admin CLI | done (`npm run admin:create`; interactive TTY path not exercised by an automated test) |
| 9.18 / 9.19 Audit, rate limits | done |
| 9.20 Tests | done - see `phase-9-final-review.md` |
| 9.21 Swagger and docs | done |

## Log
- 9.0: inspection; migration `AuthPhase9` (21 migrations); generator check green.
- 9.1-9.19: implementation; e2e infrastructure on isolated DB `sb_travels_test_auth`.
- 9.20: defects found by tests and fixed: (1) TypeORM `query()` returns `[rows, count]` for UPDATE/DELETE ... RETURNING, which broke session revocation, TOTP replay and recovery-code single-use checks (fixed with `returnedRows`); (2) TypeORM's default logger printed bound query parameters (replaced by `SafeTypeOrmLogger`); (3) mail worker used a producer Redis connection (own connection now); (4) password change accepted the same password; (5) Swagger `$ref`s for polymorphic login responses were unregistered.
- `db:generate:check` hand-maintained module support (`// @db-gen:manual`) added to the generator for `auth.module.ts`.
- 9.21: 15 docs written, final review written.

## Phase 9.22 - security hardening (done)
- Dependencies: `npm audit --omit=dev` 2 → 0 (`websocket-driver` 0.8.3, `minimatch` 11.0.12 via scoped override, `glob` 14.0.9). See `phase-9-security-hardening.md`.
- Admin CLI: logic extracted to `scripts/admin/provision.ts`; 11 integration tests (child-process CLI + in-process rollback).
- Email: ciphertext scrubbed after send/cancel/supersede/final failure; bounded BullMQ retention for `auth.email.*`; generic worker errors; idempotent duplicate delivery; https required for the link base URL in production.
- JWT key startup validation (RSA ≥ 2048, pair self-test). 16 hardening/regression tests incl. static RETURNING scan, CSRF/origin enforcement, Host-header injection.
