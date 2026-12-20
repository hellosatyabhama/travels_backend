# Customer app API contract (Flutter handover)

Scope: catalogue, journey search, quotation and booking creation for the **customer** app. Payment and payout contracts are in `docs/payments/customer-mobile-payment-guide.md` and are out of scope here.
Source of truth: the generated OpenAPI document (served at `/docs-json` where Swagger is enabled; it is disabled in some environments) and the tests `test/commercial/customer-contract.e2e-spec.ts` and `customer-catalogue.e2e-spec.ts`, which validate **every real response** below against it, field by field.
All example bodies were captured from the real application on an isolated test database with synthetic data; identifiers are shortened to `<…>` placeholders. Nothing in this document is a real tariff, place or customer.

## 0. How far each example is verified

| Example | Status |
|---|---|
| Service types, service areas, places (with and without `serviceAreaId`), vehicle categories | **Tested**: real responses captured and validated against the OpenAPI schema |
| One-way distance search, empty search (`NO_CATEGORY_FOR_LOAD`), estimate, quotation create/get/list | **Tested** (same) |
| Booking create, idempotent replay (same key, same booking), `QUOTE_ALREADY_BOOKED`, cancellation preview, cancel | **Tested** (same) |
| Error bodies for 400, 401, 403, 404, 409 and 422 (`SERVICE_AREA_NOT_COVERED`, `INVALID_JOURNEY`, `LEAD_TIME_NOT_MET`, `IDEMPOTENCY_KEY_REQUIRED`, `SERVICE_AREA_NOT_FOUND`) | **Tested** |
| Hourly / package search request and a non-empty `/catalogue/packages` response | **Derived from the DTO rules only**: not run end to end |
| Return and multi-day search request | **Derived from the DTO rules only** (only the refusal of `returnAt` on a one-way service is tested) |
| Reschedule request and response | **Documented only**: not run (needs a confirmed booking) |
| `QUOTE_EXPIRED` handling, other business-configuration errors, `INVENTORY_UNAVAILABLE` | **Derived from the server source**: not triggered in a test |
| Payment steps after booking | Out of scope here; see `docs/payments/customer-mobile-payment-guide.md` |

Items marked derived or documented-only are listed in `docs/integration/customer-integration-deferred-register.md`.

## 1. Basics

| Topic | Contract |
|---|---|
| Base URL | `https://<host>/v1`. Every path in this document is relative to `/v1` (the OpenAPI document lists them with the `/v1` prefix included). Configure the host per environment; never hard-code it. |
| Authentication | `Authorization: Bearer <accessToken>` on **every** endpoint below. Obtain tokens with `POST /v1/auth/customer/register` and `POST /v1/auth/login` (`{identifier, password, device}`); renew with `POST /v1/auth/refresh`. A missing or expired token is `401`. **Guest browsing is not supported** (deferred). |
| Content type | JSON. Send `Content-Type: application/json` on POST. |
| Money | Always a JSON **integer in paise** (`160000` = ₹1,600.00). Property names end in `Minor`. Never a string, never a decimal. Currency is `INR`. |
| Instants | Requests: ISO-8601 **with an offset**, e.g. `2030-01-10T10:00:00+05:30` (a time without an offset is rejected). Responses: ISO-8601 UTC (`…Z`). The business time zone is `Asia/Kolkata`. |
| Identifiers | UUID strings. Treat them as opaque. |
| Unknown fields | A request with a field the endpoint does not define is rejected with `400` (the server whitelists). Never send a price, total, distance or service area to search, quote or book: the server computes them. |

### 1.1 Success envelope

Every success response is wrapped; unwrap `data`.

```json
{ "success": true, "data": <payload>, "meta": { "requestId": "<uuid>", "timestamp": "2026-12-20T09:39:27.082Z" } }
```

* A list endpoint returns `data` as an **array** (empty array when there is nothing, never `null`).
* A paged endpoint (`GET /quotes`, `GET /bookings`) returns `data = { "items": [...], "pagination": { "page", "limit", "total", "totalPages", "hasNextPage", "hasPreviousPage" } }` (query `page`, `limit`).
* Status codes: `200` for reads and for search / estimate / cancel; `201` for quotation creation, booking creation and reschedule.

### 1.2 Error envelope

```json
{ "success": false, "error": { "code": "SERVICE_AREA_NOT_COVERED", "message": "SERVICE_AREA_NOT_COVERED: the pickup place is outside the areas we serve" },
  "meta": { "requestId": "<uuid>", "timestamp": "…" } }
```

* Branch on `error.code` (stable, UPPER_SNAKE_CASE). `message` is for logs; it is not localised and may change.
* `400 VALIDATION_ERROR` also carries `error.details`: an array of field messages.
* Quote `requestId` when contacting support.
* Standard statuses: `400` validation, `401` no/expired token, `403` account lacks the permission, `404` not found **or belongs to someone else** (the two are not distinguished), `409` conflict with current state, `422` a business rule refused the request, `429` rate limit.

### 1.3 Rate limits (per caller)

`GET` catalogue and reads: 60 per 60 s. `POST /search`, `POST /quotes/estimate`: 30 per 60 s. `POST /quotes`: 20 per 60 s. `POST /bookings`, cancel, reschedule: 10 per 60 s. Exceeding a limit is `429 RATE_LIMIT_EXCEEDED`: back off, do not retry in a tight loop.

## 2. The supported flow

```
Catalogue  ->  Journey details  ->  Stateless search  ->  Category selection  ->  Quotation  ->  Checkout  ->  Booking
```

There is **no search identifier**. `POST /search` stores nothing, holds nothing and promises nothing; `POST /quotes` takes the same journey fields plus `vehicleCategoryId`; `POST /bookings` takes `quoteId`. Do not build a flow around a `searchId`, `/searches`, a guest session or Book Now: none exists.

## 3. Endpoint inventory

| Method | Path | Purpose | Success | Notes |
|---|---|---|---|---|
| GET | `/catalogue/service-types` | Trip types we sell | 200 array | |
| GET | `/catalogue/service-areas` | Where we operate now | 200 array | informational, see 4.1 |
| GET | `/catalogue/places` | Pickup / drop-off places | 200 array | `q`, `placeType`, `cityId`, `serviceAreaId`, `limit` |
| GET | `/catalogue/packages` | Hourly packages | 200 array | `serviceTypeId`, `serviceAreaId` |
| GET | `/catalogue/vehicle-categories` | Categories that can be offered | 200 array | |
| POST | `/search` | Eligible categories with a price indication | 200 | stateless |
| POST | `/quotes/estimate` | Fare of one category (not stored) | 200 | |
| POST | `/quotes` | Create a quotation (price is frozen) | 201 | expires |
| GET | `/quotes` | My quotations | 200 paged | `status`, `page`, `limit` |
| GET | `/quotes/{id}` | One of my quotations | 200 | other user's: 404 |
| POST | `/bookings` | Book from a quotation | 201 | `Idempotency-Key` required |
| GET | `/bookings` | My bookings | 200 paged | |
| GET | `/bookings/{id}` | One of my bookings | 200 | other user's: 404 |
| GET | `/bookings/{id}/cancellation-preview` | What cancelling now would cost | 200 | estimate only |
| POST | `/bookings/{id}/cancel` | Cancel | 200 | `Idempotency-Key` required |
| POST | `/bookings/{id}/reschedule` | Move a confirmed booking | 201 | `Idempotency-Key` required |

Permissions: a customer account holds `quotes:create`, `bookings:create`, `bookings:read_own` and `booking_changes:request`; nothing else is needed. A driver or fleet account receives `403` on these routes.

## 4. Catalogue

### 4.1 `GET /catalogue/service-areas`

Active service areas only (draft, inactive, deleted, not-yet-effective and expired areas never appear), ordered by name. **The list is bounded to 500 areas and has no pagination and no truncation indicator** (accepted for now; pagination and scalability validation are carried to Phase 20). Treat it as a short list and do not page it.

```json
{ "success": true, "data": [
  { "id": "<uuid>", "code": "BLR", "name": "Bengaluru", "city": { "id": "<uuid>", "name": "Bengaluru" }, "stateName": "Karnataka", "timezone": "Asia/Kolkata", "minLeadTimeMinutes": 60 }
], "meta": { "requestId": "<uuid>", "timestamp": "…" } }
```

Use it to show coverage and the minimum notice **before** the customer searches. **Do not send a service area to search, quote or book**: the server resolves the area from the pickup place. An empty `data` means no area is serving yet. (Illustrative values above; real areas are business configuration.) The boundary polygon, operational buffers and Book Now flag are deliberately not exposed.

### 4.2 `GET /catalogue/service-types`

```json
{ "id": "<uuid>", "code": "OUTSTATION_ONE_WAY", "name": "Outstation one-way", "tripType": "one_way", "requiresReturn": false, "description": null }
```

Codes in the system: `LOCAL_HOURLY` (`hourly_rental`), `AIRPORT_TRANSFER` (`airport_transfer`), `OUTSTATION_ONE_WAY` (`one_way`), `OUTSTATION_ROUND_TRIP` (`round_trip`, `requiresReturn: true`), `MULTI_DAY` (`multi_day`, `requiresReturn: true`). Drive the form from `tripType` and `requiresReturn`, not from hard-coded codes.

### 4.3 `GET /catalogue/places`

Query: `q` (2+ characters, name or code), `placeType`, `cityId`, `serviceAreaId`, `limit` (1–100, server maximum applies, default 25). Ordered by name. Only public places: a customer's saved addresses never appear.

```json
{ "id": "<uuid>", "placeType": "landmark", "name": "Pickup point", "address": null, "latitude": 10.5, "longitude": 128.5 }
```

`serviceAreaId` keeps the places that area covers (a place exactly on the boundary counts as covered), with the same geometry rule the server uses to resolve a journey. An unknown or inactive area answers `404 SERVICE_AREA_NOT_FOUND`; a malformed id is `400`.

```
GET /v1/catalogue/places?serviceAreaId=<uuid>&placeType=railway_station&q=cen&limit=10
```

**Use it for pickup discovery only.** Do not apply it to a drop-off place of an outstation journey: a drop outside the area is valid. It is a convenience, not a rule: search and quotation always re-check coverage from the pickup place and are the authority.

### 4.4 `GET /catalogue/vehicle-categories` and `/packages`

Categories (`id, code, name, vehicleClass, minPassengerCapacity|null, passengerCapacity, largeLuggageCapacity, smallLuggageCapacity, acAvailable, description|null, features[{code,label}]`) are only those that can currently be offered. Capacity excludes the driver. Choosing a category reserves nothing. Packages: `id, code, name, serviceTypeId, vehicleCategoryId|null, includedHours|null, includedKm|null, includedDays|null, description|null`.

## 5. Search (stateless)

`POST /search`. Fields: `serviceTypeId`, `pickupPlaceId`, `dropPlaceId` (distance-billed services only), `pickupAt`, `returnAt` (return / multi-day only), `packageId` (hourly / package services only), `passengerCount` (1–16, excluding the driver), `largeLuggageCount`, `smallLuggageCount` (0–50, default 0).

**Distance-based (one way)**
```json
{ "serviceTypeId": "<one_way type>", "pickupPlaceId": "<uuid>", "dropPlaceId": "<uuid>", "pickupAt": "2030-01-10T10:00:00+05:30", "passengerCount": 3 }
```

**Hourly / package** (no `dropPlaceId`; `packageId` from `/catalogue/packages`)
```json
{ "serviceTypeId": "<hourly type>", "pickupPlaceId": "<uuid>", "packageId": "<uuid>", "pickupAt": "2030-01-10T10:00:00+05:30", "passengerCount": 2, "smallLuggageCount": 1 }
```

**Return journey** (`returnAt` required; the services that require it have `requiresReturn: true`)
```json
{ "serviceTypeId": "<round_trip type>", "pickupPlaceId": "<uuid>", "dropPlaceId": "<uuid>", "pickupAt": "2030-01-10T10:00:00+05:30", "returnAt": "2030-01-12T08:00:00+05:30", "passengerCount": 4, "largeLuggageCount": 2 }
```
The hourly and return shapes follow the DTO rules and the server validation (a `returnAt` on a one-way journey is refused as `INVALID_JOURNEY`, verified below); the one-way request and response were captured end to end.

**Response (captured; no search identifier exists)**
```json
{ "success": true, "data": {
  "serviceTypeId": "<uuid>", "serviceAreaId": "<uuid>", "pickupAt": "2026-12-24T09:39:27.000Z", "estimatedEndAt": "2026-12-24T11:39:27.000Z",
  "distanceKm": 100, "durationMinutes": 120,
  "items": [ { "category": { "id": "<uuid>", "code": "…", "name": "…", "vehicleClass": "sedan", "minPassengerCapacity": null, "passengerCapacity": 4,
                            "largeLuggageCapacity": 0, "smallLuggageCapacity": 0, "acAvailable": true, "description": null },
               "fare": { "currency": "INR", "subtotalMinor": 160000, "discountMinor": 0, "taxMinor": 0, "totalMinor": 160000,
                         "lines": [ { "componentCode": "base_fare", "lineKind": "charge", "chargeStatus": "included", "countsTowardTotal": true, "description": "Base fare", "quantity": "1", "unitAmountMinor": 10000, "amountMinor": 10000 },
                                    { "componentCode": "toll", "lineKind": "charge", "chargeStatus": "payable_at_actual", "countsTowardTotal": false, "description": "Tolls not included: payable at actual", "quantity": "1", "unitAmountMinor": 0, "amountMinor": 0 } ] } } ],
  "availabilityGuaranteed": false, "reason": null }, "meta": { … } }
```
* `serviceAreaId` is the area the server resolved; it is informative only.
* `distanceKm` / `durationMinutes` are `null` for hourly services.
* Fare lines with `countsTowardTotal: false` (`payable_at_actual`: tolls, parking) are shown for transparency and are **not** in `totalMinor`; they are charged after the trip. `quantity` is a decimal **string** (a quantity, not money); every `…Minor` is an integer.
* `availabilityGuaranteed` is always `false`: search checks no inventory. Availability is decided when the booking is created.

### 5.1 Empty result
A successful search can return `items: []` with a `reason` (for example `NO_CATEGORY_FOR_LOAD` when the party is larger than any category, or `TARIFF_NOT_CONFIGURED`). It is **not** an error: show "no vehicle for this group", offer fewer passengers or luggage. Captured: `passengerCount: 16` → `items: []`, `reason: "NO_CATEGORY_FOR_LOAD"`.

### 5.2 Search errors (all `422` unless stated)
| `error.code` | Meaning for the customer |
|---|---|
| `SERVICE_AREA_NOT_COVERED` | "We don't serve this pickup yet." Do not retry. |
| `SERVICE_AREA_AMBIGUOUS` | Contact support; do not retry. |
| `LEAD_TIME_NOT_MET` | Pick a later time (the area's `minLeadTimeMinutes`). |
| `INVALID_JOURNEY` | A field combination is wrong (e.g. `returnAt` on a one-way service, a missing drop, identical pickup and drop). |
| `PLACE_UNAVAILABLE`, `SERVICE_TYPE_UNAVAILABLE`, `PACKAGE_NOT_AVAILABLE` | A chosen item is no longer offered: reload the catalogue. |
| `ROUTE_NOT_AVAILABLE`, `REVERSE_ROUTE_NOT_CONFIGURED`, `JOURNEY_TOO_LONG` | This journey cannot be priced. |
| `CAPACITY_EXCEEDED`, `LUGGAGE_EXCEEDED` | Choose a larger vehicle or reduce the group. |
| `400 VALIDATION_ERROR` | Malformed request; `error.details` lists the fields. |

## 6. Quotation

`POST /quotes/estimate` and `POST /quotes` take the search fields **plus** `vehicleCategoryId` (from a search result) and an optional `promotionCode` (validated, never redeemed by a quotation). **No `searchId`.** An estimate stores nothing. A quotation freezes the price.

```json
POST /v1/quotes   { "serviceTypeId": "<uuid>", "pickupPlaceId": "<uuid>", "dropPlaceId": "<uuid>", "pickupAt": "2030-01-10T10:00:00+05:30", "passengerCount": 3, "vehicleCategoryId": "<uuid>" }
```
Response `201` (captured, `lines` shortened):
```json
{ "id": "<quoteId>", "status": "active", "createdAt": "…Z", "expiresAt": "2026-12-20T10:09:27.316Z",
  "pickupAt": "…Z", "estimatedEndAt": "…Z", "passengerCount": 3, "largeLuggageCount": 0, "smallLuggageCount": 0,
  "estimatedDistanceKm": 100, "estimatedDurationMinutes": 120,
  "serviceType": { "id": "<uuid>", "code": "OUTSTATION_ONE_WAY", "name": "Outstation one-way" },
  "serviceArea": { "id": "<uuid>", "code": "…", "name": "…" },
  "category": { … }, "packageId": null,
  "stops": [ { "sequence": 1, "type": "pickup", "placeId": "<uuid>", "address": "…", "plannedAt": "…Z" }, { "sequence": 2, "type": "drop", "placeId": "<uuid>", "address": "…", "plannedAt": "…Z" } ],
  "promotionCode": null, "currency": "INR", "subtotalMinor": 160000, "discountMinor": 0, "taxMinor": 0, "totalMinor": 160000, "amountDueNowMinor": 40000,
  "lines": [ … ], "priceHash": "<sha256>", "availabilityGuaranteed": false }
```
* `amountDueNowMinor` is the **advance** the customer pays now (server configuration); `totalMinor` is the trip price.
* **Expiry:** a quotation is honoured at the price it was issued until `expiresAt`; it never reprices. `status` becomes `expired` after that. Booking an expired quotation is `422 QUOTE_EXPIRED`: create a new quotation (and show the possibly new price). Do not cache a quotation beyond `expiresAt`; show a countdown, and refresh before the checkout screen if the user dawdles.
* Other quotation errors: `TARIFF_NOT_CONFIGURED`, `TARIFF_AMBIGUOUS`, `TAX_NOT_CONFIGURED`, `PAYMENT_ADVANCE_NOT_CONFIGURED`, `QUOTE_VALIDITY_NOT_CONFIGURED`, `CATEGORY_NOT_OFFERABLE`, `PROMOTION_NOT_VALID`, `PRICING_COMPONENT_MISSING` (the business has not finished configuring: show "this trip cannot be booked right now", do not retry), plus the search errors above.
* `GET /quotes/{id}` and `GET /quotes` return the same object; another customer's quotation is `404`.

## 7. Checkout and booking

1. Show the quotation: trip details, `totalMinor`, the advance `amountDueNowMinor`, the fare lines (and which are payable at actual), the cancellation terms (from the booking response) and the expiry.
2. `POST /bookings` with a fresh `Idempotency-Key` header and body `{ "quoteId": "<uuid>" }`. Only `quoteId` (and optional `specialInstructions`) is accepted; a price in the body is rejected with `400`.

```
POST /v1/bookings
Idempotency-Key: 6f1c0d9e-3b6a-4c1e-9a2d-1f0e5b7c8a90
{ "quoteId": "<uuid>" }
```
Response `201` (captured, shortened):
```json
{ "id": "<bookingId>", "bookingNumber": "SB…", "status": "pending_payment", "paymentStatus": "unpaid", "quoteId": "<uuid>",
  "serviceTypeId": "<uuid>", "serviceAreaId": "<uuid>", "vehicleCategoryId": "<uuid>", "passengerCount": 3,
  "pickupAt": "…Z", "endAt": "…Z", "businessTimezone": "Asia/Kolkata", "currency": "INR",
  "subtotalMinor": 160000, "discountMinor": 0, "taxMinor": 0, "totalMinor": 160000, "amountDueNowMinor": 40000, "paidMinor": 0, "outstandingMinor": 160000,
  "paymentDeadline": "2026-12-20T10:09:27.692Z", "hold": { "status": "active", "expiresAt": "…Z", "lapsed": false },
  "specialInstructions": null, "stops": [ … ], "fareLines": [ { "description": "Base fare", "kind": "charge", "amountMinor": 10000, "countsTowardTotal": true } ],
  "cancellationConditions": [ { "fromHoursBeforePickup": 0, "untilHoursBeforePickup": null, "chargeType": "none", "chargeAmountMinor": null, "chargeBps": null, "refundableBps": 10000 } ],
  "cancellationAcknowledgement": null, "cancellation": null, "changes": [], "createdAt": "…Z", "confirmedAt": null, "cancelledAt": null }
```
3. A booking starts as `pending_payment`. A vehicle is **held** until `paymentDeadline`; if the advance is not paid by then the booking lapses and the hold is released. The booking is **not** confirmed by the client: it is confirmed by the server after the payment is verified. Payment: follow `docs/payments/customer-mobile-payment-guide.md` (`GET /payments/summary`, `POST /payments/orders`, `POST /payments/verify`). If online payment is not enabled in the environment the summary says so; show it, do not simulate a payment.
4. Poll or re-read `GET /bookings/{id}` for `status` / `paymentStatus`; never treat a payment SDK callback as proof of payment.

### 7.1 Idempotency-Key
* **Required** on `POST /bookings`, `/bookings/{id}/cancel` and `/bookings/{id}/reschedule`. Missing → `400 IDEMPOTENCY_KEY_REQUIRED`.
* 8–128 characters, letters, digits and `. _ : -`. Generate **one per user action** (one tap = one key) and **reuse the same key and body when retrying** after a timeout, a dropped connection or an app restart.
* The same key with the same request returns the **first result again** (captured: the second call returned `201` with the same booking id; no second booking). The same key with a different request is refused.
* A **new** key for a quotation that already has a booking is `409 QUOTE_ALREADY_BOOKED`: fetch the booking instead.
* Do not generate a new key inside an automatic retry loop.

### 7.2 Booking errors
| Status / `error.code` | Meaning |
|---|---|
| `400 IDEMPOTENCY_KEY_REQUIRED` | Send the header. |
| `404` | Unknown quotation, or one that is not yours. |
| `409 QUOTE_ALREADY_BOOKED` | This quotation already produced a booking. |
| `409 INVENTORY_UNAVAILABLE` | No vehicle of this category can be promised for those dates: offer another category or time. |
| `422 QUOTE_EXPIRED` / `QUOTE_NOT_ACTIVE` | Create a new quotation. |
| `422 CUSTOMER_NOT_ACTIVE` | The account cannot book (suspended or not verified). |
| `422 PICKUP_PASSED` | The pickup time is in the past. |
| `422 BOOKING_HOLD_NOT_CONFIGURED`, `CANCELLATION_POLICY_NOT_CONFIGURED`, `INVENTORY_NOT_CONFIGURED` | The business has not finished configuring this service: do not retry; show "cannot be booked right now". |

### 7.3 Cancel
`GET /bookings/{id}/cancellation-preview` (captured):
```json
{ "bookingId": "<uuid>", "cancellable": true, "reason": null, "hoursBeforePickup": 96, "paidMinor": 0, "chargeMinor": 0, "refundableMinor": 0, "refundEligibility": "none", "estimate": true }
```
It is an estimate from the terms frozen on the booking; no refund is executed by cancelling. `POST /bookings/{id}/cancel` body `{ "reasonCode": "customer_request" | "other", "reasonDetail": "…" }` (both optional) with an `Idempotency-Key`.

## 8. Rules the app must follow

* **Money is integer paise**: parse as `int`/`BigInt`, display by dividing by 100 for presentation only. Never parse a money field as `double` for arithmetic, never sum lines yourself to produce a payable figure.
* **No local fare fallback.** The app must never compute, estimate or display a price of its own, and must never send one to the server. If the server cannot price a journey (an error in section 5.2 or 6, or `items: []`), show that outcome and let the customer change the journey; do not substitute a locally calculated or remembered figure. The only amounts a customer can be asked to pay are those in a server quotation or booking.
* Do not cache catalogue data past the session; do not cache a quotation past `expiresAt`.
* Treat `404` on a quotation or booking as "not available to you".
* Surface `meta.requestId` in "something went wrong" screens.

## 9. Not supported (do not build against these)
Guest (logged-out) browsing and guest sessions · stored searches, `searchId`, `/searches`, `GET /searches/{id}` · Book Now / instant booking · address autocomplete and reverse geocoding (places come only from `/catalogue/places`) · promotion apply/remove endpoints on a quotation (a code is validated at quotation time only) · invoice and earnings APIs for customers are separate (see the finance documents) and disabled in the deployed environment until the business enables them.

## 10. What the OpenAPI document now says (for generated clients)
Every `…Minor` amount is documented as an `integer` (`int64`) with no minimum or maximum, matching the runtime (a discount fare line is negative). Each customer operation documents the real envelope (`success`, `data`, `meta{requestId,timestamp}`) and its true status code, the standard errors it can return in the real `{success:false,error,meta}` shape, typed nested objects (`QuoteDto.serviceType` / `serviceArea` are `{id, code, name}`), and correct nullability (`distanceKm`, `durationMinutes`: number or null; `promotionCode`: string or null). Generate the client from `/docs-json` and unwrap `data`. Known remaining documentation gaps outside this contract are listed in the implementation report of the integration correction.
