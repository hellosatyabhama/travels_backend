# Phase 10 final review — Customer Management

## Implementation summary
All batches 10.0–10.18 are complete. New code is in `src/modules/customers/{self,admin,media,dto}` plus `customer-audit.service.ts`, `customer-context.service.ts`, `customer.constants.ts`; `CustomersModule` is hand-written (`@db-gen:manual`).

**Self-service endpoints (customer):** profile get/patch; profile picture post/get/delete; addresses CRUD + default; preferences; privacy; emergency contacts CRUD; consents list/grant/withdraw; legal acceptances list/accept; deactivate; deletion request create/get/cancel. **Public:** legal documents list/detail. **Admin:** customer list, detail, status change.

**Database:** one forward migration `CustomerPhase10` (`customer_profiles.profile_photo_file_id`, FK `ON DELETE SET NULL`, partial unique index). Spec, entity, lock file updated; applied migrations untouched. **Permissions:** none added (`profile:manage`, `customers:read`, `customers:update`). **Audit actions and outbox events:** see `customer-events.md`.

## Security architecture
* **Ownership:** customer id always from the token; every query scoped; foreign ids 404; non-customers 403.
* **Profile updates:** DTO allow-list + service field map; email, mobile, verification, roles, status are not writable.
* **Images:** JPEG/PNG only; extension+MIME+signature agreement; size/dimension/pixel limits; PNG CRC and bounded inflate; JPEG/PNG metadata (EXIF/GPS) stripped; random keys; private storage; owner-only streaming with `nosniff`/`no-store`; compensation on DB failure; orphan reaper.
* **Consent:** append-only table, explicit actions, no automatic opt-in, mandatory acceptance non-withdrawable, superseded detection.
* **Deactivation:** step-up + confirmation, financial blockers, session/refresh revocation, nothing deleted or cancelled.
* **Admin:** granular permissions, masked list, audited detail, step-up + reason on status change, no role/verification/credential access, parameterised search with allow-listed sort.
* **PII:** audit/outbox carry field names and ids only.

## Verification results (after the Phase 10.19 hardening pass)
| Check | Result |
|---|---|
| `npm run build` | passes |
| `npm run migration:show` | 24 applied, 0 pending (adds `EmailChange`, `OutboxRoutingIndex`) |
| `npm run db:generate:check` | deterministic, 314 files |
| Unit (`npm test -- --runInBand`) | 90 pass in 12 suites (was 75) |
| E2E (`npm run test:e2e -- --runInBand`) | 324 pass in 27 suites (was 259) |
| DB (`npm run test:db`) | 124 pass in 14 suites (was 119); includes fresh initialisation and revert-all/re-apply on a disposable database |
| Total | **538 passing, 0 failing** (baseline 453, +85) |
| `npm audit --omit=dev` | 0 vulnerabilities (with sharp 0.35.6) |
| Docker | PostgreSQL and Redis up and healthy |
| `git diff --check` | clean |
| Migration lock | 24 entries; no earlier hash changed (only a trailing-comma diff) |
| Tracked secrets / uploads | none (`storage/` and `.env` are git-ignored and untracked) |

Nothing was committed or pushed. Details of the hardening pass: `phase-10-security-hardening.md`.

## Outstanding requirements
| Item | Class |
|---|---|
| Preferred vehicle category, accessibility preferences: no schema/requirement | Awaiting business confirmation (not added) |
| Legal documents must be authored and published; no text seeded | Awaiting legal confirmation; mandatory before production |
| Retention periods, erasure rules, privacy-law compliance claims | Awaiting legal confirmation |
| Deactivation blocker rules (provisional; `pending_payment` revisited in Phase 13) | Awaiting business confirmation |
| Staff processing of deletion requests; no automatic erasure | Deferred |
| Outbox events have no consumers; PostgreSQL retention/purge of `outbox_events` undefined | Deferred to Phase 17 (consumers); retention policy mandatory before production |
| No malware scanning (`scan_status='skipped'`); images are fully re-encoded (not a scan). Document scanning reviewed in Phase 11 | Mandatory before production for document uploads |
| Enable `PROFILE_PICTURE_CLEANUP_ENABLED=true` in production | Mandatory before production |
| Dockerfile is empty; sharp not executed on Linux inside the real image | Mandatory before production deployment |
| Name-search index (`pg_trgm`) only after measuring | Deferred |
| Booking and payment creation must follow the locking contract in `account-lifecycle.md` | Binding design input for Phases 13 and 14 (not blocking Phase 11) |
| Email change unavailable to mobile-only accounts; unverified squatter on the target address blocks the change | Deferred / awaiting business confirmation |
| Phase 9 provider items (JWT keys, SMTP, Google IDs, proxy, CORS), live Google/SMTP never tested | Awaiting external provider configuration |

Items closed in 10.19: email change, image decoding and re-encoding, orphan cleanup scheduling, deactivation test coverage for every blocker, dispatcher behaviour for events without consumers.

## Verdict
**PASS WITH DEFERRED NON-BLOCKING ITEMS.** Not claimed production-ready: legal documents, document malware scanning, enabling the orphan job, a real Linux image, outbox retention and provider configuration remain.
