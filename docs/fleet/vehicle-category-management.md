# Vehicle category management (Phase 11.3)

**Revision (D-25/D-26 update):** the launch catalogue now has **nine** categories including **Bike** and **Scooty**; the supported passenger range is **1-16** (driver or rider excluded); zero luggage and no air conditioning are permitted. Forward migration `TwoWheelerCatalogue1796002600000` and an idempotent seed change implement it (sections 2, 9, 11).

Administrative management of the vehicle classification catalogue. Categories carry **no pricing**; they are the foundation for vehicle registration (11.8), search, tariffs, availability and bookings. Phase 11 is admin-managed (D-01): there are no partner-facing category routes, and the **public read-only catalogue is Phase 12** (it is not exposed here, and nothing is duplicated across modules).

## 1. Existing schema (inspected, source of truth)
`vehicle_categories` (module `vehicle-categories`, spec `m02-m04.ts`), plus `vehicle_category_features`.

| Column | Meaning | Constraint |
|---|---|---|
| `code` | stable business key, referenced by pricing/search | unique (`uq_vehicle_categories_code`), `^[A-Z0-9_]+$` |
| `name`, `description` | display | |
| `vehicle_class` | `hatchback sedan suv mpv van tempo_traveller mini_bus motorcycle scooter other` (`motorcycle`, `scooter` added in 11.3 revision; two-wheelers are never filed under car classes or `other`) | enum check |
| `passenger_capacity` | **maximum** passengers, driver or rider excluded; backs `fn_check_category_capacity` on quotes and bookings | 1..16 |
| `min_passenger_capacity` | **new in 11.3**, minimum passengers, NULL = no lower bound | NULL or 1 <= min <= max |
| `large_/small_luggage_capacity`, `ac_available`, `rank_order`, `display_order` | classification data | non-negative |
| `status` | `draft` / `active` / `inactive` (default `draft`) | enum check |
| `image_file_id` | optional category image | FK to `stored_files`; **not exposed in 11.3** (image upload for categories is deferred; it reuses the Phase 10 image pipeline when built) |

Referenced by: `vehicles`, `tariff_plans`, `travel_packages`, bookings, quotes, inventory, search and pricing tables. Consequently: no deletion, no code change, and capacity changes are guarded.

## 2. Revised launch catalogue (approved) and the seeded rows
Nine launch categories, created by the idempotent reference seed (`npm run seed`, `ON CONFLICT (code) DO NOTHING`) **as `draft`**. Capacity counts passengers; the driver or rider is excluded.

| Code | Display name | Class | Min | Max | AC | Luggage (large/small) |
|---|---|---|---:|---:|---|---|
| `BIKE` | Bike | `motorcycle` | 1 | 1 | no | 0 / 0 |
| `SCOOTY` | Scooty | `scooter` | 1 | 1 | no | 0 / 0 |
| `HATCHBACK` | Hatchback | `hatchback` | 4 | 4 | yes | 0 / 0 |
| `SEDAN` | Sedan | `sedan` | 4 | 4 | yes | 0 / 0 |
| `COMPACT_SUV` | Compact SUV | `suv` | 4 | 5 | yes | 0 / 0 |
| `SUV` | SUV | `suv` | 6 | 7 | yes | 0 / 0 |
| `MPV` | MPV | `mpv` | 6 | 7 | yes | 0 / 0 |
| `TRAVELLER` | Traveller | `tempo_traveller` | 8 | 12 | yes | 0 / 0 |
| `MINI_BUS` | Mini Bus | `mini_bus` | 13 | 16 | yes | 0 / 0 |

Display order 1-9 lists them first; rank order is a relative size (1, 2, 4, 5, 6, 7, 8, 12, 16), **not a price**. Luggage is seeded 0 (zero is a permitted allowance); staff set real allowances and amenities before activating. The seeded launch rows already carry a specific class, so they pass the completeness gate: **activation remains a deliberate staff action** (`vehicle_categories:manage` + step-up), and nothing is activated by the seed.

**The seven `SEATER_*` placeholders are preserved unchanged** (`SEATER_4/6/7/8/10/12/16`, `draft`, class `other`, no minimum): same ids, codes, ranks and display order. Seeded total: **16** categories. They are not renamed, merged, deleted or re-pointed; whether to retire them (deactivate with a reason once nothing references them) is left to the business. The seed insert is idempotent, so running it on the deployed database adds only the nine missing rows.

| Seeded placeholder | Closest launch category | Note |
|---|---|---|
| `SEATER_4` | Hatchback / Sedan | ambiguous: two launch categories share 4 seats |
| `SEATER_6`, `SEATER_7` | SUV / MPV | launch categories are 6-7 ranges |
| `SEATER_8`, `SEATER_10`, `SEATER_12` | Traveller | inside 8-12 |
| `SEATER_16` | Mini Bus | top of 13-16 |
| none | Bike, Scooty, Compact SUV | no seeded equivalent |

## 3. API (all under `/v1`, platform staff only)
| Method and path | Permission | Step-up | Purpose |
|---|---|---|---|
| `GET /admin/vehicle-categories` | `catalogue:read` | no | search, filter, sort, paginate (drafts and inactive included) |
| `POST /admin/vehicle-categories` | `vehicle_categories:manage` | no | create (always `draft`) |
| `GET /admin/vehicle-categories/{id}` | `catalogue:read` | no | detail with features, reference counts, `incomplete`, `allowedActions` |
| `PATCH /admin/vehicle-categories/{id}` | `vehicle_categories:manage` | no | partial update; features replace-all |
| `POST /admin/vehicle-categories/{id}/activate` | `vehicle_categories:manage` | **yes** | `draft`/`inactive` -> `active` (completeness gate) |
| `POST /admin/vehicle-categories/{id}/deactivate` | `vehicle_categories:manage` | **yes** | `draft`/`active` -> `inactive`, reason 5-500 chars **mandatory** |

Create/update body (all validated, unknown fields rejected with 400): `code` (create only, immutable, `A-Z0-9_` 2-40, upper-cased), `name` 2-100, `vehicleClass`, `passengerCapacity` 1-16, `minPassengerCapacity` 1-16 or null, `vehicleClass` (incl. `motorcycle`, `scooter`), `largeLuggageCapacity`/`smallLuggageCapacity` 0-50 (zero is valid), `acAvailable`, `rankOrder`/`displayOrder` 0-32000, `description` <= 2000 or null, `features[]` (`code` `A-Z0-9_` 2-60, `label` 2-120, <= 30, unique codes). `status`, `id`, deleted flags, images and any price field are not accepted.

List filters: `q` (name/code contains, >= 2 chars, wildcards escaped), `status`, `vehicleClass`, `minSeats`/`maxSeats` 1-16 (on maximum capacity), `acAvailable`, `sortBy` (`displayOrder` default, `name`, `code`, `passengerCapacity`, `rankOrder`, `status`, `createdAt`), `sortOrder`, `page`, `limit` 1-100 (also capped by `ADMIN_LIST_MAX_PAGE_SIZE`). Order always ends with the unique id, so pages are stable. The query is parameterised; sort fields come from a fixed map. The table is tiny and the existing indexes (`status_order`, `capacity`, unique `code`) are sufficient: **no index was added**.

Response envelope, errors and pagination follow the existing contracts. Stable error codes: `CATEGORY_NOT_FOUND` (404), `CATEGORY_CODE_IN_USE` (409), `CATEGORY_INVALID_TRANSITION` (409), `CATEGORY_CAPACITY_CONFLICT` (409), `CATEGORY_INCOMPLETE` (422), `INVALID_CAPACITY_RANGE` (400), `REASON_REQUIRED` (400), `DUPLICATE_FEATURE` (400), `NO_CHANGES` (400), `STEP_UP_REQUIRED` (403).

## 4. Authorization (existing permissions, no seed change)
| Permission | Granted to |
|---|---|
| `catalogue:read` | SUPER_ADMIN, ADMIN, OPERATIONS (and other roles that already held it) |
| `vehicle_categories:manage` | SUPER_ADMIN, ADMIN only |
| `vehicles:read` | not used by these routes |
OPERATIONS can read the catalogue but **cannot** create, edit, activate or deactivate (no grant was added; none is justified, because category design is a catalogue/commercial decision). DISPATCHER and customers get 403; no token gets 401. Partner self-service routes do not exist.

## 5. Capacity rules
- Both bounds count **passengers; the driver or rider is excluded**; supported range **1-16** (CHECK-enforced on categories and on `vehicles.seating_capacity`). Bike and Scooty are exactly one passenger (min 1, max 1) under the chauffeur-driven model.
- `min <= max`; `min` may be omitted (no lower bound). Categories may overlap (Sedan 4 and Compact SUV 4-5): nothing assumes disjoint ranges, and no category is hard-coded in the services.
- A capacity update is refused with `CATEGORY_CAPACITY_CONFLICT` if a live vehicle in the category would fall outside the new range, **under the category row lock**. Vehicles are never modified. Historical quotes and bookings are not re-validated (their capacity guard runs only on insert).
- Not invented: no per-model seating rules, no manufacturer data.

## 6. Lifecycle
```
draft ──activate──► active ──deactivate──► inactive ──activate──► active
  └──────────────deactivate───────────────► inactive
```
- No delete. `inactive` withholds the category from **new** vehicle registrations, searches and bookings; existing vehicles, bookings, tariffs and history stay intact and readable. Nothing is auto-deactivated or cancelled.
- **Completeness gate:** a specific vehicle class (not `other`) and a non-empty name. **Zero luggage and no air conditioning do not block activation** (two-wheelers; D-28 resolved). An active category cannot be edited back to incomplete (422).
- Reasons are mandatory to deactivate and stored in the audit row.
- The code is immutable (references from pricing, search and bookings).
- Concurrency: all writes lock the row `FOR UPDATE`; of N concurrent activations exactly one wins; concurrent edits serialise and none is lost.
- Consumers (search, catalogue, pricing, inventory): offer a category for new use only when `status = 'active'`; reading historical records must not filter on status.

## 7. Contract for vehicle registration (11.8)
Implemented as reusable code in `src/modules/fleet/categories/category-rules.ts`:
```ts
const cat = await lockCategoryForVehicle(m, categoryId);   // SELECT ... FOR SHARE inside the registration transaction
if (!cat) -> 422 category not found;  if (cat.status !== 'active') -> 422 category inactive (new registrations only);
if (!seatingFitsCategory(seating, { min: cat.min, max: cat.max })) -> 422 seating outside category range;
```
Semantics (D-26, approved): `vehicles.seating_capacity` is **bookable passenger seats excluding the driver or rider** (a bike or scooter registers with 1), the same unit as the category. The shared `FOR SHARE` / `FOR UPDATE` row lock means a capacity change and a vehicle registration cannot interleave. Updating an existing vehicle's category or seating must repeat the check. Re-activating an inactive category does not touch vehicles.

## 8. Audit and events
Audit (`audit_logs`, same transaction): `fleet.category.created`, `updated` (field names only), `capacity_changed` (before/after minimum and maximum numbers), `activated`, `deactivated` (reason). Outbox, versioned, ids/codes/numbers only: `fleet.category.created`, `fleet.category.updated` (fields, capacity flag), `fleet.category.status_changed` (from/to). No names, descriptions or labels, no personal data. No consumers exist yet, so the events stay `pending` (Phase 10 outbox rules); the intended consumers are the Phase 12 catalogue/search cache and pricing. Audit keys avoid the words the audit sanitiser treats as secrets (`seatsMin`/`seatsMax`).

## 9. Database change and deployment
- Forward migration `VehicleCategoryCapacityRange1796002500000`: nullable `min_passenger_capacity` + `ck_vehicle_categories_min_capacity_range`. No trigger, no table.
- Forward migration `TwoWheelerCatalogue1796002600000`: capacity range 4-16 becomes 1-16 on `vehicle_categories` (max and min) and `vehicles.seating_capacity`; `vehicle_class` gains `motorcycle` and `scooter`. No data change (all existing rows satisfy the wider rules). `down` restores 4-16 and fails loudly, rewriting nothing, if rows that use the new range or classes exist.
- Seed change (idempotent): nine launch categories as `draft` (`reference.data.ts`, `reference.seed.ts`). NULL for all existing rows, so nothing becomes invalid. Spec (`m02-m04.ts`), entity, `docs/database/*` and the migration lock updated; generator check passes. Fresh initialisation (27 migrations), revert (all three Phase 11 migrations) and re-apply verified on scratch databases (dropped afterwards). The 24 earlier lock hashes are unchanged.
- To deploy: `npm run migration:run` (both migrations), then **`npm run seed`** once to insert the nine launch categories as drafts (idempotent; also applies the `fleet:approve` mapping from 11.1 if not yet applied). No environment variable. Staff then review luggage/amenities and activate each category.

## 10. Not in 11.3 / deferred
Public read-only catalogue (Phase 12), category image upload, per-category pricing (tariffs), partner-facing category routes, bulk import, rename of codes, bookings re-validation on capacity change.

## 11. Impact assessment of the 1-16 range and two-wheelers
| Area | Finding | Action |
|---|---|---|
| Vehicle categories | CHECKs and class enum were 4-16 / car classes | migrated (1-16, `motorcycle`, `scooter`) |
| Vehicle registration | `vehicles.seating_capacity` CHECK was 4-16; registration number format `^[A-Z0-9]{6,20}$` already fits two-wheelers; no DB link between a vehicle's seating and its category | CHECK migrated; seating-vs-category validation is the 11.8 contract (`category-rules.ts`) |
| Vehicle specifications | manufacturer/model/year/colour are free text; luggage defaults to 0; `ac_available` is an optional boolean | none needed |
| Driver licence classification | `driver_profiles.licence_class` is free `varchar(30)`; **nothing maps licence class to vehicle class** | none; which licence class a two-wheeler passenger service requires is **regulatory (D-30)** and is not invented |
| Vehicle/driver documents | the required vehicle documents (registration, insurance, fitness) and the assignment guard apply to every vehicle regardless of category; permit and PUC are optional types | unchanged; whether two-wheelers need the same set, a different set or additional documents is **regulatory (D-31)** |
| Search / passenger count | quotes and bookings already allow `passenger_count` 1-16 (`pos`, `<= 16`) and are guarded by `fn_check_category_capacity`; verified for a one-passenger category (accepts 1, rejects 2) | none |
| Pricing and tariffs | tariff plans are keyed by category and service type; no capacity or class assumption; bike/scooty pricing is business configuration | none (no pricing in this batch) |
| Booking and inventory | inventory pools are per category and area; no capacity-derived constraint | none |
| Vehicle and driver eligibility | `fn_check_assignment_eligibility` checks driver eligibility, vehicle status and required documents, not category or class | none; **D-19 follow-up (partner status) still open** |
| Dispatch | only manual association exists; no automatic dispatch, no self-drive rental, no on-demand bike-taxi flow was introduced | none; each needs explicit approval |

**Regulatory position:** whether and how commercial two-wheeler passenger carriage is permitted, the permit/licence/insurance/helmet/age rules, and the geographic scope are **not assumed**. They are recorded as business and compliance decisions (D-29 to D-31) and must be answered before Bike and Scooty are activated for customers. The platform capability (a category with one passenger) is not a statement that the service is lawful.

## 12. Commercial operating eligibility (D-29, added at checkpoint 11.8)
`status` (draft/active/inactive) answers "may staff register vehicles in this category". `operating_eligibility` (`eligible` | `compliance_pending`) answers "may it be offered to customers and used for new assignments". Motorcycle and scooter classes start `compliance_pending`; a category edited into those classes is forced back to it; others start `eligible`. `POST /admin/vehicle-categories/{id}/operating-eligibility` (`vehicle_categories:manage`, step-up, reason) records the verification outcome; it never changes `status`, vehicles or bookings. Consumers must use `categoryOfferable()` (`status = active AND operating_eligibility = eligible`). Filter: `?operatingEligibility=`. The platform asserts no statute; recording that compliance was verified is a human decision with a reason in the audit trail.

