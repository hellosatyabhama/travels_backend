# Razorpay adapter: contract verification

Verified on **2026-12-14** by reading the official Razorpay API reference and webhook documentation (razorpay.com/docs: Orders, Payments, Refunds, Webhooks, Standard Checkout integration steps). **Nothing was executed against Razorpay**: no merchant account, no credentials, no real payment or refund. The adapter is therefore *documented-contract compliant*, not *live verified*. Live verification stays deferred (see `phase-14-deferred-test-scenarios.md`).

| Operation | Documented contract | Adapter | Status |
|---|---|---|---|
| Create order | `POST /v1/orders`; `amount` integer in the smallest unit, `currency`, `receipt` max 40 chars and unique, `notes` max 15 pairs; status `created`/`attempted`/`paid` | Same; receipt length enforced before sending; non-integer amounts refused | Matches |
| Order by receipt | `GET /v1/orders` with `receipt`, `from`, `to`, `count` (max 100), `skip`; receipt filter is "contains" | Sends `receipt` and `from`, re-checks the receipt **exactly** client-side | **Corrected** (earlier version listed recent orders and matched client-side) |
| Duplicate receipt on create | Rejected as a duplicate request | Mapped to a lookup of the existing order; unfindable stays an UNKNOWN outcome | **Added** |
| Checkout signature | HMAC-SHA256 over `order_id + "|" + razorpay_payment_id` keyed with the key secret, hex; the order id is taken from the merchant server, not from the checkout response | Same; the order id comes from our stored order; constant-time hex comparison | Matches (confirmed, no longer "unconfirmed") |
| Webhook signature | HMAC-SHA256 of the **raw** body with the webhook secret, header `X-Razorpay-Signature`; do not parse or cast the body first | Same, over the raw bytes captured before parsing | Matches |
| Webhook identity | `X-Razorpay-Event-Id` unique per event, identical on replay; at-least-once delivery, retries for 24 h, arrival order not guaranteed | Event id is the dedupe key; processing is idempotent and forward-only | Matches |
| Webhook trust | Documented: a payment can already be `captured` when `payment.authorized` is delivered | The event is only a **trigger**: status, amount, currency and order are re-read with `GET /v1/payments/:id` before anything is applied | **Changed** (earlier the event payload was applied directly) |
| Events | `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, `refund.created`, `refund.processed`, `refund.failed`, `refund.speed_changed` | First seven handled; `refund.speed_changed` and any other are stored and ignored | Matches |
| Payment status | `created`, `authorized`, `captured`, `refunded`, `failed`; refunds only for captured | Unknown values map to `created` (never to captured) | Matches |
| Create refund | `POST /v1/payments/:id/refund`; `amount`, `receipt`, `notes`, `speed` | amount, receipt, notes (speed omitted = normal) | Matches |
| Refund idempotency | Header `X-Refund-Idempotency`, at least 10 chars of letters/digits/`-`/`_`; same key needs the same body; 409 while the first request is processing; `receipt` is itself an idempotency key (a repeat is a 400 "duplicate receipt") | Key shape validated; 409/429/5xx and network errors are UNKNOWN (never retried blindly); a duplicate-receipt 400 resolves to the existing refund, or stays UNKNOWN | Matches / **Added** |
| Refund status | `pending`, `processed` (final), `failed` | Same; anything else is treated as `pending` | Matches |
| Refunds of a payment | `GET /v1/payments/:id/refunds` (`from`, `to`, `count` 1-100, `skip`) | Used for receipt recovery | Matches |
| Reconciliation lists | `GET /v1/payments`, `GET /v1/refunds` with `from`, `to`, `count` (max 100), `skip` | Same, bounded per business day | Matches |

## Intentionally unsupported (capability flags and documentation say so)

Capturing an authorized payment (the merchant account must use automatic capture; an `authorized` payment never confirms a booking), instant refunds (`speed: optimum`), partial or instalment payments, subscriptions, payment links, Route/transfers, and card or UPI data handling.

## Not stated by the documentation (handled defensively)

Receipt length limit on refunds; whether `from`/`to` are inclusive; the valid `from`/`to` range on the orders list. The adapter bounds every window and re-checks matches exactly.

## Deterministic contract tests

`src/modules/payments/provider/razorpay.provider.spec.ts` (14 tests, fake `fetch`, synthetic values only) pins: signature formats with a fixed vector, raw-body sensitivity, request paths/bodies/headers, receipt limit, UNKNOWN versus rejected outcomes, duplicate-receipt recovery for orders and refunds, idempotency key rules, status mapping, integer-only amounts, webhook parsing, and bounded list queries. `signature.spec.ts` (5 tests) covers the HMAC helpers.
