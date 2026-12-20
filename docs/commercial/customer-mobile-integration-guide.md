# Customer mobile app — Phase 12 integration guide

> **Superseded for integration work:** the complete, tested customer API contract (envelopes, service areas, places filter, search, quotation, booking, errors) is `docs/integration/customer-app-api-contract.md`. Where the two differ, that document is correct.


Covers **only endpoints that exist today** (Phase 12). Ids, amounts and tokens below are synthetic placeholders — never real credentials.
**The flow stops at "quotation created". Booking, payment and vehicle allocation arrive in Phases 13–14; do not present a quotation as a confirmed booking.**

## Conventions

| Topic | Rule |
|---|---|
| Base | `https://<host>/v1` |
| Auth | `Authorization: Bearer <access token>` (customer account, `quotes:create`). Every route below needs it; there is no anonymous catalogue. |
| Headers | `Content-Type: application/json`. Every response carries `meta.requestId`; show it on error screens so support can find the request. |
| Money | **Integer paise** (INR minor units). `160000` = ₹1,600.00. Never a decimal. Format on the device only. |
| Time | Send an ISO-8601 instant **with an explicit offset**, e.g. `2030-01-10T10:00:00+05:30`. A value without an offset is rejected (400). Business timezone is Asia/Kolkata. |
| Distance | Read-only. The server uses the configured route distance; the app cannot send one. |
| Success | `{ "success": true, "data": …, "meta": { "requestId", "timestamp" } }` |
| Error | `{ "success": false, "error": { "code", "message", "details?" }, "meta": … }`. The stable domain code is the **start of `message`** (`CATEGORY_NOT_OFFERABLE: …`) — match on the prefix. |
| Lists | `GET /quotes` → `data: { items: […], pagination: { page, limit, total, totalPages, hasNextPage, hasPreviousPage } }`; query `page`, `limit` (≤ 100). Discovery routes return a plain array. |

## Screen flow

1. **Service type** → `GET /catalogue/service-types`
2. **Pickup / destination** → `GET /catalogue/places?q=<text>&placeType=&cityId=&limit=`
3. (Hourly services) **Package** → `GET /catalogue/packages?serviceTypeId=…&serviceAreaId=…`
4. **Date/time, passengers, luggage** → local inputs
5. **Vehicle list with prices** → `POST /search`
6. **Fare breakdown for the chosen vehicle (+ optional promo code)** → `POST /quotes/estimate`
7. **Confirm price** → `POST /quotes` (creates the quotation) → show countdown to `expiresAt`
8. *(Stop.)* Phase 13 will add "book this quotation".

Also available: `GET /catalogue/vehicle-categories` (browse without a journey), `GET /quotes` and `GET /quotes/{id}` (my quotations).

## 1. Discovery

### `GET /catalogue/service-types`
```json
{ "success": true, "data": [
  { "id": "<uuid>", "code": "OUTSTATION_ONE_WAY", "name": "Outstation one way", "tripType": "one_way", "requiresReturn": false, "description": null }
] }
```
Only **active** service types appear. If a type disappears, refresh the list; do not cache it indefinitely.

### `GET /catalogue/places`
Query: `q` (text, case-insensitive), `placeType` (`airport`, `railway_station`, `bus_station`, `hotel`, `landmark`, `address`, `other`), `cityId`, `limit` (≤ server maximum, default 25). Deterministic order.
```json
{ "success": true, "data": [
  { "id": "<uuid>", "placeType": "airport", "name": "Example Airport", "address": null, "latitude": 12.95, "longitude": 77.67 }
] }
```
Places are public points of interest; saved addresses are never returned here. `latitude`/`longitude` are plain degrees (the server stores longitude first internally — you do not need to care).

### `GET /catalogue/packages` — query `serviceTypeId`, `serviceAreaId`
```json
{ "success": true, "data": [
  { "id": "<uuid>", "code": "HOURLY_3H", "name": "3 hours", "serviceTypeId": "<uuid>", "vehicleCategoryId": null, "includedHours": 3, "includedKm": 30, "includedDays": null, "description": null }
] }
```

### `GET /catalogue/vehicle-categories`
Category cards **only** (no vehicle, registration, driver or partner information). Returned only for categories that are active **and** commercially eligible.
```json
{ "success": true, "data": [
  { "id": "<uuid>", "code": "SEDAN", "name": "Sedan", "vehicleClass": "sedan", "minPassengerCapacity": 4, "passengerCapacity": 4,
    "largeLuggageCapacity": 2, "smallLuggageCapacity": 2, "acAvailable": true, "description": null }
] }
```
Passenger capacity **excludes the driver/rider**. Selecting a category reserves nothing.

## 2. Search — `POST /search`

Request (all fields below are the entire contract; **any other property, such as `distanceKm` or `totalMinor`, is rejected with 400**):
```json
{ "serviceTypeId": "<uuid>", "pickupPlaceId": "<uuid>", "dropPlaceId": "<uuid>",
  "pickupAt": "2030-01-10T10:00:00+05:30", "returnAt": null, "packageId": null,
  "passengerCount": 3, "largeLuggageCount": 1, "smallLuggageCount": 0 }
```
* `dropPlaceId` — required for distance services, not accepted for hourly/package services. `returnAt` — only for return/multi-day services. `packageId` — only for hourly/package services.
* `passengerCount` 1–16 (excluding the driver).

Response:
```json
{ "success": true, "data": {
  "serviceTypeId": "<uuid>", "serviceAreaId": "<uuid>", "pickupAt": "2030-01-10T04:30:00.000Z", "estimatedEndAt": "2030-01-10T12:30:00.000Z",
  "distanceKm": 100, "durationMinutes": 120,
  "items": [ { "category": { "id": "<uuid>", "code": "SEDAN", "name": "Sedan", "...": "..." },
               "fare": { "currency": "INR", "subtotalMinor": 160000, "discountMinor": 0, "taxMinor": 0, "totalMinor": 160000, "lines": [ "…see below…" ] } } ],
  "availabilityGuaranteed": false, "reason": null } }
```
* **`availabilityGuaranteed` is always `false`.** A search price is an estimate of what a quotation would be; it does not reserve a vehicle.
* Empty `items` is a normal answer; `reason` explains it (e.g. no tariff configured). Show it; do not retry in a loop.
* The set of vehicles can differ between two searches (a category or tariff can be switched off by the business at any time).

### Fare lines (`fare.lines[]`)
```json
{ "componentCode": "distance_charge", "lineKind": "charge", "chargeStatus": "included", "countsTowardTotal": true,
  "description": "Distance", "quantity": "100.00", "unitAmountMinor": 1500, "amountMinor": 150000 }
```
* `countsTowardTotal: true` lines sum to the subtotal. `chargeStatus: "payable_at_actual"` lines (tolls, parking, extra km/hour, waiting) are **informational and not in the total** — show them as "charged at actual after the trip".
* `lineKind`: `charge`, `discount` (negative amount), `tax`. `quantity` is a decimal **string**.

## 3. Estimate — `POST /quotes/estimate`

Same body as search plus `vehicleCategoryId` (required) and optional `promotionCode`. Returns one `{ category, fare, … }`. Stateless: nothing is saved.

## 4. Create quotation — `POST /quotes` → `201`

Body: the search journey + `vehicleCategoryId` + optional `promotionCode`. Response (`data`):
```json
{ "id": "<uuid>", "status": "active", "createdAt": "…", "expiresAt": "…", "pickupAt": "…", "estimatedEndAt": "…",
  "passengerCount": 3, "largeLuggageCount": 1, "smallLuggageCount": 0, "estimatedDistanceKm": 100, "estimatedDurationMinutes": 120,
  "serviceType": { "id": "<uuid>", "code": "OUTSTATION_ONE_WAY", "name": "Outstation one way" },
  "serviceArea": { "id": "<uuid>", "code": "…", "name": "…" },
  "category": { "id": "<uuid>", "code": "SEDAN", "name": "Sedan", "...": "..." }, "packageId": null,
  "stops": [ { "sequence": 1, "type": "pickup", "placeId": "<uuid>", "address": "…", "plannedAt": "…" }, { "sequence": 2, "type": "drop", "placeId": "<uuid>", "address": "…", "plannedAt": "…" } ],
  "promotionCode": null, "currency": "INR", "subtotalMinor": 160000, "discountMinor": 0, "taxMinor": 0, "totalMinor": 160000, "amountDueNowMinor": 160000,
  "lines": [ "…" ], "priceHash": "<64 hex chars>", "availabilityGuaranteed": false }
```
* The quotation is an **immutable price snapshot**. If the business changes tariffs afterwards, this quotation does not change.
* `expiresAt` = the earlier of "now + the configured validity" and the pickup time. Show a countdown; after expiry `status` reads `expired` and you must create a new quotation (price may differ).
* `amountDueNowMinor` equals the total for now; the payment schedule is defined in Phase 14.
* `GET /quotes/{id}` returns the same shape (only your own; **another customer's id returns 404**). `GET /quotes?status=active|expired&page=&limit=` lists yours, newest first.

## 5. Errors the app must handle

| `error.code` prefix | HTTP | What to show / do |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Field-level `details`; also unknown/forbidden fields and a `pickupAt` with no offset |
| `LEAD_TIME_NOT_MET` | 422 | "Pickup is too soon for this area" — choose a later time |
| `SERVICE_AREA_NOT_COVERED` / `SERVICE_AREA_AMBIGUOUS` | 422 | "We don't serve this pickup yet" (do not retry) |
| `ROUTE_NOT_AVAILABLE` / `REVERSE_ROUTE_NOT_CONFIGURED` | 422 | "This trip isn't available" — there is no automatic reverse route |
| `CATEGORY_NOT_OFFERABLE` | 422 | The vehicle type is not offered right now; refresh the list |
| `CAPACITY_EXCEEDED` / `LUGGAGE_EXCEEDED` / `NO_CATEGORY_FOR_LOAD` | 422 | Pick a larger vehicle or reduce the party |
| `TARIFF_NOT_CONFIGURED` / `TARIFF_AMBIGUOUS` / `TARIFF_INCOMPLETE` / `TAX_NOT_CONFIGURED` | 422 | "Pricing unavailable for this trip" — never display ₹0 |
| `QUOTE_VALIDITY_NOT_CONFIGURED` / `CANCELLATION_POLICY_NOT_CONFIGURED` | 422 | Quotations are not enabled yet — show the estimate only |
| `PROMOTION_NOT_APPLICABLE` | 422 | One generic message for every promo failure |
| `QUOTE_NOT_OFFERABLE` / `CONFIGURATION_CHANGED` | 409 | The configuration changed during the request — search again |
| `QUOTE_NOT_FOUND` | 404 | Unknown id or not yours |
| `STEP_UP_REQUIRED`, `401`, `403`, `429` | — | Standard auth/rate-limit handling |

## 6. What the app must not do

* Do not compute, edit or round prices on the device; render the server's integers.
* Do not offer Bike/Scooty or any category the server did not return (they are commercially blocked until compliance is approved).
* Do not store or send a distance, price, tax or total.
* Do not treat `availabilityGuaranteed: false` as "available".

## 7. Where this flow stops

After `POST /quotes` succeeds the app holds a priced, expiring quotation. **Phase 13** will accept a quotation id to create a booking (revalidating the quotation, the category's offerability and vehicle
inventory); **Phase 14** collects payment. Until then there is no hold, no allocation, no driver and no payment, and the UI should say so ("price quote", not "booking").
