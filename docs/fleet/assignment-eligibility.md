# Assignment eligibility architecture (Phase 11.11, D-19)

One authoritative evaluation decides whether a vehicle may receive a NEW operational assignment. The database trigger and the application read the **same SQL functions**; the application keeps no copy of the rules.

## Conditions, kept distinct

| Condition | Meaning | Where decided |
|---|---|---|
| Vehicle lifecycle status | `vehicles.status = active` | `fn_vehicle_assignment_blockers` -> `VEHICLE_NOT_ACTIVE` |
| Document compliance | every *blocking* effective requirement has an approved, unexpired, clean-scanned, hash-bound document | `fn_vehicle_blocking_gaps` -> `DOCUMENTS_NONCOMPLIANT` |
| Partner operational eligibility (D-19) | `approval_status = approved` AND `operational_status = active` AND not deleted; platform-owned vehicles (no partner) skip it | `PARTNER_NOT_OPERATIONAL` |
| Category operating eligibility (D-29) | `vehicle_categories.operating_eligibility = eligible` | `CATEGORY_COMPLIANCE_PENDING` |
| Seating | `min(1) <= seating <= passenger_capacity` of the category | `SEATING_OUT_OF_CATEGORY_RANGE` |
| **Commercial eligibility** (reported by `GET /admin/vehicles/{id}/compliance`) | all of the above **plus** the category is *offered* (`status = active`) | application adds `CATEGORY_NOT_ACTIVE` |
| **Final assignment eligibility** (enforced by the trigger) | all of the above except catalogue visibility, plus driver eligibility and driver documents | `fn_check_assignment_eligibility` |

Catalogue visibility (`status` draft/active/inactive) is deliberately **not** an assignment condition: a booking made for a category that is later hidden must remain fulfillable. Activation of a vehicle still requires an active category.

An active vehicle is not automatically commercially eligible; a compliant vehicle is not automatically assignable.

## Shared functions (migration `AssignmentGuardAlignment1796003000000`, corrected forward by `...3100000` and `...3200000`)

All `STABLE`, no side effects, `search_path = public, pg_temp`.

- `fn_vehicle_effective_requirements(vehicle, on)`: baseline `document_types` flags plus the winning *active* policy whose `validity` contains `on`. Precedence: **category > class > city > state**, then policy id. A policy replaces the baseline for its document type (so it can relax or tighten). A draft or retired policy is inert; retirement restores the baseline.
- `fn_vehicle_document_valid(vehicle, type, on)`: approved, not expired on `on`, file `scan_status = clean` with `scanned_sha256 = sha256`.
- `fn_vehicle_blocking_gaps(vehicle, doc_on, policy_on)`: codes of blocking requirements not satisfied.
- `fn_vehicle_assignment_blockers(vehicle, doc_on, policy_on)`: all vehicle-side blocker codes.

Ambiguity is prevented, not resolved: two active policies of one scope cannot overlap in time (exclusion constraint `ex_vehicle_document_policies_one_active_per_scope_period`, API code `POLICY_SCOPE_OVERLAP`). Different scopes are ordered by the fixed precedence above.

Dates: documents are judged at the **trip end date** (Asia/Kolkata); policies at **today**.

## Trigger behaviour (`fn_check_assignment_eligibility` on `booking_assignments`)

Validated: a new live (`offered`/`accepted`) assignment, a driver or vehicle change on a live row (reassignment), and a status change into a live status (offered -> accepted, reviving a closed row). Not validated: closing statuses, and re-saving a live row unchanged.

**Existing commitments** (live assignments, bookings, trips, payments) are never cancelled, deleted, reassigned or rewritten by a later change in partner, vehicle, category, document or policy state. They stay readable. A commitment that has become non-compliant is *reported* (`GET /admin/vehicles/{id}/compliance`, `commitments` in the vehicle detail); no remediation is automated. Only NEW assignments and confirmations are evaluated against current eligibility.

Driver checks are unchanged (eligible status, required driver documents). No cross-partner restriction exists in the database; none was added (open item for 11.18; D-30 licence-class compatibility remains pending approved mappings).

Messages carry codes only (vehicle UUID and document type code), never document numbers, file names or storage paths.

## Lock ordering (all writers and the trigger)

`category -> partner -> vehicle -> vehicle documents -> driver -> driver documents`

- The trigger reads ids unlocked, takes `FOR SHARE` on the category, partner, vehicle (re-verifying its category and partner are unchanged, else `40001`), approved vehicle documents, driver profile and approved driver documents, then evaluates. `FOR SHARE` is required: the plain FK `KEY SHARE` does not conflict with `NO KEY UPDATE`, which is what a status update takes.
- Vehicle activation (`AdminVehiclesService.move`) now follows the same order: category share, partner share, vehicle `FOR UPDATE`, ids re-checked. Previously it locked the vehicle first and never the partner.
- Writers take the row they change `FOR UPDATE`, so each conflicts with the trigger's share lock on that row. Rows are always locked in the order above, so no cycle between these paths is possible. Deadlocks are not claimed impossible in general; any that occur surface as `40P01` and are retryable.
- No table-level or advisory locks.

Phase 13/14 (booking, payment, assignment APIs) must follow the same order and must create assignments only through `booking_assignments` so the trigger applies.

## Verification

`test/database/assignment-guard.db-spec.ts` (20 tests: policies, precedence, partner states, bypass paths, commitments) and `test/fleet/assignment-eligibility.e2e-spec.ts` (12 tests: real parallel connections for each race, application/database parity). Comprehensive integration is Phase 11.18 (D-19 verification item) and Phase 20.

## Catalogue status and confirmed bookings (D-41, gap)
The approved rule is that a confirmed booking may still be fulfilled after its category becomes inactive, while draft categories are not unrestricted assignment candidates. The trigger currently ignores catalogue `status` completely and cannot tell a confirmed booking from any other: `booking_assignments.booking_id` leads to `bookings.status`, so the distinction is technically available, but no booking workflow exists to define 'confirmed'. Enforcement is scheduled for Phase 11.18 and the booking/dispatch phases; no speculative booking logic was added. Cross-partner assignment restrictions remain a mandatory 11.18 item.
