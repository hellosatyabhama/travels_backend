# Phase 15 plan: dispatch, assignments, trips, support and safety

Assessment date: 2026-12-14. Baseline: HEAD `2372e8b`, working tree clean, 41 migrations, 318 role-permission mappings, 9 roles, 108 permissions.

## 15.0 Assessment (what exists, what does not)

| Area | State found |
|---|---|
| Modules `dispatch`, `assignments`, `trips`, `support`, `safety` | Entities only. Controller, service and module bodies are empty skeletons (4 lines). Nothing is implemented. `reviews` is out of scope. |
| `booking_assignments` | Complete schema: statuses `offered/accepted/rejected/expired/withdrawn/completed/replaced`; generated `period`; exclusion constraints (a driver or a vehicle cannot overlap itself while `offered`/`accepted`); partial unique index (one live assignment per booking); `respond_by`; `replaced_by_assignment_id`; guard trigger `fn_check_assignment_eligibility` (vehicle, driver, partner, documents, availability blocks, closed booking, category status with the D-41 distinction); append-only `assignment_status_history`. |
| Pairing rules | `fn_assignment_pair_blockers(driver, vehicle, doc_on, policy_on)` is the single definition (driver + vehicle + same owner + licence class). **No licence-class rule is seeded**, so in production no pair can be formed until the business approves rules (D-30). Tests use `DbFactory.licenceRules()`. |
| `dispatch_requests`, `dispatch_attempts` | Schema present (one open request per booking; append-only attempts). No code. |
| `trips` and children | Schema present: one trip per booking; statuses `scheduled, driver_assigned, driver_accepted, driver_en_route, driver_arrived, in_progress, completed, cancelled, interrupted, no_show`; `start_pin_hash` (64 hex) and `pin_attempts`; append-only history and events with client event id; completion record with idempotency key; expenses. **Gap:** no pin expiry, issue time, verified time or generation. |
| Support and safety | Schema present and usable (tickets, messages with `is_internal`, assignments, history, attachments; incidents, incident events, SOS alerts, emergency contacts). |
| Permissions | Already seeded and mapped for every needed action: `dispatch:read/assign/reassign`, `assignments:respond`, `trips:read/execute/manage`, `support:*`, `safety:*`. DISPATCHER role exists. **No new permission is needed.** |
| Phase 13 hooks | Cancellation counts open assignments but does not touch assignments or trips. Rescheduling does not re-validate assignments. Both are Phase 15 work (contract: `docs/bookings/phase-14-15-integration-contracts.md`). |
| Lock order | `docs/fleet/lock-order.md` (category, partner, vehicle, vehicle documents, driver, driver documents, booking). Phase 15 adds assignment, dispatch request and trip after the booking row. |

## Batches

| Batch | Scope |
|---|---|
| 15.1 | Dispatch queue, readiness indicators, structured blocker codes |
| 15.2 | Candidate matching (deterministic, explained) |
| 15.3 | Manual assign, atomic reassign, withdraw, history, escalation; booking cancel/reschedule hooks |
| 15.4 | Driver assignment workflow (list, detail, accept, reject, optional expiry worker) |
| 15.5 | Trip lifecycle and state machine (driver, customer, admin) |
| 15.6 | Pickup code (keyed, single use, expiring, attempt-limited) and trip start |
| 15.7 | Trip completion and operational evidence |
| 15.8 | Support tickets (customer, driver, staff) |
| 15.9 | Safety: SOS, incidents, emergency contacts, staff review |
| 15.10 | Migration 42 verification, targeted tests, documentation, closure |

Order of work: migration first (15.0 gap), then 15.3 core (everything else depends on assignments), then the rest. Targeted tests run per batch, sequentially; comprehensive testing is Phase 20.

## Non-goals (restated)
No live GPS, geofencing or tracking (Phase 16). No notification delivery (Phase 17): events only. No invoices, ledger, earnings or payouts (Phase 18). No automatic dispatch. No SMS provider. No invented commercial or legal policy.
