# Redis location architecture  [Implemented]

Redis is a recoverable acceleration layer. PostgreSQL is the only durable record and the only authority. `latest-location.cache.ts`; tests: `test/unit/tracking.spec.ts` (Lua compare-and-set against the TypeScript ordering, fence, failures as misses) and `tracking-access` / `tracking-ingest` e2e (Redis down).

## Keys (namespace of the existing Redis module)
* `sb-travels:trk:v1:latest:{trackingSessionId}`: JSON of the newest accepted point, TTL `TRACKING_CACHE_TTL_SECONDS` (300).
* `sb-travels:trk:v1:fence:{trackingSessionId}`: set when the session ends; prevents a late write.

Keyed by **session**, not by trip or driver: a replacement driver has a new session, so a previous driver's value can never be read as the current position (assignment-generation isolation). No history is stored in Redis.

## Compare-and-set
A Lua script writes only when the new key `(recordedAtMicros, clientSequence, eventId)` is greater than the stored one and the fence is absent. Micros and sequence are integers (sequence ≤ 2^53−1, checked); event ids are compared as lower-case 32-hex strings, exactly as `compareKeys` and the SQL `ORDER BY` do. A property test generates random pairs and requires TypeScript and Redis to agree, including values near 2^53.

## When it is used
1. **After** the ingest transaction commits (never before), for the newest accepted event of the request.
2. Reads (snapshot, socket subscribe) try Redis, **then verify the live session in PostgreSQL**, and refill from `driver_location_latest` on a miss.
3. When a session ends the cache value is deleted and the fence set after the commit (the database row is deleted inside the transaction).

## Failure behaviour (all tested)
| Failure | Behaviour |
|---|---|
| Redis down before ingest | Ingestion succeeds from PostgreSQL; the per-driver limiter fails open (logged, no coordinates). |
| Redis fails after the commit | The accepted result is returned unchanged; the cache write is skipped; the next read refills. The driver never re-sends under a new id. |
| Cache expired or evicted | A miss; PostgreSQL answers; nothing about the trip changes. |
| Late cache write after termination or reassignment | Blocked by the fence; and a cached value is never returned without the live session check. |
| Application restart | Cache survives or refills; sockets reconnect and resubscribe. |

Redis expiry never completes, cancels or alters a trip.

## Not done
No Redis pub/sub fan-out (single instance: the in-process bus and PostgreSQL NOTIFY are used), no Socket.IO Redis adapter. Both are the documented path if a second instance is ever needed.
