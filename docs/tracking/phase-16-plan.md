> **Update after 16.1/16.2.** This is the 16.0 plan. Where it disagrees with `phase-16-decision-register.md`, `tracking-architecture.md`, `api-inventory.md` or the final review, those later documents win. Notable changes: the deduplication mechanism is a trigger (not a partition-compatible unique index); the API composition changed (no pause/generic stop; a consent-notice read and a privacy stop were added; still 12 operations); `tracking:history` is approved (109 permissions, 321 mappings); the `trip_location_points` reference in the Phase 15 boundaries document has been corrected.

# Phase 16 plan and Phase 16.0 assessment

Status: **16.0 assessment complete, awaiting review.** No application code, migration, permission, dependency or configuration was changed. Everything below marked "verified" was checked in this session against the repository or the local development database; everything marked "proposed" is a design that does not exist yet.

Date of assessment: 2026-12-15. Baseline commit `da7e1a9e374d3697d528ce881a1f28adb88e4384` on `master`, working tree clean.

## 1. Baseline verification

| Item | Brief said | Verified now | How |
|---|---|---|---|
| Commit / tree | `da7e1a9`, Phase 15 | `da7e1a9e374d3697d528ce881a1f28adb88e4384`, clean tree, `master` level with the local `origin/master` ref | `git status`, `git log` |
| Applied migrations | 42 | **42** (`schema_migrations`, local dev database `sb_travels`) | SQL |
| Public tables | 177 | **177** | SQL |
| Roles / permissions / mappings | 9 / 108 / 318 | **9 / 108 / 318** | SQL on the dev database |
| Migration checksums | unchanged | **unchanged**: recomputing the lock gave no diff in `migrations.lock.json` (42 entries) | `lock-migrations.ts`, `git status` |
| PostGIS | present | 3.5.2 | SQL |
| Node | 24 | v24.22.3 | `node -v` |
| API operations | 352 | **not independently re-counted**. 353 route decorators exist in controllers (352 documented plus the intentionally undocumented provider webhook). Treated as consistent | `grep` |
| Tests | 1,199 | **not re-run** in 16.0. The figure is the Phase 15 closure total (1,176 matrix plus 23 closure tests); no test was executed during this assessment | n/a |
| Deployed VPS state (28/28 smoke checks, 177 tables deployed) | reported | **cannot be verified**: the VPS was not accessed. Taken from the brief | n/a |

Source documents: all ten files named in the brief exist under `docs/dispatch/`. The original specifications exist outside the server folder in `C:\Projects\sb_travels\docs` (one PDF, three `.docx`). The three Word files were searched for tracking requirements; the PDF API specification was **not** read (no PDF tooling used). `C:\Projects\sb_travels\webclient` was not inspected.

**Documentation discrepancy found (corrected in 16.2).** `phase-16-17-18-integration-boundaries.md` says "the existing `trip_location_points` style tables". No such table exists. The real tables are `tracking_sessions`, `driver_locations` and `driver_location_latest`. That sentence should be corrected when Phase 16 documentation is written.

### Requirements traceability (original specifications)
| Source | Requirement | Phase 16 consequence |
|---|---|---|
| Requirements TRK-01 | Show live vehicle location **and estimated arrival** during eligible stages; handle denied permissions, network loss and stale GPS **without misleading live indicators** | Live location, freshness states. **ETA is not deliverable without a routing provider** (excluded by the brief); only straight-line distance can be offered and it must be labelled as such |
| DRV-05 | Share location during **defined operational periods** with clear permission notices; show customers the last update time if stale | Explicit tracking window and a consent step; `recordedAt`/`receivedAt` exposed |
| DRV-06 | Queue safe updates during network loss; resolve conflicts without invalid state transitions | Idempotent batch sync, location never changes state |
| Feature Flows C05 | "Track only during approved operational periods. Display last-update time"; replacement notifies the customer; "distinguish a live update from a stale location" | Window rules, freshness enum, replacement ends the old session |
| Feature Flows D04 | "Send location updates during the approved tracking window" | Window defined by Phase 15 trip states (proposal D-T01) |
| NFR-04 | Legal review of privacy, notices, **retention schedules** | Retention is a business decision; destructive jobs stay off |
| NFR-08 | Monitor **stale location updates** | Freshness and default-partition signals (monitoring itself is Phase 21) |
| Requirements integrations | map/geocoding/routing provider **selected after review** | No provider integrated; provider port documented only |

## 2. Existing tracking inventory (verified)

### 2.1 Schema (migration `1796001100000-DispatchTripsTracking`, nothing added since except `PartitionTimezone`)
All three tables are **empty** in the dev database and referenced by no application code.

| Table | Key columns | Notes |
|---|---|---|
| `tracking_sessions` | `trip_id` fk, `driver_id` fk, `status` (`active`/`paused`/`ended`), `device_id` varchar(200), **`consent_given_at` NOT NULL**, `started_at`, `ended_at` | unique index: **one active session per trip**; `driver_id,status` index; `ended_after_started` check; `updated_at` trigger. **No** assignment, vehicle or end-reason column |
| `driver_locations` | PK `(id, recorded_at)`, `driver_id` fk, `trip_id` fk null, `tracking_session_id` fk null, `location geometry(Point,4326)`, `accuracy_m`, `speed_mps`, `heading_deg`, `received_at` default `now()` | **range-partitioned monthly on `recorded_at`**; checks: accuracy ≥ 0, speed ≥ 0, heading in [0,360). **No** vehicle, assignment, client event id, sequence, altitude or quality/source columns. **No** deduplication constraint. FKs are RESTRICT |
| `driver_location_latest` | PK `driver_id` (one row per driver), `trip_id` fk null, `location`, accuracy/speed/heading, `recorded_at`, `received_at` | two GiST indexes (geometry and `::geography`), index on `recorded_at`. No ordering guard against stale overwrite |

Existing indexes: `ix_driver_locations_driver_time (driver_id, recorded_at DESC)`, `ix_driver_locations_trip_time (trip_id, recorded_at) WHERE trip_id IS NOT NULL`, `ix_driver_locations_tracking_session_id_fk`, `ix_tracking_sessions_driver_status`, `uq_tracking_sessions_one_active_per_trip`, `pk_*`, the two GiST indexes and the two `driver_location_latest` btree indexes.

Entities (`src/modules/tracking/entities/*`, generated by `db-gen`, **do not hand-edit**: schema changes go through `scripts/db-gen/spec/m10-m11.ts` and the generator, as Phase 15 did). The module (`tracking.module.ts`, controller, service) is an **empty shell**: a `@Controller('tracking')` with no routes and an empty service.

### 2.2 Partitions (verified in the dev database)
`driver_locations_202610` to `_202702` plus `driver_locations_default`. Boundaries are midnight UTC (function `fn_create_driver_location_partition`, made timezone-safe by `PartitionTimezone`). Partitions were seeded **relative to the migration date** (previous month to three months ahead).

* **No maintenance job exists.** `docs/database/partition-management.md` states this and assigns it to Phase 16 (daily, idempotent, single instance, three months ahead, `lock_timeout 5s`, monitor the default partition).
* **Time-bomb.** On the dev database ingestion lands in the default partition from **1 March 2027**. The VPS partition range depends on when its migration ran and is unknown to me. Once rows sit in the default partition, creating that month's partition **fails** until the rows are drained (documented and tested procedure in `partitions.db-spec.ts`). Maintenance must therefore exist before ingestion is enabled, and ingestion must reject events whose `recorded_at` falls outside the covered range rather than silently fill the default partition.
* The default partition must be monitored: it is a safety net, not a store.

### 2.3 Permissions and roles (verified in the dev database)
| Permission | Granted to |
|---|---|
| `tracking:read` | ADMIN, **CUSTOMER**, DISPATCHER, OPERATIONS, SUPER_ADMIN, **SUPPORT** |
| `tracking:share` | ADMIN, DRIVER, SUPER_ADMIN |

Both exist already: **no new permission is needed for live tracking or for ingestion.** Observations that matter:
* `tracking:read` is shared by customers and three staff roles. By itself it must **not** be treated as "may see any trip": ownership (customer) and role-scoped checks (staff) must be enforced in the service. A permission alone grants nothing about a particular trip.
* No role currently distinguishes *live position* from *historical track*. Historical breadcrumbs are materially more sensitive. Proposal D-T08: a new `tracking:history` permission (see register). Not introduced without approval.
* FLEET_PARTNER has no tracking permission; this plan gives partners no tracking access.

### 2.4 Infrastructure (verified)
| Component | State |
|---|---|
| Dependencies | `@nestjs/websockets` 12.6.3, `@nestjs/platform-socket.io` 12.6.3, `socket.io` 4.8.4, `@socket.io/redis-adapter` 8.3.0, `@nestjs/platform-fastify` 12.6.3, `fastify` 5.12.8, `ioredis` 5.11.1, `bullmq` 6.7, `@nestjs/schedule`, `@nestjs/event-emitter`, `@nestjs/throttler` are **installed**. **No source file uses WebSockets or Socket.IO** (no gateway, no adapter). Compatibility of the Socket.IO adapter with this Fastify setup is therefore **unverified at runtime**; it needs a spike in 16.6 before the design is relied on |
| Redis | `RedisService` (ioredis, `commandTimeout 5000`, **`enableOfflineQueue: false`**, so Redis outages fail fast rather than queue). Queue prefix from `QUEUE_PREFIX` (default `sb-travels`; tests use `sb-travels-e2e`). A `RateLimitService.consume(...)` exists |
| Workers | In-process interval workers with an advisory lock and an enabled flag (`AssignmentExpiryWorker`, `PaymentWorker`, `HoldExpiryService`, document services). That is the pattern to follow for partition maintenance; all are off unless configured |
| Outbox | Transactional outbox with versioned events; events with no consumer stay `pending`. Tracking events would follow the same rule |
| Logger | pino with a redaction list (passwords, tokens, document numbers, `req.body`). **Coordinates are not in the list**: `latitude`, `longitude`, `lat`, `lng`, `location`, `coordinates` must be added (16.11) |
| Auth | Global guards `JwtAuthGuard`, account status, MFA, roles, permissions, partner scope, driver eligibility, recent auth. Access token 15 minutes. The session row is loaded and checked **on every HTTP request** (revoked, expired, deleted) |
| Env validation | Joi schema in `src/config/env.validation.ts`; no tracking variable exists |

### 2.5 Security finding that shapes the whole design
**Every global guard is a no-op for non-HTTP execution contexts.** `JwtAuthGuard.canActivate` begins `if (!isHttp(ctx)) return true;`, and so do the account-status, assurance, roles, permissions, partner, driver-eligibility and recent-auth guards. `RateLimitGuard` also returns `true` unless the context is HTTP. A Socket.IO gateway would therefore be **completely unauthenticated, unauthorised and unthrottled by default.** The gateway must authenticate the handshake itself (token verification, session lookup, account status, permission and ownership checks) and rate-limit itself. This is not a regression to fix in the existing guards (changing them would alter every HTTP route's contract); it is a requirement on the new gateway, and a test that a bare socket without a token is refused is mandatory.

### 2.6 How Phase 15 resolves actors (to be reused, not duplicated)
* Driver identity: `driver_profiles.user_id = principal.userId` (`TripsService.driverOf`).
* Customer ownership: `bookings b JOIN customer_profiles c ON c.id = b.customer_id AND c.user_id = principal.userId` (`getForCustomer`, `customerCode`).
* Driver, vehicle and assignment for a trip: `trips.current_assignment_id` → `booking_assignments (driver_id, vehicle_id, status)`.
* Lock order (`lock-order.md`): booking → assignment → trip → dispatch request. Cancel/reschedule enter through `closeOperationsForBooking`; assignment changes through `trip-sync.ts` (`tripOnOffer`, `tripOnAccept`, `tripOnRelease`).

## 3. Gap analysis

### 3.1 Existing and reusable
Tracking tables and PostGIS indexes; `tracking:read` / `tracking:share`; partition creation function and its tests; `RedisService`; `RateLimitService`; the worker pattern; audit and outbox services; Phase 15 ownership queries; `GeoJson` type and the `ST_SetSRID(ST_MakePoint(lng, lat), 4326)` convention used by safety (longitude first); DTO and response conventions; `db-gen` spec for schema changes; the disposable-database harness (`createTestDataSource`, `recreateDatabase`, `assertDisposable`); the e2e support in `test/dispatch/support.ts`.

### 3.2 Missing (everything functional)
No ingestion, validation, latest-location logic, Redis layer, gateway, customer or admin API, session lifecycle, partition maintenance, retention mechanism, coordinate log redaction, freshness logic, deduplication, or Phase 15 hooks that end tracking when authority ends.

### 3.3 Database changes required: **migration 43 is required**
The existing schema cannot meet the brief:
1. **Deduplication is impossible** today (no client event key; the generated `id` differs on every retry).
2. **No vehicle or assignment** on a point, so "which assignment was this recorded under" cannot be answered after reassignment.
3. **No ordering guard** for the latest row.
4. **No end reason** on a tracking session, no assignment/vehicle binding.
5. **Nothing ties a point's driver/trip to its session** (a point could name driver A with a session of driver B).

Proposed (forward-only, via `m10-m11.ts` plus the generator; migration `1796004300000-TrackingOperations`; the 42 existing migrations stay untouched):

| Change | Purpose |
|---|---|
| `driver_locations` + `assignment_id` (fk `booking_assignments`, RESTRICT), `vehicle_id` (fk `vehicles`, RESTRICT), `client_event_id` varchar(64), `client_sequence` bigint null, `altitude_m` numeric(8,2) null, `source` text in(`gps`,`fused`,`network`,`unknown`) default `unknown`, `quality_flags` text[] default `{}` | provenance, dedup, quality |
| Unique index `(tracking_session_id, client_event_id, recorded_at) WHERE client_event_id IS NOT NULL` on the partitioned table | **Deduplication within PostgreSQL's partitioned-unique rule** (a unique index must include the partition key). A retry resends the same device `recorded_at`, so it hits the same partition and the same index entry. A client that reuses a `client_event_id` with a *different* timestamp is caught by the application via a non-unique `(tracking_session_id, client_event_id)` lookup index and answered `EVENT_ID_REUSED` |
| Composite FK `(tracking_session_id, trip_id, driver_id)` → `tracking_sessions (id, trip_id, driver_id)` (needs a unique on those three columns) | **Declarative guarantee** that a point's driver and trip equal its session's. Cheaper than a row trigger on a high-volume table |
| `tracking_sessions` + `assignment_id` fk, `vehicle_id` fk, `ended_reason` text in(`driver_stopped`,`trip_completed`,`trip_cancelled`,`trip_interrupted`,`assignment_withdrawn`,`assignment_replaced`,`booking_cancelled`,`booking_rescheduled`,`session_revoked`,`operator_closed`), check `status = 'ended' ⇔ ended_at/ended_reason set` | authority binding and auditable end |
| `driver_location_latest` + `tracking_session_id`, `assignment_id`, `vehicle_id`, `client_sequence`, `event_id` | tie the latest row to its session; ordering key |
| Ordering rule for the latest row, enforced in the upsert: replace only when `(recorded_at, client_sequence NULLS FIRST, event_id) > (current)`; implemented in SQL, tested under concurrency | **No stale overwrite** with a deterministic tie-break |
| Function `fn_ensure_driver_location_partitions(p_months_ahead int)` (idempotent wrapper over the existing function) and a monitoring view/function returning default-partition row count | maintenance and the alerting signal |
| DB guard trigger on `tracking_sessions` for legal status transitions (active→paused→active, →ended terminal), mirroring Phase 15's guards | cannot be bypassed by direct SQL |

Generator, entity, migration lock and `hardening.db-spec` counts (currently 53 functions and 221 triggers) will rise with the new guard and maintenance functions; exact numbers are set when written, and the spec must be updated. Revert and re-apply will be tested on a disposable database as in Phase 15.

**Unconfirmed assumption to test in 16.2:** adding columns and a composite FK to an already-partitioned table with the default partition present works without a table rewrite on PostgreSQL 16. The tables are empty everywhere known, which keeps it safe; this is verified in a disposable database before the migration is written, and the pre-flight query "`SELECT count(*) FROM driver_locations`" will be in the deployment notes (if the VPS table is not empty, stop).

### 3.4 Security risks
| # | Risk | Mitigation (proposed) |
|---|---|---|
| S1 | Gateway unauthenticated by default (section 2.5) | handshake auth, per-event authorisation, test with no token |
| S2 | Long-lived socket outlives a 15-minute token, a revoked session, a removed permission or a withdrawn assignment | periodic revalidation plus event-driven eviction (section 5.4), tested |
| S3 | Client-supplied ids (`driverId`, `vehicleId`, `assignmentId`) trusted | none accepted: derived from session → driver → current assignment → trip |
| S4 | Customer enumerating other trips by id | ownership join in SQL; foreign and unknown ids both answer 404 `TRIP_NOT_FOUND` |
| S5 | Coordinates in logs, errors, audit | redaction list, audit stores ids/counts/ranges only, validation errors never echo values; tested with the real logger capture technique used for the pickup code |
| S6 | Off-duty or pre-trip surveillance | ingestion refused outside the window; latest row deleted when the session ends; no endpoint reads a driver outside a trip |
| S7 | Historical-track exposure to broad staff roles | separate permission (D-T08), audited, bounded range and page size |
| S8 | Replay of old batches to rewrite history | dedup key, age limit, history-only handling, never overwrites newer latest |
| S9 | Spoofed GPS presented as truth | quality flags are advisory; nothing claims spoof prevention; no automatic penalty |
| S10 | Ingestion/revocation race (point accepted just after reassignment) | session row `FOR SHARE` during insert versus the Phase 15 `UPDATE` of the session at withdrawal (section 4.3) |

### 3.5 Performance risks
| # | Risk | Mitigation |
|---|---|---|
| P1 | One point per few seconds per active trip, written synchronously to PostgreSQL | multi-row insert per request; a single upsert of only the newest point per batch; capacity estimated in Phase 20, not claimed here |
| P2 | Share lock on the session row on every request | row is touched by Phase 15 only at start/end of a trip; contention negligible |
| P3 | Default partition becomes a store | maintenance worker, window rejection, monitoring function |
| P4 | `driver_locations` indexes (3 btree plus PK) amplify writes | no index added beyond the dedup pair; revisit after load test |
| P5 | Fan-out per point to many sockets | one room per trip, payload bounded, snapshot on subscribe, no per-client DB read per point |
| P6 | Redis outage slows requests | `enableOfflineQueue: false` fails fast; ingestion never waits on Redis for correctness |
| P7 | Partition creation takes `ACCESS EXCLUSIVE` on the parent | `lock_timeout 5s`, run off-peak, documented |

### 3.6 Phase 15 integration dependencies
Tracking must **end** a session inside the same transaction whenever authority ends. Existing Phase 15 entry points to extend (small, additive calls, same transaction, same lock order, session locked **last**):
`tripOnRelease` (withdraw, reject, expire, reassign), `closeOperationsForBooking` (cancel, reschedule), trip `complete`, staff `interrupt`, and `tripOnAccept` is **not** a start: a session starts only when the driver explicitly begins sharing (section 4.2). `docs/dispatch/lock-order.md` gains step 11 "tracking session". Customer visibility ends the same way; no GPS value changes any of these.

### 3.7 Phase 17 / 18 / 19 boundaries
* **17:** tracking events (`tracking.session_started`, `.ended`, `.stale`) may be written to the outbox with ids and reasons only (no coordinates). No delivery, no consumer.
* **18:** `trips.gps_distance_km` exists but Phase 16 will **not** populate it by default. A GPS-derived distance is evidence only, never fare. Whether Phase 16 computes it at all is decision D-T20.
* **19:** the admin contracts are read-only and paginated; no dashboard.
* **20 / 21:** load, soak, penetration, WSS, monitoring, retention policy, capacity planning (see the deferred scenarios list to be written in 16.12).

## 4. Proposed architecture

### 4.1 Separation of concerns (source of truth per concept)
| Concept | Source of truth | Acceleration / copy |
|---|---|---|
| Driver-reported point | request body (untrusted) | none |
| Accepted historical point | `driver_locations` (PostgreSQL) | none |
| Latest accepted location | `driver_location_latest` (PostgreSQL) | Redis hash per trip (cache only) |
| Tracking authority | `tracking_sessions` + `booking_assignments` + `trips` (PostgreSQL) | none, never cached for authorisation |
| Customer-visible location | derived from latest at read time, filtered by the customer projection | socket events |
| Admin operational location | derived from latest/history at read time under admin permissions | socket events |
| Trip lifecycle | `trips` (Phase 15). **Tracking never writes it** | n/a |

Redis is **never** the durable record. A point is accepted only after its PostgreSQL transaction commits; Redis and sockets are updated afterwards and best-effort.

### 4.2 Tracking session lifecycle (proposed)
* **Eligible window** (proposal D-T01): trip status in `driver_en_route`, `driver_arrived`, `in_progress`; assignment `accepted` and equal to `trips.current_assignment_id`; driver profile approved/eligible; session not revoked. Nothing before `driver_en_route` and nothing after a terminal status.
* **Start:** `POST /driver/trips/{tripId}/tracking/start`: the driver's explicit sharing action, recording `consent_given_at` (the existing NOT NULL column) with the notice version acknowledged. Idempotent; refused outside the window. This avoids silent continuous surveillance and answers DRV-05's "clear permission notices". The wording and legal basis are a **business/legal decision** (D-T02), not invented here.
* **Pause/resume:** optional (the status `paused` exists): the driver may pause (privacy during breaks) but a paused session accepts nothing and customers see "unavailable". Whether pausing is allowed on a live trip is D-T03.
* **End:** by driver stop, trip completion, cancellation, interruption, assignment withdrawal/replacement, booking cancel/reschedule, session revocation, or operator action; always with `ended_reason`, in the same transaction as the Phase 15 change.
* **After end:** `driver_location_latest` row for that driver is deleted (no residual position), the Redis key is deleted, customer and admin sockets receive `tracking.ended`, access for the old driver stops immediately.

### 4.3 Ingestion path and concurrency (proposed)
1. Authenticate (existing HTTP guards; `tracking:share`; driver eligibility).
2. Resolve driver from the principal; resolve the active session for `{tripId}` where `driver_id` is that driver. **No ids in the body are trusted.**
3. One transaction: `SELECT … FROM tracking_sessions WHERE id = $1 AND status = 'active' FOR SHARE`, check the trip is still in the window and `current_assignment_id` equals the session's assignment (a plain read, because the session is ended in the same transaction as any change to those). Insert history rows with `ON CONFLICT DO NOTHING` on the dedup index; upsert the latest row only from the newest accepted point **using the ordering rule**; commit.
4. After commit: update Redis (Lua compare-and-set on the same ordering key), emit the room event. Failures here are logged (no coordinates) and never fail the request.
5. A reassignment, which `UPDATE`s the session (ending it) inside the Phase 15 transaction, waits for in-flight `FOR SHARE` holders and then ends it; any ingestion that starts afterwards sees `ended` and is refused `TRACKING_NOT_ACTIVE`. Points committed before the end are legitimate historical records under the old assignment. No deadlock cycle is introduced because ingestion locks only the session row and Phase 15 locks it last.

### 4.4 Validation and quality (proposed)
**Hard failures (event rejected, reported per event):** latitude/longitude not finite or outside [-90,90]/[-180,180]; accuracy < 0 or > configured hard cap; speed < 0 or above a physical cap; heading outside [0,360); timestamp unparsable, **future beyond tolerance**, or **older than the maximum event age**; `recorded_at` outside the covered partition range; event outside the trip window (before session start, or after end plus grace); missing/oversized `client_event_id`; batch larger than the limit.
**Warnings (event accepted, flag stored, no penalty):** `LOW_ACCURACY`, `IMPLIED_SPEED_HIGH` (distance/time to the previous accepted point), `JUMP` (large displacement in short time), `NO_MOVEMENT_LONG`, `CLOCK_SKEW` (device vs server beyond a soft threshold), `OUT_OF_ORDER`, `LATE_DELIVERY`.
**Rules:** duplicates are success (idempotent), reported `duplicate`; out-of-order events are stored as history and never overwrite a newer latest (`history_only`); identical timestamps order by `client_sequence` then event id; quality flags never suspend, penalise or alter a trip, and the documentation will say plainly that they do not prevent spoofing.

### 4.5 Redis layer (proposed)
Keys `{QUEUE_PREFIX}:trk:v1:latest:{tripId}` (hash: lat, lng, accuracy, speed, heading, recordedAt, receivedAt, sequence, eventId, sessionId, assignmentId) with a bounded TTL; a Lua script performs compare-and-set on `(recordedAt, sequence, eventId)`. Cache miss → read `driver_location_latest` (the PostgreSQL row) and repopulate lazily. TTL expiry or key absence means "ask PostgreSQL", never "trip ended". Redis down: ingestion succeeds, reads fall back to PostgreSQL, sockets lose fan-out until Redis returns and clients rely on snapshot polling (documented). Invalidation: delete the key at session end and on assignment replacement, inside the same code path that ends the session (after commit). No history is stored in Redis.

### 4.6 Gateway (proposed; **requires the 16.6 compatibility spike first**)
Namespace `/tracking`, Socket.IO, versioned envelope `{ v: 1, type, ts, data }`. Read-only fan-out: **drivers still send points over HTTP only** (one idempotent, throttled, auditable ingestion path).
* Handshake: bearer access token (via `auth` payload, never URL), verify with `TokenService`, load session with `SessionService.loadForAccess` and apply the same revoked/expired/deleted/staff-MFA/account-status rules as `JwtAuthGuard`; resolve permissions via `AuthorizationService`; reject otherwise. Tokens and handshake payloads are never logged.
* `subscribe {tripId}`: server decides eligibility (customer owns the booking; staff holds `tracking:read` and the role scope; driver may subscribe only to their own active trip), then joins the room `trip:{tripId}:{audience}`. Clients cannot name rooms.
* Revalidation: a timer re-checks token expiry/session/permission every N seconds; an **in-process event** (`@nestjs/event-emitter`) from session revocation, assignment change, booking cancellation and trip termination evicts matching sockets immediately and emits `tracking.revoked`. A Redis pub/sub bridge is documented for future multi-instance use; `@socket.io/redis-adapter` is **not** wired for the current single VPS (noted, not built).
* Limits: connections per user, subscriptions per socket, subscribe rate (via `RateLimitService`), event size.
* Unavailable gateway: HTTP snapshot endpoints keep working; clients poll.

### 4.7 Freshness
Server computes `freshness` for every projection from `now() - recordedAt` and `now() - receivedAt` against `TRACKING_STALE_AFTER_SECONDS`: `live`, `stale`, `unavailable` (no point, paused, or window closed). A stale last position is returned with `freshness: "stale"` and `ageSeconds`; the mobile contract forbids drawing it as live. "Driver connectivity" is exposed **only** as this derived freshness, not as presence.

### 4.8 Mapping boundary
Coordinates only. No provider is integrated. A `RoutingProvider` port (`estimate(from, to) → { distanceM, durationS, source }`) is documented for later, and any `straightLineMetres` value that Phase 16 returns is labelled `straightLine` and must never feed a fare or be called an ETA.

## 5. Proposed API inventory (not implemented)
Existing 352 documented operations; this plan adds **12** → 364 when built.

| # | Method and path | Actor / permission | Purpose |
|---|---|---|---|
| 1 | `GET /v1/driver/trips/{tripId}/tracking` | driver, `tracking:share` | window state, session state, limits, server time (clock-skew aid) |
| 2 | `POST /v1/driver/trips/{tripId}/tracking/start` | driver, `tracking:share` + `Idempotency-Key` | start sharing (consent) |
| 3 | `POST /v1/driver/trips/{tripId}/tracking/pause` | driver (if D-T03 allows) | pause |
| 4 | `POST /v1/driver/trips/{tripId}/tracking/stop` | driver | stop |
| 5 | `POST /v1/driver/trips/{tripId}/locations` | driver, `tracking:share`; body `{ events: [1..N] }` | ingestion (single = batch of one); per-event results |
| 6 | `GET /v1/trips/booking/{bookingId}/tracking` | customer (`tracking:read` + ownership) | snapshot |
| 7 | `GET /v1/admin/tracking/trips` | staff `tracking:read` | active trips, freshness, paginated |
| 8 | `GET /v1/admin/tracking/trips/{tripId}` | staff `tracking:read` | one trip's latest position and session |
| 9 | `GET /v1/admin/tracking/trips/{tripId}/history` | staff `tracking:history` (proposed), audited | bounded breadcrumb page |
| 10 | `POST /v1/admin/tracking/trips/{tripId}/close` | staff `trips:manage` + step-up + reason | operator ends a session |
| 11 | `GET /v1/admin/tracking/maintenance` | admin | partition coverage and default-partition count (no coordinates) |
| 12 | `POST /v1/admin/tracking/maintenance/partitions` | admin + step-up | ensure partitions now (idempotent, additive) |

Batch semantics (proposed D-T05): **per-event partial acceptance**, HTTP 200 with a result per `client_event_id` (`accepted`, `duplicate`, `history_only`, `rejected` + code). Envelope-level problems (auth, wrong trip, no active session, oversize batch, malformed body) fail the whole request with 4xx and persist nothing. A client retries the **whole** batch unchanged; duplicates are harmless.

## 6. Proposed WebSocket event inventory (not implemented)
Namespace `/tracking`; every message `{ v: 1, type, ts, data }`.

| Direction | type | Audience | data |
|---|---|---|---|
| C→S | `subscribe` / `unsubscribe` | all | `{ tripId }` |
| S→C | `subscribed` | all | acknowledgement with the first snapshot |
| S→C | `snapshot` | all | projection by audience (customer or admin), freshness included |
| S→C | `location` | customer, admin | `{ tripId, lat, lng, accuracyM?, headingDeg?, recordedAt, freshness }` (admin adds `speedMps`, `qualityFlags`) |
| S→C | `tracking.state` | customer, admin | `started`, `paused`, `resumed`, `ended` + reason code |
| S→C | `tracking.revoked` | any | access ended (reason code); server then removes the socket from the room |
| S→C | `error` | any | stable code only, no echo of input |

## 7. Business and technical decisions
See `phase-16-decision-register.md` (21 entries, each with the safe default now in force).

## 8. Implementation sequence (16.1 to 16.12)
| Step | Content | Depends on |
|---|---|---|
| 16.1 | Architecture and contract documents (the remaining `docs/tracking/*` files, with actual-vs-proposed discipline) | approval of this plan |
| 16.2 | Database: generator spec, migration 43, entities, partition maintenance function, disposable-database apply/revert/re-apply, hardening counts | 16.1 |
| 16.3 | Tracking session lifecycle (start, pause, stop, end reasons) and the **Phase 15 hooks** that end sessions; lock-order doc step 11 | 16.2 |
| 16.4 | Ingestion endpoint: single and batch, derivation of driver/vehicle/assignment, idempotency, authorisation | 16.3 |
| 16.5 | Validation and quality flags, ordering rule, tie-break | 16.4 |
| 16.6 | Redis latest layer (Lua compare-and-set, failure behaviour, invalidation) **and** the Socket.IO + Fastify compatibility spike (gate for 16.7) | 16.5 |
| 16.7 | WebSocket gateway: handshake auth, rooms, revalidation, eviction, limits | 16.6 spike passes |
| 16.8 | Customer snapshot API and customer socket audience | 16.6, 16.7 |
| 16.9 | Admin operational APIs, history with audit, permission decision D-T08 | 16.6 |
| 16.10 | Offline/reconnect behaviour and contract, snapshot-on-reconnect, late-batch handling | 16.4, 16.5 |
| 16.11 | Configuration, coordinate log redaction, retention mechanism (disabled), partition worker (off by default), privacy documentation | 16.2 |
| 16.12 | Closure: regression of Phase 15 workflows, full documentation set, deferred scenarios, deployment notes, final review | all |

## 9. Targeted testing strategy
Follows Phase 15: disposable databases, Redis under the e2e queue prefix, one suite at a time, **no re-run of the full matrix per subphase**; newly executed tests are reported separately from the historical 1,199.

| Area | Where | Notes |
|---|---|---|
| Migration 43 apply, revert, re-apply, incompatible-row refusal | disposable DB script as in Phase 15 | plus a `test/database/tracking-phase16.db-spec.ts` for constraints, composite FK, dedup index, ordering upsert under concurrency, partition function and monitor |
| Session lifecycle and Phase 15 hooks | `test/tracking/session.e2e-spec.ts`, `test/tracking/phase15-regression.e2e-spec.ts` | reassign, withdraw, cancel, reschedule, complete, interrupt each end the session in the same transaction; injected failure rolls back both |
| Ingestion | `test/tracking/ingestion.e2e-spec.ts` | valid, invalid coordinates, unauthorised driver, wrong trip, wrong assignment, duplicates, out of order, batch limits, per-event results, outside window |
| Concurrency | `test/tracking/concurrency.e2e-spec.ts` | parallel batches for one trip, newest wins; ingestion racing reassignment |
| Redis | `test/tracking/redis.e2e-spec.ts` | cache miss recovery, stale-overwrite protection, Redis failure (stop the client) still accepts and reads from PostgreSQL |
| Gateway | `test/tracking/gateway.e2e-spec.ts` | no token, bad token, revoked session, foreign trip room, unsubscribe, eviction on reassignment/completion/revocation, limits |
| Customer / admin | `test/tracking/customer.e2e-spec.ts`, `admin.e2e-spec.ts` | cross-booking rejection, stale labelling, window end, unauthorised staff, history audit without coordinates |
| Privacy | `test/tracking/privacy.e2e-spec.ts` | real-logger capture asserts coordinates never appear in logs, errors or audit |
| Unit | `src/modules/tracking/*.spec.ts` | validation, ordering key, freshness |

## 10. Estimated complexity
| Step | Size | Main risk |
|---|---|---|
| 16.1 | S | none |
| 16.2 | M | partitioned-table DDL, generator, count updates |
| 16.3 | M | touching Phase 15 transactions without breaking them |
| 16.4 | L | authorisation correctness, batch semantics |
| 16.5 | M | rules without false precision |
| 16.6 | M | Lua ordering, failure modes; Fastify/Socket.IO spike unknown |
| 16.7 | L | auth outside the guard stack, eviction correctness |
| 16.8 | M | projection privacy |
| 16.9 | M | permission change, audit |
| 16.10 | S | mostly contract plus tests |
| 16.11 | M | redaction coverage, worker safety |
| 16.12 | M | regression and documents |

## 11. Blockers and open items before 16.1
No technical blocker. **Approvals needed before implementation** (details in the register): tracking window (D-T01), consent/notice wording and legal basis (D-T02), whether drivers may pause (D-T03), the new `tracking:history` permission and which roles may see live positions, in particular SUPPORT (D-T08, D-T09), numerical technical defaults (D-T11 to D-T16), retention policy placeholders (D-T17), whether Phase 16 may compute GPS distance evidence (D-T20). The unknown VPS partition range and whether the VPS `driver_locations` is empty must be checked by the owner before deployment (read-only queries will be listed in `deployment-notes.md`).
