# Driver app integration guide (Phase 15)

Base path `/v1`; bearer token of a driver account. A driver sees **only their own** assignments and trips (another driver's id answers 404) and never the customer's phone or e-mail.

## Assignments
`GET /driver/assignments?scope=offers|upcoming|history` → page of `{ id, status, bookingNumber, respondBy, pickupAt, endAt, passengerCount, largeLuggageCount, smallLuggageCount, specialInstructions, vehicle, stops[], tripId, tripStatus }`.
`respondBy` is **null** unless the operator configured an acceptance window: when null, the offer stays open until answered. Poll `scope=offers` (push notifications arrive in Phase 17).
* Accept: `POST /driver/assignments/{id}/accept` (header `Idempotency-Key`). 409 `ASSIGNMENT_EXPIRED`, `ASSIGNMENT_NOT_OPEN` (replaced, withdrawn, rejected), `BOOKING_CLOSED`; 422 `ASSIGNMENT_BLOCKED` (your documents or vehicle are no longer eligible: contact operations).
* Reject: `POST /driver/assignments/{id}/reject` `{ reason }` (3-500 chars, required). An accepted assignment cannot be rejected: ask dispatch to withdraw it.

## Running the trip
Use the `tripId` of an accepted assignment. Each call returns the trip; the **server sets status and times**. Calls are safe to repeat.

| Step | Call | Body |
|---|---|---|
| On the way | `POST /driver/trips/{id}/en-route` | none |
| At the pickup | `POST /driver/trips/{id}/arrived` | none (the customer's code is issued now) |
| Start | `POST /driver/trips/{id}/start` | `{ "code": "123456", "odometerStartKm": 1000.5 }` |
| Finish | `POST /driver/trips/{id}/complete` | `{ "odometerEndKm": 1120.5, "remarks": "...", "exceptionNote": "..." }` |

Ask the customer for their 6-digit code and type it. You never see it. Errors (409): `PICKUP_CODE_INVALID` (counts an attempt; the response does not say how many are left, read `pickupCode.attemptsLeft` from `GET /driver/trips/{id}`), `PICKUP_CODE_EXPIRED` (ask the customer to refresh in their app), `PICKUP_CODE_LOCKED` (contact dispatch: only staff can issue a new code), `PICKUP_CODE_NOT_ISSUED`, `INVALID_TRIP_TRANSITION` (wrong step), `PICKUP_VERIFICATION_NOT_CONFIGURED` (server problem: contact operations). There is no way to start a trip without the code.
Odometer readings are evidence only (0 to 9,999,999 km, closing ≥ opening); they never change what the customer pays. `complete` returns the trip with `actualDistanceKm`, `actualDurationMinutes`, `waitingMinutes`.
`GET /driver/trips` lists trips in flight; `GET /driver/trips/{id}` returns stops, special instructions and `pickupCode: { active, expiresAt, attemptsLeft }`.

## Support and safety
Same endpoints as the customer app: `/support/...` (driver categories include DRIVER_PAYOUT_QUERY and DRIVER_EARNINGS_DISPUTE; payouts themselves arrive in Phase 18) and `/safety/...` (`POST /safety/sos`, `POST /safety/incidents`, emergency contacts). A driver may raise an SOS or ticket about a trip they are assigned to. **An SOS does not call emergency services**; show the `notice` from the response.

## Not in this phase
Live location sharing, navigation, earnings and payouts, push notifications, document upload for support.
