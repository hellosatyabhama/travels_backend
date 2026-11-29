# Architecture decisions (Phase 8)

| # | Decision | Reason |
|---|---|---|
| D1 | One PostgreSQL database, modular monolith | Strong consistency for money and inventory; no distributed transactions |
| D2 | Schema defined once in a DSL that emits both SQL migrations and TypeORM entities | Prevents entity/schema drift across 163 tables; a test still verifies the result against the live schema |
| D3 | `TEXT` plus named `CHECK` for enumerations | Value changes are ordinary migrations; generated TS unions keep the code in step |
| D4 | Money as `bigint` minor units with a currency column; native `bigint` in code | No floating point; transformer throws on unsafe numbers |
| D5 | Concrete resources (vehicle, driver) use one `availability_blocks` table with a GiST exclusion constraint; category capacity uses a lockable pool, holds and reservations | The database, not application code, rejects overlaps; capacity needs a count, which exclusion constraints cannot express |
| D6 | Exact peak-concurrency capacity calculation inside a function that locks the pool row | Prevents overselling with partially overlapping windows |
| D7 | `users` separate from `auth_identities`; no automatic merging | Avoids account takeover through unverified email matches |
| D8 | Roles carry `account_type` | Staff roles cannot reach public accounts even through a bug |
| D9 | Gap-free invoice numbers from a row-locked sequence table (not a PostgreSQL sequence) | Regulatory gap-free requirement; sequences leak values on rollback |
| D10 | Append-only and locked-status triggers on financial, audit and identity-event tables | Corrections are new rows |
| D11 | `geometry(…,4326)` columns with a functional `geography` GiST index | Cheap bounding-box and polygon operations plus accurate distances |
| D12 | `driver_locations` partitioned monthly with a default partition | Cheap retention and bounded index size |
| D13 | Reuse the existing outbox | Atomic domain write and event; notifications reference it with `SET NULL` |
| D14 | Reference seeds contain no commercial values | Prices, fees, tax and legal text are business decisions |

## Documented deviations from the original entity suggestions

| Suggested | Delivered | Why |
|---|---|---|
| `stored_files`, `file_access_records` in the uploads batch | Created in migration 2 | Customers and fleet reference files, so they must exist first |
| `customer_emergency_contacts` | single `emergency_contacts` | Same shape needed for drivers and customers |
| `vehicle_availability`, `availability_exceptions` | `availability_blocks` | One structure, one exclusion constraint |
| `pricing_rules` | `tariff_rules` and `surcharge_rules` | Different lifecycles and validity |
| `idempotency_records` under a module | `src/infrastructure/idempotency` | Shared infrastructure |
| Channel flags on users | only in `notification_preferences` | Single source of truth |
