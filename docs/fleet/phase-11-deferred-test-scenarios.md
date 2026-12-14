# Phase 11: comprehensive scenarios deferred to Phase 20

Phase 11 keeps essential verification only (compilation, targeted unit and functional tests, critical authorization and integrity checks, migration consistency). The scenarios below are recorded for Phase 20 and extended after every batch.

## 11.1 Fleet partner administration
- Load and concurrency: 1000+ partners, list and search latency, parallel status decisions from several staff accounts, parallel PATCH of different and identical fields, GSTIN race between two creates.
- Security: permission matrix across all nine staff roles for every endpoint, step-up expiry boundaries (window edges), token of a suspended staff account, IDOR with partner ids of other tenants once partner scope exists, response-size and header checks, error bodies free of internal details, rate-limit behaviour per IP and per account under proxy settings.
- Data: audit and outbox completeness after mixed workloads, outbox growth with no consumer, events replayed once a consumer exists (idempotent on event id), soft-deleted partner interactions (GSTIN reuse, detail 404, reinstatement of deleted rows is impossible).
- Fault injection: database failure between audit and event insert, Redis unavailable (rate limiter fail-closed), connection loss during `FOR UPDATE`.
- Data-rule probes with direct SQL: every CHECK on `fleet_partners` (`active_requires_approval`, `approved_has_actor`, formats) against the service transitions.
- Masking review: manual inspection of every response, log line and audit row for partner contact data, GSTIN, PAN.
- Seed: fresh database and upgraded database both end with `OPERATIONS` holding `fleet:approve` and not `fleet:manage`; re-running the seed is a no-op.
- Compatibility: Swagger output includes all nine endpoints with accurate schemas; client contract tests.

## 11.2 Document engine
- **Real scanner:** ClamAV in its container: EICAR detection, clean PDF/JPEG/PNG, signature reload during a scan, container restart mid-scan (lease expiry recovery), daemon killed (every document deferred, none clean), `StreamMaxLength` smaller than a file, memory and latency under 50 concurrent uploads on the 2 vCPU host, effect on PostgreSQL latency while scanning.
- **End to end queueing:** outbox dispatcher enabled, BullMQ and Redis: request -> router -> consumer -> verdict; Redis outage during upload and during scan; duplicate and out-of-order events; worker restart; `DOCUMENT_SCAN_WORKER_ENABLED=false` on the API process with a separate worker process; two API instances sweeping at once.
- **File validation corpus:** polyglots (PDF+ZIP, JPEG+HTML), PDFs with obfuscated active content (`#xx` names, object streams, incremental updates), encrypted and linearised PDFs, PDFs with huge page trees, zip-bomb style PNG/JPEG, progressive and CMYK JPEGs, animated or interlaced PNG, 10 MB boundary, multipart abuse (many parts, huge field values, missing boundary, slow loris).
- **Storage faults:** disk full, permission denied, partial write, object deleted between upload and scan, storage root on a network volume, concurrent uploads of identical bytes by different staff, key collision.
- **Concurrency:** parallel uploads for one owner/type, parallel approve/reject/supersede, rescan racing a sweep, approve racing a download, owner status change racing an upload.
- **Authorization matrix:** all nine staff roles on every document endpoint, expired step-up boundaries, suspended staff accounts, document ids from another owner, enumeration timing of 404 versus 403.
- **Privacy and logging:** inspect application, database, Redis and BullMQ data for file names, paths, hashes of sensitive content, detection names; confirm retained failed jobs contain ids only.
- **Orphan handling on a real volume:** grace period boundaries, `delete` mode only after approval, very large directories (cursor paging), object appearing between check and delete.
- **Migration:** upgrade a database that already contains document rows (the new unique and trigger rules are applied to existing data), revert with data present, performance of the guard triggers on bulk inserts.
- **Retention:** behaviour when `DOCUMENT_RETENTION_DAYS` is set later (existing rows keep NULL), and the future purge job (not built).

## 11.3 Vehicle categories
- **Permission matrix:** all nine staff roles and customers/drivers on every route; suspended staff; expired step-up boundaries for activate/deactivate.
- **Registration integration (with 11.8):** vehicle insert/update against inactive, draft and over/under-capacity categories; concurrent registration versus capacity change and versus deactivation (FOR SHARE vs FOR UPDATE); category change on an existing vehicle.
- **Referential reality:** capacity changes with thousands of vehicles, with tariffs, packages, quotes and bookings attached; deactivating a category that has active tariffs or in-flight bookings (nothing may be cancelled); readers of inactive categories for historical bookings.
- **Two-wheelers:** BIKE/SCOOTY end to end (register a 1-seat vehicle, quote/booking of 1 passenger, reject 2), search and tariff behaviour for 1-passenger categories, pricing absent for them, driver licence-class and document-set handling once D-29 to D-31 are answered, seed idempotency and re-run on the deployed database, `TwoWheelerCatalogue` down-migration failure when rows use the new range.
- **Catalogue creation:** the nine launch categories activated through the API; duplicate-code race; very long/Unicode names; 30 features; feature replace races.
- **Performance:** list/search with large catalogues, sort stability on ties, offset paging deep pages, LIKE escaping.
- **Migration:** apply `VehicleCategoryCapacityRange` on a database with existing categories, vehicles, bookings (NULL minimum); revert with minimum values present (data loss) and its operational procedure.
- **Downstream:** Phase 12 search/catalogue consumers of `fleet.category.*` events (replay, duplicate delivery), outbox backlog while no consumer exists.

## D-19 follow-up (partner status in assignment eligibility)
- Suspended, inactive and rejected partner with vehicle or driver: new assignment refused by the database; existing confirmed assignments, bookings and trips unchanged; reinstated partner assignable again; race between suspension and assignment.

## Carried forward for later batches (to be filled in as they are built)
Document upload and scanning quarantine (malformed files, polyglots, oversized, scanner timeout and failure, concurrent upload of the same file), vehicle photo pipeline under load on 2 vCPUs, driver eligibility matrix and expiry races, assignment and availability exclusion races, sensitive-field handling, partner scope isolation (re-enabled only if the portal is approved later).

## Checkpoint 11.8 (partner addresses, vehicles, operating eligibility)
- **Vehicle registry under load:** thousands of vehicles, search plans with `q` on registration/manufacturer/model (no trigram index exists; confirm plans and decide), many concurrent registrations of the same number across processes, category deactivation racing registrations at higher concurrency, partner suspension racing vehicle registration.
- **Lifecycle:** every cell of the transition matrix including illegal ones, concurrent activate/deactivate from two instances, retirement with booking assignments in `offered`, `accepted`, `completed`, `replaced` and ended windows, DST-free Asia/Kolkata boundary of document expiry on the activation date, expired-on-today vs yesterday.
- **Documents gate:** class-specific and jurisdiction-specific requirements after D-31 is built; optional vs required types; a type deactivated after approval.
- **Operating eligibility:** two-wheeler category activated but `compliance_pending` is never returned by Phase 12 search or accepted by the 11.18 assignment guard; flipping to `eligible` and back with vehicles already assigned (existing confirmed bookings unaffected).
- **Partner addresses:** concurrent primary promotion from different instances (unique index backstop), coordinates at the poles/antimeridian, very long text, partner rejected mid-request, address text never in audit/events (grep), cross-partner id probing at scale.
- **Authorization matrix:** every vehicle/address route for every role, partner-scoped users (when the portal exists) denied on all admin routes, step-up expiry boundary.
- **Seed:** `vehicles:approve` applied on a database with custom role edits; second and third seed runs create no rows.

## From 11.9 / 11.10
- Photo upload under load with the shared 2/8 semaphore (503 behaviour), peak memory measurement, hostile image corpus (decompression bombs, polyglots), crash between object write and commit (orphan report), removal object-delete failure, gallery limit under concurrent uploads at the limit.
- Policy matrix: every precedence combination (category/class/city/state), effective-date edges, overlap at boundaries, policy retired mid-activation, relaxing policy vs the DB assignment guard.
- Document/activation race with real parallel connections many times over; expiry crossing midnight in the business time zone; vehicles without a service area; supersede during an in-flight activation.
- Authorization matrix for every new route across all staff roles; rejected-partner and retired-vehicle read-only matrix.
- 11.18 D-19 integration: partner suspension/deactivation through the real partner APIs while assignments are created through the future assignment APIs; load-level lock contention and `40P01` retry behaviour; policy activation exactly at a trip-date boundary; midnight crossing in Asia/Kolkata for document expiry; assignments for partner-owned drivers (cross-partner rule, once defined).
- 11.12 sensitive data: restore a backup without keys (controlled failure); key rotation across a large table with concurrent writers; backfill of a legacy production snapshot; blind-key rotation job; startup in production with each key variable missing or malformed; Pino output inspection for identifiers under error conditions; driver onboarding write paths (licence uniqueness race through the API); cross-environment key mix-up.
- D-41 enforcement: confirmed vs new booking context in the assignment guard once bookings exist (11.18/13).


## Phase 11.13 - 11.26 deferred scenarios (Phase 20)
- Expiry sweeper under load: tens of thousands of documents, two instances at once, a reviewer holding a document, interruption mid-run.
- Real ClamAV, qpdf and BullMQ delivery of `fleet.document.scan_requested`; hostile PDFs; scanner outage during onboarding submit.
- Concurrency at scale: many parallel standing assignments, partner suspension, category changes and block creation on the same rows (lock order in `lock-order.md`).
- Block versus booking-assignment race with real Phase 13/15 flows; D-41 quote and booking creation checks (Phase 12/13).
- Calendar pagination and truncation at 500 items on busy vehicles; timezone (Asia/Kolkata) boundaries at midnight and DST-free checks.
- Driver app end to end on a device: onboarding states, going online with an expired document, forced offline, no automatic online.
- Licence-class rule lifecycle once the business supplies mappings; Bike/Scooty commercial approval (D-29).
- Sensitive-data backfill dry run on a production copy (`sensitive:backfill`), key rotation rehearsal.
