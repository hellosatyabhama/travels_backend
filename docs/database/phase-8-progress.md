# Phase 8 progress

Status: **complete for Phase 8 scope; final review verdict PASS WITH DEFERRED NON-BLOCKING ITEMS** (see [phase-8-final-review.md](phase-8-final-review.md)). All verification commands below passed on 2026-11-30. Phase 9 (authentication APIs) is not started.

## Schema counts (computed from the live database, see `schema-stats.json`)

| Item | Count |
|---|---|
| Application tables (excl. `schema_migrations`) | 164 |
| TypeORM entities | 164 (163 generated plus `OutboxEvent`) |
| Foreign keys | 378 |
| Check constraints | 595 |
| Exclusion constraints | 14 |
| Indexes | 691 (8 spatial GiST; generated docs report 692 because they include `spatial_ref_sys`) |
| Application triggers (`public` schema) | 187 |
| PL/pgSQL functions | 25 |
| Migrations applied | 20 (1 pre-existing, 16 domain, `HardenSchema`, `AuthReadiness`, `PartitionTimezone`) |
| Seeded roles / permissions / role-permission mappings | 9 / 108 / 315 |

## Batches

| Batch | Result |
|---|---|
| 8.0 Foundations: bigint transformer, money utility, GeoJSON type, generator | Done |
| 8.1–8.14 Domain migrations and entities (migrations 1–15) | Done |
| 8.15 Cross-domain constraints, late FKs, functions (migration 16) | Done |
| Seeds, factory, env validation | Done |
| Database integration suite | 102 tests in 11 suites, all passing (62 in 6 at the first review) |
| Documentation | Generated and hand-written sets complete |

## Verification run

| Check | Result |
|---|---|
| `npm run build` | passed |
| `npm run migration:show` (dev) | all 20 applied |
| Clean-database migration | passed (test database rebuilt from scratch on every `test:db`) |
| Rollback and reapply (isolated DB) | passed |
| `npm test -- --runInBand` | 7 suites, 43 tests passed |
| `npm run test:e2e -- --runInBand` | 4 suites, 24 tests passed |
| `npm run test:db` | 11 suites, 102 tests passed |
| `npm run db:generate:check` | 313 files deterministic and current |
| Spec versus live schema, entity versus live schema | no differences |
| `npm run seed` twice on dev | both succeed; the second inserts nothing new |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `docker compose ps` | postgres and redis healthy |
| `git diff --check` | clean |
| Outbox, health endpoints, private storage | e2e and unit tests passed |

## Defects found by tests and fixed during the phase

- Migration SQL lost backslashes inside TypeScript template literals (the E.164 regex became invalid). The generator now escapes backslashes, backticks and `${`. Migrations were regenerated and the dev database reverted and reapplied before any shared use.
- Spatial columns were `geography`; they are now `geometry(…,4326)` with a functional `geography` GiST index, which validates coordinate ranges instead of silently coercing them.

## Pre-Phase-9 review

First pass: [architecture-review.md](architecture-review.md). `HardenSchema` corrected the ledger currency check, dropped 10 redundant checks and 3 unneeded spatial indexes, and pinned `search_path` on all functions.

Final pass: [phase-8-final-review.md](phase-8-final-review.md). `AuthReadiness` added the mobile ownership model, identity and token integrity triggers and partner-authority consistency; `PartitionTimezone` made partition bounds independent of the session time zone; `IdempotencyModule` registered the idempotency repository; the generator gained frozen migrations, a determinism check and a spec-to-database verifier; applied migrations are protected by a hash lock.

## Known limitations and follow-ups

Classified in full in [phase-8-final-review.md](phase-8-final-review.md#outstanding-requirements). Summary:

1. **Blocking Phase 9:** none.
2. **Awaiting business confirmation** (nothing fabricated): tariffs, cancellation fees, commissions, platform fees, GST treatment, payout schedules, service coverage and pool sizes, legal and policy text, notification copy, retention periods, SOS workflow, split payments across bookings, whether gap-free invoice numbering is legally required, general ledger versus export.
3. **Deferred:** authentication endpoints and policy (Phase 9), `PartnerAccessService` (Phase 9), idempotency interceptor, partition creation and retention jobs plus a create-then-attach partition function (Phase 16), accounting integration (Phase 18), dashboards and reports.
4. **Mandatory before production:** database roles and the privilege test, key management for MFA and licence encryption, TLS, backups and a restore drill, load testing, privileged-access auditing.
