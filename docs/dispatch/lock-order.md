# Lock order (Phase 15)

Extends `docs/fleet/lock-order.md`. A writer takes locks in this order and never goes backwards:

1. vehicle category (share)
2. fleet partner (share)
3. vehicle (share)
4. vehicle documents (share)
5. driver (UPDATE when assigning; share when answering)
6. driver documents (share)
7. **booking** (share for assignment work; Phase 13 cancel/reschedule take it FOR UPDATE first and then continue below)
8. assignment (UPDATE)
9. trip (UPDATE)
10. dispatch request (select-or-insert)
11. **tracking session** (Phase 16; `FOR SHARE` by ingestion and session start, `UPDATE` by `fn_end_tracking_sessions`), then the driver's latest-location row. Taken **last**. Every tracking writer first takes the same earlier rows it will need later: ingestion takes driver (key share) → trip (key share) → session; session start takes driver (key share) → booking (share) → assignment (share) → trip (share) → inserts the session. See `docs/tracking/tracking-architecture.md` for the deadlock that was found and fixed and what is not claimed.

| Operation | Order used |
|---|---|
| create / reassign offer | 1-6 → booking share → (old assignment) → new assignment → trip → dispatch request |
| accept | 1-6 (driver share) → booking share → assignment → trip |
| reject, withdraw, expire | booking share → assignment → trip → dispatch request |
| driver trip actions | booking share → trip → assignment (assignment locked after the trip only to read it; the trip row is the writer) |
| complete | booking share → trip → assignment, then the booking row is updated |
| pickup code (customer, staff) | booking share → trip |
| booking cancel / reschedule (Phase 13) | booking UPDATE → assignment → trip → dispatch request (`closeOperationsForBooking`) |
| support, safety | one row each (ticket, incident); no cross-aggregate locks |

**Serialisation guarantees.** Two offers for the same driver queue on the driver row; the loser then fails the exclusion constraint with `409 DRIVER_ALREADY_COMMITTED`. Two offers for one vehicle fail on the vehicle exclusion constraint. Two offers for one booking fail on the one-live-assignment index.

**Evidence, not a claim.** The concurrency tests in `test/dispatch/dispatch.e2e-spec.ts` run real simultaneous requests (same driver, same vehicle, same booking) and assert exactly one winner. They do not prove the absence of every possible deadlock: two paths take the booking row at different strengths (share vs update). PostgreSQL detects a cycle and aborts one transaction; the application maps that (`40P01`, `40001`) to `409 ASSIGNMENT_CHANGED_RETRY`, which is safe to retry with the same idempotency key. Deadlock freedom is **not** claimed.
