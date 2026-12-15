# Admin web integration guide (Phase 15)

Bearer token of a staff account. Routes that say **step-up** need a recent re-authentication (`POST /auth/step-up`, existing Phase 9 flow); privileged staff already need MFA to log in.

## Dispatch screen
1. `GET /admin/dispatch/queue?view=awaiting` is the work list; switch `view` for upcoming, assigned, reassignment, rejected, exceptions. Each row has `readiness.blockers` (show them as chips; the set of codes is in `dispatch-architecture.md`), the live `assignment`, `lastAssignmentOutcome`, `tripStatus`.
2. Open a row: `GET /admin/dispatch/bookings/{bookingId}` (stops, readiness, every assignment, attempts, trip).
3. `GET /admin/dispatch/bookings/{bookingId}/candidates?pairing=standing` (or `any`; `includeRejected=true` to show why a pair is out). A candidate list is advice.
4. `POST /admin/dispatch/bookings/{bookingId}/assignments` `{driverId, vehicleId, note?}` with an `Idempotency-Key`. Handle 409 `DRIVER_ALREADY_COMMITTED`, `VEHICLE_ALREADY_COMMITTED`, `ASSIGNMENT_ALREADY_EXISTS`, `ASSIGNMENT_CHANGED_RETRY` (retry with the same key) and 422 `BOOKING_NOT_DISPATCHABLE` / `ASSIGNMENT_BLOCKED` (the message lists the codes).
5. Change of plan: `POST /admin/assignments/{id}/reassign` (replacement pair + reason, step-up) or `POST /admin/assignments/{id}/cancel` (reason, step-up). Neither cancels the booking. Both are refused once the trip is in progress.
6. `POST /admin/dispatch/bookings/{bookingId}/escalate` flags a stuck booking into the exceptions view. It notifies no one.
No automatic dispatch exists: the screen must make a person choose.

## Trips
`GET /admin/trips`, `GET /admin/trips/{id}` (history, event ledger, completion evidence, pickup code **metadata**). `POST /admin/trips/{id}/pickup-code/reissue` (lost or locked code) and `.../interrupt` need `trips:manage`, step-up and a reason. There is no override that starts a trip without the code.

## Support
`GET /admin/support/tickets` (urgent first, then oldest; filters status, priority, categoryCode, assignedTo, unassigned, q), `GET .../{id}` (internal notes flagged `internal: true`: render them distinctly), `POST .../messages` (`internal: true` for a private note), `.../assign` (active staff user), `.../status` (in_progress, pending_customer, escalated), `.../resolve` (the text goes to the requester), `.../close`, `.../reopen`. `slaDueAt` is always null: no SLA is configured.

## Safety
`GET /admin/safety/incidents?open=true` (critical first). Detail shows the timeline and any location the reporter chose to send. To contact the reporter's emergency contacts open `GET .../{id}/emergency-contacts` (audited). Actions: acknowledge (becomes the responsible person), start, escalate (internal), notes, resolve and close (step-up). **The platform does not alert any emergency service when an SOS is raised: staff action is the only response, and no 24-hour cover is implied.**

## Errors
`{ error: { message: "CODE: text" } }`. 400 validation / missing key, 401, 403 permission, 404, 409 state conflict, 422 business refusal.
