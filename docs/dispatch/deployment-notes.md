# Phase 15 deployment notes

Nothing in this phase was deployed. The VPS Dockerfile, `.dockerignore` and production `.env` were not read or changed.

## Migration
One new migration: `1796004200000-DispatchOperations` (number 42; locked in `migrations.lock.json`). Apply with the normal migration command **after a database backup**. It adds columns to `trips`, three trigger functions and triggers, and one unique index; it deletes nothing and rewrites no rows. It is reversible (`down` verified on a scratch database).
**Pre-flight checks on the deployed database** (read-only queries; migration 42 adds checks that are validated against existing rows, so incompatible rows make it **abort and roll back**, leaving the schema at migration 41, as verified on a scratch database):
```sql
-- must return 0 on the deployed (migration 41) schema: any started or completed trip (it could not have been pickup-verified, which migration 42 requires),
-- and any arrived-or-later trip without an arrival time
SELECT count(*) FROM trips WHERE trip_status IN ('in_progress','completed');
SELECT count(*) FROM trips WHERE trip_status IN ('driver_arrived','in_progress','completed') AND arrived_at IS NULL;
-- must return 0: two open SOS alerts for one user and trip (would block the unique index)
SELECT user_id, trip_id, count(*) FROM sos_alerts WHERE status IN ('triggered','acknowledged') GROUP BY 1,2 HAVING count(*) > 1;
```
No trip code existed before Phase 15, so all three are expected to be empty. If any is not, stop and ask for a data-correction plan: do not edit rows blindly.

## Environment variables

Six variables, all declared in `src/config/env.validation.ts` and `.env.example`. None is required for the application to **start**; the first one is required for trips to **run**.

| Variable | Purpose | Required? | Validation | Default | Behaviour when missing | Secret? | Business approval? |
|---|---|---|---|---|---|---|---|
| `PICKUP_OTP_KEY` | HMAC key from which pickup codes and their verifiers are derived | **Required to run trips**; optional for start-up | string, at least 32 characters (a shorter value stops the application at start-up) | none | the application starts; arriving at a pickup fails with `409 PICKUP_VERIFICATION_NOT_CONFIGURED`, no code is issued, the trip does not advance, drivers cannot start trips. **Fails closed** | **Yes** | no |
| `PICKUP_OTP_TTL_MINUTES` | how long an issued code stays valid | optional | integer 1-1440 | 60 | uses 60 | no | **Yes**: 60 is a technical placeholder (DX-04) |
| `PICKUP_OTP_MAX_ATTEMPTS` | wrong entries before the trip refuses even the right code | optional | integer 1-20 | 5 | uses 5 | no | **Yes** (DX-04) |
| `ASSIGNMENT_ACCEPT_WINDOW_MINUTES` | time a driver has to answer an offer | optional | integer 1-10080 | **none** (no commercial default, DX-01) | offers have no deadline and never expire | no | **Yes** |
| `ASSIGNMENT_EXPIRY_WORKER_ENABLED` | runs the sweep that expires unanswered offers | optional | boolean | false | the sweep does not run | no | **Yes** (needs the window above) |
| `DISPATCH_REQUIRE_FULL_PAYMENT` | require the whole amount paid before a booking can be dispatched | optional | boolean | false | the advance suffices; an outstanding balance is a warning | no | **Yes** |

The expiry worker runs only when **both** the flag is true **and** a window is set. Nothing in Phase 15 enables a worker, notification delivery or any external integration.

### Provisioning `PICKUP_OTP_KEY` without exposing it
1. Generate at least 32 bytes from a cryptographic source on the server or a secure workstation, for example `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` (64 characters). Do not generate it in a shared terminal that records history, and never paste it into chat, tickets or the repository.
2. Store it where the other production secrets live (the server's protected environment file or secret store, readable only by the service account). It must be a **dedicated** key: never reuse the JWT, MFA, sensitive-data or blind-index keys.
3. Restart the application. Confirm with the health of a staging trip (arrive, read the code as the test customer) that codes issue; do not log the key or any code while checking.
4. Back it up with the other production secrets. **Losing or changing the key voids every outstanding code** (a driver at the pickup would need a re-issue by staff); trips already started are unaffected. There is no stored plaintext code to recover.
5. Rotation: change the key during a quiet period; outstanding codes become invalid and customers refresh them in the app (the code is re-derived, so a refresh yields a working one only after the expiry; staff can re-issue immediately).

## Roles, seeds and data
No new permission, no role-mapping change (318), no seed. Reference data from earlier phases is unchanged. **Before launch** the business must still supply: licence-class compatibility mappings (no pair can be assigned in production until at least one exists), jurisdiction compliance for Bike and Scooty, and the decisions in `phase-15-decision-register.md`.

## Operational prerequisites
* Redis and Postgres as before. The expiry worker uses the existing BullMQ setup and an advisory lock; leave it disabled until a window is approved.
* Staff accounts that run dispatch need the DISPATCHER, OPERATIONS, SUPPORT or admin role (already seeded). Reassign, cancel, interrupt, pickup-code re-issue, safety resolve and close require recent authentication (step-up).
* Support attachments and notification delivery are not available (see the register).
* The SOS feature is an internal queue. **Do not describe it to customers as contacting emergency services** and do not advertise round-the-clock monitoring until such a service exists.

## Rollback
Application: redeploy the previous build; migration 42 only adds objects, so older code keeps working (it ignores the new columns). Database: `migration:revert` removes the triggers, columns and index (verified).

## Deployment runbook (Phase 15)

Prepared locally on 2026-12-15. **Nothing was deployed; the VPS was not accessed.** No production secret was generated or written anywhere.

### 0. Dockerfile and `.dockerignore` synchronisation (blocking)
The repository copies of `Dockerfile` and `.dockerignore` are **0-byte placeholders** (only `docker-compose.yml`, for local Postgres and Redis, has content). The real image definition exists only on the VPS and was not read. Before deploying:
1. Fetch the VPS `Dockerfile` and `.dockerignore` through your normal secure channel and **diff them against what builds the current production image**; commit them to the repository only after reviewing them for secrets.
2. Confirm the build copies `src/database/migrations/` including `migrations.lock.json`, and that `dist/` is produced by `npm run build` (build verified clean locally).
3. Phase 15 adds **no** new system package, build argument, port or volume, so the image definition needs no functional change. The only requirement is that the new environment variables (below) are passed to the container.

### 1. Before the release
1. **Back up the database** (`pg_dump` of the application database with the backup role, or the platform snapshot) and confirm the backup restores on a scratch instance. Phase 15 stores **no files** (support attachments are not built), so the storage volume (`STORAGE_PATH`) is unchanged; still include it in the same backup window so the database and files stay consistent with each other.
2. Back up the production environment file / secret store (it will gain `PICKUP_OTP_KEY`).
3. Run the three read-only pre-flight queries above on the deployed database; all must return 0 / no rows.
4. Provision `PICKUP_OTP_KEY` as described above (never generate it in a shared terminal; never paste it anywhere).
5. Leave `ASSIGNMENT_EXPIRY_WORKER_ENABLED=false` and `ASSIGNMENT_ACCEPT_WINDOW_MINUTES` unset until the business approves a window (DX-01). Leave `DISPATCH_REQUIRE_FULL_PAYMENT=false` unless approved (DX-11). Do not enable any payment worker or live payment mode as part of this release.

### 2. Execution order
1. Deploy nothing yet; confirm the backup and pre-flight results.
2. Put the application in maintenance or stop the old process so no trip or assignment write races the migration (Phase 15 tables are new to operations, so the window is short).
3. `npm run migration:show` (expect 41 applied, `DispatchOperations1796004200000` pending), then `npm run migration:run`. The migration is transactional: any incompatible row aborts it and leaves schema 41 (verified).
4. Start the new build with the environment file containing `PICKUP_OTP_KEY`.
5. Run the smoke tests below. If any fails, redeploy the previous build; migration 42 only adds objects so older code keeps working. `npm run migration:revert` removes it if a schema rollback is required (verified, including with data present).

### 3. Post-deployment health and smoke tests (use test accounts; never real customers)
* `GET /v1/health/live` and `/v1/health/ready` return success (database and Redis reachable).
* Startup log shows no environment-validation error, and **no** `assignment expiry worker scheduled` line (the worker must stay off).
* `schema_migrations` lists `DispatchOperations1796004200000` and `npm run migration:show` reports nothing pending.
* As a dispatcher: `GET /v1/admin/dispatch/queue` returns 200. As a customer or driver the same route returns 403.
* With a staging booking: assign (expect 422 `ASSIGNMENT_BLOCKED` until licence-class mappings exist, which is the correct fail-closed behaviour), and confirm no assignment row was written.
* Pickup code (only once mappings and a staging pair exist): arrive, read the code as the customer, start with a wrong code (409, counted) and then the right one (200); search the application log for the code (must find nothing).
* `POST /v1/safety/sos` as a test user returns the response stating that no emergency service is contacted.
* Outbox: new `assignment.*`, `trip.*`, `support.*`, `safety.*` events stay `pending` (no consumer registered); existing Phase 14 and authentication e-mail delivery is unaffected.
* Re-run `npm audit --omit=dev` on the build host (clean locally: 0 vulnerabilities).
