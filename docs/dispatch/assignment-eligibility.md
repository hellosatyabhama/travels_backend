# Assignment eligibility (Phase 15 view)

Phase 15 adds **no second set of rules**. The definition of "this driver and this vehicle may serve this booking" stays in Phase 11 (`docs/fleet/assignment-eligibility.md`): `fn_assignment_pair_blockers(driver, vehicle, document_date, policy_date)`. Phase 15 reads it in three places and adds only time-dependent facts.

| Check | Where | Source |
|---|---|---|
| Driver approved, account active, licence present and valid, documents compliant | candidates, assignment, trigger | `fn_assignment_pair_blockers` |
| Vehicle active, documents compliant for the effective policy, category operable (D-29, D-41) | same | same |
| Partner operational (D-19), same owner for driver and vehicle | same | same |
| Licence class allowed for the vehicle class (D-30) | same | same. **No licence-class rule is seeded**: until the business approves official mappings no pair can form in production |
| Seating at least the passengers | candidates, assignment | vehicle seating vs `bookings.passenger_count`; the trigger checks the category range |
| Vehicle category equals the booking's category | assignment | `VEHICLE_CATEGORY_MISMATCH` |
| Driver / vehicle already committed in the window | candidates (advice), assignment (friendly code), exclusion constraint (truth) | `DRIVER_ALREADY_COMMITTED`, `VEHICLE_ALREADY_COMMITTED` |
| Maintenance, leave, operator block | candidates, trigger | `availability_blocks` (`DRIVER_BLOCKED`, `VEHICLE_BLOCKED`, `RESOURCE_BLOCKED`) |
| Declared weekly hours | candidates only | `OUTSIDE_DECLARED_AVAILABILITY` when the driver declared windows for that day and the trip fits one calendar day; otherwise a flag |
| Driver currently offline | candidates | informational flag `DRIVER_OFFLINE_NOW` (DX-12), never a rejection |
| Catalogue status of the category (draft / inactive) | trigger | a draft category is refused; an inactive one is allowed only for an already confirmed booking (D-41) |

## Candidate pairing

`pairing=standing` (default): only registered standing driver-vehicle pairs. `pairing=any`: also pairs of an approved driver and an active vehicle of the same owner. Order is deterministic: standing first, then vehicles based in the booking's service area, then driver creation time and ids. There is no scoring and no distance (Phase 16).
Rejected pairs return only codes and the driver's display name: no licence number, phone, e-mail or document data.

## Known enforcement gaps

* Cross-partner assignment is blocked by `PARTNER_MISMATCH`; end-to-end partner-isolation verification remains a Phase 20 item.
* The trigger cannot see whether a booking is "new" or "existing confirmed" beyond its status; D-41 for inactive categories relies on the booking being `confirmed`.
