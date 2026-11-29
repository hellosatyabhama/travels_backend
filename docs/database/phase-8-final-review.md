# Phase 8 final review

Date: 2026-11-30. Scope: the database foundation (schema, migrations, seeds, tests, documentation) before Phase 9. Companion documents: [architecture-review.md](architecture-review.md) (first pass: complexity, triggers, indexes), [phase-8-progress.md](phase-8-progress.md), [financial-inventory-integrity.md](financial-inventory-integrity.md), [ledger-architecture.md](ledger-architecture.md), [partition-management.md](partition-management.md), [authentication architecture](../security/authentication-architecture.md), [database security](../security/database-security.md).

## Readiness assessment

**PASS WITH DEFERRED NON-BLOCKING ITEMS**

Authentication persistence, migration integrity, schema consistency, financial integrity and the regression suites all pass. Nothing listed under "Blocking Phase 9" remains open. The deferred items are listed with owners below.

## Completed corrections

### The five `HardenSchema` corrections (migration `1796001700000`, applied to dev and test)

1. **Per-currency journal balance.** `fn_check_journal_balance` compared one grand total, so debits in INR and credits in USD "balanced". It now balances each currency separately.
2. **Ten redundant money checks dropped.** The `ck_<table>_amount_minor_fmt` checks duplicated the non-negativity checks.
3. **Three unneeded spatial indexes dropped** (`customer_addresses`, `search_requests` pickup, `booking_stops`); no query uses them.
4. **`search_path` pinned** (`public, pg_temp`) on every `fn_*` function.
5. **Generator and spec aligned** so these corrections are part of the final intended schema.

### Additional corrections from this review

| Correction | Where |
|---|---|
| `idempotency_records` registered: `IdempotencyModule` (`forFeature` plus export), imported in `AppModule`, injection and uniqueness tested | `src/infrastructure/idempotency` |
| **Mobile ownership model**: `mobile_verification_method`, verification pair check, `contact_required` status, `contact_claim_released` event | migration `AuthReadiness` |
| **Identity integrity triggers**: immutable `user_id`/`provider`/`provider_subject`; email and mobile identity subjects must mirror the account claim; Google blocked for staff and fleet partners | `AuthReadiness` |
| **Verified contact cannot change in place** | `AuthReadiness` |
| **Reset tokens require a verified email**; verification tokens must match the account email | `AuthReadiness` |
| **Partner authority consistency**: partner-scoped role needs an active membership; membership cannot end while the role is active; members must be `fleet_partner` accounts | `AuthReadiness` |
| **Partition boundaries made timezone-independent** (previously followed the caller's `TimeZone`) | migration `PartitionTimezone` |
| Generator safety: frozen migrations, marker-only cleanup, identifier validation, SQL escaping, `--check` mode | `scripts/db-gen` |
| Migration immutability lock (SHA-256 per file) with a test | `migrations.lock.json`, `migration-lock.spec.ts` |
| Spec-versus-live-schema verifier (including normalised function bodies) | `spec-consistency.db-spec.ts` |
| Test-only fix: seed test asserted empty tables that other suites legitimately commit to; it now asserts on the seed code | `fleet-seeds-outbox.db-spec.ts` |

A suspected defect was investigated and **not** changed: the allocation trigger checks one allocation against its capture, not a cumulative sum. The unique index allows exactly one allocation per capture, so a cumulative check is unnecessary. This means split payments across bookings are unsupported (see outstanding items).

## Final statistics (live development database, `public` schema, extension objects excluded)

| Item | Count |
|---|---|
| Application tables (excl. `schema_migrations`) | 164 |
| TypeORM entities | 164 (163 generated plus `OutboxEvent`) |
| Applied migrations | 20 (outbox, 16 domain, HardenSchema, AuthReadiness, PartitionTimezone) |
| Foreign keys | 378 |
| Check constraints | 595 |
| Exclusion constraints | 14 |
| Indexes | 691 (excl. the PostGIS `spatial_ref_sys`; the generated docs count 692 with it) |
| Spatial indexes (geometry/geography GiST) | 8 |
| Other GiST indexes | 14 exclusion-backing and 3 range-overlap |
| Application triggers | 187 |
| Application functions (`fn_*`) | 25 |
| `driver_locations` partitions | 6 (5 monthly plus default) |
| Seeded roles | 9 |
| Seeded permissions | 108 |
| Seeded role-permission mappings | 315 |
| `SECURITY DEFINER` functions | 0 |
| Functions without pinned `search_path` | 0 |
| Tables without a primary key | 0 |

Generated table counts in `schema-stats.json` (165 tables, 692 indexes) include `schema_migrations` and `spatial_ref_sys` respectively; the table above states the difference. The 188th trigger seen on a raw catalog query is the PostGIS topology `layertrigger`, excluded.

## Verification results

| Check | Result |
|---|---|
| `npm run build` | passed |
| `npm run migration:show` | all 20 applied on dev |
| `npm test -- --runInBand` | 7 suites, 43 tests passed |
| `npm run test:e2e -- --runInBand` | 4 suites, 24 tests passed |
| `npm run test:db` | **11 suites, 102 tests passed** (baseline was 62 in 6 suites) |
| `npm run seed` twice on dev | both succeed; second run inserts nothing new |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `docker compose ps` | postgres and redis healthy |
| `git diff --check` | clean |
| `git status --short` | changes uncommitted (184 entries); nothing committed or pushed |
| Fresh database migration | passed (test DB dropped and rebuilt every run) |
| Rollback and reapply | passed on the isolated test DB; dev DB never reset |
| Entity-to-DB consistency | passed (`schema.db-spec.ts`) |
| Spec-to-DB consistency | passed (`spec-consistency.db-spec.ts`) |
| Deterministic generation | `db:generate:check`: 313 files identical |
| Idempotency repository injection | passed (`idempotency.db-spec.ts`) |
| Health endpoints | liveness and readiness e2e passed |
| Outbox behaviour | e2e passed (dispatch, rollback with the transaction, no duplicate dispatch, BullMQ job) |
| Private storage | unit tests passed (traversal, signature, size, extension, MIME); `/storage/` ignored by Git |

Differences found between generator, migrations and live schema: **none remain.** The verifier initially reported three classes of difference; all were verifier gaps (generated range columns carry no `NOT NULL`, constraint triggers also appear in `pg_constraint`, one function is declared in a table `sql` block), not schema defects, and were fixed in the verifier.

Failures seen and fixed during the run: two overlapping test runs dropped the test database under each other (operator error, not a defect; only one run at a time is supported, since global setup recreates the database); a moved spec file was picked up as a migration; three tests encoded wrong assumptions about the schema and were corrected.

## Architecture decisions

| Topic | Decision |
|---|---|
| Identity and linking | A user is claims; `auth_identities` are login methods keyed by immutable provider subject. No email-based linking or merging; linking is an explicit authenticated action |
| Mobile ownership | An unverified mobile is a claim. It is never used for recovery. A verified owner may displace an **unverified** claim through a defined transaction; displacing a verified claim needs an admin decision. SMS OTP stays disabled |
| Partner-scoped authorization | `fleet_partner_users` is the authoritative membership; `user_roles.partner_id` is the permission grant. Database triggers keep them consistent. Phase 9 must funnel all writes and scope resolution through a single `PartnerAccessService` |
| Idempotency | Persistence only: `idempotency_records` with unique `(scope, actor, key)` and an injectable repository. No middleware or interceptor yet |
| Inventory concurrency | Pool row lock plus exact peak counting; exclusion constraints for drivers and vehicles; reschedule keeps the original until the replacement swap commits in one transaction |
| Financial consistency | bigint paise; locking triggers for allocations and refunds; deferred totals and per-currency balance checks; append-only history and snapshots |
| Invoice numbering | Gap-free via a row-locked counter. Cost: issuance is serialised per sequence; issue the number last, short transactions, `lock_timeout` |
| Ledger | Operational financial subledger, not a general ledger; no chart of accounts invented; accounting integration deferred to Phase 18 |
| Partitions | Monthly UTC range partitions, default partition as a safety net kept empty; creation job and retention in Phase 16 |
| Database privileges | Owner, migrator, runtime, read-only and ops roles; the runtime role owns nothing and has no `TRUNCATE`, DDL or trigger rights, which protects append-only tables without `TRUNCATE` triggers |
| Index maintenance | No index removed without evidence; the review dropped 3 and left the rest; revisit with real query plans after launch traffic |

## Outstanding requirements

### Blocking Phase 9

None.

### Deferred to a specific phase

| Item | Phase |
|---|---|
| Authentication endpoints, password hashing parameters, breached-password check, lockout and rate limits, session lifetimes, Google token verification, SUPER_ADMIN bootstrap | 9 |
| `PartnerAccessService` as the single writer of partner membership and partner-scoped roles | 9 |
| Admin-assisted mobile conflict resolution workflow and audit entry | 9 |
| Idempotency middleware or interceptor that uses `idempotency_records` | 9 or the first API that needs it |
| Scheduled partition creation, drain tooling, monitoring, retention job; change `fn_create_driver_location_partition` to create-then-attach to avoid the parent `ACCESS EXCLUSIVE` lock | 16 |
| Scheduler for `fn_reclaim_expired_holds` | 16 |
| Reports and dashboards (ADM-03, ADM-07) as read models | later reporting phase |
| Accounting integration, chart of accounts, GST ledger, commission recognition, period close | 18 |

### Mandatory before production

| Item |
|---|
| Create the database roles (owner, migrator, runtime, read-only, ops) and move the application to the runtime role, with the privilege test described in [database-security.md](../security/database-security.md) |
| Encryption key custody (KMS) for MFA secrets and licence numbers; key rotation procedure |
| TLS to the database, encrypted volumes and backups, restore drill |
| Load testing (NFR-01) and index review against real query plans |
| `pgaudit` or equivalent for privileged access |

### Awaiting business confirmation

| Item |
|---|
| Tariffs, cancellation fees, commissions, platform fees, GST treatment, payout schedules (none are seeded) |
| Whether one capture may pay several bookings (the model currently allows one allocation per capture) |
| Whether gap-free invoice numbering is a legal requirement (decides whether the serialisation cost must be kept) |
| Retention periods for GPS history, audit data and personal data |
| Service coverage, inventory pool sizes, legal and policy text, notification copy, SOS response workflow |
| Whether finance needs a general ledger or an export to external accounting |
