# Standing driver-vehicle assignments, pair eligibility and licence compatibility (Phase 11.18)

## What a standing assignment is

A *standing assignment* (`driver_vehicle_assignments`) says "this driver normally drives this vehicle". It is open ended until staff end it, is **not** a booking commitment, and keeps `driver_profiles.default_vehicle_id` in step. Booking assignments (`booking_assignments`, Phase 15) are the per-trip commitments. Both pass through the **same pair evaluation**.

## One shared evaluation (no drift)

`fn_assignment_pair_blockers(driver, vehicle, doc_on, policy_on) -> text[]` is the only definition of "may this driver be paired with this vehicle":

| Part | Source | Codes |
|---|---|---|
| Driver | `fn_driver_eligibility_blockers` (11.14) | `DRIVER_NOT_FOUND`, `ACCOUNT_NOT_ACTIVE`, `DRIVER_NOT_APPROVED`, `LICENCE_MISSING`, `LICENCE_EXPIRED`, `PARTNER_NOT_OPERATIONAL`, `DOCUMENTS_NONCOMPLIANT` |
| Vehicle | `fn_vehicle_assignment_blockers` (11.11) | `VEHICLE_NOT_FOUND`, `VEHICLE_NOT_ACTIVE`, `PARTNER_NOT_OPERATIONAL`, `CATEGORY_COMPLIANCE_PENDING`, `SEATING_OUT_OF_CATEGORY_RANGE`, `DOCUMENTS_NONCOMPLIANT` |
| Same owner | pair | `PARTNER_MISMATCH` |
| Licence class | pair, D-30 | `LICENCE_CLASS_INCOMPATIBLE` |

The two triggers (`fn_check_standing_assignment`, `fn_check_assignment_eligibility`) and the application read this function; the application's 422 `ASSIGNMENT_BLOCKED: <codes>` is produced from it **before** the insert so the codes are friendly, and the trigger runs the same check again inside the insert, so a race or a direct database write cannot bypass it. The stored `eligibility_status` flag is a cache and is no longer read by the guard.

## Same-owner (cross-partner) protection (D-09, D-46)

A driver may only be paired with a vehicle of the **same owner**: both belong to the same fleet partner, or both are platform-owned (`fleet_partner_id IS NULL`). Every mixed combination (partner driver with a platform vehicle, platform driver with a partner vehicle, two different partners) is undefined and therefore refused (`PARTNER_MISMATCH`), for new standing assignments, new booking assignments and re-pointing an existing one by `UPDATE`. A future approved cross-partner workflow would have to relax this function explicitly.

## D-30 licence-class compatibility: architecture only, nothing seeded

`licence_vehicle_class_rules (licence_class, vehicle_class, effective_from/until, status draft|active|retired, source_reference, approved_by/at)`.

- A pair is compatible only when an **active** rule, in effect on the evaluation date, exists for the driver's licence class (compared trimmed and upper case) and the vehicle category's `vehicle_class`.
- No rule, no licence class, or an unknown vehicle class means **incompatible** (fail closed).
- One active rule per (licence class, vehicle class) and period (exclusion constraint), so the configuration cannot be ambiguous (409 `LICENCE_RULE_OVERLAP`). Activation records the approver (`ck_..._active_requires_approval`).
- The migration seeds **no** rule. Official licence classification mappings (and whether two-wheelers need a separate class) are a business and compliance decision: until the business approves and activates rules, no pair can be formed. **This is a production prerequisite, not a defect.**
- API (existing permissions only): `GET /admin/licence-class-rules` (`drivers:read`), `POST` create draft (`drivers:manage` + step-up), `POST /{id}/activate` and `/retire` (`drivers:approve` + step-up, reason for retire). Retiring a rule stops **new** pairings only.
- Test data: `DbFactory.licenceRules()` creates rules for the test class `TESTCLASS`; it is used by tests only.

## D-41 catalogue status (booking context)

The booking-assignment guard now sees the booking:

- a **draft** category is never an assignment candidate;
- an **inactive** category may serve an existing booking only when that booking is `confirmed`;
- a booking that is `cancelled`, `expired`, `completed` or `no_show` takes no new assignment.

Standing assignments require an **active** category (`CATEGORY_NOT_ACTIVE`). Quote and booking creation checks (draft/inactive categories cannot be offered) belong to Phases 12 and 13; the integration contract for them is in `assignment-eligibility.md`.

## Existing commitments

Guards fire for **new or changed** pairings only. Re-saving an existing live assignment, ending an assignment, and any later change of partner status, vehicle status, documents, rules or category status never cancels, ends or rewrites an existing commitment. The detail and calendar views keep showing them.

## API

| Method | Path | Permission | Step-up |
|---|---|---|---|
| GET | `/admin/drivers/{id}/vehicle-assignments` | `drivers:read` | no |
| POST | `/admin/drivers/{id}/vehicle-assignments` | `drivers:manage` | yes |
| DELETE | `/admin/drivers/{id}/vehicle-assignments/{assignmentId}` | `drivers:manage` | yes |
| GET | `/driver/vehicle` | driver (`profile:manage`) | no |

Errors: 404 `DRIVER_NOT_FOUND`, `VEHICLE_NOT_FOUND`, `ASSIGNMENT_NOT_FOUND`; 422 `ASSIGNMENT_BLOCKED: <codes>`; 409 `DRIVER_ALREADY_ASSIGNED`, `VEHICLE_ALREADY_ASSIGNED`, `ASSIGNMENT_ALREADY_ENDED`, `ASSIGNMENT_CHANGED_RETRY`, `VEHICLE_CHANGED_RETRY`.

## Default vehicle

`fn_sync_driver_default_vehicle` (AFTER trigger) is the single synchronisation point: `default_vehicle_id` is the vehicle of the driver's current active standing assignment and is cleared when it ends.

## Availability alignment (11.20)

The booking-assignment guard also refuses a new assignment over an active operator block, leave, temporary unavailability or maintenance window of the driver or vehicle. See `availability-and-maintenance.md`.
