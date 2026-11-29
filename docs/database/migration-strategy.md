# Migration strategy

## Ordering

| # | Migration | Timestamp | Contents |
|---|---|---|---|
| 0 | CreateOutboxEvents | 1795960800000 | Pre-existing transactional outbox (untouched) |
| 1 | IdentityAccess | 1796000100000 | extensions, shared functions, users, auth identities, credentials, sessions, refresh tokens, MFA, roles, permissions |
| 2 | PlatformFiles | 1796000200000 | `stored_files`, `file_access_records` (pulled forward: customers and fleet reference them) |
| 3 | CustomersConsent | 1796000300000 | customer profiles, addresses, emergency contacts, consent |
| 4 | GeographyCatalogue | 1796000400000 | countries, states, cities, service areas, places, routes, packages, vehicle categories |
| 5 | FleetDriversVehicles | 1796000500000 | partners, vehicles, drivers, documents, assignments of drivers to vehicles |
| 6 | PricingPolicies | 1796000600000 | tariffs, surcharges, taxes, commissions, promotions, policy versions |
| 7 | SearchQuotes | 1796000700000 | searches, quotes, quote fare snapshots |
| 8 | BookingsInventory | 1796000800000 | bookings, fare snapshots, availability blocks, inventory pools/holds/reservations |
| 9 | BookingChangesCancellations | 1796000900000 | change requests, cancellations |
| 10 | PaymentsRefunds | 1796001000000 | orders, transactions, allocations, refunds, reconciliation, webhooks |
| 11 | DispatchTripsTracking | 1796001100000 | dispatch, assignments, trips, partitioned `driver_locations` |
| 12 | BillingEarningsPayouts | 1796001200000 | invoices, ledger, earnings, payouts |
| 13 | SupportSafetyReviews | 1796001300000 | tickets, SOS, reviews |
| 14 | Notifications | 1796001400000 | templates, preferences, deliveries, device tokens |
| 15 | AdministrationAuditCms | 1796001500000 | audit, settings, CMS, enquiries, admin |
| 16 | CrossDomainConstraints | 1796001600000 | cross-domain functions and triggers, all late foreign keys |

Dependencies point backwards only. The four forward references (`user_roles.partner_id`, `availability_blocks.booking_id`, `promotion_redemptions.booking_id`, `inventory_holds.change_request_id`) are created as foreign keys in migration 16.

## Rules

1. Never edit a migration that has run anywhere shared. Add a new one.
2. Each migration runs in one transaction (`migrationsTransactionMode: 'all'`). Mixed-mode statements that cannot run in a transaction (for example `CREATE INDEX CONCURRENTLY`) need a separate migration with its own transaction mode, documented in the file.
3. Every migration has a working `down`. The test suite reverts all domain migrations on a disposable database, asserts only `outbox_events` and `schema_migrations` remain, asserts the outbox row survived, then reapplies.
4. Migrations and entities are generated from the same spec in `scripts/db-gen/spec`, and a test compares entity metadata with the live schema (columns, types, nullability, primary keys, foreign keys and delete behaviour) so they cannot drift.
5. Enum changes: add the value to the `CHECK` in a new migration and to the generated union by editing the spec.
6. Destructive changes (drop column/table) use expand, backfill, contract across separate releases.
7. Test and CI databases are created from migrations only, never from `synchronize`.

## Applying safely

- Only the confirmed local development database and the isolated `*_test` database are targeted from this repository. The test helper refuses destructive operations on any database whose name does not end in `_test` or any non-local host.
- Verbose query logging makes `migration:run` slow on a first run; this is logging overhead, not database time.

## Partitioning

`driver_locations` is range-partitioned by month with a default partition. `fn_create_driver_location_partition(date)` creates future partitions; a scheduled job (Phase 9+) must call it ahead of each month. Until then the default partition absorbs rows, so inserts never fail.

## Integrity controls added in the final review

| Control | How |
|---|---|
| Applied migrations are immutable | `src/database/migrations/migrations.lock.json` holds the SHA-256 of every migration (line endings normalised). `src/database/migration-lock.spec.ts` runs in `npm test` and fails if a locked file changes, a migration has no lock entry, or timestamps are out of order. `npm run db:lock` records a **new** migration and refuses to re-lock a changed one |
| The spec describes the final schema | The 16 domain specs are marked `frozen`: the generator never rewrites their migrations. Later corrections are hand-written forward migrations (`HardenSchema`, `AuthReadiness`, `PartitionTimezone`) and the same SQL is mirrored in the spec, so regenerating entities and docs can never recreate a constraint or index that a forward migration removed |
| Generation is deterministic | `npm run db:generate:check` regenerates in memory and fails on any difference with the files on disk (313 files currently identical) |
| Regeneration cannot overwrite handwritten code | generated entity files carry a marker line and only marked files are cleaned up; frozen migrations are skipped; identifiers are validated by `ident()`; backslash, backtick and `${` are escaped in emitted SQL |
| Spec equals live schema | `test/database/spec-consistency.db-spec.ts` compares tables, columns and nullability, constraints, indexes, triggers and the normalised body of every `fn_*` function between the spec and the freshly migrated test database. It runs in `npm run test:db` |
| Entities equal live schema | `schema.db-spec.ts` checks every TypeORM entity against the catalog |
| Fresh install and rollback | `test:db` rebuilds `sb_travels_test` from nothing on every run; `schema.db-spec.ts` reverts and reapplies migrations on that isolated database. The development database is never reset |

Adding a migration: write it as a new file, mirror the SQL in the spec, run `npm run db:generate`, `npm run db:generate:check`, `npm run test:db`, then `npm run db:lock`.
