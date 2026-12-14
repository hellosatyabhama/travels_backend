# Inventory architecture (Phase 13)

## 1. Model (category level)

A customer buys a **vehicle category in a service area**, not a vehicle (`guarantee_type = category`). Vehicle and driver are assigned later by manual dispatch (Phase 15).

* `inventory_pools(service_area_id, vehicle_category_id, sellable_units, is_active)`: the **operator-set ceiling** of vehicles of that category that may be promised at the same time in that area. It is never derived or defaulted. **No pool is seeded**: until an administrator configures one, booking that category fails closed with `INVENTORY_NOT_CONFIGURED`.
* `inventory_holds`: a short promise made before payment (`active` → `converted` | `released` | `expired`), with `expires_at`.
* `inventory_reservations`: the confirmed promise (`confirmed` → `released` | `cancelled`).

## 2. Availability evaluator

`reservable = max(0, min(configured units, eligible vehicles) − peak overlapping holds and reservations)`.

* **Eligible vehicles** are active, non-deleted vehicles of the category in the area that pass the Phase 11 assignment eligibility functions (`fn_vehicle_assignment_blockers`: lifecycle, documents, partner status D-19, category D-41) and have no overlapping availability block (maintenance, operator block, leave, temporary unavailability).
* The **peak** is the maximum concurrent use inside the requested interval (back-to-back intervals do not overlap), counting only holds whose `expires_at > now()` and confirmed reservations.
* The result is a **promise based on current evidence, not a guarantee of a particular vehicle**. The evaluator is read-only; the **binding decision is the database function** below.

## 3. Hold allocation and double-booking prevention

`fn_allocate_inventory_hold(booking, area, category, units, starts, ends, expires, change_request_id)` **locks the pool row FOR UPDATE**, recounts the peak overlap and either inserts the hold or raises `SB001` (exhausted) / `SB003` (no pool). Because every allocation of one pool serialises on that row, the pool can never be oversold, whatever the number of connections or application instances. Verified with real parallel committed transactions (DB test: three connections, one unit, exactly one succeeds) and with parallel HTTP requests (E2E test: four simultaneous customers, one unit, exactly one `201` and three `409 INVENTORY_UNAVAILABLE`). A partial unique index allows one active hold per `(booking, change request)`.

## 4. Hold lifecycle and expiry

* Duration `BOOKING_HOLD_MINUTES` (5–1440, **no default**; unset = booking disabled, `BOOKING_HOLD_NOT_CONFIGURED`). The payment deadline shown to the customer equals the hold expiry.
* **Expiry is derived first and persisted second.** The allocation function and the evaluator ignore a hold the instant `expires_at` passes, and confirmation refuses a lapsed hold, so a stale hold can never block inventory or be paid into a confirmed booking, even if no job ever ran.
* `HoldExpiryService` persists the consequence: hold → `expired`; booking still `pending_payment` → `expired` (reserved promotion use released); pending reschedule → `expired`. Disabled by default (`BOOKING_HOLD_EXPIRY_ENABLED`), interval `BOOKING_HOLD_EXPIRY_INTERVAL_MINUTES`, bounded by `BOOKING_HOLD_EXPIRY_BATCH`, single run across instances through one advisory lock, safe to repeat. `POST /admin/inventory/expire-holds` (`inventory:manage` + recent authentication) runs the same sweep. A confirmed booking, a converted hold and another booking's inventory are never touched. Verified in E2E (late payment refused; sweep expires the booking, frees the unit; a second run does nothing).
* Cancellation releases the hold (`released`) and cancels the reservation immediately.

## 5. Lock order (global, must be kept by Phases 14 and 15)

`customer profile → quotation → booking → vehicle category → service type → service area → promotion → inventory pool (inside the function) → hold → reservation`

The expiry worker selects candidates **without locks** and then locks **booking first, hold second**. Cancellation and confirmation take booking → hold → reservation → promotion. Phase 14 payment confirmation must take the booking row first (`confirmAfterPayment` does) and never lock a pool or hold before the booking.

## 6. Administration

`GET/PUT /admin/inventory/pools` (`inventory:read` / `inventory:manage` + recent authentication), `GET /admin/inventory/availability`. Lowering a pool never cancels existing promises; it only limits new ones. Pool changes are audited (`commercial.inventory_pool.changed`, with before and after).
