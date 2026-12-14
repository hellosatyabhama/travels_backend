# Vehicle compliance and document requirement policies (Phase 11.10, D-31)

`VehicleComplianceService.evaluate()` is the single answer to "is this vehicle compliant?". `GET /admin/vehicles/{id}/compliance` exposes it (codes only).

## Requirement resolution per vehicle document type
1. **Baseline** = the document type's own flags: required when `is_required`; it blocks when also `blocks_assignment_when_expired`. Always applies. Today: registration, insurance, fitness required; permit optional; pollution optional.
2. An **active, approved policy** whose validity covers the evaluation date **replaces** the baseline for that type. Match columns: vehicle class, category, state, city (NULL = any). Precedence is fixed and lexicographic: **category > class > city > state**. An exclusion constraint forbids two active policies of identical scope with overlapping dates, so the result is deterministic.
3. A vehicle with no service area never gets a jurisdiction match (only unscoped policies and the baseline apply). Unresolved configuration never relaxes a gate.
No statutory requirement is seeded or assumed. Bike and Scooty are not assumed to need the same documents as cars; their requirements are whatever staff approve as policies (D-29/D-31 content still pending).

## Document states
`missing, uploaded, scan_pending, scan_failed, infected, under_review, rejected, expired, expiring_soon, approved`. Compliant = approved (or expiring soon) and not expired on the business-time-zone calendar date.

## Two verdicts
- **administrative** (may staff activate): vehicle not retired, category active, seating within the category range, partner not rejected/suspended, all blocking documents compliant. Blockers: `VEHICLE_RETIRED, CATEGORY_NOT_ACTIVE, SEATING_OUT_OF_CATEGORY_RANGE, PARTNER_NOT_ELIGIBLE, DOCUMENTS_NONCOMPLIANT`.
- **commercial** (may be offered / assigned): administrative **plus** vehicle `active`, category `operating_eligibility = eligible`, partner operational. Extra blockers: `VEHICLE_NOT_ACTIVE, CATEGORY_COMPLIANCE_PENDING, PARTNER_NOT_OPERATIONAL`. Phase 13 booking and batch 11.18 assignment must consume this verdict, not category status alone.

## Activation gate
`POST /admin/vehicles/{id}/activate` (and returning from maintenance/suspension) runs the evaluation under the vehicle row lock and the category share lock. Failures: `CATEGORY_NOT_ACTIVE`, `VEHICLE_SEATING_OUT_OF_RANGE`, `PARTNER_NOT_ELIGIBLE` (409), `VEHICLE_NOT_COMPLIANT` (422, message lists type codes and states only). A compliance change after activation never cancels bookings or changes the vehicle by itself; it flips the commercial verdict.

## Policy administration (`/admin/vehicle-document-policies`)
list/get `fleet:read`; create/edit draft `fleet:manage`; activate/retire `fleet:approve` + step-up + reason (audited, records approver). Only drafts are editable; scope is immutable (retire and recreate). Overlap -> 409 `POLICY_SCOPE_OVERLAP`. Policy events `vehicle.document_policy_changed`.

## Alignment with the assignment guard (closed in 11.11)
The requirement resolution, blocking list and commercial verdict are read from the SQL functions the assignment trigger uses (see `assignment-eligibility.md`); a relaxing or tightening policy therefore applies identically in both. Per-document `compliant` additionally requires a clean, hash-bound scan.

## Downstream requirements
- 11.18 / Phase 13: use the commercial verdict; reject new bookings/assignments for rejected, suspended or inactive partners; never auto-cancel existing ones.
- Rejected partners are operationally read-only: addresses, vehicle registration/activation, photos and documents are blocked now; driver registration, bookings and assignments are enforced in 11.12-11.18 and Phase 13.
