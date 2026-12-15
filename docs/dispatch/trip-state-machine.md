# Trip state machine

The **server** owns the status and every timestamp. A client names an action; it never sends a status or a time.

```
scheduled ─► driver_assigned ─► driver_accepted ─► driver_en_route ─► driver_arrived ─► in_progress ─► completed
   ▲  ▲           │                    │                  │                 │              └─► interrupted
   │  └───────────┴────────────────────┴──────────────────┴─────────────────┘ (assignment ended before pickup)
   └─ cancelled (booking cancelled; from any state before in_progress)                       no_show: no API sets it (DX-08)
```

| Action | Endpoint | From → To | Actor | Prerequisite / effect |
|---|---|---|---|---|
| offer | (assignment created) | scheduled → driver_assigned | system | trip row created at the first offer (DX-17) |
| accept | `POST /driver/assignments/{id}/accept` | driver_assigned → driver_accepted | driver | |
| en route | `POST /driver/trips/{id}/en-route` | driver_accepted → driver_en_route | assigned driver | |
| arrived | `POST /driver/trips/{id}/arrived` | driver_en_route → driver_arrived | assigned driver | sets `arrived_at`; issues the pickup code (needs `PICKUP_OTP_KEY`) |
| start | `POST /driver/trips/{id}/start` | driver_arrived → in_progress | assigned driver | **pickup code verified**; sets `started_at`, `pin_verified_at`, `waiting_minutes` (arrival → start) |
| complete | `POST /driver/trips/{id}/complete` | in_progress → completed | assigned driver | odometer order checked; writes the completion record; booking and assignment complete |
| interrupt | `POST /admin/trips/{id}/interrupt` | in_progress → interrupted | staff `trips:manage` + recent auth + reason | booking and assignment left for staff (DX-24) |
| release | assignment rejected / expired / withdrawn / replaced | driver_* → scheduled (or driver_assigned for a replacement) | system | pickup code cleared |
| cancel | booking cancelled | before in_progress → cancelled | system | refused while `in_progress` (`TRIP_IN_PROGRESS`, DX-09) |

"Pickup verified" is not a separate status: verification and start are one atomic transition (DX-18).
Repeating an action that already happened returns the trip (en route, arrived, start, complete). Any other out-of-order action is `409 INVALID_TRIP_TRANSITION`. The trigger `trg_trips_transition` refuses illegal moves from any SQL, and the terminal states (`completed`, `cancelled`, `interrupted`, `no_show`) are immutable.

**Completion evidence.** Opening and closing odometer, distance, duration, waiting minutes, remarks and an exception note are recorded as **operational evidence**. The completion record copies the fare the booking already carries (`final_fare_minor` = `bookings.total_minor`), `extra_charges_minor` and `cash_collected_minor` are always 0, and no payment, invoice, ledger entry, commission or payout is created. Waiting time, extra distance and no-show charges are not applied (DX-06, DX-07, DX-08) until pricing rules are approved.
