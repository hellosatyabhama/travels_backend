# Location validation and quality

**Hard failures** reject an event; **quality flags** annotate an accepted event and never reject it or penalise a driver (the brief forbids automatic penalties). Nothing here claims to detect spoofing.

## Hard validation
| Rule | Where | Status |
|---|---|---|
| Latitude −90..90, longitude −180..180, finite numbers | DTO + `ck_driver_locations_location_fmt` | DB **[Implemented]**; service **[Implemented]** |
| Non-empty point | `ck_driver_locations_location_not_empty` | **[Implemented]** |
| accuracy ≥ 0, speed ≥ 0, heading in [0,360), altitude bounded | DTO + CHECKs | DB **[Implemented]** |
| `clientEventId` format, `clientSequence ≥ 0` | DTO + CHECKs | DB **[Implemented]** |
| `source` in `gps/fused/network/unknown` | DTO + CHECK | DB **[Implemented]** |
| Event not older than **6 h** (D-T12) | service | **[Implemented]**, configurable |
| Event not more than **30 s** in the future (P, `TRACKING_FUTURE_TOLERANCE_SECONDS`) | service | **[Implemented]**, configurable |
| `recorded_at >= session.started_at` | trigger | **[Implemented]**, strict, no skew tolerance (D-T26) |
| `recorded_at <= session.ended_at` once ended; active session otherwise | trigger | **[Implemented]** |
| Duplicate / conflicting event id | trigger + service | **[Implemented]** |
| Batch ≤ 50 events | service | **[Implemented]**, configurable |

## Quality flags (annotation only)  [Implemented]
Stored in `driver_locations.quality_flags text[]` **[Implemented column]**. Proposed vocabulary: `low_accuracy` (accuracy above a configurable threshold), `implied_speed_high` (speed between consecutive accepted points above a configurable ceiling, computed with `ST_Distance` on `geography`), `jump` (distance jump inconsistent with the time gap), `clock_skew` (server-minus-device time above a threshold), `late` (delivered after the freshness window), `stationary_repeat`. Flags are advisory: they never change trip, assignment, payment or driver state, and they are not shown to customers.

## Ordering and ties
Deterministic key `(recorded_at, client_sequence, event_id)`; out-of-order events are stored as history only. Identical timestamps are ordered by sequence and then event id, so every reader and the Redis compare-and-set reach the same winner.

## Limits of GPS-derived judgement
Straight-line distance between two points is not road distance and is never used for fare, billing or ETA (D-T20, D-T21). `trips.gps_distance_km` is not written.
