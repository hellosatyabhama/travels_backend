# Phase 12 — Commercial architecture

Scope: service types, geography (states, cities, service areas, places), routes, packages, the customer catalogue, tariffs, the pricing engine,
tax, promotions, search, fare estimation and quotations. Everything is **configuration-driven and fail-closed**: no tariff, route, service area,
package, tax rate, discount or policy is seeded, and a missing mandatory input yields an explicit error, never a zero price.

Source of truth: `src/modules/commercial/**`, migration `1796003800000-CommercialCatalogue`, specs in `scripts/db-gen/spec/m02-m04.ts` and `m06-m07.ts`.

## 1. Layering

| Layer | Responsibility | Files |
|---|---|---|
| Controllers | HTTP, validation (DTOs), RBAC, step-up, rate limits | `catalogue/admin-catalogue.controller.ts`, `pricing/admin-pricing.controller.ts`, `customer/customer.controller.ts` |
| Admin services | Configuration writes, locking, audit, outbox | `catalogue/catalogue-admin.service.ts`, `tariffs/tariff-admin.service.ts`, `promotions/promotion-admin.service.ts` |
| Pricing service | Journey resolution, tariff selection, tax, promotion, calling the engine | `pricing/pricing.service.ts` |
| Pricing engine | **Pure** integer arithmetic (`bigint` paise); no I/O | `pricing/pricing-engine.ts` (+ 13 unit tests) |
| Customer service | Discovery, search, estimate, quotation persistence | `customer/customer.service.ts` |
| Database | Final integrity backstops (triggers, exclusion/unique indexes) | migration #38 and earlier schema |

## 2. Service types

Five seeded, `active` types (`LOCAL_HOURLY`, `AIRPORT_TRANSFER`, `OUTSTATION_ONE_WAY`, `OUTSTATION_ROUND_TRIP`, `MULTI_DAY`) are existing seed data, not new commercial
content. New types are created `inactive`. `code`, `trip_type` and `billing_basis` are immutable (trigger `trg_service_types_code_immutable` for the code; the service refuses the others).
Only `active` types are discoverable (`GET /v1/catalogue/service-types`) and quotable. History stays readable.

## 3. Geography

* **States / cities** belong to the seeded India country row. No city is activated by the platform.
* **Service areas** are PostGIS `MULTIPOLYGON`, SRID 4326, **longitude first**. The API accepts GeoJSON `Polygon`/`MultiPolygon` (max 200 KB). Validation runs in PostGIS inside a
  savepoint: `ST_IsValid`, finite lon/lat within ±180/±90, area > 0. Self-intersecting, unclosed, zero-area and non-polygon inputs are rejected with 4xx and nothing is stored.
* **Overlap rule:** two ACTIVE areas may not share interior area (`ST_Relate(a,b,'T********')`); touching edges are allowed. Enforced twice: the service pre-checks on activation
  (`SERVICE_AREA_OVERLAP`, 409) and the trigger `trg_service_areas_no_overlap` re-checks under the advisory lock `hashtext('service_area_activation')`, so two concurrent
  activations cannot both succeed. Drafts may overlap; the check runs at activation.
* A boundary is editable only while the area is not active. An area needs an active city to activate.
* **Pickup coverage** is `ST_Covers(boundary, pickup point)` against active areas; zero matches → `SERVICE_AREA_NOT_COVERED`, more than one → `SERVICE_AREA_AMBIGUOUS` (fail closed).
  The drop point is *not* required to be inside the area.
* **Places** are public points of interest (`landmark`, `airport`, `bus_station`, …). A place belongs to nobody: no customer or saved-address data is reachable through
  the public place search, which returns only `id, placeType, name, address, latitude, longitude`, is bounded (`CATALOGUE_PLACE_SEARCH_MAX`) and deterministically ordered.
  No external geocoding or map provider is used.

## 4. Routes

A route is a **directed** pair (origin, destination, service type) with a configured distance (km, 2 decimals) and duration (minutes). Rules:

* distance and duration > 0; origin ≠ destination; both places active; at most one ACTIVE route per directed pair (`uq_routes_active_pair`, `ROUTE_EXISTS`);
* the reverse direction is **never assumed**: a return/round-trip needs its own configured reverse route (`REVERSE_ROUTE_NOT_CONFIGURED`), with its own distance and duration;
* distance/duration are editable only while not active; effective dates are validated;
* **the distance used for billing is always the configured route distance.** There is no client-supplied distance field anywhere (the DTOs reject unknown properties),
  and no routing provider is called. When no route exists the answer is `ROUTE_NOT_AVAILABLE`, not an estimate.

Distinguished quantities: *configured route distance* (used), *provider-calculated* (none exists), *customer-requested* (not accepted), *actual travelled* (post-trip, Phase 15).

## 5. Packages

Hourly/package services (`billing_basis` hourly/package) require an `ACTIVE` package carrying inclusions (hours, km, days). A package is created `draft`, needs at least one inclusion to activate,
and is immutable once active; its code is immutable. Distance-billed services reject a `packageId`.

## 6. Customer catalogue

`GET /v1/catalogue/vehicle-categories` lists categories that are **both** `status = 'active'` **and** `operating_eligibility = 'eligible'`, at *category* level only. It never
reveals a vehicle, registration number, partner, driver or document. Selecting a category reserves nothing.

### D-41 (Phase 12 part): visibility ≠ offerability

A category is offered in catalogue, search, estimate and quotation only when **all** hold: category `active`; `operating_eligibility = 'eligible'`; service type active; pickup covered by exactly
one active service area; route active (distance services); package active (package services); a published, in-validity, unambiguous tariff exists; tax and quote validity configured.
`draft`, `inactive` and `compliance_pending` categories — including Bike and Scooty (D-29) — are never offered. The same rule is enforced one last time by the database:
`trg_quotes_offerable` refuses to insert a quote for anything above that is no longer true (`… cannot be quoted`, mapped to 409 `QUOTE_NOT_OFFERABLE`).
An existing booking is never cancelled by a catalogue change (Phase 13 revalidates at booking; see `phase-13-integration-boundaries.md`).

## 7. Tariffs

```
tariff_plan (envelope: service type + optional area/category/route/package, priority, status draft→active→archived)
   └─ tariff_version (immutable once published; draft→published→retired; effective_from/until; content_sha256)
```

* Plan `code` immutable (trigger). One ACTIVE plan per envelope (`uq_tariff_plans_active_envelope`, NULL treated as the nil UUID so two "any area" plans conflict).
* A plan activates only if it has a published version. Hourly/package service types need a package-bound plan.
* A version is editable only as a draft. **Publish** validates (toll/parking `estimated` refused — there is no estimate source; `garage_to_garage` refused — unsupported; night window
  consistent; at least one price component set), freezes the row (`trg_tariff_versions_locked`; only `effective_until`, `validity`, `updated_at` and published→retired may change)
  and stores `content_sha256`.
* Published periods of one plan may not overlap (exclusion constraint `ex_tariff_versions_no_overlap_published`, `TARIFF_VERSION_OVERLAP`).
* Money fields are integer paise, `0 … 1 000 000 000 000`; negatives, fractions and out-of-range values are rejected (400). A numeric string such as `"100"` is coerced by the project-wide
  `@Type(() => Number)` convention.
* Publish, retire, activate and archive require step-up (`@RequireRecentAuth`) and `tariffs:publish`/`tariffs:manage`.

### Precedence (deterministic)

Among active plans whose envelope matches the journey and that have a published version covering the pickup instant: most specific dimension first —
**route > package > category > service area** — then higher `priority`. A remaining tie is **not** resolved: `TARIFF_AMBIGUOUS` (422). No match: `TARIFF_NOT_CONFIGURED`.
Archived/retired plans fall back to the next most specific one (verified in `pricing-quotes.e2e-spec.ts`).
`tariff_rules` and `surcharge_rules` tables exist but are **not evaluated** (deferred; see decision C-8).

## 8. Monetary rules

* Currency INR, `bigint` paise end-to-end in PostgreSQL (`int8`) and in the engine; JSON integers (`MAX_MINOR = 10^12` keeps every value inside `Number.MAX_SAFE_INTEGER`). No floating point.
* Each derived line is rounded **half-up** individually (`roundDiv`); totals are the sums of the rounded lines; `total = subtotal − discount + tax`. The database re-checks this at commit
  (trigger `trg_quotes_fare_totals`).
* Distance in hundredths of a km; billable km is raised to `minKmPerDay × days` for multi-day/round trips; included km are free; driver allowance is per calendar day (Asia/Kolkata);
  the night charge applies once if pickup or estimated end falls in the window (start inclusive, end exclusive, may cross midnight); a minimum-fare top-up appears as its own line.
* Items charged at actual (extra km/hour, waiting, toll, parking) appear as informational lines with `countsTowardTotal = false` and `chargeStatus = payable_at_actual`. Their quantity is `1`
  (the schema requires `quantity > 0`; a regression test pins this).
* **Tax** is *only* configurable: `PRICING_TAX_MODE` = `unconfigured` (default, refuses to price), `none`, or `exclusive` (active `tax_rates` applied to subtotal − discount, per rate, sorted by code).
  The platform ships **no rate**. Overflow → `PRICE_OVERFLOW`; invalid input → `PRICE_INVALID`.

## 9. Promotions

A promotion is validated, never redeemed, at quotation time. `percent` (basis points, optional cap) or `flat`; window; optional `minBookingAmountMinor`; scope rules (OR within a dimension —
area/category/service type/route — AND across dimensions); `totalRedemptionLimit` and `perUserLimit` are *read* (counts of `reserved`/`redeemed` redemptions) but **nothing is inserted**.
The discount never exceeds the cap or the subtotal. Every non-applicable case (unknown code, draft, expired, wrong scope, minimum not met, exhausted) returns the **same** generic
`PROMOTION_NOT_APPLICABLE`, so codes cannot be enumerated. Rules are replaceable only while draft. In a write transaction (quotation creation) the promotion row is read `FOR SHARE`;
in read-only search/estimate snapshots it is read without a lock.

## 10. Search and estimation

`POST /v1/search` and `POST /v1/quotes/estimate` are **stateless**, run in a `REPEATABLE READ` read-only snapshot and write nothing. Search returns every offerable category for the
journey with a fare, `distanceKm`, `durationMinutes`, `availabilityGuaranteed: false` and — when empty — a human `reason`. **No availability is claimed**: a vehicle is allocated only in Phase 13.

## 11. Quotations

`POST /v1/quotes` runs one transaction: validate config (`QUOTE_VALIDITY_MINUTES`, exactly one published cancellation policy) → resolve journey → take `FOR SHARE` locks in the fixed order
*category → service type → service area → route → package → plan → version → promotion → policy version* → price → insert `quotes`, `quote_fare_components`, `quote_stops`, `quote_items` →
audit `commercial.quote.created` + outbox event. Admin writes lock the same rows `FOR UPDATE`, so a quote either sees the configuration before a change or fails after it; the
`trg_quotes_offerable` trigger is the final backstop.

* `expires_at = LEAST(now() + QUOTE_VALIDITY_MINUTES, pickup_at)`; the stored row is never rewritten on expiry — `status` is **computed on read** (`active`/`expired`).
* **Snapshot integrity:** `price_hash` = SHA-256 of the stable-serialised snapshot; `quotes` and the tariff/policy versions it points to are immutable (`trg_quotes_immutable`). A later tariff change
  never alters an existing quotation (tested).
* **Ownership:** a customer reads only their own quotations; another customer's id is a `404` (no existence leak). Staff with `quotes:read` can read any.
* `amount_due_now_minor` = total (no payment-schedule policy exists yet; payments are Phase 14).
* The client supplies only the journey, the category and an optional promotion code; any price, distance, total or tax property is rejected.
