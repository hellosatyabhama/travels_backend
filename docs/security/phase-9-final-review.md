# Phase 9 final review - Authentication and RBAC

Baseline commit `21731af`. Nothing was committed or pushed.

## Implementation summary
- **Batches:** 9.0-9.21 complete (see `phase-9-progress.md`).
- **Methods:** customer/driver registration; email+password; mobile+password; Google Sign-In (customers/drivers); staff email+password with mandatory TOTP; SMS OTP disabled.
- **Endpoints (`/v1`):** `auth/{customer,driver}/register`, `login`, `google`, `refresh`, `logout`, `logout-all`, `me`, `email/verification/{request,confirm,resend}`, `password/{forgot,reset,change}`, `step-up`, `sessions[/current|/others|/:id]`, `identities` (+ google link/unlink, password set, mobile claim/release), `mfa/totp/{setup,confirm}`, `mfa/challenge/verify`, `mfa/status`, `mfa/recovery-codes/regenerate`, and administration (`admin/users/:id/mfa/reset`, `admin/users/:id/roles`, `admin/mobile-ownership/verify`). Details: `authentication-api.md`.
- **Authorisation:** global JWT/status/assurance/role/permission/partner/driver-eligibility/recent-auth guards, `@Public()`, ownership helper, `PartnerAccessService`.
- **Admin provisioning:** `npm run admin:create` (hidden prompt or stdin; no password argument).
- **Schema change:** one forward migration `AuthPhase9` (nullable driver licence columns with all-or-none/review checks; 8 extra audit event types). Spec updated, generator deterministic, applied migrations untouched.

## Security architecture
Password: Argon2id, bounded concurrency/queue, NFKC, 15-128 chars, local common-password list, rehash on login. JWT: RS256, 15 min, `kid` rotation, per-purpose audience, per-request session/status/permission lookup (revocation effective on the next request). Refresh: opaque 256-bit, hashed, single use, absolute 30 days, row-locked rotation, 10 s encrypted grace for retries, reuse revokes the session. Google: server-side ID-token verification, subject key, never merge by email. Email/reset tokens: hashed, single use, superseding, bound to email, atomic consumption; mail via outbox + SMTP (or capture adapter). Linking: step-up, uniqueness, last-method protection. Mobile: claim vs verified, admin-verified only, never for recovery, squatter release path. MFA: AES-256-GCM secrets with key versions and AAD, replay-protected TOTP, hashed single-use recovery codes, admin-assisted reset only. RBAC: deny by default, permission based. Partner: membership + scoped role resolved from the route. Rate limiting: layered, hashed keys, fail closed, no hard lockout, untrusted-proxy default. Audit: persisted in the caller's transaction, hashed identifiers, sanitised metadata, correlation ids. TypeORM query-parameter logging removed.

## Verification results (re-run after the 9.22 hardening pass, 2026-12-12)
| Check | Result |
|---|---|
| `npm run build` | pass |
| `npm run migration:show` | 21/21 applied |
| `npm run db:generate:check` | pass (313 files, no drift) |
| Unit (`npm test -- --runInBand`) | 59 passed / 10 suites |
| E2E (`npm run test:e2e -- --runInBand`) | 204 passed / 15 suites (was 177; +27: 11 admin CLI, 16 hardening) |
| DB (`npm run test:db`) | 115 passed / 12 suites |
| **Total** | **378 passing, 0 failing** (the previous 351 all preserved) |
| `npm audit --omit=dev` | **0 vulnerabilities** (was 2: websocket-driver high, minimatch low; see `phase-9-security-hardening.md`) |
| `docker compose ps` | PostgreSQL and Redis healthy |
| `git diff --check` | clean |
| `git status` | nothing staged; `.env` ignored; no keys, secrets or uploads tracked |

## Outstanding requirements
- **Mandatory before production:** generate and set `JWT_PRIVATE_KEY/PUBLIC_KEY/KEY_ID`, `MFA_ENCRYPTION_KEY`, SMTP settings, `AUTH_EMAIL_LINK_BASE_URL`, exact `TRUST_PROXY`; tune Argon2 on target hardware; review rate-limit defaults against real traffic; enable `OUTBOX_DISPATCH_ENABLED` so mail is delivered.
- **Awaiting external provider configuration:** Google OAuth client IDs; SMTP server. **Live Google Sign-In and live SMTP delivery were NOT tested; only the fake verifier and the capture mailer were used.**
- **Awaiting business confirmation:** required consent document types (`AUTH_REQUIRED_CONSENT_DOC_TYPES` left empty; no consent fabricated); SMS provider for future mobile verification; support procedure for admin mobile verification and MFA reset; customer/driver optional MFA.
- **Deferred to later phases:** customer profile management, driver document onboarding and approval workflow, partner self-service and fleet APIs, notification platform, web refresh-cookie behaviour over HTTPS/`Secure` verified only logically (tests run over HTTP in `test`).
- **Known limits:** `npm run admin:create` is covered by 11 integration tests; only the hidden TTY prompt is not automated (manual procedure in `phase-9-security-hardening.md`). Email delivery is at-least-once. `firebase-admin` and `@fastify/static` are unused dependencies kept for Phase 17. Partner role APIs are service-level only (no HTTP surface by design). Blocking Phase 10: none identified.

## Final readiness verdict
**PASS WITH DEFERRED NON-BLOCKING ITEMS.** All Phase 9 functionality is implemented, hardened and tested against mocks; no reachable high-severity issue remains. The system is **not** declared production ready: live Google/SMTP verification, production keys and the configuration checklist in `phase-9-security-hardening.md` remain open. Phase 10 is not blocked.
