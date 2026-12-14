# Payment provider setup guide (Razorpay proposed; nothing activated)

Razorpay is the *proposed* provider and the adapter's target. Choosing it, opening the merchant account and going live are **business decisions not yet taken**. The architecture is provider-neutral: another gateway needs only a new `PaymentProvider` adapter.

Documentation retrieval date: **2026-12-13** (re-read the provider documentation before going live; contracts can change).

## What was confirmed from provider documentation

* Webhook signature: HMAC-SHA256 of the **raw request body** with the webhook secret, hex, header `X-Razorpay-Signature`; unique event id in `X-Razorpay-Event-Id` (used for dedupe); respond within ~5 seconds; retries for up to 24 hours.
* Create order: `POST /v1/orders` `{amount (paise), currency, receipt (unique, ≤40 characters), notes}`.
* Refund idempotency: header `X-Refund-Idempotency` (≥10 characters; letters, digits, `-`, `_`); the refund `receipt` is also idempotent.

## What is NOT verified (marked in the adapter) and must be checked in Phase 20 with test-mode credentials

* Checkout signature format (implemented as HMAC-SHA256 over `order_id|payment_id` with the key secret).
* Looking an order up by receipt (the adapter lists recent orders and matches client-side).
* List-response shapes used by reconciliation and the `payment_capture` behaviour (capture mode is a merchant account setting; the adapter treats `captured` as proof of funds and `authorized` as not paid).
* Real webhook payload variations (the parser tolerates missing fields and stores only the minimal normalised event).

## Environment variables (placeholders only; never commit real values)

| Variable | Purpose |
|---|---|
| `PAYMENT_PROVIDER` | `none` (default, payments off), `razorpay`, `test` (automated tests only; refused in production) |
| `PAYMENT_PROVIDER_MODE` | `test` or `live` |
| `PAYMENT_LIVE_ENABLED` | must be `true` to accept a `rzp_live_` key |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | credentials (secrets manager / server environment only) |
| `PAYMENT_PROVIDER_TIMEOUT_MS` (8000), `PAYMENT_ORDER_TTL_MINUTES` (60), `PAYMENT_WEBHOOK_MAX_BYTES` (65536) | limits |
| `PAYMENT_WORKER_ENABLED` (false), `_INTERVAL_MINUTES` (5), `_BATCH` (50) | recovery worker |
| `PAYMENT_RECONCILIATION_ENABLED` (false), `_PAGE_SIZE` (100), `_MAX_PAGES` (20) | scheduled daily reconciliation |

## Setup steps (when the business approves; not performed)

1. Create the merchant account; obtain **test-mode** keys first.
2. In the dashboard create a webhook to `https://<api-host>/v1/webhooks/razorpay` with a random secret (≥32 characters); subscribe to `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, `refund.created`, `refund.processed`, `refund.failed`.
3. Set the three secrets and `PAYMENT_PROVIDER=razorpay`, `PAYMENT_PROVIDER_MODE=test` on the server, restart.
4. Run the Phase 20 live-provider verification (test mode): order, checkout, verify, webhook delivery, refund, reconciliation, signature failure, duplicate delivery, outage behaviour.
5. Only then set live keys, `PAYMENT_PROVIDER_MODE=live`, `PAYMENT_LIVE_ENABLED=true`.
6. Terminate TLS in front of the API; allow the provider to reach the webhook route; keep it rate-limited (600/min per client).
7. Enable `PAYMENT_WORKER_ENABLED` and, after the first manual reconciliation looks right, `PAYMENT_RECONCILIATION_ENABLED`.

## Queue namespace (optional)

`QUEUE_PREFIX` (default `sb-travels`) names the Redis namespace of the BullMQ queues. Leave it unset in production. Automated tests set `sb-travels-e2e` so they can never share jobs with another process on the same Redis.
