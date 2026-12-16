# Location ingestion contract

Status legend: **[Implemented]** in the database (migration 1796004300000), **[Implemented]** in the database and in the HTTP service (`location-ingest.service.ts`), executed in `tracking-ingest.e2e-spec.ts`; **[Blocked]** items need approval.

## Transport and shape  [Implemented]
HTTP only (D-T04). One endpoint accepts a batch of 1..50 events; a single update is a batch of one.

`POST /driver/trips/{tripId}/locations`

```json
{
  "trackingSessionId": "uuid",
  "events": [
    {
      "clientEventId": "8-64 chars, [A-Za-z0-9_-]",
      "clientSequence": 0,
      "recordedAt": "2026-12-16T09:30:00.123Z",
      "latitude": 12.9716, "longitude": 77.5946,
      "accuracyM": 8.5, "speedMps": 11.2, "headingDeg": 270.0, "altitudeM": 920.0,
      "source": "gps"
    }
  ]
}
```

| Field | Unit / range | Nullable | Notes |
|---|---|---|---|
| `clientEventId` | 8–64 chars `[A-Za-z0-9_-]` | no | Stable across retries; unique per session [Implemented: `ck_driver_locations_event_id_format`] |
| `clientSequence` | integer ≥ 0 | no | Monotone per session on the device; tie-break only, never an authority [Implemented: `ck_driver_locations_client_sequence_nonneg`] |
| `recordedAt` | ISO-8601 UTC, ms precision | no | Device time. Stored with microsecond precision. |
| `latitude` / `longitude` | degrees WGS84 (SRID 4326), −90..90 / −180..180 | no | Range enforced in the database (`ck_driver_locations_location_fmt`); empty points refused (`ck_driver_locations_location_not_empty`) |
| `accuracyM` | metres ≥ 0 | yes | `ck_driver_locations_accuracy_nonneg` |
| `speedMps` | m/s ≥ 0 | yes | `ck_driver_locations_speed_nonneg` |
| `headingDeg` | 0 ≤ x < 360 | yes | `ck_driver_locations_heading_range` |
| `altitudeM` | metres, bounded | yes | Optional; `ck_driver_locations_altitude_range`. Never shown to customers. |
| `source` | `gps`, `fused`, `network`, `unknown` | no (default `unknown`) | `ck_driver_locations_source` |

**Server-derived, never accepted from the client:** driver (from the authenticated session), vehicle, assignment, trip authority, `received_at`, `quality_flags`. The event DTO has no driver, vehicle or assignment field: any such member in an event is never read. The `trackingSessionId` must belong to the authenticated driver **and** to the trip in the path, otherwise the answer is `404 TRACKING_SESSION_NOT_FOUND` (identical for another driver's session and an unknown one). **[Implemented, tested: cross-driver, cross-trip, cross-assignment]** The database independently refuses any row whose (session, trip, driver, assignment, vehicle) is not the session's own binding (`fk_driver_locations_session_binding`) **[Implemented]**.

## Per-event outcomes  [Implemented]
The response lists each `clientEventId` with exactly one outcome, so the mobile client can remove acknowledged events from its offline queue:

| Outcome | Meaning | Remove from queue? |
|---|---|---|
| `accepted` | Stored; may have become the latest position | yes |
| `history_only` | Stored; older than the current latest, or delivered late inside the window; not shown as current | yes |
| `duplicate` | Same session + `clientEventId` and identical payload already stored (idempotent retry) | yes |
| `rejected` + `code` | Not stored | yes for permanent codes, no for transient (below) |

Permanent rejection codes (retrying cannot help): `INVALID_COORDINATES`, `INVALID_FIELD`, `EVENT_TOO_OLD`, `EVENT_IN_FUTURE`, `EVENT_BEFORE_SESSION`, `EVENT_AFTER_SESSION_END`, `EVENT_ID_CONFLICT` (same id, different payload). Transient (retry later): `TEMPORARILY_UNAVAILABLE`, `RATE_LIMITED`. Envelope-level failures (`401/403`, `TRACKING_SESSION_ENDED`, `TRACKING_NOT_AUTHORISED`, batch above 50, malformed JSON) persist **nothing** and apply to the whole request.

Batch semantics are **partial per event** (D-T05): events are independent; the response is deterministic for a given batch and session state, and re-sending the whole batch unchanged is always safe.

## Event identity and conflicting retries  [Implemented in database; service compares payloads]
The database refuses any second row with the same `(tracking_session_id, client_event_id)` regardless of `recorded_at`, coordinates or partition, raising `unique_violation` on `uq_driver_locations_session_event`. The service reads the stored event first: identical payload ⇒ `duplicate` (success); different payload ⇒ `EVENT_ID_CONFLICT`. A concurrent identical retry that loses the race receives the named unique violation and is re-read as `duplicate`.

## Ordering  [Implemented in database]
An accepted event becomes the driver's latest position only if its key `(recorded_at, client_sequence, event_id)` is greater than the current latest of the same session. Equal `recorded_at` → higher `client_sequence` wins → higher event id (lowercase uuid text) wins. Older events are stored as history and never overwrite a newer latest.

## Authority checks the service performs before inserting  [Implemented]
1. Valid, non-revoked session and an unexpired access token; permission `tracking:share`.
2. The tracking session belongs to the caller and to `{tripId}` and is `active`.
3. The trip is still in the window (`driver_en_route`, `driver_arrived`, `in_progress`) and the assignment is still current and `accepted`.
4. Per-event: age ≤ 6 h, not more than 30 s in the future (`TRACKING_FUTURE_TOLERANCE_SECONDS`), range checks, then insert inside one transaction.

The database repeats the decisive checks (active session, `recorded_at >= started_at`, `recorded_at <= ended_at` once ended) so a missed service check cannot store a point after authority ended. The six-hour age allowance never widens authority.

## Mobile retry rules  [Implemented]
Retry the identical batch on network failure, `5xx` or `TEMPORARILY_UNAVAILABLE`, with exponential backoff and jitter; never edit events between retries. Drop an event only when the response lists it as `accepted`, `history_only`, `duplicate` or permanently `rejected`. On `TRACKING_SESSION_ENDED`/`TRACKING_NOT_AUTHORISED` discard the whole tracking context and stop collecting. See `offline-synchronization.md`.
