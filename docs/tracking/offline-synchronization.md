# Offline synchronisation and reconnect  [Implemented]

The backend is authoritative; the app is a store-and-forward client.

## What the server does with an event
| Situation | Result |
|---|---|
| Inside the session window, newer than the stored latest | `accepted`, becomes the latest, broadcast |
| Inside the window, older than the stored latest (out of order or delayed) | `history_only`: stored, never overwrites latest, not broadcast as current |
| Already stored (same session and `clientEventId`, same payload) | `duplicate` (success) |
| Same `clientEventId`, different payload or timestamp | `rejected EVENT_ID_CONFLICT` |
| Recorded before the session started | `rejected EVENT_BEFORE_SESSION` (strict, D-T26) |
| Recorded inside the window but delivered after it ended | **rejected** (`409 TRACKING_SESSION_ENDED`): nothing is accepted for an ended session, not even an exact retry. Discard the queue. |
| Older than 6 h or more than 30 s in the future | `rejected` (never overrides authority) |
| Session ended / not authorised | whole request refused; **nothing** stored |

## Client rules
1. Start a session first; stamp every event with a corrected clock; keep a per-session monotone `clientSequence`.
2. Queue events locally; send in order, ≤ 50 per request; resend the identical batch on any failure.
3. Remove an event from the queue only when the response lists it as `accepted`, `history_only`, `duplicate` or permanently `rejected`.
4. On `TRACKING_SESSION_ENDED`, `TRACKING_SESSION_NOT_FOUND` or `TRACKING_NOT_AUTHORISED`, discard the queued events of that session and stop collecting. A new assignment is a new session with fresh consent; never reuse an old session id.
5. After a device restart, read `GET /driver/trips/{id}/tracking` first: if the session is no longer `active` do not resume it.
6. Background/foreground and connectivity gaps need no special call; late events are reconciled by the rules above.

## Reconnect (customers and staff)
A socket reconnect sends `subscribe` again and receives a fresh `snapshot`; a missed `location` is never replayed. If the socket is unavailable the client polls the HTTP snapshot. Redis loss is invisible to clients (PostgreSQL fallback).

## Assignment replaced while the driver was offline
The old session is already `ended`; its queued events are refused (`409 TRACKING_SESSION_ENDED`). They never become the new driver's position (latest is per session and replaced only by a newer session).
