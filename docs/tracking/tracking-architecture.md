# Tracking architecture (Phase 16.1)

Labels: **[Implemented]** database layer of migration 1796004300000 (tested); **[Designed]** specified but not built (none remain except where marked); **[Deferred]**; **[Blocked]** pending approval. The application layer (services, controllers, gateway, cache) is also implemented and tested.

## Concepts that must stay separate
| Concept | Where it lives | Authority |
|---|---|---|
| Driver-reported location | request body | untrusted input |
| Persisted history | `driver_locations` (PostgreSQL, partitioned) | durable source of truth |
| Latest accepted location | `driver_location_latest` (one row per driver, active session only) + Redis cache | PostgreSQL authoritative; Redis acceleration |
| Customer-visible location | projection of latest (no speed/altitude/flags) | derived, only while authorised |
| Admin operational location | projection of latest/history by permission | derived, audited |
| Trip lifecycle state | Phase 15 (`trips`, `booking_assignments`) | **sole authority**; tracking reads it, never writes it |

A GPS point never changes a booking, assignment, trip or payment, and proximity never arrives, starts, completes, cancels, verifies a pickup code, prices, invoices or raises an emergency. Nothing in Phase 16 writes `trips`, `bookings`, `booking_assignments` or `trips.gps_distance_km`.

## Components
| Component | Responsibility | Source of truth for | Status |
|---|---|---|---|
| PostgreSQL/PostGIS | sessions, history, latest row, all invariants (binding, window, dedup, ordering) | everything durable | **[Implemented]** schema |
| Tracking session | the explicit, consented, trip-and-assignment-bound sharing interval | "may this driver share for this trip now" | **[Implemented]** table + triggers; service **[Implemented]** |
| Ingestion service (HTTP) | authenticate, authorise, validate, insert, upsert latest, then cache and publish | nothing durable itself | **[Implemented]** |
| Redis | latest-point cache, rate limits, pub/sub for the gateway | nothing | **[Implemented]** |
| WebSocket gateway | read-only fan-out after commit; own authentication and revocation | nothing | **[Implemented]**; Fastify compatibility proven by an executed spike |
| Customer snapshot | HTTP read of the authorised projection | — | **[Implemented]** |
| Admin queries | permission-controlled lists, current, history | — | **[Implemented]** |
| Phase 15 lifecycle | calls `fn_end_tracking_sessions` on every authority-ending transition | trip/assignment state | function **[Implemented]**; hooks **[Implemented]** (database triggers plus `closeOperationsForBooking`) |

## Tracking session lifecycle
```
(none) --driver start (consent + window + binding)--> active --privacy stop / consent withdrawn / trip or assignment ends / operator close--> ended
                                                         ^--- paused (reserved, unused) ---|
ended --(driver starts again)--> NEW session, resumed_from_session_id = the ended one
```
* **Start** requires: the authenticated driver's accepted, current assignment of the trip; trip in `driver_en_route`/`driver_arrived`/`in_progress`; a published, currently effective `location_consent` notice; a `granted` consent record of that driver for that notice not followed by a withdrawal. Missing any one fails closed (database triggers refuse; the service maps to `TRACKING_CONSENT_NOT_CONFIGURED`, `TRACKING_NOT_ALLOWED`, …). **[Implemented]**
* **Single session:** at most one active session per trip and per driver (partial unique indexes). Duplicate start requests collide on those indexes; the service treats the loser as "already active" and returns the existing session (idempotent start). **[Implemented]**
* **Binding:** driver, vehicle, assignment, trip, notice, consent record are fixed at insert and immutable. Every location row repeats the binding and a composite foreign key proves it matches its session. **[Implemented]**
* **End:** `ended_at`, `ended_reason` (12 closed values), optional `ended_by`, and a mandatory `ended_note` for `privacy_stop`, `consent_withdrawn`, `operator_closed`. `ended` is terminal: an ended session can never become valid again, so a reassigned or terminated trip cannot revive old authority. **[Implemented]**
* **Resumption:** a new session (new consent record), never a transition of the ended one — so audit evidence of each interval is immutable and an old session id can never be replayed. Whether staff must approve resumption is **[Blocked]** (D-T03a).
* **Privacy stop:** ends the session immediately even if the trip is `in_progress`; does not cancel, interrupt, suspend or penalise anything; the customer sees the generic `unavailable` state (no reason, no cause); an internal event row is recorded for future notification, none is sent. **[Implemented]**.

## Source of truth and failure behaviour
| Failure | Behaviour |
|---|---|
| PostgreSQL unavailable | ingestion returns transient `TEMPORARILY_UNAVAILABLE` (client keeps and retries); snapshots return `unavailable`; sockets send `tracking.unavailable`. No event is acknowledged unless committed. |
| Redis unavailable / flushed / evicted | requests still succeed; cache write skipped; reads fall back to `driver_location_latest`; nothing committed is lost. |
| WebSocket gateway unavailable | HTTP ingestion and snapshot polling continue; no state depends on sockets. |
| Cache expiry | read PostgreSQL; never interpreted as trip end. |
| Application restart | all state is in PostgreSQL; sockets reconnect and receive a snapshot. |
| Concurrent ingestion | serialised per event id (advisory lock) and ordered by the latest key; see below. |
| Assignment replacement / session revocation | session ended in the same transaction as the lifecycle change; latest row deleted; Redis key and rooms invalidated after commit. |

**Broadcast rule:** publish only after the database transaction commits. A rolled-back or unauthorised event is never cached or emitted. **[Implemented, tested]**

## Linearisation point (ingestion versus ending)
An ingestion transaction takes the session row `FOR SHARE`; the ender's `UPDATE` takes `FOR NO KEY UPDATE`, which conflicts. Therefore each ingestion either commits **before** the ender acquires the row (the point is recorded under valid authority, `recorded_at <= ended_at`) or runs **after** the ender commits and is refused with "not active". The linearisation point is the session row lock. A foreign-key `KEY SHARE` alone would not serialise this, which is why the explicit `FOR SHARE` exists. **[Implemented, tested with two real connections, both orderings]**

## Lock graph analysis
Phase 15 order (`docs/dispatch/lock-order.md`): vehicle category, fleet partner, vehicle, vehicle documents, driver, driver documents, booking, assignment, trip, dispatch request. Tracking adds step 11: the tracking session row, then the latest row.

**A real deadlock was found and fixed in 16.2.** First version: ingestion locked the session (`FOR SHARE`) and then the foreign-key check on `trips` needed `KEY SHARE`, while a Phase 15 transaction holding the trip `FOR UPDATE` called the ender and waited for the session. PostgreSQL detected the cycle (`deadlock detected`) in a test. Fix: the trigger now takes `driver_profiles FOR KEY SHARE` and `trips FOR KEY SHARE` **before** the session, so every writer follows driver → trip → session. The session-start trigger takes driver (key share) → booking (share) → assignment (share) → trip (share), then inserts the session.

Pairings exercised with real concurrent connections (all passing, no 40P01): ingestion vs ender (both orders); ingestion vs a lifecycle holding the trip `FOR UPDATE`; ingestion vs a reassignment holding the old driver row; session start vs a booking cancel (booking → assignment → trip → ender); session start vs an offer creator holding the driver row; duplicate event race; concurrent latest upserts; concurrent partition maintenance.

**What is not claimed:** deadlock freedom in general. Not exercised: consent withdrawal racing a start; ending two sessions of different trips that share a driver; operator-initiated close racing a start; Phase 15's own two orderings of assignment and trip (documented as "assignment → trip" in some paths and "trip → assignment" in others, protected there by the booking lock). The service must treat `40P01`/`40001` as retryable (bounded retries, then `TEMPORARILY_UNAVAILABLE`). Latest-row upserts lock one driver row, so concurrent upserts for the same driver serialise without a cycle. Partition maintenance takes an advisory lock and never touches rows; creating a partition takes `ACCESS EXCLUSIVE` on the partitioned parent briefly (bounded by `lock_timeout 5s`), which can queue behind in-flight ingestion; run off-peak.

## Logging and privacy architecture  [Implemented]
Coordinates must never reach logs. Paths to cover: (1) pino request logging (the redact list currently contains no coordinate field; add `latitude`, `longitude`, `lat`, `lng`, `coordinates`, `location`, `events[*]`, `geometry`, and stop serialising request bodies for `/driver/trips/*/locations`); (2) exception filter / error responses: PostgreSQL error detail can include the failing row ("Failing row contains …"); the filter must map known constraint names to fixed messages and never forward `detail`/`where`; (3) audit records: actor, purpose, target id, outcome, time — no coordinates; (4) WebSocket diagnostics: log event type, counts and ids only; never tokens or payloads; (5) health endpoints expose no location data. Field-name redaction alone is insufficient because raw bodies and driver error details can carry values under any key; the plan is allow-list logging for tracking routes plus the error-detail stripping, covered by a test that ingests a known coordinate and greps every log sink. The existing PostGIS point serialisation (GeoJSON) must also be covered.
