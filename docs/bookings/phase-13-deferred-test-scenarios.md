# Phase 13 deferred test scenarios (for Phase 20 unless stated)

Covered now (E2E `test/booking/*`, DB `booking-phase13.db-spec.ts`, unit `booking-calc`/`payment-terms`): policy admin lifecycle and overlap refusal; fail-closed (no pool, no hold duration, missing idempotency key, zero capacity); creation with server-side price and advance; idempotent replay and key reuse; quotation consumption; ownership (404 non-disclosure); expired quote; four simultaneous customers for one unit; released hold frees the unit; confirmation contract (insufficient, exact, replay, no HTTP route); late payment refused; expiry sweep (idempotent, frees the unit); cancellation (preview, tiers, charge capped by paid, replay, double cancel, staff reason/permission); rescheduling (free, limit, fee waits for payment and keeps old dates, not-allowed tier, not confirmed, other owner, past); booking-time D-41 (category withdrawn, existing booking untouched); admin read/permissions/step-up; DB guards (terminal states, offerability, promotion limits sequential and parallel, inventory last unit parallel); Swagger contract; deactivation blockers for pending changes.

## Not yet covered

| Scenario | Why deferred |
|---|---|
| API-level quotations for round trip, multi-day, hourly and package journeys | The pricing engine's arithmetic is unit tested (`pricing-engine.spec.ts`); API fixtures need tariff versions per service type. Phase 12 follow-up carried to Phase 20 |
| Promotion total-limit exhaustion **through the API** (two customers, one use) | Covered in the database (sequential and parallel); the API path needs a promotion fixture; Phase 20 |
| Reschedule fee applied after a real payment (`applyChange` with `verifyPayment` and a paid allocation) | needs Phase 14 payment rows; the refusal when unpaid is tested |
| Hold expiry of a pending reschedule | the code path exists and shares the booking lock order; not exercised |
| Parallel cancel + confirm, cancel + expiry, reschedule + cancel on one booking | all take the booking row first (serialised); needs dedicated race tests |
| Real Redis/BullMQ and multi-instance advisory-lock behaviour of the expiry job | Phase 20 real-infrastructure verification |
| Fault injection (trigger failing mid-transaction) proving no orphan hold/booking/redemption | rollback is asserted structurally (single transaction) and by the double-booking test; a dedicated injected failure test is Phase 20 |
| Load: 100+ concurrent bookings on one pool | Phase 20 |
| Outbox payload leakage scan of every `booking.*` event | payloads are ids and amounts by construction; automated scan Phase 20 |
| Late-payment refund path | Phase 14 |
| Mobile client behaviour for lapsed holds and clock skew | client test |
