# Admin / staff integration guide (Phase 16)  [Implemented backend]

Fictional values. All routes `/v1/admin/tracking/...`. Visibility depends on role; unauthorised and non-existent trips answer identically (`404`).

| Need | Call | Permission | Notes |
|---|---|---|---|
| Which trips are being shared | `GET /admin/tracking/trips?page&limit&state=live|stale|unavailable` | `tracking:read` | State and age only, **no coordinates**. SUPPORT sees only trips of its own eligible cases. |
| One trip now | `GET /admin/tracking/trips/{tripId}` | `tracking:read` | Position with `accuracyM`, `speedMps`, `headingDeg`, `recordedAt`, `ageSeconds`, state. |
| Track | Socket.IO `/tracking`, `subscribe {tripId}` | `tracking:read` | Staff receive `speedMps`; see `websocket-event-contract.md`. |
| History | `GET /admin/tracking/trips/{tripId}/history?from&to&limit&purpose&cursor` | `tracking:history` | `from`/`to` ISO-8601, window ≤ 1440 min; `limit` (default 100, capped by `TRACKING_HISTORY_MAX_POINTS`, default 500; the response sets `truncated`); `purpose` required (free text, no coordinates); opaque keyset `cursor`; ordered by `(recordedAt, id)`. Every call is audited with actor, trip, window, purpose and count, **never coordinates**. |
| Close sharing | `POST /admin/tracking/trips/{tripId}/close` `{ "reason": "…" }` | `tracking:manage` + step-up | Ends the session; the trip is untouched. |
| Allow sharing again after a privacy stop | `POST /admin/tracking/trips/{tripId}/approve-resume` `{ "reason": "…" }` | `tracking:manage` + step-up | Starts nothing; the driver must acknowledge and start a new session. |
| Partition health | `GET /admin/tracking/maintenance` | `tracking:manage` | Months covered, default-partition rows. |
| Create future partitions | `POST /admin/tracking/maintenance/partitions` `{ "monthsAhead": 3 }` | `tracking:manage` + step-up | Additive; refuses with `409 TRACKING_PARTITION_BLOCKED` if the default partition holds conflicting rows. Nothing is moved or deleted. |

Example list item: `{ "tripId": "…", "trackingSessionId": "…", "driverId": "…", "vehicleId": "…", "state": "live", "lastRecordedAt": "2030-01-01T10:00:05.000Z", "ageSeconds": 4, "startedAt": "2030-01-01T10:00:00.000Z" }`. History page: `{ "points": [{ "recordedAt", "latitude", "longitude", "accuracyM", "speedMps", "headingDeg", "trackingSessionId" }], "nextCursor": "…", "truncated": false }`.

## Who sees what
* OPERATIONS, ADMIN, SUPER_ADMIN: any one named trip's live state.
* DISPATCHER: only trips whose **current assignment that dispatcher created** (`booking_assignments.assigned_by`, offered or accepted). A trip id alone grants nothing; another dispatcher's trip answers `404`; a reassignment or withdrawal ends it; the list shows only their trips. No history, close or resume approval. This is the only existing dispatcher-to-trip relationship in Phase 15; no territory or branch scope was invented (business dependency D-T09a).
* SUPPORT: only while assigned to an unresolved ticket on that trip/booking, or while handling an acknowledged/in-progress safety incident on it; access ends when that stops being true (HTTP: next request; socket: within the revalidation interval).
* History: OPERATIONS, ADMIN, SUPER_ADMIN only. Not SUPPORT, DISPATCHER, customers or drivers.
* Location is an operational aid. It must not be treated as proof of misconduct, and it triggers no automatic action.
