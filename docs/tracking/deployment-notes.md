# Phase 16 deployment notes (future runbook)

> **MIGRATION 43 MUST NOT BE DEPLOYED BLINDLY.** `up()` and `down()` both **refuse** when `tracking_sessions`, `driver_locations` or `driver_location_latest` hold any row (the VPS contents are unverified). Run the read-only pre-flight in section 5 first. Revert is not lossless once tracking data exists.

**Nothing here has been run against the VPS, and nothing has been deployed.** Written for whoever deploys Phase 16 later. Migration 43 was exercised only on disposable databases; the development database `sb_travels` is still at migration 42.

## 1. Source revision and build
* Deploy from the commit that contains Phase 16 (to be created after approval; the baseline is `da7e1a9`).
* New dependency: only the **dev** dependency `socket.io-client@4.8.4` (tests). Production dependencies are unchanged; `@nestjs/platform-socket.io` and `socket.io` were already present. `npm audit --omit=dev`: 0 vulnerabilities (executed).
* The local `Dockerfile` and `.dockerignore` are 0-byte placeholders, so the real ones live on the VPS. Phase 16 needs no image change, but **diff the VPS copies against production before building** and make sure the image runs `npm ci`/build from the new source.

## 2. Environment (all optional; defaults are safe)
`TRACKING_ENABLED=false` keeps the whole feature off (driver calls answer 409 `TRACKING_DISABLED`, the gateway refuses connections, the NOTIFY listener does not start). Full list with bounds: `.env.example` and the table in `phase-16-final-review.md`. Settings that must **not** be set until approved: none exist for retention. Keep `TRACKING_PARTITION_WORKER_ENABLED=false` until an operator has run the partition checks below.

## 3. Activation prerequisites (all must be true; deploying code does not start collection)
1. Legal has approved a location-consent notice and it has been **published** in `legal_documents` (`doc_type='location_consent'`) by the approved procedure. No wording is shipped.
2. HTTPS and **WSS** terminate in front of the app (Nginx must pass WebSocket upgrade for `/socket.io/` and keep long-lived connections). No real driver or customer should use plain HTTP/WS.
3. Partition coverage verified (section 5) and the approved retention position recorded.
4. A business decision on who may approve resumption after a privacy stop, and on the case-gated SUPPORT rule (D-T03a, D-T09a).
5. Then set `TRACKING_ENABLED=true` and restart.

## 4. Migration 1796004300000-TrackingOperations (43rd)
* `up()` **refuses** (atomically, clear message) unless `tracking_sessions`, `driver_locations` and `driver_location_latest` are all empty. `down()` refuses unless they are empty: revert is **not lossless**; archive first.
* Adds columns, constraints, indexes, 9 functions and 3 parent triggers (hardening counts: 53→62 functions, 221→226 parent triggers); historical checksums unchanged (`migrations.lock.json`: 42 unchanged entries, 1 new).
* Seeds: `tracking:history` and `tracking:manage` with six mappings. After seeding expect **9 roles / 110 permissions / 324 mappings**; repeating the seed is stable.

## 5. Read-only VPS pre-flight (operator; **not run here**)
```sql
SELECT (SELECT count(*) FROM tracking_sessions) AS sessions,
       (SELECT count(*) FROM driver_locations) AS locations,
       (SELECT count(*) FROM driver_location_latest) AS latest;          -- all must be 0
SELECT c.relname, pg_get_expr(c.relpartbound, c.oid)
  FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
 WHERE i.inhparent = 'driver_locations'::regclass ORDER BY 1;             -- partition ranges
SELECT count(*) FROM driver_locations_default;                            -- must be 0
SELECT count(*) FROM schema_migrations;                                   -- expect 42
SELECT (SELECT count(*) FROM permissions), (SELECT count(*) FROM role_permissions); -- expect 108 / 318
```
If any of the first four counts is non-zero, stop: review and archive; do not run migration 43. A non-empty default partition will also block creating the partitions it overlaps (`TRACKING_PARTITION_BLOCKED`); nothing is moved automatically.

## 6. Order of operations
1. Take a full database backup **and** back up the uploads/storage volume; restore the backup to a scratch database and check it (migration count, row counts) before touching production.
2. Take a final backup immediately before the migration.
3. Run the section 5 queries.
4. Deploy the new image; run the migration (`migration:run`), then the seed (`seed`).
5. Verify: 43 migrations; 9/110/324; PostGIS present; `SELECT fn_ensure_driver_location_partitions(6)` (additive) then `GET /v1/admin/tracking/maintenance`: coverage ok, default-partition rows 0.
6. Start the backend with `TRACKING_ENABLED=false`.
7. Smoke checks: existing HTTP checks (28/28 baseline); `GET /v1/driver/tracking/consent-notice` (driver token) → 409 `TRACKING_DISABLED`; a Socket.IO handshake to `/tracking` without a token is refused.
8. Only when the activation prerequisites are met: enable, then an authenticated end-to-end check with a staff test account and a test trip (start requires a published notice, so use the approved one): start, send one event, snapshot, close.

## 6a. Final verification added by the hardening pass
* Source revision: the Phase 16 commit that will be created after approval (baseline `da7e1a9`); tracking tables on the VPS are **unverified**.
* Migration 43 was refined **before** any release (privacy-stop block scoped to driver + assignment; commit-time `pg_notify`). It was applied only to disposable databases that the tests recreate; no retained database has the earlier text. The historical-migration lock is unchanged for the 42.
* WebSocket check after deploy (with `TRACKING_ENABLED=false`): a handshake to `/tracking` must be **refused** (not hang); with it enabled and a valid staff token it must connect through HTTPS/WSS; confirm Nginx forwards the `Upgrade`/`Connection` headers for `/socket.io/`.
* The Dockerfile and `.dockerignore` in the repository are empty placeholders: compare the VPS copies with production before building.

## 7. Rollback
Reverting the code without reverting the migration is safe (the new columns are additive and the new triggers only act on tracking tables). Reverting the migration is allowed only while the tracking tables are empty and discards nothing in that case; once tracking data exists it refuses, and restoring from the pre-migration backup is the route (which also discards later data).

## 8. Monitoring and resources
* Watch `GET /admin/tracking/maintenance` (coverage and default-partition rows), 503s with `TRACKING_*` codes, and Redis availability. Health endpoints expose no location data.
* One Node process holds socket state in memory; scale-out would need a Redis adapter and a shared revocation signal (not built).
* Storage grows with fleet size and reporting rate; no deletion exists until a retention policy is approved. Do the capacity estimate in Phase 21.
