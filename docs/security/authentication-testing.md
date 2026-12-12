# Authentication testing

| Layer | Location | Command | Notes |
|---|---|---|---|
| Unit | `src/**/*.spec.ts` | `npm test -- --runInBand` | password policy, identifiers, env validation, trust-proxy parsing |
| E2E (HTTP) | `test/auth/*.e2e-spec.ts` (+ existing `test/*.e2e-spec.ts`) | `npm run test:e2e -- --runInBand` | Full Nest app on Fastify against PostgreSQL + Redis |
| Database | `test/database/*.db-spec.ts` | `npm run test:db` | Never run two `test:db` at once |

E2E isolation: `test/support/e2e-global-setup.ts` recreates the **disposable** database `sb_travels_test_auth` (name must match the guard `_test(_[a-z]+)?$`), runs all migrations and seeds reference data; `test/support/auth-env.ts` sets cheap Argon2, test-only Google client IDs, an isolated MFA key, relaxed auth rate limits (suites that test limits override them per app) and disables the outbox dispatcher and mail worker. Development data is never touched.

Doubles: `FakeGoogleVerifier` (tokens are lookups; no live Google), `CaptureMailer` (no SMTP), and mail is delivered synchronously from the outbox payload via `deliverPendingMail`. `test/support/probe.module.ts` adds test-only routes to exercise each guard through the real global chain.

Coverage map (spec file → topics): `registration` (customer/driver, duplicates, normalisation, atomic rollback, consent, no role injection, pending driver), `login-jwt` (password/mobile login, enumeration, status, rehash, JWT claims/expiry/issuer/audience/purpose/alg-none/HS256 confusion/unknown kid/revocation/suspension), `refresh-sessions` (rotation, grace retry, concurrency, reuse + family revocation, expiry, cookie/CSRF, session list/revoke/logout), `identity-flows` (Google, verification, reset, change, linking, mobile ownership), `mfa-rbac` (enrolment, challenge, replay, attempts, recovery codes incl. concurrency, admin reset, role API, ownership, partner scope, driver eligibility, step-up), `security` (rate limits, proxy trust, fail-closed Redis, log/response secrecy, log injection, DB failure), `swagger`, `crypto` (AES-GCM, key rotation, AAD binding).

Live-provider status: **no test uses real Google or SMTP credentials.**
