# Customer app integration guide (Phase 16)  [Implemented backend; no app code written]

Fictional values only. Permission `tracking:read` (customers already hold it). Only the customer who owns the booking can read it; anyone else receives `404`, the same as for a booking that does not exist.

## Snapshot (HTTP)
`GET /v1/trips/booking/{bookingId}/tracking`
```json
{ "success": true, "data": {
  "tripId": "99999999-8888-4777-8666-555555555555", "state": "live", "staleAfterSeconds": 60,
  "position": { "latitude": 12.000100, "longitude": 77.000100, "accuracyM": 8.5, "headingDeg": 92.0,
                "recordedAt": "2030-01-01T10:00:05.000Z", "ageSeconds": 4 },
  "serverTime": "2030-01-01T10:00:09.000Z" } }
```
| `state` | Show |
|---|---|
| `not_started` | "Tracking has not started" (no position) |
| `live` | the marker; the position is no older than `staleAfterSeconds` |
| `stale` | "Location out of date" with the age. **Never draw it as a live marker.** |
| `unavailable` | "Live tracking is unavailable". No reason is given and none is implied (sharing may stop for any reason) |
| `ended` | "Tracking has ended"; no position |

`position` exists only for `live` and `stale`. The response has no speed, history, device or driver identity and no internal flag, and no ETA, distance or route: use your map SDK and show only what the response says. A missing update does not prove the driver is offline; do not show a connectivity claim.

## Live updates (Socket.IO)
Connect to the `/tracking` namespace with `auth: { token }` (never in the URL), send `subscribe` `{ tripId }`, and handle `snapshot`, `location`, `stale`, `unavailable`, `subscription.revoked`, `error`. Full contract: `websocket-event-contract.md`. Rules for the app:
* Subscribe only while the trip screen is open; `unsubscribe` when it closes.
* On `subscription.revoked` or `unavailable`: stop drawing; do not retry in a loop.
* On reconnect: fresh token, subscribe again, use the new `snapshot`. Missed `location` events are not replayed.
* If sockets are blocked, poll the snapshot sparingly (every 10–15 s at most).

## Ending
When the trip is completed, cancelled or interrupted, the booking is rescheduled, or the driver is replaced, the server ends the old sharing session and the customer sees `unavailable` or `ended`. A replacement driver's position appears only after they start their own session. Tracking never changes the booking, trip or payment.
