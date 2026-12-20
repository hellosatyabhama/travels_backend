# Phase 12 — API inventory and permission matrix

All routes are under `/v1`, require a bearer token, and use the standard envelope `{ success, data, meta }` / `{ success:false, error:{ code, message, details? }, meta }`.
Stable domain error codes appear as the **prefix of `error.message`** (`CODE: explanation`), because the global filter surfaces only `message`.
This table is generated from the controller decorators (67 routes; 16 require step-up). Rate limits are per client address (Redis).

| Method | Path | Permission (AND) | Step-up | Summary |
|---|---|---|---|---|
| GET | `/v1/admin/service-types` | catalogue:read | no | List service types |
| GET | `/v1/admin/service-types/{id}` | catalogue:read | no | Get a service type |
| POST | `/v1/admin/service-types` | catalogue:manage | no | Create a service type (starts inactive) |
| PATCH | `/v1/admin/service-types/{id}` | catalogue:manage | no | Update a service type (name, description, display order) |
| POST | `/v1/admin/service-types/{id}/activate` | catalogue:manage | yes | Activate a service type |
| POST | `/v1/admin/service-types/{id}/deactivate` | catalogue:manage | yes | Deactivate a service type |
| GET | `/v1/admin/states` | catalogue:read | no | List states |
| POST | `/v1/admin/states` | service_areas:manage | no | Create a state (India) |
| GET | `/v1/admin/cities` | catalogue:read | no | List cities |
| POST | `/v1/admin/cities` | service_areas:manage | no | Create a city |
| PATCH | `/v1/admin/cities/{id}` | service_areas:manage | no | Activate or deactivate a city |
| GET | `/v1/admin/service-areas` | catalogue:read | no | List service areas |
| GET | `/v1/admin/service-areas/{id}` | catalogue:read | no | Get a service area with its GeoJSON boundary |
| POST | `/v1/admin/service-areas` | service_areas:manage | no | Create a service area (draft) |
| PATCH | `/v1/admin/service-areas/{id}` | service_areas:manage | no | Update a service area (the boundary only while not active) |
| POST | `/v1/admin/service-areas/{id}/activate` | service_areas:manage | yes | Activate a service area |
| POST | `/v1/admin/service-areas/{id}/deactivate` | service_areas:manage | yes | Deactivate a service area |
| GET | `/v1/admin/places` | catalogue:read | no | List places |
| GET | `/v1/admin/places/{id}` | catalogue:read | no | Get a place |
| POST | `/v1/admin/places` | places:manage | no | Create a place |
| PATCH | `/v1/admin/places/{id}` | places:manage | no | Update a place, or activate / deactivate it with isActive |
| GET | `/v1/admin/routes` | catalogue:read | no | List routes |
| GET | `/v1/admin/routes/{id}` | catalogue:read | no | Get a route |
| POST | `/v1/admin/routes` | routes:manage | no | Create a route (draft) |
| PATCH | `/v1/admin/routes/{id}` | routes:manage | no | Update a route (distance and duration only while not active) |
| POST | `/v1/admin/routes/{id}/activate` | routes:manage | yes | Activate a route |
| POST | `/v1/admin/routes/{id}/deactivate` | routes:manage | yes | Deactivate a route |
| GET | `/v1/admin/packages` | catalogue:read | no | List travel packages |
| GET | `/v1/admin/packages/{id}` | catalogue:read | no | Get a travel package |
| POST | `/v1/admin/packages` | packages:manage | no | Create a travel package (draft) |
| PATCH | `/v1/admin/packages/{id}` | packages:manage | no | Update a travel package (inclusions only while not active) |
| POST | `/v1/admin/packages/{id}/activate` | packages:manage | yes | Activate a travel package |
| POST | `/v1/admin/packages/{id}/deactivate` | packages:manage | yes | Deactivate a travel package |
| GET | `/v1/admin/tariff-plans` | tariffs:read | no | List tariff plans |
| GET | `/v1/admin/tariff-plans/{id}` | tariffs:read | no | Get a tariff plan |
| POST | `/v1/admin/tariff-plans` | tariffs:manage | no | Create a tariff plan (draft) |
| PATCH | `/v1/admin/tariff-plans/{id}` | tariffs:manage | no | Update a tariff plan (name; priority on a draft) |
| POST | `/v1/admin/tariff-plans/{id}/activate` | tariffs:publish | yes | Activate a tariff plan |
| POST | `/v1/admin/tariff-plans/{id}/archive` | tariffs:publish | yes | Archive a tariff plan |
| GET | `/v1/admin/tariff-plans/{id}/versions` | tariffs:read | no | List the versions of a tariff plan (history, newest first) |
| POST | `/v1/admin/tariff-plans/{id}/versions` | tariffs:manage | no | Create a draft tariff version |
| GET | `/v1/admin/tariff-versions/{id}` | tariffs:read | no | Get a tariff version |
| PATCH | `/v1/admin/tariff-versions/{id}` | tariffs:manage | no | Edit a DRAFT tariff version |
| POST | `/v1/admin/tariff-versions/{id}/publish` | tariffs:publish | yes | Publish a tariff version |
| POST | `/v1/admin/tariff-versions/{id}/retire` | tariffs:publish | yes | Retire a published tariff version |
| GET | `/v1/admin/tax-rates` | tariffs:read | no | List tax rates |
| POST | `/v1/admin/tax-rates` | taxes:manage | no | Create a tax rate (draft) |
| POST | `/v1/admin/tax-rates/{id}/activate` | taxes:manage | yes | Activate a tax rate |
| POST | `/v1/admin/tax-rates/{id}/retire` | taxes:manage | yes | Retire a tax rate |
| GET | `/v1/admin/promotions` | promotions:manage | no | List promotions |
| GET | `/v1/admin/promotions/{id}` | promotions:manage | no | Get a promotion with its rules |
| POST | `/v1/admin/promotions` | promotions:manage | no | Create a promotion (draft) |
| PATCH | `/v1/admin/promotions/{id}` | promotions:manage | no | Update a promotion (values and scope on a draft; name, description and validUntil afterwards) |
| POST | `/v1/admin/promotions/{id}/activate` | promotions:manage | yes | Activate or resume a promotion |
| POST | `/v1/admin/promotions/{id}/pause` | promotions:manage | no | Pause a promotion |
| POST | `/v1/admin/promotions/{id}/expire` | promotions:manage | yes | Expire a promotion (terminal) |
| GET | `/v1/admin/quotes` | quotes:read | no | List quotations |
| GET | `/v1/admin/quotes/{id}` | quotes:read | no | Get a quotation with its pricing snapshot |
| GET | `/v1/catalogue/service-types` | any of quotes:create, catalogue:read | no | Active service types |
| GET | `/v1/catalogue/service-areas` | any of quotes:create, catalogue:read | no | Active service areas (id, code, name, city, state, timezone, minimum lead time) |
| GET | `/v1/catalogue/places` | any of quotes:create, catalogue:read | no | Search public places (airports, stations, landmarks); optional `serviceAreaId` keeps the places an active area covers (pickup discovery only) |
| GET | `/v1/catalogue/packages` | any of quotes:create, catalogue:read | no | Active travel packages |
| GET | `/v1/catalogue/vehicle-categories` | any of quotes:create, catalogue:read | no | Vehicle categories that can be offered |
| POST | `/v1/search` | any of quotes:create, catalogue:read | no | Search offerable categories with a price indication |
| POST | `/v1/quotes/estimate` | quotes:create | no | Estimate the fare of one category (not stored) |
| POST | `/v1/quotes` | quotes:create | no | Create a quotation |
| GET | `/v1/quotes` | quotes:create | no | My quotations (newest first) |
| GET | `/v1/quotes/{id}` | quotes:create | no | One of my quotations |

`any of …` = `RequireAnyPermission`. Step-up = `@RequireRecentAuth()` (a recent re-authentication; otherwise `403 STEP_UP_REQUIRED`).

## Role mapping (from the seed; no permission was added or changed in Phase 12)

| Permission | ADMIN | SUPER_ADMIN | OPERATIONS | FINANCE | DISPATCHER | CUSTOMER | DRIVER |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `catalogue:read` | ✔ | ✔ | ✔ | | | | |
| `catalogue:manage` (service types) | ✔ | ✔ | | | | | |
| `service_areas:manage` (states, cities, areas) | ✔ | ✔ | | | | | |
| `places:manage` | ✔ | ✔ | | | | | |
| `routes:manage` | ✔ | ✔ | | | | | |
| `packages:manage` | ✔ | ✔ | | | | | |
| `tariffs:read` | ✔ | ✔ | | ✔ | | | |
| `tariffs:manage` | ✔ | ✔ | | | | | |
| `tariffs:publish` | ✔ | ✔ | | | | | |
| `taxes:manage` | ✔ | ✔ | | ✔ | | | |
| `promotions:manage` | ✔ | ✔ | | | | | |
| `quotes:read` | ✔ | ✔ | ✔ | | | | |
| `quotes:create` | ✔ | ✔ | | | | ✔ | |

Operations can **read** the catalogue and quotations but cannot change anything; finance manages tax rates and reads tariffs but cannot publish or change a tariff; customers and drivers
cannot read or change any pricing configuration (verified in `pricing-quotes.e2e-spec.ts` and `catalogue-admin.e2e-spec.ts`).

## Error codes (domain)

| Code | HTTP | Meaning |
|---|---|---|
| `SERVICE_AREA_NOT_COVERED` / `SERVICE_AREA_AMBIGUOUS` | 422 | Pickup is outside every active area / inside more than one |
| `SERVICE_AREA_OVERLAP` | 409 | Activating would overlap an active area |
| `ROUTE_NOT_AVAILABLE` / `REVERSE_ROUTE_NOT_CONFIGURED` / `ROUTE_EXISTS` | 422 / 422 / 409 | No active route / no explicit reverse route / duplicate active pair |
| `CATEGORY_NOT_OFFERABLE` | 422 | Draft, inactive or `compliance_pending` category (D-41) |
| `CAPACITY_EXCEEDED` / `LUGGAGE_EXCEEDED` / `NO_CATEGORY_FOR_LOAD` | 422 | Party or luggage exceeds the category |
| `TARIFF_NOT_CONFIGURED` / `TARIFF_AMBIGUOUS` / `TARIFF_INCOMPLETE` | 422 | No usable tariff / tie in precedence (never guessed) / missing price component |
| `TARIFF_PLAN_EXISTS` / `TARIFF_CODE_IN_USE` / `TARIFF_VERSION_OVERLAP` | 409 | Duplicate envelope / code / overlapping published period |
| `TAX_NOT_CONFIGURED` | 422 | Tax mode unconfigured, or `exclusive` with no active rate |
| `QUOTE_VALIDITY_NOT_CONFIGURED` / `CANCELLATION_POLICY_NOT_CONFIGURED` / `CANCELLATION_POLICY_AMBIGUOUS` | 422 | Quotations not enabled |
| `PROMOTION_NOT_APPLICABLE` | 422 | Any promotion failure (deliberately generic) |
| `LEAD_TIME_NOT_MET` / `INVALID_JOURNEY` / `JOURNEY_TOO_LONG` / `PACKAGE_NOT_AVAILABLE` / `SERVICE_TYPE_UNAVAILABLE` / `PLACE_UNAVAILABLE` | 422 | Journey validation |
| `QUOTE_NOT_OFFERABLE` | 409 | Database backstop fired (configuration changed mid-request) |
| `CONFIGURATION_CHANGED` | 409 | A tariff version stopped being published during the request |
| `PRICE_OVERFLOW` / `PRICE_INVALID` | 422 | Arithmetic guard |
| `QUOTE_NOT_FOUND` | 404 | Unknown id **or** another customer's quotation |
| `STEP_UP_REQUIRED` | 403 | Recent authentication needed |
| `INVALID_GEOMETRY` / `INVALID_COORDINATES` / `INVALID_EFFECTIVE_PERIOD` / `INVALID_NIGHT_WINDOW` | 422 | Admin input rejected by validation |
| `ROUTE_ENDPOINTS_EQUAL` / `PLACE_INACTIVE` / `PACKAGE_INCOMPLETE` / `PACKAGE_SERVICE_TYPE_MISMATCH` | 422 | Admin configuration rules |
| `TARIFF_NO_PUBLISHED_VERSION` / `TARIFF_PACKAGE_REQUIRED` / `TARIFF_SCOPE_MISMATCH` | 422 | Tariff plan activation rules |
| `PROMOTION_INVALID` / `PROMOTION_RULE_INVALID` / `PROMOTION_PERIOD_ELAPSED` | 422 | Promotion configuration rules |
| `SERVICE_AREA_ACTIVE` / `ROUTE_ACTIVE` / `PACKAGE_ACTIVE` / `TARIFF_VERSION_IMMUTABLE` / `TARIFF_PLAN_NOT_DRAFT` / `TARIFF_PLAN_ARCHIVED` / `PROMOTION_NOT_DRAFT` / `PROMOTION_EXPIRED` | 409 | Edit refused in the current state |
