# Assignment state machine

`booking_assignments.status`

```
            ┌───────── accept (driver) ─────────► accepted ──► completed (trip completed)
 offered ───┤                                        │
            ├── reject (driver, reason) ─► rejected  ├── withdraw (staff) ─► withdrawn
            ├── window passed (sweep) ───► expired   └── replace (staff) ──► replaced
            ├── withdraw (staff) ────────► withdrawn
            └── replace (staff) ─────────► replaced
```

| From | To | Actor | Condition |
|---|---|---|---|
| (new) | offered | staff `dispatch:assign` | booking dispatchable; pair eligible; no live assignment; no overlap |
| offered | accepted | the assigned driver | not past `respond_by`; booking `confirmed`; pair still eligible (database re-checks) |
| offered | rejected | the assigned driver | reason required |
| offered | expired | system sweep | only when a window is configured and the worker is enabled |
| offered / accepted | withdrawn | staff `dispatch:reassign` + recent auth | reason required; refused while the trip is `in_progress` |
| offered / accepted | replaced | staff `dispatch:reassign` + recent auth | atomic with the new offer; reason required |
| accepted | completed | trip completion | automatic |
| any live | withdrawn | booking cancelled or rescheduled | automatic, same transaction as the booking change |

Closed states (`rejected`, `expired`, `withdrawn`, `replaced`, `completed`) never reopen: a new offer is a new row. History is append-only (`assignment_status_history`), attempts are append-only (`dispatch_attempts`), and `replaced_by_assignment_id` links the chain.

**Acceptance window.** `ASSIGNMENT_ACCEPT_WINDOW_MINUTES` has **no default** (decision DX-01). Unset: `respond_by` is NULL and an offer stays open until answered or withdrawn. Set: acceptance after `respond_by` is refused (`ASSIGNMENT_EXPIRED`); the sweep (`ASSIGNMENT_EXPIRY_WORKER_ENABLED=true`, off by default) then marks it `expired`.

**Idempotency.** Create, reassign, withdraw, accept and reject need an `Idempotency-Key`. Accepting an accepted assignment and rejecting a rejected one return the assignment unchanged.
