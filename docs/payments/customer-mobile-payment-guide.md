# Customer mobile payment integration guide (Phase 14)

All examples use synthetic values. Amounts are integer paise. Send `Authorization: Bearer <access token>`.

## Flow for paying a booking

1. **Create the booking** (Phase 13). Read `amountDueNowMinor` and `paymentDeadline` (the hold expiry).
2. `GET /v1/payments/summary?bookingId=<id>`: show `obligations[0]` (purpose `advance` or `full`, `dueMinor`). If `providerEnabled` is false, show "online payment is not available yet"; do not retry.
3. `POST /v1/payments/orders` with header `Idempotency-Key: <new uuid per tap>` and body `{"bookingId":"<id>","purpose":"advance"}`. Response (201): `paymentOrderId`, `providerKeyId` (public), `providerOrderId`, `amountMinor`, `currency`, `expiresAt`. **Never send an amount.**
4. Open the provider checkout with `providerKeyId`, `providerOrderId` and `amountMinor` exactly as returned.
5. On checkout success the provider returns an order id, a payment id and a signature. Send them to `POST /v1/payments/verify` `{paymentOrderId, providerOrderId, providerPaymentId, signature}`.
6. Act on `result`, not on the checkout callback:

| `result` | Meaning | App behaviour |
|---|---|---|
| `confirmed` | booking is confirmed | show confirmation |
| `paid`, `partially_paid`, `applied` | money applied (balance, fee) | refresh the summary |
| `settlement_pending` | money received, being applied | show "processing", poll `GET /v1/payments/orders/{paymentOrderId}` every few seconds (max 2 minutes) |
| `needs_review` | money received but could not be applied (e.g. the hold expired) | tell the customer support will resolve it and **the money is safe**; do not ask to pay again |
| `authorized`, `pending` | provider has not captured yet | poll the order status |
| `failed` | payment failed | allow a new attempt (call create again; the same open order or a new one is returned) |

7. If the app was killed after paying, on next launch call `GET /v1/payments/orders?bookingId=<id>` and `GET /v1/bookings/{id}`: the server settles from the provider's webhook even if the app never calls verify.

## Errors to handle

`503 PAYMENT_PROVIDER_DISABLED` (not available), `503 PAYMENT_PROVIDER_UNAVAILABLE` / `PAYMENT_VERIFICATION_UNAVAILABLE` (retry the *same* request with the same `Idempotency-Key` after a few seconds), `422` (nothing due), `404` (not your booking), `409 IDEMPOTENCY_KEY_REUSED` (same key, different request).

## Balance and reschedule fee

`purpose: "balance"` pays the outstanding balance of a confirmed booking (amount from the summary). `purpose: "change"` with `changeRequestId` pays the fee of a pending reschedule; the reschedule applies only after the server verifies the payment.

## Refunds

After cancelling (`POST /v1/bookings/{id}/cancel`): `GET /v1/refunds?bookingId=<id>` shows `eligibility.eligibleMinor`. `POST /v1/refunds {"bookingId":"<id>"}` requests it (repeat is safe). Status values: `requested`, `approved`, `processing`, `succeeded`, `failed`, `rejected`. A refund is `succeeded` only after the payment provider confirms it; show "refund initiated" until then. Bank timelines are decided by the provider and bank.

## Do not

Do not store card or UPI details, do not compute the payable amount, do not treat the checkout callback as payment proof, do not create multiple orders per tap (use one `Idempotency-Key` per user action).
