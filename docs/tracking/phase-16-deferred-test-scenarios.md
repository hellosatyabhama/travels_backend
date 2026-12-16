# Phase 16 deferred test scenarios

What Phase 16 **did** execute is in `phase-16-final-review.md`. The table lists only what was **not** executed (so it is not mistaken for passing coverage).

| Area | Scenario | Needed by |
|---|---|---|
| Scale | Sustained GPS ingestion at fleet size; ingestion into a populated partition; lock queueing of partition creation under load | Phase 20 |
| WebSocket | Hundreds of concurrent sockets; connection-capacity and memory; multi-instance (would need a Redis adapter, not built) | Phase 20 |
| Devices | Real Android/iOS background location, battery saver, device restart, multi-device for one driver | Phase 20 |
| Clock | Device clock behind the server against the strict `started_at` rule (D-T26) with real devices | Phase 20 |
| Network | Long offline periods with a full 50-event backlog; flaky mobile networks; proxy and WSS behaviour | Phase 20 / 21 |
| Redis | Outage and recovery under load; eviction policy of the production instance | Phase 20 |
| Database | Contention tests beyond the 8 concurrency tests (many drivers on one trip's lifecycle at once); authorisation-race stress | Phase 20 |
| Concurrency | **Updated in hardening:** the lock-wait assertions now observe `pg_blocking_pids(waiter) ∋ holder` (bounded 20 s, explanatory failure message) instead of "some lock wait"; 6 consecutive runs passed (one under CPU load). Original note: the lock-wait style tests in `tracking-phase16-concurrency.db-spec.ts` were timing-sensitive once (3 failures in one earlier run; every later run passed after the poll window was widened; the root cause was not proven). They should be re-run repeatedly under load and rewritten around explicit barriers | Phase 20 |
| Security | Penetration test of the socket and HTTP surface; token theft and replay | Phase 20 |
| Operations | Partition worker enabled in a production-like environment; default-partition blocker handling by an operator | Phase 21 |
| Privacy | Subject access and erasure; retention policy execution (no policy exists) | After approval |
| Provider | Routing/ETA (no provider approved) | After approval |

## Added at commit time
* **P0 release blocker:** intermittent `deadlock detected` in `bookings-inventory.db-spec.ts` (concurrent bookings, same vehicle window); origin not established against `da7e1a9`. Details and reproduction: `phase-16-final-review.md`.
* **Test reliability:** `admin-cli` e2e timeout under load (isolated run 11/11).
* **Security verification:** raw-SQL termination of a tracking session without NOTIFY (bounded to one stray delivery); verify in Phase 20.
