# Phase 12 plan: catalogue, routes and pricing

Status of this document: written at the start of Phase 12 from the actual repository; updated by `phase-12-progress.md`. Original binary SRS files are not edited; requirement changes go to `docs/fleet/srs-change-requests.md`.

## 1. Assessment (what exists, what does not)

| Area | Schema (Phase 8) | Application before Phase 12 | Phase 12 work |
|---|---|---|---|
| Service types | `service_types` (5 seeded: LOCAL_HOURLY, AIRPORT_TRANSFER, OUTSTATION_ONE_WAY, OUTSTATION_ROUND_TRIP, MULTI_DAY) | empty stub module | admin CRUD + activate/deactivate, customer discovery, immutable code (migration 38) |
| Service areas | `countries`, `states`, `cities`, `service_areas` (PostGIS MultiPolygon, lead/buffer minutes, status, effective dates) | stub | admin CRUD with GeoJSON validation, activation, overlap guard (migration 38) |
| Places | `places` | stub | admin CRUD, customer search (no external geocoder) |
| Routes | `routes`, `route_stops` | stub | admin CRUD + activation; configured distance/duration is the only trusted source |
| Packages | `travel_packages`, `package_routes`, inclusions, exclusions | stub | admin CRUD, activation |
| Tariffs | `tariff_plans`, `tariff_versions` (immutable once published, no overlap), `tariff_rules` | stub | plans + versions + publish/retire; active-envelope uniqueness (migration 38) |
| Pricing components, tax | `pricing_components` (16 seeded), `tax_rates` (none seeded), `surcharge_rules` | stub | tax-rate admin, central pricing engine |
| Promotions | `promotions`, `promotion_rules`, `promotion_redemptions` | stub | admin CRUD + quote-time validation (no redemption consumed) |
| Search | `search_sessions`, `search_requests` | stub | stateless search + fare estimate (search persistence deferred) |
| Quotes | `quotes` (immutable, totals trigger), `quote_items`, `quote_fare_components`, `quote_stops` | stub | create / get / list, snapshot, offerability trigger (migration 38) |
| Customer catalogue | `vehicle_categories` (Phase 11) | admin only | customer-facing catalogue with offerability (D-41) |
| Permissions | `catalogue:*`, `service_areas:manage`, `places:manage`, `routes:manage`, `packages:manage`, `tariffs:read/manage/publish`, `taxes:manage`, `promotions:manage`, `policies:*`, `quotes:read/create` | seeded | **no new permission, no seed change**; CUSTOMER holds `quotes:create` |

Gaps not covered by the schema, resolved in the design below: published cancellation policy version is mandatory on a quote (no admin API exists for policies; see decision C-6); search persistence; tariff rules and surcharge rules have no engine support (see D-C8).

## 2. Batches (reconciled with the suggested order)

| Batch | Scope | Depends on |
|---|---|---|
| 12.0 | Assessment, plan, development seed sync, migration 38 `CommercialCatalogue` | Phase 11 |
| 12.1 | Service types: admin + customer discovery | 12.0 |
| 12.2 | Service areas (+ read of states/cities) | 12.0 |
| 12.3 | Places: admin + customer search | 12.2 |
| 12.4 | Routes | 12.1, 12.3 |
| 12.5 | Travel packages | 12.1, 12.2, Phase 11 categories |
| 12.6 | Tariffs (plans, versions, publish/retire) and tax rates | 12.1-12.5 |
| 12.7 | Pricing engine, offerability (D-41), customer vehicle catalogue | 12.6 |
| 12.8 | Promotions | 12.1-12.5 |
| 12.9 | Customer search and fare estimation | 12.7, 12.8 |
| 12.10 | Quotations | 12.9 |
| 12.11 | Concurrency, security tests, documentation, mobile guide, workbook, final verification | all |

## 3. Engineering decisions (flagged for confirmation)

| ID | Decision | Why |
|---|---|---|
| C-1 | Money: integer paise (`bigint` in the database); JSON integers with a validated maximum of 1,000,000,000,000 paise per amount; all arithmetic in `BigInt`; every derived amount is rounded HALF-UP individually and totals are sums of rounded lines (existing rule in `src/common/money`) | Existing convention |
| C-2 | Distance is only the configured route distance (km, 2 decimals). Round-trip and multi-day need an explicit active reverse route; none means the option is unavailable. A client never supplies distance. No distance-provider abstraction was built: the configured `routes` row is read directly, and a future routing provider would be a separate, approved batch | Brief section 10, 22 |
| C-3 | Tariff resolution: candidates are active plans matching service type and (area, category, route, package) each either equal or NULL, with a published version effective at pickup. Precedence is lexicographic on specificity (route, package, category, area), then `priority`, then fail closed with `TARIFF_AMBIGUOUS`. Uniqueness of identical envelopes is enforced by a partial unique index | Deterministic, no row-order dependence |
| C-4 | Tax: `PRICING_TAX_MODE` = `unconfigured` (default: quoting fails closed) \| `none` (business confirms the quote shows no tax) \| `exclusive` (every tax rate that is `active` on the quote date is applied to subtotal minus discount). Inclusive pricing and place-of-supply rules are not implemented | No GST rate or treatment is invented |
| C-5 | Quote validity: `QUOTE_VALIDITY_MINUTES` has no default; quoting fails closed until set | Brief section 24 |
| C-6 | A quote row needs a published cancellation policy version. The engine picks the single published cancellation version in effect; none or several means quoting fails closed (`CANCELLATION_POLICY_NOT_CONFIGURED`). **There is no admin API for policies in Phase 12**: it is a dependency for Phase 13 (booking) or a later policy batch | Schema requires it; policy content is a business decision |
| C-7 | `amount_due_now_minor` is stored as the full total (an upper bound); the actual advance rule belongs to Phase 13/14 | Column is NOT NULL; no advance rule exists |
| C-8 | `tariff_rules` (peak, slabs) and `surcharge_rules` are not evaluated in Phase 12 and there is no API to create them; documented as a limitation. Night charge, driver allowance, waiting, toll and parking come from the tariff version | Scope control |
| C-9 | Toll and parking handling accepts `included` or `payable_at_actual` only; `estimated` is refused at publish because no estimate source exists. Waiting is shown as payable at actual | No invented estimate |
| C-10 | Search and estimate are stateless (no `search_requests` row); places are the only location input (no coordinates, no geocoder) | No paid or unapproved provider |
| C-11 | Customer reads use `quotes:create` (customer) or `catalogue:read` / `quotes:read` (staff); no permission is added | Least privilege on existing seed |

## 4. Concurrency strategy

Published tariff versions are immutable (database trigger), so a quote reads one version consistently. Quote creation runs in one transaction that takes `FOR SHARE` locks, in the order category, service type, service area, route, package, tariff plan, tariff version, promotion, policy version, then re-checks each status and computes from the rows read after locking. Administrative changes take `FOR UPDATE` on the same row, so a retirement or deactivation either waits for the quote or is seen by it. A database trigger on `quotes` re-checks offerability at insert time. Search runs in one `REPEATABLE READ` read-only transaction for a consistent snapshot. No global locks are used, except the short advisory lock that serialises service-area activation.
