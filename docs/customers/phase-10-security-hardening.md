# Phase 10.19: security hardening

Verdict: **PASS WITH DEFERRED NON-BLOCKING ITEMS**. Not production-ready (see "Remaining production requirements").

## Verification results
| Check | Result |
|---|---|
| Build | passes |
| Migrations | 24 applied (new: `EmailChange`, `OutboxRoutingIndex`); lock has 24 entries, no earlier hash changed |
| `db:generate:check` | deterministic, 314 files |
| Unit | 90 pass (baseline 75, +15) |
| E2E | 324 pass in 27 suites (baseline 259, +65) |
| DB | 124 pass in 14 suites (baseline 119, +5) |
| **Total** | **538 passing, 0 failing** (baseline 453) |
| `npm audit --omit=dev` | 0 vulnerabilities |
| Docker | postgres and redis healthy |
| `git diff --check` | clean |
| Tracked secrets/uploads | none |

Two runs of the e2e suite were affected by my environment, not by the code: one run was killed after it stalled with no output for ~40 minutes (before the final fixes were verified by targeted runs), and the final complete run passed. Nothing was committed or pushed. The app is not linked to NestJS Observe.

## Findings and what changed
1. **Email change (new).** `POST /v1/auth/email/change/request|confirm`; table `email_change_requests` (forward migration `EmailChange`, hash-only token, one pending per user, bound to account + current + intended address). Step-up required to request; new mailbox must confirm; account email, identity, sessions and refresh tokens change atomically; Google identities untouched; old address notified; protected mail delivery (encrypted token and recipient, scrubbed after delivery). 13 e2e + 5 DB tests. Flow description in `docs/security/authentication-api.md`.
2. **Image processing.** The old check validated structure only, so a JPEG with corrupt pixel data was accepted. Now every upload is fully decoded and re-encoded with sharp 0.35.6, metadata (EXIF/GPS/ICC/XMP) removed, orientation applied, output re-verified, only sanitised bytes stored. Concurrency 2 and queue 8, otherwise `503`. 21 e2e + 13 unit tests. `scan_status` stays `skipped`: re-encoding is not malware scanning.
3. **Orphan cleanup.** `reapOrphans()` is now scheduled by `ProfilePictureCleanupService`: disabled by default, advisory-lock protected, 24 h grace, bounded batches, three passes (retired objects, untracked objects, dangling rows), backoff and graceful shutdown. 13 e2e tests. Found and fixed a starvation flaw (already-purged rows were reselected forever).
4. **Deactivation.** Rules re-derived from the real status values (`refund_pending` now counts as a refund in progress; `pending_payment` is its own labelled blocker; terminal records never block). 21 e2e tests cover every blocker/non-blocker, multiple blockers, step-up, revocation, deletion request while blocked, rollback, concurrent requests and a 12-round booking-vs-deactivation race. Locking contract for Phases 13/14 in `account-lifecycle.md`.
5. **Lifecycle events and outbox.**
   * Defect: consent events passed `version: <document version>` which overwrote the contract `version: 1`. Renamed to `documentVersion`; the envelope is now written last so data can never override it.
   * Defect (latent, would have appeared when enabling the dispatcher): the only outbox worker completed any job it did not recognise, silently discarding events. Now `OutboxConsumerRegistry` declares consumers; the dispatcher publishes only routed types, so unconsumed events stay `pending` in PostgreSQL (no attempts, no Redis, no retry loop); registering a consumer makes them eligible automatically. The router fails unroutable jobs visibly. Redis retention is bounded for every type. New partial index via migration `OutboxRoutingIndex`. 8 e2e tests.
6. **Static consistency:** one `UPDATE ... RETURNING` in the new email-change code was not wrapped in `returnedRows`; caught by the existing static test and fixed.
7. **Legal/privacy:** unchanged and re-verified by the existing consent, legal and admin suites (published-only public access, unpublished rejected, append-only history, no automatic marketing grant, deletion requests recorded, admin PII behind permissions). Vehicle category and accessibility preferences remain excluded.

## Explicit confirmations requested
* **Sharp on Linux.** *Documented*: sharp 0.35.6 ships prebuilt binaries for linux glibc and musl, the lockfile contains them. *Actually executed*: `npm i sharp@0.35.6` and a JPEG encode inside `node:24-slim` (glibc) and `node:24-alpine` (musl) containers succeeded earlier in this pass. *Not executed*: the application or test suite on Linux, and the project's real image: the repository Dockerfile is empty. Re-run an encode/decode smoke test in the real image when it exists.
* **Concurrency and memory.** Concurrency (2 running, 8 queued, then 503) and slot release are enforced and tested. Memory is bounded by design (16 Mpx cap, about 64 MB decoded per image, at most 2 at once) but **peak memory was not measured**.
* **Cleanup disabled by default / safe when enabled.** Default `false` in validation and `.env.example`. Enabled-behaviour tests: grace, referenced-file safety, other categories untouched, concurrent runs, repeated runs, missing files, failure and retry.
* **Unconsumed events stay pending; become eligible on registration:** tested (`lifecycle-events.e2e-spec.ts`).
* **Authentication email delivery unaffected:** the auth-mail consumer declares its five event types, so the scheduler publishes them; the existing mail, retention, worker start/stop and redaction tests pass. With `AUTH_MAIL_WORKER_ENABLED=false` the types are still dispatched but no worker runs in that process (a parse bug in that flag, string `'false'` treated as true, was fixed).
* **`documentVersion` does not overwrite the contract version:** asserted for every event.
* **Fresh initialisation and rollback/reapply:** the DB suite recreates a disposable database, applies all 24 migrations, reverts every domain migration, checks only the outbox table remains with its data, and re-applies them. Passed.

## Dependency: sharp 0.35.6
Apache-2.0, Node >= 20.9, prebuilt libvips (`@img/sharp-*` optional packages), no compiler. Windows x64 verified by the full suite; Linux glibc/musl by the encode check above. Audit: 0 vulnerabilities. Details in `profile-picture-management.md`.

## Database changes
`EmailChange` (table, two CHECK extensions) and `OutboxRoutingIndex` (index only). Earlier migrations untouched; spec, entities, docs regenerated; generator deterministic.

## Remaining production requirements
JWT signing keys, MFA key, SMTP, Google client IDs, `AUTH_EMAIL_LINK_BASE_URL`, trusted proxy, CORS origins (Phase 9 checklist); live Google/SMTP never tested; enable `PROFILE_PICTURE_CLEANUP_ENABLED`; real Dockerfile plus Linux smoke test; outbox retention/purge policy; document malware scanning (Phase 11).

## Remaining business and legal decisions
Deactivation blocker rules (provisional); mobile-only accounts adding/changing email; vehicle category and accessibility preferences; legal document authoring and publication; retention periods, erasure rules, privacy-law claims.

## Phase 11 readiness
Nothing here blocks Phase 11. Phases 13 and 14 must follow the booking/payment locking contract, and Phase 11 must review malware scanning before document uploads go live.
