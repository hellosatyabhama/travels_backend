# Location privacy and retention

Location is sensitive personal data. Defaults are restrictive; nothing here is a legal opinion.

## Collection boundaries  [Implemented]
* Collection only inside an explicit, consented session bound to a trip and an accepted, current assignment, and only in `driver_en_route`/`driver_arrived`/`in_progress`. No collection when off duty, between trips, or after the trip ends.
* The latest row is deleted when the session ends. There is no background or continuous driver surveillance.
* Ordinary pause is not offered. The exceptional privacy stop ends sharing immediately (mandatory reason, server timestamp, audit, no penalty, no auto-resume).

## Consent  [Blocked pending legal approval]
Technical support exists: `legal_documents` (`doc_type 'location_consent'`, versioned, published rows immutable), `consent_records` (append-only grant/withdraw), and the session stores the notice id and consent record id it started under. **No notice wording, legal basis or version is seeded or invented.** Until a published notice exists, no session can start (fail closed). A grant after a withdrawal in the same instant counts as withdrawn.

## Logging  [Implemented, tested on captured log output]
No coordinates, batches, GeoJSON points, tokens or authentication payloads in request logs, error responses, audit logs or socket diagnostics. Implemented as structural scrubbing in the Pino log formatter (`scrubForLog`, `scrubText`: position-bearing keys, coordinate pairs in text, WKT, EWKB hex, JWTs) on top of redact paths, so raw bodies, arrays and database error text are covered, not only known field names. Socket diagnostics log only event names and error names. Redis and partition errors log the error class only. Audit records contain actor, purpose, target id, outcome and time only. Health endpoints expose nothing location-related. See `tracking-architecture.md` for the paths.

## Customer and staff exposure
Customers get the minimal projection (no speed, altitude, flags, device or driver identifiers). Staff history is permission-gated, trip-scoped, time-bounded and audited. SUPPORT never sees history.

## Retention  [Deferred — legal/business approval required]
* **No retention period is defined.** None is invented, defaulted or implied.
* No worker, job, trigger or function deletes, detaches or drops location data or partitions. Partition maintenance is additive only and proven free of destructive statements by a test.
* Proposed configuration names for a future approved policy (not implemented): `TRACKING_RETENTION_DAYS` (unset ⇒ keep everything), `TRACKING_RETENTION_WORKER_ENABLED=false`. A future worker must start in dry-run mode, report counts, require explicit enablement, and archive before drop.
* The default partition is never emptied automatically.

## Data subject handling  [Deferred]
Export and erasure of location data for a driver or customer are not designed here; they depend on the retention/legal decision and Phase 21.
