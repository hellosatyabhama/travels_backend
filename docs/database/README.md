# SB Travels database architecture (Phase 8)

Single PostgreSQL 16 database with PostGIS 3.5, `btree_gist`, `pgcrypto` and `citext`, accessed through TypeORM 1.1.3 from a NestJS modular monolith. This phase delivers schema, entities, migrations, seeds, database integration tests and documentation. **No Phase 9 authentication APIs are implemented.**

## Layout

| Path | Purpose |
|---|---|
| `src/database/migrations/` | 16 domain migrations plus the pre-existing outbox migration |
| `src/modules/<module>/entities/` | TypeORM entities, one folder per owning module |
| `src/modules/<module>/enums/` | Generated `const` objects and union types for TEXT+CHECK enums |
| `src/database/seeds/` | Idempotent reference seeds and dev-only fixtures |
| `src/database/factories/` | Raw-SQL test factory (bypasses services on purpose) |
| `src/database/transformers/bigint.transformer.ts` | Native `bigint` for money columns |
| `src/common/money/` | Safe minor-unit arithmetic (`toMinor`, `applyBps`, `sumMinor`) |
| `scripts/db-gen/` | Schema-as-DSL generator producing migrations and entities from one spec |
| `scripts/db-docs/` | Documentation generator reading the live schema |
| `test/database/` | Database integration suite (`npm run test:db`) |

## Generated documents (do not edit by hand)

Run `npm run db:docs` after any migration. Counts below are in `schema-stats.json`.

- [Master ERD](master-erd.md), [entity inventory](entity-inventory.md), [data dictionary](data-dictionary.md)
- [Indexing strategy](indexing-strategy.md), [constraints and invariants](constraints-and-invariants.md)
- Domain documents: [identity](domains/identity.md), [customers](domains/customers.md), [catalogue](domains/catalogue.md), [fleet](domains/fleet.md), [pricing](domains/pricing.md), [quotations](domains/quotations.md), [bookings](domains/bookings.md), [inventory](domains/inventory.md), [payments](domains/payments.md), [trips](domains/trips.md), [billing](domains/billing.md), [support](domains/support.md), [notifications](domains/notifications.md), [administration](domains/administration.md)

## Hand-written documents

[Migration strategy](migration-strategy.md) · [Seed data](seed-data.md) · [Testing strategy](testing-strategy.md) · [Data retention](data-retention.md) · [Requirements traceability](requirements-traceability.md) · [Architecture review](architecture-review.md) · [Phase 8 final review](phase-8-final-review.md) · [Financial and inventory integrity](financial-inventory-integrity.md) · [Ledger architecture](ledger-architecture.md) · [Partition management](partition-management.md) · [Phase 8 progress](phase-8-progress.md) · [Authentication architecture](../security/authentication-architecture.md) · [Database security](../security/database-security.md) · [Domain dependencies](../architecture/domain-dependencies.md) · [Transaction boundaries](../architecture/transaction-boundaries.md) · [Architecture decisions](../architecture/architecture-decisions.md)

## Conventions

- Plural `snake_case` tables, singular `snake_case` columns, explicit constraint and index names (`pk_`, `fk_`, `uq_`, `ck_`, `ex_`, `ix_`, `gx_`), all at most 63 characters.
- UUID primary keys (`gen_random_uuid()`), `created_at`/`updated_at` as `timestamptz`, `updated_at` maintained by trigger.
- Money is `bigint` minor units (paise) with an ISO 4217 `currency` column. Percentages are basis points. Never floats.
- Enumerations are `TEXT` plus a named `CHECK`, not native enums, so values can be added in a normal migration without `ALTER TYPE` limitations.
- Geometry is `geometry(<type>, 4326)` with a GiST index. Distance work casts to `geography`.
- Soft delete (`deleted_at`) only where identifiers must be reusable or history retained; financial and audit rows are append-only or non-deletable by trigger.
- `synchronize`, `migrationsRun` and `dropSchema` are `false`. Schema changes happen only through migrations.

## Commands

| Command | Effect |
|---|---|
| `npm run migration:run` / `migration:show` / `migration:revert` | Apply, list, revert (existing scripts) |
| `npm run seed` | Production-safe reference data (idempotent) |
| `npm run seed:dev` | Reference data plus clearly labelled dev fixtures (refuses in production) |
| `npm run db:generate` | Regenerate migrations and entities from `scripts/db-gen/spec` (only before a migration is applied anywhere shared) |
| `npm run db:docs` | Regenerate the generated documents from the connected database |
| `npm run test:db` | Rebuild the isolated test database and run the database suite |
