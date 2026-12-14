# Phase 13 progress

Status: **development complete, verification recorded in `phase-13-final-review.md`** (not committed, pushed or deployed).

| Batch | Title | State |
|---|---|---|
| 13.0 | Assessment, decisions B-1..B-15, plan (`phase-13-plan.md`) | Done |
| 13.1 | Configuration: advance-payment policy, hold duration, expiry and idempotency settings (fail closed) | Done |
| 13.2 | Idempotency service on the existing `idempotency_records` | Done |
| 13.3 | Cancellation and rescheduling **policy administration** (Phase 12 follow-up) | Done |
| 13.4 | Inventory pools, availability evaluator, hold allocation | Done |
| 13.5 | Migration 39 `BookingGuards`: booking-time D-41, terminal states, promotion limits | Done, applied, locked |
| 13.6 | Booking creation from a quotation, price snapshot, quotation consumption, promotion reservation | Done |
| 13.7 | Booking reads (customer, admin), cancellation preview | Done |
| 13.8 | Cancellation (customer, staff) | Done |
| 13.9 | Rescheduling (fee tiers, new window before old release, internal `applyChange`) | Done |
| 13.10 | Internal confirmation contract (no HTTP route) | Done |
| 13.11 | Hold expiry service and admin sweep | Done |
| 13.12 | Customer account lifecycle integration (pending changes block deactivation) | Done |
| 13.13 | Swagger contract, `MaintenanceRecordDto.costMinor` and policy DTO schema fixes | Done |
| 13.14 | Tests, documentation, final verification | Done; see the final review |

## Defects found and fixed during Phase 13

* `UPDATE ... RETURNING` results were used as row arrays (TypeORM returns `[rows, count]`): wrapped in `returnedRows` (found by the cancellation E2E test; the repository's static test requires the wrapper).
* `IdempotencyService` required `ConfigService`, which broke the standalone module composition test: the dependency is now optional (TTL default 24 h).
* Pool capacity in tests: an eligible-vehicle count of 1 caps `reservable` regardless of the pool; fixtures now create enough eligible vehicles (documented behaviour of B-2).
* Phase 12 `PolicyRuleInDto` money fields were documented as `object`; typed as numbers. The documented Phase 11 gap `MaintenanceRecordDto.costMinor` was fixed and removed from the contract test's allow-list.
* The Phase 12 quotation E2E now sets `PAYMENT_ADVANCE_MODE=full` (quotations fail closed without an advance policy, by design).

## Files

New: `src/modules/booking-engine/**` (module, 2 controllers + policy controller, 6 services, DTOs, pure calculators, expiry job), `src/infrastructure/idempotency/idempotency.service.ts`, `src/modules/commercial/payment-terms.ts`, migration `1796003900000-BookingGuards.ts`, `test/booking/*`, `test/database/booking-phase13.db-spec.ts`, unit specs, `docs/bookings/*`.
Modified: `src/app.module.ts`, `src/config/env.validation.ts`, `.env.example`, `src/modules/commercial/customer/customer.service.ts` (advance), `src/modules/commercial/pure.ts`, `src/modules/customers/self/customer-lifecycle.service.ts`, `src/modules/fleet/fleet-audit.service.ts`, `src/modules/fleet/availability/availability.dto.ts`, `scripts/db-gen/spec/m06-m07.ts`, `m08-m09.ts`, `test/database/hardening.db-spec.ts`, `test/commercial/pricing-quotes.e2e-spec.ts`, `test/commercial/swagger-contract.e2e-spec.ts`, `test/customers/deactivation-blockers.e2e-spec.ts`, regenerated `docs/database/*`, requirements traceability, SRS change requests, business workbook.
Dependencies: none added. Seeds: none changed.
