# Payments, refunds and reconciliation

_Generated: 14 tables. See the [data dictionary](../data-dictionary.md) for every column._

## ERD

```mermaid
erDiagram
  financial_exceptions {
    uuid id
    text exception_type
    text severity
    text status
    varchar dedupe_key
    varchar source_type
    uuid source_id
    uuid booking_id
  }
  financial_reconciliation_runs {
    uuid id
    text run_type
    text status
    uuid started_by
    int4 checks_run
    int4 exceptions_raised
    timestamptz completed_at
    jsonb summary
  }
  payment_allocations {
    uuid id
    uuid payment_transaction_id
    uuid booking_id
    text allocation_type
    int8 amount_minor
    timestamptz allocated_at
    timestamptz created_at
  }
  payment_attempts {
    uuid id
    uuid payment_order_id
    int4 attempt_number
    text method
    text status
    varchar provider
    varchar provider_payment_id
    varchar failure_code
  }
  payment_exceptions {
    uuid id
    uuid booking_id
    uuid payment_order_id
    uuid payment_transaction_id
    uuid change_request_id
    text kind
    text status
    int8 amount_minor
  }
  payment_orders {
    uuid id
    uuid booking_id
    uuid change_request_id
    text purpose
    int8 amount_minor
    bpchar currency
    text status
    varchar provider
  }
  payment_reconciliations {
    uuid id
    varchar provider
    date period_start
    date period_end
    text status
    int8 provider_total_minor
    int8 internal_total_minor
    uuid run_by
  }
  payment_status_history {
    uuid id
    uuid payment_order_id
    text from_status
    text to_status
    text actor_type
    uuid actor_user_id
    text reason
    timestamptz occurred_at
  }
  payment_transactions {
    uuid id
    uuid payment_order_id
    uuid payment_attempt_id
    text direction
    text transaction_type
    int8 amount_minor
    bpchar currency
    text status
  }
  reconciliation_items {
    uuid id
    uuid reconciliation_id
    uuid payment_transaction_id
    uuid refund_transaction_id
    varchar provider_reference
    int8 provider_amount_minor
    int8 internal_amount_minor
    text match_status
  }
  refund_status_history {
    uuid id
    uuid refund_id
    text from_status
    text to_status
    text actor_type
    uuid actor_user_id
    text reason
    timestamptz occurred_at
  }
  refund_transactions {
    uuid id
    uuid refund_id
    text direction
    int8 amount_minor
    bpchar currency
    text status
    varchar provider
    varchar provider_refund_id
  }
  refunds {
    uuid id
    uuid booking_id
    uuid payment_transaction_id
    uuid cancellation_id
    uuid change_request_id
    int8 amount_minor
    bpchar currency
    text reason
  }
  webhook_events {
    uuid id
    varchar provider
    varchar event_id
    varchar event_type
    bool signature_valid
    bpchar raw_body_sha256
    jsonb payload
    text processing_status
  }
  financial_reconciliation_runs ||--o{ financial_exceptions : "reconciliation_run_id"
  payment_transactions ||--o{ payment_allocations : "payment_transaction_id"
  payment_orders ||--o{ payment_attempts : "payment_order_id"
  payment_orders ||--o{ payment_exceptions : "payment_order_id"
  payment_transactions ||--o{ payment_exceptions : "payment_transaction_id"
  payment_orders ||--o{ payment_status_history : "payment_order_id"
  payment_attempts ||--o{ payment_transactions : "payment_attempt_id"
  payment_orders ||--o{ payment_transactions : "payment_order_id"
  payment_transactions ||--o{ reconciliation_items : "payment_transaction_id"
  payment_reconciliations ||--o{ reconciliation_items : "reconciliation_id"
  refund_transactions ||--o{ reconciliation_items : "refund_transaction_id"
  refunds ||--o{ refund_status_history : "refund_id"
  refunds ||--o{ refund_transactions : "refund_id"
  payment_transactions ||--o{ refunds : "payment_transaction_id"
```

## Tables

| Table | Kind | Purpose |
|---|---|---|
| `financial_exceptions` | transactional | Financial exceptions: blocked operations (missing policy or configuration) and reconciliation discrepancies. Resolved only through an authorised, audited action; records are never silently corrected. |
| `financial_reconciliation_runs` | transactional | Read-only financial reconciliation runs. A run records what was checked and which exceptions it raised; it never changes financial records. |
| `payment_allocations` | transactional | Allocation of a captured payment to a booking. One allocation per transaction makes duplicate callbacks harmless (AC-05). |
| `payment_attempts` | transactional | Individual attempts to pay an order (retries, method switches). |
| `payment_exceptions` | transactional | Phase 14: cases for money that could not be applied normally (late, excess, duplicate, mismatched or unsettled captures). Never deleted; closing needs a reason. |
| `payment_orders` | transactional | Provider-agnostic payment intent for a booking (or change request). |
| `payment_reconciliations` | transactional | Reconciliation runs against provider settlement reports. |
| `payment_status_history` | historical | Append-only payment order status transitions. |
| `payment_transactions` | transactional | Money movements with explicit direction. Never deleted. |
| `reconciliation_items` | transactional | Per-reference reconciliation outcomes. |
| `refund_status_history` | historical | Append-only refund status transitions. |
| `refund_transactions` | transactional | Provider-side refund executions (outbound). |
| `refunds` | transactional | Refund requests against a captured transaction; over-refund is blocked by a locking trigger. |
| `webhook_events` | integration | Inbound provider webhook events. (provider, event_id) uniqueness blocks duplicate processing. |

## Cross-domain references

- `financial_exceptions` references `bookings`
- `financial_exceptions` references `trips`
- `financial_exceptions` references `users`
- `financial_reconciliation_runs` references `users`
- `payment_allocations` references `bookings`
- `payment_exceptions` references `booking_change_requests`
- `payment_exceptions` references `bookings`
- `payment_exceptions` references `users`
- `payment_orders` references `booking_change_requests`
- `payment_orders` references `bookings`
- `payment_orders` references `users`
- `payment_reconciliations` references `users`
- `payment_status_history` references `users`
- `reconciliation_items` references `users`
- `refund_status_history` references `users`
- `refunds` references `booking_cancellations`
- `refunds` references `booking_change_requests`
- `refunds` references `bookings`
- `refunds` references `users`

## Database-enforced invariants

- `payment_allocations`: trigger `trg_payment_allocations_append_only`
- `payment_allocations`: trigger `trg_payment_allocations_check`
- `payment_exceptions`: trigger `trg_payment_exceptions_guard`
- `payment_exceptions`: trigger `trg_payment_exceptions_immutable`
- `payment_exceptions`: trigger `trg_payment_exceptions_no_delete`
- `payment_orders`: trigger `trg_payment_orders_immutable`
- `payment_orders`: trigger `trg_payment_orders_transition`
- `payment_status_history`: trigger `trg_payment_status_history_append_only`
- `payment_transactions`: trigger `trg_payment_transactions_immutable`
- `payment_transactions`: trigger `trg_payment_transactions_no_delete`
- `payment_transactions`: trigger `trg_payment_transactions_transition`
- `refund_status_history`: trigger `trg_refund_status_history_append_only`
- `refund_transactions`: trigger `trg_refund_transactions_immutable`
- `refund_transactions`: trigger `trg_refund_transactions_limit`
- `refund_transactions`: trigger `trg_refund_transactions_no_delete`
- `refund_transactions`: trigger `trg_refund_transactions_transition`
- `refunds`: trigger `trg_refunds_immutable`
- `refunds`: trigger `trg_refunds_limit`
- `refunds`: trigger `trg_refunds_no_delete`
- `refunds`: trigger `trg_refunds_transition`
