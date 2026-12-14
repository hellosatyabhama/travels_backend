# Payment lifecycle, lock order and idempotency (Phase 14)

## Status models

| Object | States | Who may move it |
|---|---|---|
| `payment_orders` | `created → pending → partially_paid → paid`; `failed`, `expired`, `cancelled` are terminal | service; DB trigger `fn_payment_order_transition` refuses backward moves; amount, booking, purpose, provider immutable |
| `payment_transactions` | `pending → succeeded | failed`; `succeeded → reversed` | recorded from provider evidence only; `fn_payment_transaction_transition`; amount/provider ids immutable |
| `payment_allocations` | append-only | settlement; `fn_check_payment_allocation` (same booking as the order, capture only, never above the captured amount, never above the booking total for non-change allocations) |
| `refunds` | `requested → approved → processing → succeeded | failed`; `requested/approved → rejected` | `fn_refund_transition`; amount immutable; cap by `fn_check_refund_limit` |
| `refund_transactions` | `pending → succeeded | failed`, final afterwards; provider refund id immutable once set | `fn_refund_transaction_transition` |
| `payment_exceptions` | `open → refund_requested → resolved` | resolved is final (`fn_payment_exception_guard`); captured money cannot be "accepted" |

## Global lock order (extends Phase 13)

`customer profile → quote → booking → vehicle category → service type → service area → promotion → inventory pool → hold → reservation`
Phase 14 adds, **after the booking row**: `payment order → change request → payment transaction → allocation`, and refunds after the booking: `booking → refund → refund transaction`. Advisory locks used only to serialise external calls or recovery (never held across a provider call while a transaction is open): `payment_order_create:<id>`, `refund_execute:<id>`, `payment_reconcile:<provider>:<day>`, `payment_worker`.

## Idempotency

| Operation | Key | Behaviour |
|---|---|---|
| Create payment order | `Idempotency-Key` header (required) + actor | same key and request replays the response; different request with the same key is `409 IDEMPOTENCY_KEY_REUSED`; independently the open-order unique index makes a different key return the same open order |
| Verify | none needed | repeating is safe (settlement is idempotent) |
| Refund request | natural: one active refund per capture and cancellation | repeating returns the same refunds (`created:false`) |
| Initiate refund | `Idempotency-Key` header (required) + actor, and the refund-transaction id sent to the provider as its idempotency key | parallel initiations send one provider refund |
| Webhook | provider event id (`webhook_events` unique) | duplicate acknowledged, not re-applied |

## Races covered by tests

Callback vs webhook for one capture (one allocation); capture vs hold expiry (confirmed, or expired with a case — never both, never oversold); parallel refund initiations (one provider refund); parallel refund requests (one set, never above captured); settlement failure injected after the provider captured (evidence kept, later settles); unknown provider outcomes for order and refund (lookup, no duplicate).
