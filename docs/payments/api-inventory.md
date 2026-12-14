# Phase 14 API inventory (all under `/v1`; implemented)

Money fields end in `Minor` and are integers (paise). Every list is `{ items, pagination }`.

## Customer (bearer token)

| Method and path | Permission | Notes |
|---|---|---|
| `GET /payments/summary?bookingId=` | `payments:pay` | obligations (advance/full, balance, reschedule fee), open orders, refunds, `providerEnabled` |
| `POST /payments/orders` | `payments:pay` | body `{bookingId, purpose, changeRequestId?}`; **`Idempotency-Key` required**; returns checkout data (public key id, provider order id, server-derived amount) |
| `GET /payments/orders?bookingId=` | `payments:pay` | payment history of a booking |
| `GET /payments/orders/{id}` | `payments:pay` | authoritative status: attempts, captures |
| `POST /payments/verify` | `payments:pay` | body `{paymentOrderId, providerOrderId, providerPaymentId, signature}`; result `confirmed / applied / paid / partially_paid / authorized / failed / pending / needs_review / settlement_pending` |
| `GET /refunds?bookingId=` | `bookings:read_own` | eligibility and refunds of a cancelled booking |
| `POST /refunds` | `booking_changes:request` | body `{bookingId}`; server-calculated; idempotent (`created:false` on repeat) |

## Provider webhook (not in Swagger)

`POST /webhooks/razorpay`: public, HMAC-verified over the raw body. Headers `X-Razorpay-Signature`, `X-Razorpay-Event-Id`.

## Staff (bearer token)

| Method and path | Permission | Step-up | Notes |
|---|---|---|---|
| `GET /admin/payments`, `GET /admin/payments/{id}` | `payments:read` | no | filters: status, bookingId, purpose, exact provider order/payment id |
| `GET /admin/payment-exceptions`, `GET /admin/payment-exceptions/{id}` | `payments:read` | no | |
| `POST /admin/payment-exceptions/{id}/retry` | `payments:reconcile` | yes | re-run settlement |
| `POST /admin/payment-exceptions/{id}/refund` | `refunds:approve` | yes | refund request for unallocated captured money; body `{note}` |
| `POST /admin/payment-exceptions/{id}/close` | `payments:reconcile` | yes | body `{resolution: settled|refunded|accepted, note}`; needs evidence |
| `GET /admin/refunds`, `GET /admin/refunds/{id}` | `refunds:read` | no | |
| `POST /admin/refunds` | `refunds:approve` | yes | request a cancelled booking's refund on the customer's behalf |
| `POST /admin/refunds/{id}/approve` | `refunds:approve` | yes | approver must differ from requester |
| `POST /admin/refunds/{id}/reject` | `refunds:approve` | yes | body `{reason}` |
| `POST /admin/refunds/{id}/initiate` | `refunds:process` | yes | **`Idempotency-Key` required**; sends to provider |
| `POST /admin/reconciliation/runs`, `GET /admin/reconciliation/runs` | `payments:reconcile` | run: yes | body `{day: YYYY-MM-DD}` |
| `GET /admin/reconciliation/items`, `GET .../items/{id}` | `payments:reconcile` | no | |
| `POST /admin/reconciliation/items/{id}/retry`, `.../resolve` | `payments:reconcile` | yes | resolve body `{note}` |
| `GET /admin/webhook-events` | `webhooks:read` | no | |
| `POST /admin/webhook-events/{id}/replay` | `webhooks:replay` | yes | failed or parked events only |

Total: 28 documented routes + 1 public webhook route.

## Error codes (stable)

`PAYMENT_PROVIDER_DISABLED` (503), `PAYMENT_PROVIDER_UNAVAILABLE` (503), `PAYMENT_VERIFICATION_UNAVAILABLE` (503), `REFUND_OUTCOME_UNKNOWN` (503), `REFUND_REJECTED_BY_PROVIDER` (409), `REFUND_IN_PROGRESS` (409), `REFUND_NOT_APPROVABLE` / `REFUND_NOT_REJECTABLE` / `REFUND_NOT_INITIATABLE` (409), `REFUND_SELF_APPROVAL` (403), `BOOKING_NOT_CANCELLED` (409), `NO_REFUND_DUE` (422), `EXCEPTION_NOT_RETRYABLE` / `EXCEPTION_NOT_REFUNDABLE` / `EXCEPTION_ALREADY_RESOLVED` (409), `EVIDENCE_REQUIRED`, `MONEY_NOT_ACCOUNTED` (422), `RECONCILIATION_IN_PROGRESS` (409), `RECONCILIATION_DAY_INVALID` (400), `WEBHOOK_TOO_LARGE` (413), plus the standard `IDEMPOTENCY_KEY_REUSED` (409).
