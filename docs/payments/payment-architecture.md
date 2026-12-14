# Payments, refunds and reconciliation: architecture (Phase 14)

Status: implemented and verified against a **deterministic test provider only**. No real provider, credential, payment or refund has been used. Online payments are **off by default** (`PAYMENT_PROVIDER=none`): every payment route then answers `503 PAYMENT_PROVIDER_DISABLED` and nothing is confirmed.

## 1. Principles

1. **Money is integer paise** (`bigint` in code, JSON integers on the wire). No floating point, no client-supplied amount.
2. **The booking is the commercial authority.** What is owed comes from the booking's frozen price snapshot (Phase 13). A payment order amount is derived by the server from the obligation; the customer only names the booking and the purpose.
3. **A verified, provider-confirmed capture is the only proof of funds.** A checkout callback, a signature or a client flag never confirms anything by itself. Confirmation happens only through `BookingConfirmationService.confirmAfterPayment` (and rescheduling fees through `BookingChangeService.applyChange`); there is no HTTP route that sets a payment or booking state.
4. **Evidence is never lost.** A captured payment is recorded (its own transaction) *before* it is applied to a booking. If it cannot be applied (hold expired, booking cancelled, excess, mismatch, internal failure) a `payment_exceptions` case keeps it recoverable. Nothing is auto-closed.
5. **External calls are never made while holding database locks** and an unknown outcome is never blindly repeated (receipt lookup first, idempotency key always).
6. **Provider-specific code lives only in an adapter** behind the `PaymentProvider` interface (`src/modules/payments/provider/`).

## 2. Components

| Component | File | Responsibility |
|---|---|---|
| Provider interface | `payments/provider/provider.types.ts` | order, fetch payment, signatures, refund, listing; `ProviderError` kinds `rejected / unknown / unavailable / unsupported / disabled` |
| Razorpay adapter | `payments/provider/razorpay.provider.ts` | HTTP/Basic-auth adapter (see `provider-setup-guide.md` for what is unverified) |
| Test provider | `payments/provider/test.provider.ts` | deterministic in-memory provider, fault injection; refused in production by env validation |
| Signatures | `payments/provider/signature.ts` | HMAC-SHA256, strict hex, timing-safe compare |
| Order service | `payment-engine/payment-order.service.ts` | obligations, order creation (2-step), status and history |
| Settlement | `payment-engine/payment-settlement.service.ts` | record provider evidence, allocate, confirm, open exception cases |
| Verification | `payment-engine/payment-verification.service.ts` | customer verify call: signature + authoritative provider fetch |
| Webhooks | `payment-engine/webhook.service.ts` | ingest (raw-body HMAC), dedupe, process, retry, replay |
| Refunds | `payment-engine/refund.service.ts` | eligibility, request, approve, reject, initiate |
| Refund execution | `payment-engine/refund-execution.service.ts` | provider call, applying provider evidence, recovery |
| Exceptions | `payment-engine/payment-admin.service.ts` | staff views, retry settlement, close with evidence |
| Reconciliation | `payment-engine/payment-reconciliation.service.ts` | bounded day comparison, items, retry, resolve |
| Worker | `payment-engine/payment-worker.service.ts` | recovery job, off by default, advisory-locked, bounded |

## 3. Order creation (external-call safe)

* **Step A** (one idempotent transaction, `IdempotencyService`, scope per actor and key): derive the obligation, create the local `payment_orders` row (`created`) with a deterministic receipt. The partial unique index `uq_payment_orders_one_open_per_obligation` guarantees at most one open order per booking, purpose and change request.
* **Step B** (no lock held): call the provider under a per-order advisory lock. Outcome handling: definite acceptance sets `provider_order_id` and status `pending`; a definite rejection fails the order; an **unknown** outcome looks the order up by receipt before any re-send, so the provider is never asked to create a second order.
* The worker finishes orders left in `created` after a crash.

## 4. Settlement

`recordProviderPayment` commits the evidence (payment transaction `succeeded`, attempt and order history) on its own. `settle` then runs under **booking row lock → order lock**: it allocates (`payment_allocations`, append-only, one per capture), moves the order and booking `payment_status`, and calls `BookingConfirmationService` for advance/full, or `BookingChangeService.applyChange` for a rescheduling fee. Domain refusals roll back a savepoint and open an exception case (kinds: `late_payment`, `booking_not_payable`, `excess_payment`, `duplicate_payment`, `amount_mismatch`, `currency_mismatch`, `change_not_applicable`, `settlement_failed`, `status_conflict`, `refund_mismatch`). Unexpected errors roll back everything and the evidence stays recorded, so the worker or any later call settles it. Settlement is idempotent.

## 5. Webhooks

`POST /v1/webhooks/razorpay` is public but authenticated by `X-Razorpay-Signature` (HMAC-SHA256 of the **raw body** with the webhook secret). The raw body is captured by a Fastify `preParsing` hook **for that single path only**, bounded by `PAYMENT_WEBHOOK_MAX_BYTES` (413 above it). The signature is checked before anything is parsed or stored. Only a minimal normalised event is persisted (ids, amount, currency, status), deduplicated by `(provider, X-Razorpay-Event-Id)`. The response is sent after persistence; processing then runs inline, and a failure leaves the event `failed` for the worker or `POST /admin/webhook-events/{id}/replay` (parked after 10 attempts). Unknown event types are stored as `ignored`.

## 6. Refunds

Request (customer for their cancellation, or staff) → **approve (a different person)** → initiate → provider evidence → `succeeded`. Limits are enforced three ways: the frozen cancellation calculation (`refundable_minor`), what each capture received less refunds already counted (pending refunds reserve capacity), and the database trigger `fn_check_refund_limit` under a lock. Initiation is two-step (A: `approved → processing` plus a durable pending `refund_transactions` row, idempotent on the key; B: provider call with that row's id as the provider idempotency key). A refund is `succeeded` only from provider evidence (webhook, lookup or the provider's reply); a definite provider refusal marks it `failed` and releases capacity; an unknown outcome keeps capacity reserved (`REFUND_OUTCOME_UNKNOWN`, 503) and the worker recovers it.

## 7. Reconciliation

`POST /admin/reconciliation/runs {day}` compares one Asia/Kolkata business day of provider payments and refunds with ours, with bounded paging (`PAYMENT_RECONCILIATION_PAGE_SIZE`, `_MAX_PAGES`; the missing-at-provider check is skipped when paging was truncated). Differences become `reconciliation_items` with a stable `reason_code`. It never edits payment, allocation or refund history; items resolved by a person are never reopened. This is **not** accounting or partner settlement (Phase 18).

## 8. Booking `payment_status`

`unpaid → partially_paid → paid` by allocations; `refund_pending → partially_refunded | refunded` by the refund flow. Phase 14 is the only writer of these transitions after Phase 13 creates the booking.

## 9. Not in Phase 14

Driver payouts and partner settlement (Phase 18), invoicing and GST documents, wallet and instalments, notifications to the customer (Phase 16/17), a real provider run (Phase 20), card or UPI data of any kind (never stored: the provider checkout collects it).
