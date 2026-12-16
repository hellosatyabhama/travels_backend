# Driver app integration guide (Phase 16)  [Implemented backend; no app code written]

All coordinates, identifiers and times below are **fictional**. Base path `/v1`; bearer token required; permission `tracking:share`. While `TRACKING_ENABLED=false`, or while no tracking notice has been published, the notice, start and send calls answer `409 TRACKING_DISABLED` / `409 TRACKING_CONSENT_NOT_CONFIGURED`: the app must hide sharing, not retry.

## 1. When sharing may start
Only while the trip is `driver_en_route`, `driver_arrived` or `in_progress` and you hold its current accepted assignment. Accepting a job does not allow sharing. `GET /driver/trips/{id}/tracking`:
```json
{ "success": true, "data": { "state": "none", "canStart": true, "blockedBy": null, "session": null } }
```
`blockedBy` is one of `TRACKING_DISABLED`, `TRACKING_CONSENT_NOT_CONFIGURED`, `TRACKING_NOT_ALLOWED`, `TRACKING_RESUME_NEEDS_APPROVAL`, `TRACKING_PARTITION_COVERAGE_MISSING`.

## 2. Notice and start
1. `GET /driver/tracking/consent-notice` → `{ id, version, title, content, effectiveFrom }`. Show `content` exactly as received (the text is supplied by the business, not by this app).
2. After the driver agrees: `POST /driver/trips/{id}/tracking/start`
```json
{ "acknowledged": true, "legalDocumentId": "11111111-2222-4333-8444-555555555555", "deviceId": "pixel-demo" }
```
→ `{ "trackingSessionId": "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", "tripId": "…", "status": "active", "startedAt": "2030-01-01T10:00:00.000Z" }`.
Calling start again returns the same session. `409 TRACKING_NOTICE_CHANGED`: fetch the notice again and ask again. Keep `startedAt`: **no event may be older than it**.

## 3. Sending locations
`POST /driver/trips/{id}/locations`
```json
{ "trackingSessionId": "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  "events": [
    { "clientEventId": "d7f3a1c04b5e4d0c", "clientSequence": 41, "recordedAt": "2030-01-01T10:00:05.000Z",
      "latitude": 12.000100, "longitude": 77.000100, "accuracyM": 8.5, "speedMps": 11.2, "headingDeg": 92.0, "source": "gps" } ] }
```
* `clientEventId`: 8–64 of `A-Za-z0-9_-`, unique per event, **generated once and reused for every retry**. `clientSequence`: integer ≥ 0, increasing within the session. `recordedAt`: ISO-8601 **with zone**, from a corrected clock. Optional: `accuracyM`, `speedMps`, `headingDeg` [0,360), `altitudeM`, `source` (`gps|fused|network|unknown`).
* 1–50 events per request. The send frequency is your decision (configurable on the server; the limit is 60 requests/min, so batch rather than send faster). No reporting cadence is mandated by the backend.

Response (`200`): one outcome per event, in request order:
```json
{ "trackingSessionId": "…", "serverTime": "2030-01-01T10:00:06.100Z",
  "results": [ { "index": 0, "clientEventId": "d7f3a1c04b5e4d0c", "outcome": "accepted", "flags": [] } ],
  "accepted": 1, "historyOnly": 0, "duplicates": 0, "rejected": 0 }
```
| outcome | meaning | queue |
|---|---|---|
| `accepted` | stored; newest | remove |
| `history_only` | stored, older than the newest already held | remove |
| `duplicate` | already stored (same payload) | remove |
| `rejected` + `code` | `INVALID_EVENT`, `INVALID_FIELD`, `INVALID_COORDINATES`, `EVENT_TOO_OLD`, `EVENT_IN_FUTURE`, `EVENT_BEFORE_SESSION`, `EVENT_ID_CONFLICT` | remove (resending cannot help; `EVENT_ID_CONFLICT` means an id was reused for different data: a client bug) |

`flags` (`low_accuracy`, `high_speed`, `implied_speed_high`, `late`) are advisory. They never affect the trip, your account or your status.

Request-level answers (nothing stored): `409 TRACKING_SESSION_ENDED` (**discard that session's queue**), `404 TRACKING_SESSION_NOT_FOUND`, `413 BATCH_TOO_LARGE`, `429 TRACKING_RATE_LIMITED` (back off, keep queue), `503` (retry later with the same ids).

## 4. Offline and restart
Keep a bounded local queue; resend the **same** events (same ids) until each is acknowledged as above. After a restart call `GET …/tracking` first: if the session is not `active`, stop and clear the queue. The server accepts nothing for an ended session, not even a retry of an event it already stored.

## 5. Stopping
`POST /driver/trips/{id}/tracking/privacy-stop` with `{ "reason": "Personal safety concern", "withdrawConsent": false }`. Immediate and final for that session; no approval is needed and nothing happens to the trip or to you. The reason must not contain coordinates, e-mail addresses or long numbers and is never shown to the customer. To share again, operations must first approve (`TRACKING_RESUME_NEEDS_APPROVAL` until then); you then acknowledge again and start a **new** session. There is no pause.

## 6. When the session ends by itself
Trip completed, cancelled, interrupted, no-show, assignment withdrawn or replaced, booking cancelled or rescheduled, or an operator closed it: the next send answers `409 TRACKING_SESSION_ENDED`. Stop collecting and clear the queue. A new assignment means a new session and new acknowledgement.

## 7. Not provided
No ETA, no routes, no distance, no earnings. The app must not send location outside an active session (the server would refuse it, and off-duty sharing is not allowed).
