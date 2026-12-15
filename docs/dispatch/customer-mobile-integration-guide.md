# Customer app integration guide (Phase 15)

Base path `/v1`. Send `Authorization: Bearer <access token>`. Money is not involved in anything below.

## Track my trip
`GET /trips/booking/{bookingId}` → `{ id, status, scheduledStartAt, arrivedAt, startedAt, endedAt, driver: {firstName} | null, vehicle: {registrationNumber, model, color} | null, pickupCodeAvailable }`.
`status` is one of `scheduled, driver_assigned, driver_accepted, driver_en_route, driver_arrived, in_progress, completed, cancelled, interrupted`. Show "finding a driver" for `scheduled` and `driver_assigned`; driver and vehicle appear only after the driver accepts. There is no live map in this phase. Before any trip exists the response is `{ status: "not_scheduled" }`.

## Pickup code
When `status = driver_arrived` and `pickupCodeAvailable`: `GET /trips/booking/{bookingId}/pickup-code` → `{ code: "123456", expiresAt }`. Show it large; the driver types it. Errors (409): `PICKUP_CODE_NOT_AVAILABLE` (driver not arrived), `PICKUP_CODE_EXPIRED` → call `POST .../pickup-code/refresh` for a new one, `PICKUP_CODE_LOCKED` (too many wrong entries: tell the customer to contact support; staff can re-issue). `PICKUP_CODE_STILL_VALID` on refresh means keep the current code. Never log or screenshot-store the code.

## Support
`GET /support/categories`, then `POST /support/tickets` with an `Idempotency-Key`:
`{ categoryCode, subject, description, bookingId?, tripId?, paymentOrderId? }`. Categories that need a booking (`requiresBooking`) refuse without `bookingId` or `tripId`. List `GET /support/tickets`, read `GET /support/tickets/{id}` (public messages only), reply `POST /support/tickets/{id}/messages` (replying to a resolved ticket reopens it; `TICKET_CLOSED` means open a new one). A payment or refund ticket does not request a refund: use the refund flow.

## Safety
* SOS: `POST /safety/sos` with an `Idempotency-Key`, body `{ tripId?, bookingId?, latitude?, longitude?, note? }`. Send the location only if the user agrees (both fields or neither). The response `notice` must be shown to the user: **the alert is recorded for SB Travels staff and does not contact the police or any emergency service; tell the user to call their local emergency number if in danger.** A second press for the same trip returns the same alert (`duplicate: true`).
* Report: `POST /safety/incidents` `{ type, description, tripId?, bookingId?, latitude?, longitude? }` (`type`: accident, harassment, breakdown, route_deviation, medical, other). List and read your own with `GET /safety/incidents[/{id}]` (status only).
* Emergency contacts: `GET/POST /safety/emergency-contacts`, `PATCH/DELETE /safety/emergency-contacts/{id}`. Phone in E.164; up to 5; the first is primary.

## Errors
`{ error: { message: "CODE: text" } }`; branch on the code before the colon. Common: `BOOKING_NOT_FOUND`/`TRIP_NOT_FOUND`/`TICKET_NOT_FOUND`/`INCIDENT_NOT_FOUND` (404, also for other people's records), `IDEMPOTENCY_KEY_REQUIRED` (400), `LOCATION_INCOMPLETE` (422), `EMERGENCY_CONTACT_LIMIT` (409).
