# Deployment notes for Phase 11 (information only, nothing is deployed from this repository state)

Reported environment (Hostinger VPS): Ubuntu, 2 vCPU, about 8 GB RAM, 96 GB disk, Docker and Docker Compose. NestJS in a Node.js 24 Debian-slim container (multi-stage build, non-root user), PostgreSQL 16 with PostGIS, Redis 7, persistent volumes for PostgreSQL, Redis and private file storage (`/app/storage`). PostgreSQL and Redis are not publicly exposed. Repository on the server: `/root/sb-travels/travels_backend`; Compose file `/opt/sb-travels/compose.yml`; production environment file `/opt/sb-travels/config/.env`.

The `Dockerfile` and `.dockerignore` exist only on the VPS (created in Phase 10 deployment) and are **not** in this repository. They were deliberately not recreated or overwritten here. Before Phase 11 is deployed, copy them into the repository from the server so that builds are reproducible.

## What Phase 11 will require from the deployment

| Item | When | Notes |
|---|---|---|
| Apply new forward migrations (in order) and re-run `npm run seed` (idempotent) | each batch that adds them | 11.1 needs only the seed: `OPERATIONS` gains `fleet:approve`. No migration in 11.1 |
| New environment variables | per batch, always documented in `.env.example` with safe defaults | none in 11.1 |
| sharp (already in use) | image batches | glibc Debian-slim image is the verified target. Verify one encode in the real image |
| Malware scanner (ClamAV, self-hosted) | 11.2, **not installed or deployed yet** | a signature database load needs roughly 1 to 1.5 GB RAM resident on a typical setup (to be measured, not assumed). On 8 GB shared with PostgreSQL, Redis and the API this is feasible but must be assessed; a scanner as a separate container reached over a socket keeps it isolated. Scan concurrency must stay 1 on 2 vCPUs |
| Disk | document and photo batches | storage volume growth, retention policy (configurable, no automatic permanent deletion) |
| CPU and memory limits | all image work | image processing concurrency stays bounded (2 running, 8 queued today); revisit when ClamAV shares the host |

No AWS or other paid infrastructure is introduced. NestJS Observe is not installed.

---

## Phase 11.2 additions (document engine). Nothing here has been applied to the VPS.

### Required changes when 11.2 is deployed
1. **Migration `DocumentEngine1796002400000`** (`npm run migration:run`): adds eight scan columns and two guard triggers. It is forward-only and has a tested `down`. Fresh initialisation (25 migrations), revert and re-apply were verified on a scratch database.
2. **No seed change** in 11.2 (the `fleet:approve` mapping from 11.1 still needs `npm run seed` once).
3. **Environment** (`/opt/sb-travels/config/.env`): all new variables are optional with secure defaults and are listed in `.env.example`. With the defaults the engine accepts uploads but **nothing can be approved**, because `DOCUMENT_SCANNER_PROVIDER=none` keeps every file quarantined. To use the engine in production set `DOCUMENT_SCANNER_PROVIDER=clamav` and run the scanner (below). `DOCUMENT_SCANNER_PROVIDER=test` is rejected at startup in production.
4. **Storage:** document objects go to `/app/storage/documents` on the existing persistent volume (sized by upload volume; no retention deletes anything).
5. **Dockerfile / .dockerignore:** no change is required by 11.2 (sharp is already in the image). The files are still only on the VPS and were not recreated here.

### Proposed ClamAV service (proposal only; to be adapted by whoever owns `/opt/sb-travels/compose.yml`)
```yaml
  clamav:
    image: clamav/clamav:stable          # official image; pin a version tag/digest after the trial
    restart: unless-stopped
    networks: [internal]                  # the same private network as api/postgres/redis
    # no "ports:" on purpose: clamd (3310) must never be published
    volumes:
      - clamav_db:/var/lib/clamav        # persistent signatures: avoids a full re-download on restart
    environment:
      CLAMAV_NO_FRESHCLAMD: "false"      # keep signatures updating
    mem_limit: 2g                         # estimate-based cap; measure first
    cpus: 1.0
    healthcheck:
      test: ["CMD-SHELL", "echo PING | nc -w 3 127.0.0.1 3310 | grep -q PONG"]   # verify the image provides nc, otherwise use clamdcheck.sh
      interval: 30s
      timeout: 10s
      retries: 5
      start_period: 180s                  # signature load
volumes:
  clamav_db:
```
clamd configuration to mount or set (names are the standard clamd.conf options): `TCPSocket 3310`, `MaxThreads 2`, `ConcurrentDatabaseReload no`, `StreamMaxLength 25M`, `MaxFileSize 25M`, `MaxScanSize 50M`. The API container then gets `DOCUMENT_SCANNER_PROVIDER=clamav`, `CLAMAV_HOST=clamav`, `CLAMAV_PORT=3310`. Add `depends_on` is optional: the API tolerates the scanner being down.

Rollout order: deploy code + migration with the scanner `none` -> start the ClamAV container on its own and measure memory (`docker stats`), time to ready and scan latency with a few test files -> only then switch the API to `clamav`. The EICAR test string is the standard harmless way to prove detection end to end on the real host (not executed in this repository).

### Resource summary (estimates; see `malware-scanning.md`)
ClamAV adds roughly 1 to 1.6 GB resident and about a core while scanning. Image processing in the API stays bounded (2 concurrent decodes, 8 queued; scans 1 at a time). No paid infrastructure is proposed.

---

## Phase 11.3 additions (vehicle categories). Nothing here has been applied to the VPS.
1. **Migrations `VehicleCategoryCapacityRange1796002500000` and `TwoWheelerCatalogue1796002600000`** (`npm run migration:run`). The second widens passenger capacity to 1-16 and adds `motorcycle`/`scooter` classes; its `down` fails by design if rows use the new range. First migration: adds a nullable column and one check. No data changes; the seven seeded categories keep `NULL`. Forward-only with a tested `down` (the down drops the column, so any minimum values entered meanwhile are lost).
2. **No environment variable, no dependency, no Dockerfile change.**
3. **Run `npm run seed` once after the migrations** to insert the nine launch categories as drafts (idempotent; the seven `SEATER_*` rows are untouched; total 16). **Activating** each category is then an ADMIN/SUPER_ADMIN action with a recent step-up (`POST .../activate`) after the business confirms luggage and amenities. Activate BIKE/SCOOTY only after the compliance decisions D-29 to D-31.

## Checkpoint 11.8 additions (partner addresses, vehicle registry and lifecycle). Nothing here has been applied to the VPS.
1. **Migration `CategoryOperatingEligibility1796002700000`** (`npm run migration:run`): adds `vehicle_categories.operating_eligibility` (default `eligible`) and marks the existing motorcycle/scooter categories `compliance_pending`. `down()` drops the column.
2. **Run `npm run seed` after the migration.** It adds one role-permission mapping (`OPERATIONS` -> `vehicles:approve`, 317 in total) and writes the eligibility value for any newly inserted launch category. Idempotent.
3. No environment variable, no dependency, no Dockerfile change. Roles are read from the database on every request, so the new permission applies without a restart.
4. Vehicle documents are not yet submittable through the API (batch 11.10): until then a vehicle can only be activated by an administrator after its required documents exist in `vehicle_documents`; in production this means activation stays blocked (422 `VEHICLE_NOT_COMPLIANT`). That is the intended fail-closed behaviour.

## Checkpoint 11.10 additions. Nothing here has been applied to the VPS.
1. **Migrations** `VehiclePhotosAndDocumentPolicies1796002800000` and `VehicleGalleryIndexAlignment1796002900000` (`npm run migration:run`): tables `vehicle_photos`, `vehicle_document_policies`, two guard functions and triggers.
2. **New optional environment variables** (safe defaults): `VEHICLE_PHOTO_MAX_PER_VEHICLE`, `VEHICLE_PHOTO_MAX_BYTES`, `VEHICLE_PHOTO_MIN_SIDE`, `VEHICLE_PHOTO_MAX_SIDE`, `VEHICLE_PHOTO_MAX_PIXELS`.
3. No dependency or Dockerfile change. The sharp pipeline is the one already deployed for profile pictures; photos share its bounded concurrency, so memory use does not grow with gallery traffic. Photo objects live under the existing private storage volume (`vehicles/` prefix).
4. No policy is seeded: production vehicles keep the baseline document rules until staff approve policies.
5. **Phase 11.11:** migrations `AssignmentGuardAlignment1796003000000`, `AssignmentBlockersArrayFix1796003100000`, `AssignmentGuardCategoryScope1796003200000` replace one trigger function and add four read-only functions; no data is rewritten and no environment, dependency or Dockerfile change. Run `npm run migration:run` as usual. Existing assignments are unaffected; new ones for suspended/inactive partners are refused from this release.
6. **Phase 11.12 (action required before deploy):** add `SENSITIVE_DATA_KEY`, `SENSITIVE_DATA_KEY_VERSION`, `SENSITIVE_BLIND_INDEX_KEY` to `/opt/sb-travels/config/.env`. Generate them locally with `npm run sensitive:keygen`; do not reuse JWT/MFA secrets. **Production startup fails without both keys.** Back the keys up separately from database backups; losing them makes the encrypted fields unrecoverable. Migration `SensitiveIdentifierColumns1796003300000` adds columns and `NOT VALID` checks only (no data rewrite, no keys needed). No Dockerfile or dependency change. Backfill/rotation (`npm run sensitive:backfill|rotate`) are manual, dry-run by default, and need the keys and a fresh database backup.


## Phase 11.13 - 11.26 deployment notes
- Three new migrations (#35-#37); run `migration:run` after taking a database backup. They are additive; the down migrations restore the previous guard bodies.
- New env vars: `FLEET_EXPIRY_SWEEP_ENABLED` (default false), `FLEET_EXPIRY_SWEEP_INTERVAL_MINUTES` (60), `FLEET_EXPIRY_SWEEP_BATCH` (100). Enable the sweeper only after the scanner/outbox verification in Phase 20.
- Run `npm run seed` once so OPERATIONS gains `drivers:approve` (idempotent).
- **No driver-vehicle pairing is possible until the business approves licence-class rules** (`/admin/licence-class-rules`). Plan this before go-live.
- Still required before production: encryption keys and backups (`sensitive-data-encryption.md`), real scanner and qpdf, VPS Dockerfile sync, the MFA `requiredForAccount` fix.
