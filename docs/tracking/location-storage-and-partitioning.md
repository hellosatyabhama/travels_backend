# Location storage and partitioning

## Tables (reused, none added)  [Implemented]
| Table | Role |
|---|---|
| `tracking_sessions` | One explicit sharing session per trip and assignment. Binding (driver, vehicle, assignment, trip, consent notice and record) is immutable; `ended` is terminal. |
| `driver_locations` | Durable history, partitioned monthly by `recorded_at` (UTC). PK `(id, recorded_at)`. |
| `driver_location_latest` | One row per driver: the latest accepted position of the **active** session; deleted when the session ends. |

Geography conventions: `geometry(Point,4326)`, GiST index, existing functional geography index for metre-accurate distance.

## Partition facts (verified on the local migrated database)
* Partition key `recorded_at` (timestamptz), range, boundaries at UTC midnight on the first of each month.
* Local partitions `driver_locations_202611` … `driver_locations_202703` on a fresh install today (the seed range moves with the install date) plus `driver_locations_default`. The 16.0 development database held `202610` … `202702`, so rows would fall into the default partition from 1 March 2027.
* A point at the exact boundary belongs to the **new** month; one microsecond earlier to the previous month, independent of the session time zone (tested with `TimeZone = 'Asia/Kolkata'`).
* A point beyond every partition lands in `driver_locations_default`. Creating the missing month while default holds rows for it **fails** (PostgreSQL validates the default partition) and nothing is moved.
* Indexes and constraints are partitioned-parent objects; row triggers are cloned to each partition (the hardening test counts parent triggers only: `tgparentid = 0`).
* Unique indexes must include `recorded_at`, so they cannot enforce per-session event uniqueness; the trigger does (D-T07).

## Maintenance foundation  [Implemented]
* `fn_ensure_driver_location_partitions(p_months_ahead 0..12)` creates only the missing months, takes an advisory lock (concurrent callers serialise), `lock_timeout 5s`, UTC bounds, returns the number created, is idempotent and **contains no DROP, DETACH, DELETE or TRUNCATE** (tested). If the default partition holds rows for a month it needs, the statement fails clearly and atomically; nothing is moved.
* `fn_driver_location_default_rows()` returns the default-partition row count for pre-flight and alerting.
* Draining default rows is a deliberate manual procedure (copy into a standalone table, attach), documented in `docs/database/partition-management.md` and exercised in `partitions.db-spec.ts`.
* The worker that calls `fn_ensure…` (`partition-maintenance.service.ts`) is **[Implemented]** and **off by default** (`TRACKING_PARTITION_WORKER_ENABLED=false`); the same operation is available manually through `POST /admin/tracking/maintenance/partitions`. Ingestion and session start refuse (`503 TRACKING_PARTITION_COVERAGE_MISSING`) when the current or next month has no partition. Unit-tested in `test/unit/tracking-partitions.spec.ts` (5/5) and database-tested in `tracking-phase16.db-spec.ts`.

## Retention  [Deferred, L]
No period is defined; no automatic detach, drop or delete exists. See `location-privacy-and-retention.md`.

## Capacity note
Row size is ~150 bytes plus indexes. One trip at one point per 5 s for 8 h is ~5,800 rows; capacity planning belongs to Phase 20/21.
