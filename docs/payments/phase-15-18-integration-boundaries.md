# Integration boundaries for Phase 15 (dispatch) and Phase 18 (finance)

## Phase 15 (dispatch)

* A booking is dispatchable only when `booking_status = 'confirmed'`. Phase 14 never changes dispatch, assignments or trips.
* A **cancelled** booking with an open refund keeps `payment_status refund_pending`; dispatch must withdraw offers on `booking.cancelled` (Phase 13 contract) and ignore payment state otherwise.
* The outstanding **balance** does not block dispatch today (no balance deadline decision). If the business wants "balance before trip start", dispatch must call `PaymentOrderService.summary` or read `bookings.payment_status`; it must not write payment tables.
* Events produced: `payment.exception_opened`, `payment.exception_resolved`, `refund.requested|approved|rejected|initiated|succeeded|failed`, `reconciliation.discrepancies_found`, `reconciliation.item_resolved` (outbox, version 1).

## Phase 18 (finance, earnings, payouts, invoicing)

* Source of truth for money received: `payment_transactions` (captures, `fee_minor`) and `payment_allocations`; for money returned: `refunds` + `refund_transactions`. Both are append-only/forward-only and database-guarded.
* `financial_ledger_entries` exists and is balance-checked by a trigger but **Phase 14 does not write ledger entries**; Phase 18 must derive them from captures, allocations, refunds and fees (and decide revenue recognition, tax and partner commissions).
* Reconciliation items give Phase 18 a provider-vs-internal check per day, but settlement/payout reconciliation with the bank is Phase 18.
* Gateway fees: stored per capture (`fee_minor`) when the provider reports it; whether to pass them on is a business decision.
* Cancellation **charges** (`booking_cancellations.charge_minor`) are retained money: Phase 18 must account for them as income.
