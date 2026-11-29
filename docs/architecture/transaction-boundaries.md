# Transaction boundaries

Each flow below must run in **one database transaction** at the service layer. The database provides the guard rails that make a mistake fail loudly rather than corrupt data.

| Flow | One transaction contains | Database guarantee |
|---|---|---|
| Create hold | `fn_allocate_inventory_hold` insert | Pool row `FOR UPDATE`, exact peak concurrency, `SB001` when exhausted, `SB003` when no pool |
| Confirm booking | payment verification state, `fn_convert_hold_to_reservation`, booking status change, status history, outbox event | Reservation conversion is single-shot (`SB002`); outbox row commits or rolls back with the booking |
| Assign driver and vehicle | assignment row, two availability blocks, history | Eligibility trigger, driver and vehicle exclusion constraints |
| Capture payment | transaction row, allocation(s), booking payment status, outbox event | Allocation cannot exceed capture; provider transaction id unique |
| Refund | refund row (locks the capture row) | Cumulative total cannot exceed capture even in parallel |
| Issue invoice | `fn_next_invoice_number`, invoice, items, tax components | Row-locked sequence, gap-free because the increment rolls back with the transaction |
| Ledger posting | all entries of a journal | Deferred trigger checks debits equal credits at commit; `dedupe_key` stops duplicates |
| Trip completion | trip status, completion record, earnings, ledger journal, outbox event | Journal balance checked at commit; ledger entries append-only |

## Rules

- Never call external services (payment gateway, SMS, email) inside these transactions. Write an outbox event and let the dispatcher call out after commit.
- Retry on `40001` and `40P01` only for idempotent operations, and always with an idempotency key.
- Lock order convention: quote → inventory pool → inventory hold → booking → payment transaction → refund → invoice sequence, ascending id within a level. This reduces deadlock risk but does not eliminate it; see [financial-inventory-integrity.md](../database/financial-inventory-integrity.md) for the caveats and the retry rules.
- Long-running reads (reports) use read-only transactions and must not take row locks.
