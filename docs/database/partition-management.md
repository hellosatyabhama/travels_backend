# `driver_locations` partition management

`driver_locations` is the only partitioned table: high-volume, append-only GPS points, range-partitioned by `recorded_at`. `driver_location_latest` (one row per driver) serves "where is the driver now" and is not partitioned.

**Status:** schema, creation function and default partition exist. **No scheduled job exists and none is added in Phase 8.** The implementation plan for Phase 16 is below. Retention periods are placeholders until the business approves them (see [data-retention.md](data-retention.md)).

## Layout

| Item | Value |
|---|---|
| Key | `RANGE (recorded_at)` (`timestamptz`) |
| Interval | one calendar month |
| Boundaries | **midnight UTC** on the first of the month, lower bound inclusive, upper bound exclusive |
| Naming | `driver_locations_YYYYMM` (for example `driver_locations_202612`) |
| Default | `driver_locations_default` receives any row outside every existing range |
| Primary key | `(id, recorded_at)` (the partition key must be part of it) |
| Foreign keys | to `driver_profiles`, `trips`, `tracking_sessions`, all `ON DELETE RESTRICT`, inherited by each partition |
| Seeded partitions | previous month through three months ahead, created by the migration relative to the migration date |

`fn_create_driver_location_partition(p_month date)` creates the month containing `p_month` (idempotent via `IF NOT EXISTS`) and returns its name. Since migration `PartitionTimezone` the function always builds the bounds as UTC midnight. Before that fix the bounds followed the session `TimeZone`, so a maintenance session in `Asia/Kolkata` would have produced bounds at 18:30 UTC, which collide with or leave a gap against UTC partitions. Tested in `partitions.db-spec.ts`.

## The default partition and why it matters

A row whose `recorded_at` has no partition lands in the default partition, so ingestion never fails because maintenance was late. The cost:

- **Creating a partition over rows already in the default partition fails.** PostgreSQL must verify that no default row belongs to the new range, and it raises an error if one does. The failure is safe (nothing changes) but blocks the creation until the rows are moved.
- **Creating a partition scans the default partition** while holding an `ACCESS EXCLUSIVE` lock on it (and a lock on the parent), so a large default partition makes creation slow and blocks inserts that route to it. Keep it empty.

So the default partition is a safety net, not a store. Monitoring must alert when it is non-empty.

## Creation schedule (Phase 16)

Run daily (idempotent) from a single instance (`@nestjs/locks`, per the AGENTS guidance), creating the next **3 months** ahead, with an alert if fewer than 2 future months exist. Use a dedicated maintenance role (see [database-security.md](../security/database-security.md)); never the application runtime role.

Session settings for the job: `SET lock_timeout = '5s'` and `SET TimeZone = 'UTC'`. `CREATE TABLE ... PARTITION OF` takes an **`ACCESS EXCLUSIVE` lock on the parent** (PostgreSQL documents this), which blocks every insert and select on `driver_locations` while it waits and runs. It must be short and must fail rather than queue behind a long transaction: with the lock timeout a blocked attempt gives up and the next daily run retries. Creating the table standalone and then `ATTACH PARTITION` (which takes only `SHARE UPDATE EXCLUSIVE` on the parent) is the lower-impact route and is what the Phase 16 job should prefer. Because `fn_create_driver_location_partition` uses `PARTITION OF`, Phase 16 should add a forward migration changing it to create-then-attach before the job goes live; until then the lock is acceptable only because creation is quick and rare.

## Draining the default partition safely

Use when rows already sit in the default partition for a month that needs a partition. Never run `INSERT ... SELECT` into the new partition after attaching; that fails the default check.

1. Create a standalone table with the same shape: `CREATE TABLE driver_locations_YYYYMM (LIKE driver_locations INCLUDING ALL)`.
2. Move the rows in one transaction: `WITH moved AS (DELETE FROM driver_locations_default WHERE recorded_at >= :from AND recorded_at < :to RETURNING *) INSERT INTO driver_locations_YYYYMM SELECT * FROM moved`.
3. Add a `CHECK (recorded_at >= :from AND recorded_at < :to)` constraint, `NOT VALID` then `VALIDATE`, so `ATTACH` can skip its own scan.
4. `ALTER TABLE driver_locations ATTACH PARTITION driver_locations_YYYYMM FOR VALUES FROM (:from) TO (:to)`. This still re-checks the default partition for conflicting rows; with step 2 done there are none.
5. For a very large month, batch step 2 by day to keep the transaction and lock time short, and attach last.

Tested end to end (small data) in `partitions.db-spec.ts`: copy, attach, and the row is found in the new partition.

## Retention and archival

Business approval required for every number; the plan assumes the mechanism, not the values.

- **Detach, don't delete.** Retire a month with `ALTER TABLE driver_locations DETACH PARTITION driver_locations_YYYYMM CONCURRENTLY` (PostgreSQL 14+, cannot run inside a transaction block), then archive, then `DROP TABLE`. This avoids a long `DELETE` and the table bloat that follows.
- **Archive before drop** (export to the private object store as compressed files or Parquet) if the retention policy keeps raw tracks for disputes. Trips with an open safety incident or dispute must be excluded from retirement ([APP] check before detaching).
- Pending business decisions: how long raw GPS is kept, whether and how it is downsampled, and the legal basis for retention of location data. Do not hardcode.

## Monitoring (to wire in Phase 16)

| Signal | Alert when |
|---|---|
| Rows in `driver_locations_default` | greater than zero |
| Number of future monthly partitions | fewer than 2 |
| Creation job last success | older than 36 hours |
| Largest partition size and growth | beyond a capacity threshold set from real traffic |
| Partition count | unexpectedly high (a runaway job) |

## Permissions

Creating, attaching, detaching and dropping partitions needs ownership of the table, so it belongs to the migration or maintenance role, never the runtime role. The creation function is not `SECURITY DEFINER` (a review finding: there are none in this schema). Execute it as the maintenance role.

## Failure and recovery

| Failure | Effect | Recovery |
|---|---|---|
| Job did not run for a month | rows go to the default partition; ingestion continues | create the partition after draining the default (above); backfill is automatic through the drain procedure |
| Creation fails with "default partition would be violated" | nothing changes | drain, then retry |
| Wrong-bounds partition created (old function) | gap or overlap | detach, drain into correct partitions, drop; not expected after `PartitionTimezone` |
| `DETACH ... CONCURRENTLY` interrupted | partition left in "detach pending" | finish with `ALTER TABLE ... DETACH PARTITION ... FINALIZE` |
| Partition dropped by mistake | data loss for that month | restore from backup; hence archive first |

## Phase 16 implementation plan

1. Nest module with a scheduled service (`@nestjs/schedule`) guarded by `@nestjs/locks` so only one instance runs.
2. Daily `ensureFuturePartitions(months = 3)` calling `fn_create_driver_location_partition` through the maintenance connection.
3. `drainDefault()` as an operator command, not automatic.
4. Metrics and alerts from the table above.
5. Retention job gated by a feature flag that stays off until the business signs the retention periods; archive step before drop.
6. Integration tests against the isolated test database: ahead-of-time creation, drain with data, timezone independence (already covered), detach and archive.


## Phase 16 additions (migration 1796004300000)
* `fn_ensure_driver_location_partitions(p_months_ahead int)` (0..12) creates only missing future months: advisory-locked, `lock_timeout 5s`, UTC bounds, idempotent, no DROP/DETACH/DELETE/TRUNCATE (asserted by a test). It fails atomically, moving nothing, if the default partition holds rows for a month it must create.
* `fn_driver_location_default_rows()` returns the default-partition row count (pre-flight/alerting).
* A per-session, per-event unique rule cannot be a unique index (the partition key must be in it), so it is a trigger; see `docs/tracking/location-storage-and-partitioning.md`.
* Retention is still undefined and no destructive procedure is automated. Row triggers are cloned to partitions; counts of triggers must filter `tgparentid = 0`.
