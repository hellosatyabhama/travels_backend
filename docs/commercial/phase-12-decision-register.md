# Phase 12 — decision register

Status key: **Implemented** (in code and tested) · **Awaiting business** (needs an owner decision before production) · **Deferred** (later phase).

## Engineering decisions (from `phase-12-plan.md`; none invents business values)

| ID | Decision | Status |
|---|---|---|
| C-1 | Money is integer paise (`bigint`/`int8`), JSON integers ≤ 10¹², half-up rounding per line, totals = sum of rounded lines | Implemented |
| C-2 | Distance is only the configured route distance; reverse routes are explicit; no client distance; no routing provider | Implemented |
| C-3 | Tariff precedence route > package > category > area, then priority; ties fail closed (`TARIFF_AMBIGUOUS`); one active plan per envelope (index) | Implemented |
| C-4 | Tax is configuration only (`PRICING_TAX_MODE`, default `unconfigured` refuses to price); no rate shipped | Implemented · **Awaiting business** (mode + rates) |
| C-5 | `QUOTE_VALIDITY_MINUTES` has no default; unset disables quotations | Implemented · **Awaiting business** (value) |
| C-6 | A quotation needs exactly one published cancellation policy; **no admin API for policies exists** | Implemented (fail-closed) · **Deferred** (policy administration, Phase 13 dependency) |
| C-7 | `amount_due_now_minor` = total until an advance rule exists | Implemented · **Awaiting business** (advance rule, Phase 13/14) |
| C-8 | `tariff_rules` / `surcharge_rules` are not evaluated | **Deferred** |
| C-9 | Toll/parking `estimated` and `garage_to_garage` are refused at publish (no source / unsupported) | Implemented |
| C-10 | Search and estimate are stateless; places are the only location input; no geocoder | Implemented · search persistence **Deferred** |
| C-11 | No new permission and no seed change; existing roles are used as-is | Implemented |

## Decisions taken during implementation

| ID | Decision | Why | Status |
|---|---|---|---|
| C-12 | Informational "charged at actual" lines have quantity `1` (not `0`) | Schema constraint `quantity > 0`; found by the first quote insert; pinned by a unit test | Implemented |
| C-13 | Promotion validation locks the row (`FOR SHARE`) only when creating a quotation; search/estimate read without a lock | `FOR SHARE` is illegal in the read-only snapshot used for search; found by e2e | Implemented |
| C-14 | The database refuses to insert a quotation for a non-offerable category/area/service type/tariff (`trg_quotes_offerable`) | Final backstop for D-41 beyond application checks | Implemented |
| C-15 | Nullable amounts/strings are documented with explicit OpenAPI types | Unions reflect as `object` otherwise | Implemented (Phase 12 DTOs) |
| C-16 | `DbFactory.serviceArea()` now creates a unique 0.005° cell per call | Two active areas may no longer overlap, and fixtures often need several | Implemented (test infrastructure only) |

## Carried-forward decisions

| ID | Status after Phase 12 |
|---|---|
| D-41 catalogue status | **Quote-time enforcement implemented** (search, estimate, quotation, database backstop). **Booking-time enforcement belongs to Phase 13** (`phase-13-integration-boundaries.md`). |
| D-29 two-wheelers | Unchanged: Bike/Scooty remain `compliance_pending`, never offered; no tariff was created for them |
| D-19 partner eligibility, D-30 licence compatibility, D-31 jurisdiction documents | Unchanged; unrelated to quoting |

## Business inputs still required before customers can book

Launch cities and boundaries · routes and distances · tariffs per category · tax treatment and rates · quotation validity · cancellation (and rescheduling) policy text · advance-payment rule ·
promotions · two-wheeler commercial approval. See `business-configuration-workbook.md`.
