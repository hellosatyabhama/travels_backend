# Phase 12 — deferred test scenarios (for Phase 20 unless stated)

Automated coverage that exists today: 13 engine unit tests; 31 catalogue-admin e2e; 39 pricing/search/quotation e2e; 6 OpenAPI-contract e2e; 11 database tests. The following are **not yet covered** and are recorded honestly.

| # | Scenario | Why deferred |
|---|---|---|
| 1 | Quotation **expiry on read** (an `active` row past `expires_at` is returned as `expired`) with a real clock | `quotes.expires_at` is immutable and the shortest validity is 5 min; needs a time-controlled test or an injected clock |
| 2 | Promotion **total/per-user limit exhaustion** | Redemptions require a booking; creatable only once Phase 13 exists |
| 3 | Concurrent **two-promotion / same-code** quoting under redemption pressure | Same as 2 |
| 4 | Load and soak: search/quote throughput with many categories, large boundaries (200 KB GeoJSON), many tariffs | Phase 20 performance scope |
| 5 | Spatial edge cases: boundary-exact pickup, polygons crossing the antimeridian, very large/very small areas, MultiPolygon with holes | Needs a curated geometry set |
| 6 | Round-trip and multi-day end-to-end pricing (reverse route, `minKmPerDay`, per-day allowance, night charge across midnight) through the API (engine unit tests cover the arithmetic) | Needs a larger synthetic world |
| 7 | Hourly/package quotation end-to-end (package-bound tariff, extra km/hour lines) | As above |
| 8 | Exclusive tax with several simultaneous rates and rounding at scale | Engine unit tests cover the arithmetic; API path covered for one rate |
| 9 | Tariff version effective-date boundaries (quote exactly at `effective_from`/`effective_until`) | Needs time control |
| 10 | Cancellation-policy ambiguity (two published) | No policy admin API; requires raw inserts |
| 11 | Fault injection: failure of the outbox/audit insert rolls the whole quotation back | Needs a controlled fault trigger |
| 12 | Authorisation matrix for **every** one of the 67 routes (only a representative set is exercised) | Phase 20 security sweep |
| 13 | Real BullMQ/outbox delivery of `commercial.*` events | Consumers do not exist; events stay pending by design |
| 14 | Search-persistence analytics/abuse limits | Feature deferred (C-10) |
| 15 | Phase 13 booking-time D-41 revalidation against changed catalogue | Phase 13 |
