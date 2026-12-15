# Phase 15 deferred test scenarios (for Phase 20)

Phase 15 ran targeted tests (see the final review). These broader scenarios are deferred.

## Concurrency and database
1. 100 concurrent offers over 10 drivers and 10 vehicles: exactly one winner per resource, no deadlock beyond retriable 409s.
2. Concurrent accept and withdraw of the same assignment; concurrent reject and expiry sweep; two sweep workers at once (advisory lock).
3. Concurrent booking cancellation and driver accept; concurrent reschedule and reassignment. *(Partly covered 2026-12-15: assign versus reschedule race, and accept versus reassign. Cancellation versus accept remains.)*
4. Concurrent `arrived` and `start`; two `start` calls with the correct code (one wins, one idempotent replay); concurrent wrong codes racing the attempt limit.
5. Concurrent SOS presses (one open alert per user and trip); concurrent emergency-contact creation at the 5-contact limit and primary switching.
6. Fault injection: force a failure after each write in create, reassign, accept, start and complete and prove the whole transaction rolls back (assignment, trip, history, audit, outbox). *(Partly covered 2026-12-15: create, reassign and reschedule, injected at the audit/outbox write. Accept, start and complete remain.)*
7. Lock-order stress with deadlock detection enabled: confirm every 40P01 maps to `ASSIGNMENT_CHANGED_RETRY` and the retry succeeds.
8. Migration 42 on a copy of production data volume; revert and re-apply. *(Fresh install, revert, apply over seeded Phase 14 data, re-apply and incompatible-row refusal done 2026-12-15 on a disposable database. Production volume remains.)*

## Dispatch and matching
9. Candidate matching with a large fleet (10k vehicles, 5k drivers): latency and memory; deterministic ordering on ties.
10. Every blocker code of readiness, one test each, including `PAYMENT_CASE_OPEN`, partial payments and `DISPATCH_REQUIRE_FULL_PAYMENT=true`.
11. Bike and Scooty with D-29 restrictions lifted in a fixture: full path to completion.
12. Licence-class rules from real approved mappings (none seeded).
13. Cross-partner assignment attempts through every endpoint (D-19, partner isolation).
14. A category made inactive between confirmation and assignment (D-41).

## Trips and pickup code
15. Timing: expiry at the boundary second; clock skew between app and database.
16. Brute force: automated guessing across re-issues; verify attempt and rate limits hold per caller and per trip.
17. ~~Code never appears in logs, audit values, outbox payloads, error bodies~~ **Done 2026-12-15** (`pickup-security.e2e-spec.ts`, real logger capture). Swagger examples are covered by the Swagger contract test; no open item.
18. Odometer, duration and waiting edge cases (zero, equal readings, 0 distance, very long trips over midnight and across DST-free IST).
19. Booking cancellation while the trip is `in_progress` (expect `TRIP_IN_PROGRESS`) and after `interrupted`. *(Reschedule while `in_progress` done 2026-12-15; cancellation and the `interrupted` cases remain.)*

## Support and safety
20. Attachment upload, scan, quarantine and release once the scanner is deployed (DX-20).
21. Internal-note confidentiality through every read path, search and export.
22. Ticket and incident pagination and sorting at volume; unread counts.
23. Safety: staff handover between acknowledging and resolving; a second staff acknowledging a resolved incident; evidence retention job once a policy exists.
24. SOS from a driver on a trip the driver was withdrawn from.

## Authorization and security
25. Full actor-permission matrix: every route against every role and an unauthenticated caller (generated from the OpenAPI document).
26. Step-up expiry boundaries on reassign, cancel, interrupt, re-issue, resolve and close.
27. Rate-limit behaviour with Redis down (fail closed or open per policy).
28. Idempotency: same key with different bodies, expired keys, parallel replays.

## Real infrastructure (Phase 20 / deployment)
29. Run the assignment expiry worker on BullMQ with a real window; verify exactly-once expiry and restart safety.
30. Outbox: confirm Phase 15 events stay pending with no consumer and flow when one registers; confirm Phase 14 and authentication email delivery is unaffected.
