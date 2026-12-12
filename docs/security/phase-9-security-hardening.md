# Phase 9.22 - Security hardening pass

## 1. Production dependency advisories

| Advisory | Severity | Package (path) | Installed → fixed | Reachable? |
|---|---|---|---|---|
| GHSA-mxfr-rg9v-vp3c, GHSA-pgmr-8h6h-x8vv (server crash / memory exhaustion in WebSocket framing) | high | `websocket-driver` ← `faye-websocket` ← `@firebase/database` ← `firebase-admin` | 0.8.2 → **0.8.3** | **No.** `firebase-admin` is not imported anywhere (src, test, scripts, config); even if used, the code path is the Realtime Database client websocket, not an inbound server. |
| GHSA-3924-r96c-gp9w (matcher cache key weighting bypass) | low | `minimatch` ← `glob@14` ← `@fastify/static` | 11.0.9 → **11.0.12** | **No.** `@fastify/static` is not registered by the application (private storage is served by application code, not static file serving); the issue concerns a shared matcher cache with attacker-chosen patterns. |

Remediation (no `--force`, no framework downgrade): `npm audit fix --omit=dev` raised `websocket-driver` to 0.8.3 and `glob` 14.0.6→14.0.9 (both inside existing semver ranges). `glob@14.0.9` still resolved `minimatch@11.0.9` from the lock, so a scoped override was added in `package.json`: `"overrides": {"@fastify/static": {"glob": {"minimatch": "^11.0.12"}}}` (same major, only one dev-irrelevant consumer; jest's own `minimatch@10` is untouched). Result: `npm audit --omit=dev` → **0 vulnerabilities**. Firebase Admin and `@fastify/static` were **kept** (declared dependencies; Phase 17 push notifications); removing them is an option if Phase 17 is delayed. The override can be dropped once `glob` publishes a release that depends on `minimatch >= 11.0.10` by default.

## 2. Administrator CLI tests (`test/auth/admin-cli.e2e-spec.ts`)
Run the real CLI in a child process against the disposable database `sb_travels_test_auth` (guarded: the test asserts `DB_DATABASE` matches `_test_`). Covered: creation via `--password-stdin`; Argon2id hash verifies; exactly the requested role; one `account_provisioned` audit event with no email/password; sign-in is `mfa_enrollment_required` with no session; duplicate rejected with nothing changed; `--password`, `--password=…`, `--pass`, `--pwd`, `--secret` rejected before DB access; short/common/empty passwords, unknown/customer roles, bad email, missing flags rejected; no-TTY interactive mode refused; transaction rollback (forced failure leaves no user or identity, retry succeeds); unattested admin cannot sign in until the email is verified; no default credentials (common admin logins fail; no literal password assignments in `scripts/admin` and `src/modules/auth`); output never contains the password. Logic moved to `scripts/admin/provision.ts` so it is testable in-process.

**Not automated:** the hidden TTY prompt (`readHidden`) needs a real pseudo-terminal. Manual procedure: in a real terminal run `npm run admin:create -- --email you@example.com --name "Your Name"` with `DB_DATABASE` pointing at a disposable database; confirm the typed password is not echoed, a mismatch in the repeat prompt aborts with "Passwords do not match", Ctrl-C cancels without creating a row, and `select email, account_type from users` shows one new staff row.

## 3. Authentication email security
Findings and fixes:
- **Outbox rows kept the AES-GCM token ciphertext indefinitely, and BullMQ kept job data with `removeOnComplete:false`.** Now: ciphertext is removed from the outbox payload on send, on cancel/expiry, and when a newer token supersedes it; the BullMQ job data is scrubbed after success and after the final failed attempt; `auth.email.*` jobs are removed from Redis after 1 h (completed) / 24 h (failed). Ciphertext exists only between issue and delivery (≤ token TTL: 60 min verification / 30 min reset) and is useless without `MFA_ENCRYPTION_KEY` and the user id (AAD).
- **Provider error text** (may contain addresses) could land in BullMQ `failedReason` and logs: the worker now logs only kind/attempt and rethrows a generic error.
- **Duplicate delivery:** delivery is skipped unless the notification is still `pending` (at-least-once semantics: a crash between SMTP acceptance and the status update can repeat one email; documented, acceptable).
- **Retry:** BullMQ attempts 3 with the existing backoff; ciphertext kept until the last attempt.
- **Link injection:** the link is `AUTH_EMAIL_LINK_BASE_URL + path`, never derived from `Host`/`X-Forwarded-Host`/`Origin` (test sends hostile headers). Production now **requires https** for this URL.
- **SMTP:** `SMTP_REQUIRE_TLS=true` by default (STARTTLS mandatory), `SMTP_SECURE` for implicit TLS, timeouts set; credentials only from env.
- **Worker:** own Redis connection (`maxRetriesPerRequest: null`), closed in `onModuleDestroy`; `AUTH_MAIL_WORKER_ENABLED=false` for processes that must not consume mail jobs.
- Verified unchanged: tokens hashed (SHA-256) at rest, expiry, single use, supersession, email binding, no tokens in notifications, audit rows, API responses or logs (`security.e2e-spec`, `hardening.e2e-spec`).

## 4. Regression coverage of earlier defects
| Defect | Regression test |
|---|---|
| TypeORM `UPDATE … RETURNING` shape | `returnedRows` unit test + **static scan** that every such statement in `src/` and `scripts/admin` is wrapped (`hardening`) |
| Session revocation | `refresh-sessions` (revoke, others, logout, reuse) |
| TOTP replay | `mfa-rbac` (replay of accepted step on new challenge) |
| Single-use / concurrent recovery codes | `mfa-rbac` |
| Query-parameter logging | `hardening` (logger test) + `security` (log capture) |
| Password reuse on change | `identity-flows` |
| Mail worker Redis config | `hardening` (no `maxRetriesPerRequest` warning, clean shutdown) |
| Swagger `$ref` registration | `swagger` |
Error bodies of failing flows are checked for emails, hashes, SQL and stack text.

## 5. JWT / MFA / session review
Re-verified by tests: RS256 pinned (none/HS256/unknown kid rejected), issuer/audience/purpose, 15 min expiry, rotation/reuse/concurrency, per-request revocation, suspension, permission changes, challenge/enrolment token isolation, TOTP replay, recovery codes, encrypted secret with AAD, step-up. **New:** `JwtKeyService` now fails at startup when the key is not RSA ≥ 2048 bits, the private/public pair does not match (sign/verify self-test), or PEM is garbage; production still fails without keys/kid/MFA key/SMTP/https link URL (`env.validation.spec`, `hardening`). Development and tests use ephemeral keys and need no credentials.

## 6. Web, proxy and CSRF
- `TRUST_PROXY` is off by default; `true` is rejected; use the exact hop count or proxy CIDRs. With it off, `X-Forwarded-For` is ignored and rotating it cannot evade IP limits (tested).
- Cookie `sb_rt`: HttpOnly, SameSite=Strict, Path `/v1/auth`, Secure in production. **Enforcement, not just CORS:** every cookie-borne refresh token goes through `TokenTransport.read`, which requires `X-CSRF-Protection: 1` **and** an exact `Origin` match in `CORS_ORIGINS` (tests: missing header, look-alike origin, `null` origin, forged logout all fail; correct request succeeds). Only `/auth/refresh` and `/auth/logout` read the cookie; all other endpoints require the bearer access token (not ambient), so they are not CSRF-exposed. CORS `credentials: true` with an explicit origin list (no wildcard).
- **Deployment-specific proxy configuration:** direct to Node → leave empty. One load balancer/ingress in front → `TRUST_PROXY=1`. CDN + load balancer → `2`. Or list the proxy subnets: `TRUST_PROXY=10.0.0.0/8,172.16.0.0/12`. Ensure the edge overwrites (not appends to) client-supplied `X-Forwarded-For`, and that the app is not reachable except through it.

## 7. Database and generator integrity
`AuthPhase9` unchanged; previously applied migrations untouched; `migrations.lock.json` verified (21 entries). `// @db-gen:manual` in `auth.module.ts`: the generator emits the file unchanged, **still throws if a generated entity is missing from `forFeature([...])`** (verified by removing `AuthenticationEvent`), and only applies to files carrying the marker (all other modules regenerate as before; `db:generate:check` reports 313 files, zero drift). No new migration was needed in 9.22.

## 8. External configuration checklist
| Item | Variable(s) | Production requirement | Verified live? |
|---|---|---|---|
| JWT keys | `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY`, `JWT_KEY_ID`, `JWT_PREVIOUS_PUBLIC_KEYS` | required; RSA ≥ 2048 (3072 recommended); generate offline, store in a secret manager | n/a |
| MFA encryption | `MFA_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY_VERSION`, `MFA_ENCRYPTION_PREVIOUS_KEYS` | required (32+ random chars); also protects mail-token ciphertext | n/a |
| Google OAuth | `AUTH_GOOGLE_ENABLED`, `GOOGLE_CLIENT_ID_WEB/ANDROID/IOS` | create OAuth clients; enable only when IDs set | **No - mocked verifier only** |
| SMTP | `SMTP_HOST/PORT/USERNAME/PASSWORD/SECURE/REQUIRE_TLS` | TLS mandatory; dedicated sending account | **No - capture mailer only** |
| Sender | `SMTP_FROM` | verified sender domain with SPF/DKIM/DMARC | No |
| Link base | `AUTH_EMAIL_LINK_BASE_URL` | https, your web app origin | n/a |
| Proxy | `TRUST_PROXY` | exact hop count / CIDRs | n/a |
| CORS | `CORS_ORIGINS` | exact https origins of the admin web app; no wildcards | n/a |
| Dispatch | `OUTBOX_DISPATCH_ENABLED=true`, `AUTH_MAIL_WORKER_ENABLED` | at least one process dispatches and one consumes | No |
SMS OTP stays disabled (config refuses to enable it); no SMS provider; Observe not linked.

## 9. Remaining limitations
Hidden-TTY prompt not automated; live Google/SMTP unverified; auth email delivery is at-least-once; rate-limit defaults are unmeasured; `firebase-admin` and `@fastify/static` are unused production dependencies carried until Phase 17 (candidates for removal); the `minimatch` override should be revisited when `glob` updates.
