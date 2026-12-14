# Business configuration workbook (specification)

Purpose: everything the business owner must decide so operations can be configured **through the admin API without further code changes**. Every value column is **intentionally blank** —
the platform ships no price, rate, route, city or policy, and a missing mandatory input makes the corresponding service *unavailable* (an explicit error), never free.

Legend — **Req**: mandatory for the service to be offered. **Approval**: all items are *pending business approval* unless stated. **Order** shows the dependency sequence (configure top to bottom).

| # | Input | Req | Type / unit | Validation | Scope | Configured through | Impact if not configured |
|---|---|---|---|---|---|---|---|
| 1 | Launch states and cities | Yes | text | unique per country; India only | Platform | `POST /admin/states`, `/admin/cities` | No service area can be created |
| 2 | Service areas (boundary per city) | Yes | GeoJSON polygon, lon/lat | valid, non-self-intersecting, area > 0, **no overlap with another active area** | Per area | `POST /admin/service-areas` then `…/activate` | `SERVICE_AREA_NOT_COVERED` for every pickup |
| 3 | Minimum lead time, pre/post buffers (per area) | Yes (default 0 min lead) | minutes | ≥ 0 | Per area | area create/update | Same-minute pickups accepted |
| 4 | Service types to launch | Yes | existing 5 codes (activate/deactivate) | code/trip type/billing immutable | Platform | `POST /admin/service-types/{id}/activate` | Type not discoverable or quotable |
| 5 | Places (airports, stations, landmarks) | Yes | name, type, latitude, longitude | lat ±90, lon ±180 | Platform | `POST /admin/places` | Nothing to pick |
| 6 | Supported routes, **each direction separately** | Yes (distance services) | origin, destination, service type, distance **km (2 dp)**, duration **min** | > 0; endpoints differ; one active per directed pair | Per route | `POST /admin/routes` then `…/activate` | `ROUTE_NOT_AVAILABLE`; no reverse is assumed |
| 7 | Vehicle categories to offer | Yes | activate launch categories (draft → active) + operating eligibility | D-29: Bike/Scooty stay `compliance_pending` until compliance approval | Per category | vehicle-category admin (Phase 11) | Category never offered |
| 8 | Travel packages (hours, km, days inclusions) | Hourly services only | hours, km, days | ≥ 1 inclusion to activate | Per package | `POST /admin/packages` then `…/activate` | Hourly services unavailable |
| 9 | Tariff plan envelope | Yes | service type + optional area/category/route/package; priority | one active plan per envelope | Per plan | `POST /admin/tariff-plans` | `TARIFF_NOT_CONFIGURED` |
| 10 | Base fare | Per plan | **paise** (integer) | 0 … 10¹² | Per version | `POST /admin/tariff-plans/{id}/versions` | Must set at least one price component |
| 11 | Per-km rate | Distance plans | paise/km | integer | Per version | version | no distance charge |
| 12 | Per-hour rate | Package plans | paise/h | integer | Per version | version | no hourly charge |
| 13 | Included km / hours | Optional | km, hours | integers | Per version | version | none included |
| 14 | Minimum billable km per day (round trip, multi-day) | Optional | km/day | integer | Per version | version | none |
| 15 | Minimum fare | Optional | paise | integer | Per version | version | no top-up |
| 16 | Driver allowance per day | Optional | paise/day | integer | Per version | version | none |
| 17 | Night window and night charge | Optional | HH:MM IST (start incl., end excl.) + paise | set both times or neither | Per version | version | none |
| 18 | Waiting: free minutes, per-minute rate | Optional | minutes, paise/min | integers | Per version | version | shown as payable at actual |
| 19 | Extra km / extra hour rates | Optional | paise | integers | Per version | version | shown as payable at actual |
| 20 | Toll and parking treatment | Yes | `included` or `payable_at_actual` | `estimated` refused (no estimate source) | Per version | version | default payable at actual |
| 21 | Platform fee | Optional | paise | integer | Per version | version | none |
| 22 | Effective dates of each tariff version | Yes | instant | no overlap of published versions in a plan | Per version | version → `publish` (step-up) | Not usable until published |
| 23 | **Tax treatment** | **Yes** | `PRICING_TAX_MODE` = `none` \| `exclusive` | **platform has no default**; GST applicability and rates need the business's tax adviser | Platform (env) | env + `POST /admin/tax-rates` (`rateBps`, HSN/SAC, dates) → activate | `TAX_NOT_CONFIGURED`: nothing is priced |
| 24 | **Quotation validity** | **Yes** | `QUOTE_VALIDITY_MINUTES` (5–10080) | no default | Platform (env) | environment | `QUOTE_VALIDITY_NOT_CONFIGURED` |
| 25 | **Cancellation policy** (published version) | **Yes** | policy content | exactly one published in force | Platform | *no admin API yet* (Phase 13 dependency) | `CANCELLATION_POLICY_NOT_CONFIGURED`: no quotation can be created |
| 26 | Rescheduling policy | Optional | policy content | at most one in force | Platform | *no admin API yet* | none |
| 27 | Promotions | Optional | code, % (bps) or flat paise, cap, minimum, window, scope, limits | % ≤ 100; window valid | Per promotion | `POST /admin/promotions` → activate | no discounts |
| 28 | Place search page size | Optional | `CATALOGUE_PLACE_SEARCH_MAX` | 5–100 (default 25) | Platform (env) | environment | default used |
| 29 | Two-wheeler commercial approval | Decision | yes/no per jurisdiction | D-29 | Per category | Phase 11 category eligibility | stays blocked |
| 30 | Advance-payment rule (`amount_due_now`) | Decision | rule | — | Platform | Phase 13/14 | quote shows the full total as due now |

Rules for the owner: money is entered as **integer paise** (₹1,600.00 = `160000`); distance as km with two decimals; the reverse of a route is a different row; publishing a tariff is irreversible
(retire it and publish a new version instead); one active plan per envelope; keep ranges unambiguous — overlapping or equal-rank plans make pricing fail closed rather than guess.

Suggested activation order: 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9–22 (draft, review, publish, activate plan) → 23–25 → 27. A service becomes available to customers only when **every** mandatory row for that journey is configured.

---

## Phase 13: booking, inventory and policy configuration

None of these has a default. Booking, cancellation and rescheduling fail closed until each mandatory row is supplied. Values below are for the business to decide; the platform ships none.

| # | Item | Where it is set | Mandatory for |
|---|---|---|---|
| 28 | Advance-payment mode (`full`, `percent` + basis points, or `fixed` + paise) | environment `PAYMENT_ADVANCE_MODE` / `_BPS` / `_FIXED_MINOR` | any quotation (and therefore any booking) |
| 29 | Inventory hold duration in minutes (also the payment deadline) | environment `BOOKING_HOLD_MINUTES` (5-1440) | any booking |
| 30 | Inventory pool per category and service area (number of vehicles that may be promised at once) | `PUT /admin/inventory/pools` | that category in that area |
| 31 | Cancellation policy: hour tiers from 0 to open-ended, charge type and amount/percent per tier, refundable percent | `/admin/policies` (publish with step-up) | any quotation |
| 32 | Rescheduling policy: tiers, whether a change is allowed, fee per tier, maximum number of changes | `/admin/policies` | rescheduling (without it a booking cannot be rescheduled) |
| 33 | Whether a rescheduled journey is re-priced for the new date | decision (not implemented) | optional |
| 34 | Whether a redeemed promotion is restored when a booking is cancelled | decision (not implemented) | promotions |
| 35 | Turnaround buffer between consecutive bookings of one vehicle | decision (not implemented) | optional |
| 36 | Minimum lead time (per service area, exists) and maximum advance booking period | area setting / decision (max period not implemented) | optional |
| 37 | Customer cancellation after the pickup time (currently support-only) | decision | optional |
| 38 | Wording the customer acknowledges when booking | `acknowledgementText` on the cancellation policy version | recommended |
| 39 | Hold-expiry job on or off (`BOOKING_HOLD_EXPIRY_ENABLED`) and interval | environment | recommended on in production |

Suggested order: 28, 29, 31, 32, 30, then activate categories only after commercial eligibility is confirmed. Test with the throw-away fixtures only; never publish test policies in a live database.

## Phase 14: payments, refunds and reconciliation (extension)

| # | Decision | Where it is configured | Blocks |
|---|---|---|---|
| 40 | Payment provider and merchant account | `PAYMENT_PROVIDER`, `RAZORPAY_*` (server environment only) | all online payments |
| 41 | Test-mode verification sign-off before live | `PAYMENT_PROVIDER_MODE`, `PAYMENT_LIVE_ENABLED` | live payments |
| 42 | Payment order lifetime | `PAYMENT_ORDER_TTL_MINUTES` (default 60; a booking's hold still caps what can be paid) | optional |
| 43 | Balance due date / whether balance blocks dispatch | decision (not implemented; balance can be paid any time while confirmed) | optional |
| 44 | Refund approvers and any amount threshold needing a second level | roles/permissions `refunds:approve`, `refunds:process` | recommended |
| 45 | Refund customer messaging and bank timelines | content | recommended |
| 46 | Recovery worker and daily reconciliation on | `PAYMENT_WORKER_ENABLED`, `PAYMENT_RECONCILIATION_ENABLED` | recommended in production |
| 47 | Who works payment exception cases (late/excess/mismatch) and their service levels | roles `payments:reconcile` | recommended |
| 48 | Whether gateway fees are absorbed or passed on | decision | Phase 18 |
