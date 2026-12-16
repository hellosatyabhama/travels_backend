# Tracking API inventory (Phase 16, implemented)

Status: **Implemented**. Counted from the generated OpenAPI document by `test/tracking/swagger-contract.e2e-spec.ts` (executed, 5/5 passed): **295 paths, 365 operations** for the application, of which **13 are Phase 16**. The documented Phase 15 baseline was 352; 352 + 13 = 365. The 13th operation (`approve-resume`) is the only deviation from the 12 designed in 16.0. The test harness adds 11 `/v1/probe/*` routes to the raw document; they are excluded from every count above and are not part of the application.

All routes are under `/v1`, use the standard response envelope and error codes, require a bearer JWT, and driver start, ingestion and notice calls are refused with `409 TRACKING_DISABLED` while `TRACKING_ENABLED=false`; the driver status call answers `200` with `blockedBy: TRACKING_DISABLED`; the gateway refuses connections. (The disabled-flag branch is not covered by its own automated test: every suite runs with the flag on.)

| # | Method and path | Permission | Scope | Step-up | Notes |
|---|---|---|---|---|---|
| 1 | `GET /driver/tracking/consent-notice` | `tracking:share` | the caller | – | The published `location_consent` notice. `409 TRACKING_CONSENT_NOT_CONFIGURED` when none is published. |
| 2 | `GET /driver/trips/{id}/tracking` | `tracking:share` | the caller's own trip | – | `state` none/active/ended, `canStart`, `blockedBy`, session. |
| 3 | `POST /driver/trips/{id}/tracking/start` | `tracking:share` | own trip, current accepted assignment, window en_route/arrived/in_progress | – | Body `{acknowledged:true, legalDocumentId?, deviceId?}`. Idempotent: a second call returns the same session. |
| 4 | `POST /driver/trips/{id}/tracking/privacy-stop` | `tracking:share` | own active session | – | Body `{reason, withdrawConsent?}`. Never blocked by operational state. Terminal. |
| 5 | `POST /driver/trips/{id}/locations` | `tracking:share` | own active session | – | Body `{trackingSessionId, events[1..50]}`. Per-event outcomes. Rate limited. |
| 6 | `GET /trips/booking/{bookingId}/tracking` | `tracking:read` | the customer's own booking | – | Projection only; another customer's booking is `404`. |
| 7 | `GET /admin/tracking/trips` | `tracking:read` | role-scoped (case-gated for SUPPORT) | – | Paginated; state and age only, **no coordinates**. |
| 8 | `GET /admin/tracking/trips/{tripId}` | `tracking:read` | one named trip | – | Current position with accuracy, speed, heading. |
| 9 | `GET /admin/tracking/trips/{tripId}/history` | `tracking:history` | one named trip, operating roles only | – | `from`, `to` (≤1440 min), `limit` (≤500), `purpose`, keyset `cursor`. Audited without coordinates. |
| 10 | `POST /admin/tracking/trips/{tripId}/close` | `tracking:manage` | one named trip | required | Body `{reason}`. Ends the session; audited. |
| 11 | `POST /admin/tracking/trips/{tripId}/approve-resume` | `tracking:manage` | one named trip | required | Body `{reason}`. Allows a **new** session after a privacy stop; starts nothing. |
| 12 | `GET /admin/tracking/maintenance` | `tracking:manage` | system | – | Partition coverage, default-partition row count; no location data. |
| 13 | `POST /admin/tracking/maintenance/partitions` | `tracking:manage` | system | required | Body `{monthsAhead 0..12}`. Additive only. |

## Behaviour of every operation when `TRACKING_ENABLED=false` (the default; executed in `tracking-disabled.e2e-spec.ts`)
| # | Operation | Disabled answer |
|---|---|---|
| 1 | consent notice | `409 TRACKING_DISABLED` |
| 2 | driver status | `200`, `canStart:false`, `blockedBy:TRACKING_DISABLED` |
| 3 | start | `409 TRACKING_DISABLED`; no session row |
| 4 | **privacy stop** | **works** (a driver can always stop; ends any session that was active before the switch-off) |
| 5 | send locations (one or batch) | `409 TRACKING_DISABLED`; nothing stored, cached or published |
| 6 | customer snapshot | `200`, `state` `not_started`/`unavailable`/`ended`, **never a position** (neither from Redis nor PostgreSQL) |
| 7 | admin list | `200`, empty |
| 8 | admin current | `404` (no position is served) |
| 9 | history | `409 TRACKING_DISABLED` |
| 10 | **operator close** | **works** |
| 11 | approve resume | works (it only records an approval) |
| 12, 13 | maintenance | work (they touch no location data) |
| socket | handshake refused; no delivery |
The automatic end of sessions on completion, cancellation, reschedule and withdrawal is database-level and is unaffected. Dispatch, assignment, pickup verification, trip completion, support and SOS were exercised with the flag off and behave as before.

## Error codes specific to tracking
`TRACKING_DISABLED` (409), `TRACKING_CONSENT_NOT_CONFIGURED` (409), `TRACKING_NOTICE_CHANGED` (409), `TRACKING_NOT_ALLOWED` (409), `TRACKING_RESUME_NEEDS_APPROVAL` (409), `TRACKING_SESSION_ENDED` (409), `TRACKING_SESSION_NOT_FOUND` (404), `BATCH_TOO_LARGE` (413), `TRACKING_RATE_LIMITED` (429), `TRACKING_PARTITION_COVERAGE_MISSING` (503), `TRACKING_PARTITION_BLOCKED` (409), `TRACKING_PARTITION_BUSY` / `TRACKING_PARTITION_FAILED` / `TRACKING_PARTITION_COVERAGE_UNKNOWN` / `TRACKING_TEMPORARILY_UNAVAILABLE` (503), `TRACKING_ACKNOWLEDGEMENT_REQUIRED` / `TRACKING_CONSENT_REQUIRED` / `TRACKING_REASON_NOT_ALLOWED` / `TRACKING_NOTHING_TO_APPROVE` / `TRACKING_NOT_AUTHORISED` (4xx), `INVALID_WINDOW` / `INVALID_CURSOR` / `INVALID_REQUEST` (400). Per-event codes are in `location-ingestion-contract.md`.

## Retry behaviour
Safe to retry: 2, 3, 5, 6–9, 12. Retry of 4, 10 and 11 returns the already-ended / already-approved state. A `409 TRACKING_SESSION_ENDED` is final: discard the queued events (see `offline-synchronization.md`). 429 and 503 are retryable with back-off.

## Not built (by instruction)
No pause/resume endpoint, no notification delivery, no ETA, no routing, no distance, no SOS attachment, no retention endpoint.
