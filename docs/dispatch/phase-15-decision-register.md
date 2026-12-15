# Phase 15 decision register

Status: **D** decided here (engineering, no business policy), **P** pending business or legal approval (fail-safe behaviour in force), **X** explicitly out of scope.

| # | Decision | Status | Behaviour now |
|---|---|---|---|
| DX-01 | Driver assignment acceptance deadline | P | `ASSIGNMENT_ACCEPT_WINDOW_MINUTES` has **no default**. Unset: `respond_by` stays NULL and offers never expire automatically. The expiry worker is off unless `ASSIGNMENT_EXPIRY_WORKER_ENABLED=true` **and** the window is set. Staff can always withdraw. |
| DX-02 | Driver rejection policy | P | A rejection needs a reason; no penalty, rating or restriction is applied. The booking returns to the dispatch queue. |
| DX-03 | Reassignment rules | D/P | Staff with `dispatch:reassign` and a recent re-authentication, with a reason. Atomic in one transaction (the old assignment is replaced only if the new one is accepted by the database guards). Refused once the trip is `in_progress`. No limit on the number of reassignments is invented. |
| DX-04 | Pickup code expiry and attempt limit | P (technical defaults) | 6 digits, `PICKUP_OTP_TTL_MINUTES` default 60, `PICKUP_OTP_MAX_ATTEMPTS` default 5, both configurable. These are security parameters, not commercial terms, and await business confirmation. |
| DX-05 | Pickup code override by staff | X | **No bypass exists.** Staff can only re-issue a new code (reason, recent authentication, audited). Whether an override is ever allowed needs an approved operational policy. |
| DX-06 | Early/late arrival tolerance, start grace period | P | Not enforced. Timestamps are recorded (server clock) so policy can be applied later. |
| DX-07 | Waiting charges, extra distance or duration charges | P | Not charged. Waiting minutes (arrival to start) and odometer distance are stored as **operational evidence only**; `extra_charges_minor` is always 0. |
| DX-08 | No-show handling | P | Status exists in the schema but **no API sets it**. |
| DX-09 | Booking cancellation after pickup | P | Refused while the trip is `in_progress` (`TRIP_IN_PROGRESS`). Before pickup, cancellation withdraws the assignment and cancels the trip. |
| DX-10 | Exceptional trip termination | D/P | Staff only (`trips:manage`, recent authentication, reason): `in_progress` to `interrupted`. No financial effect. |
| DX-11 | Dispatch requires full payment | P | `DISPATCH_REQUIRE_FULL_PAYMENT` default false: the advance must be satisfied; an outstanding balance is reported as a non-blocking indicator. |
| DX-12 | Offline driver may receive a scheduled offer | P | Yes; `DRIVER_OFFLINE_NOW` is informational. Declared weekly availability windows, when present, are enforced. |
| DX-13 | Customer and driver visibility | P | Driver: schedule, stops, passenger and luggage counts, special instructions; no customer phone or e-mail. Customer: driver first name, vehicle registration, category and colour/model after the driver accepts; no driver phone. Masked calling belongs to Phase 17. |
| DX-14 | Support SLA durations, compensation, refund entitlement | P | `sla_due_at` stays NULL. Payment complaints never create or approve a refund. |
| DX-15 | Safety escalation procedure, emergency response responsibility | P | An SOS is a **record and a queue item** for staff. Nothing contacts police, ambulance or any responder, and no 24-hour monitoring is claimed. The event type `contacted_authorities` is not exposed by the API until a procedure is approved. |
| DX-16 | Incident and evidence retention | P | Nothing is deleted. Rows and files are retained until a retention policy is approved. |
| DX-17 | Trip row creation | D | Created at the first assignment (booking-confirmation code is untouched). |
| DX-18 | "Pickup verified" as a separate trip state | D | The schema has no such status. Verification and trip start are one atomic transition `driver_arrived` to `in_progress`, recorded as `pin_verified_at` and event `started`. |
| DX-19 | Reschedule of a booking with a live assignment | D | The assignment is withdrawn (reason `booking_rescheduled`) and the booking returns to the queue, because the new window must be re-validated by the guards. |
| DX-20 | Support/incident attachments | see support doc | Private storage only. |
| DX-20 (revised) | Support attachments | D | The `support_ticket_attachments` table exists but **no upload route was built**. A safe attachment needs the document-engine quarantine (store, scan, release) and the scanner is not deployed (decision D-21). Deferred to the phase that deploys the scanner; recorded in the deferred scenarios. |
| DX-21 | Booking with no drop stop | D | `DESTINATION_MISSING` is a **warning**, not a blocker: a booking with only a pickup (for example an hourly rental) can be dispatched. A missing pickup is a blocker. |
| DX-22 | Severity of new safety records | P | The schema requires a severity. An SOS is recorded at `high` and a reported incident at `medium` until staff triage; staff can raise it (`escalate`). These are technical placeholders, not an approved escalation matrix. |
| DX-23 | Who owns a safety incident | D | The schema has no assignee column. The **first staff member to acknowledge** is the responsible person on record (`acknowledged_by`); a later acknowledge changes nothing. Re-assigning an incident between staff would need a forward migration: deferred. |
| DX-24 | What happens to the booking when staff interrupt a trip | P | The trip becomes `interrupted`; the booking stays `confirmed` and the assignment stays live so that staff decide (withdraw, reschedule, refund through the Phase 14 workflow). No automatic cancellation, refund or reassignment. |
| DX-25 | Completion sets the booking `completed` | D | The booking moves `confirmed` to `completed` in the same transaction as the trip. This is lifecycle only: no invoice, ledger entry, commission or payout is created (Phase 18 reads the completion record). |
| DX-26 | History ordering | D | History rows written in one transaction share `now()`. Writers use `clock_timestamp()` so a status history reads in the order it happened (a test caught a random tie-break). |
