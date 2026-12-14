# Phase 12 — security, deployment prerequisites and migrations

## 1. Security controls

| Control | Mechanism | Verified by |
|---|---|---|
| Customers/drivers cannot change pricing | Admin routes need `catalogue:manage`, `service_areas:manage`, `places:manage`, `routes:manage`, `packages:manage`, `tariffs:*`, `taxes:manage`, `promotions:manage`; customers hold only `quotes:create` | `pricing-quotes`, `catalogue-admin` e2e (403) |
| Operations cannot write; finance cannot publish | Role→permission seed unchanged (read-only for OPERATIONS; FINANCE: `tariffs:read`, `taxes:manage`) | e2e |
| Step-up on sensitive transitions | `@RequireRecentAuth` on all 16 activate/deactivate/publish/retire/archive/expire routes (`STEP_UP_REQUIRED`) | e2e |
| No client price/distance | DTO whitelist rejects any unknown property; contract test asserts no price/distance/tax property in `JourneyDto`/`EstimateDto`/`CreateQuoteDto` | `swagger-contract` e2e, `pricing-quotes` e2e |
| Ownership of quotations | queries filter `user_id`; foreign id → 404 | e2e |
| No existence leakage | promotion failures share one code; foreign quotation = 404 | e2e |
| Integrity at the database | immutable codes, immutable published tariffs/quotations, overlap guard, one active plan per envelope, `trg_quotes_offerable`, totals check | `commercial-phase12.db-spec` (11) |
| Concurrency | fixed `FOR SHARE` lock order for quoting vs `FOR UPDATE` admin writes; advisory lock for area activation; read-only `REPEATABLE READ` for search | e2e (quote vs archive/retire, concurrent area activation, concurrent quotes) |
| Audit | `commercial.<entity>.<verb>` rows (before/after, reason, actor, request context); outbox events carry `version: 1`, no secrets | e2e |
| Logs | query-failure logging omits bound parameters (Phase 9); no customer data in commercial logs | existing logger tests |
| No fabricated data | no tariff, tax rate, area, route, package, promotion or policy seeded | seed unchanged except the idempotent `drivers:approve` mapping already approved |

Known limitations (documented, not hidden): quotation `expired` status is computed on read; promotion redemption-limit *exhaustion* cannot be exercised until Phase 13 creates redemptions;
`tariff_rules`/`surcharge_rules` are not evaluated; the Phase 11 DTO `MaintenanceRecordDto.costMinor` is documented as `object` in OpenAPI (cosmetic, not changed in Phase 12).

## 2. Environment variables (all optional; secure defaults)

| Variable | Default | Meaning |
|---|---|---|
| `PRICING_TAX_MODE` | `unconfigured` | `unconfigured` refuses to price; `none`; `exclusive` (needs an active `tax_rates` row) |
| `QUOTE_VALIDITY_MINUTES` | *(unset)* | 5–10080; unset = quotations disabled (`QUOTE_VALIDITY_NOT_CONFIGURED`) |
| `CATALOGUE_PLACE_SEARCH_MAX` | `25` | 5–100, public place-search page cap |

Documented in `.env.example`. **Nothing is added to the VPS by this phase**; the production `.env` must set `PRICING_TAX_MODE` and `QUOTE_VALIDITY_MINUTES` deliberately, after the business has decided them.

## 3. Deployment prerequisites (not executed)

1. Back up PostgreSQL and the storage volume; apply migration #38 (`migration:run`) — it is additive (indexes, triggers, functions) and takes only brief locks. Confirm no two *active* service areas overlap and no
   two *active* tariff plans share an envelope **before** applying (the new index/trigger would otherwise refuse; there is no production data for these yet).
2. Run the idempotent seed (`npm run seed`) so OPERATIONS holds `drivers:approve` (318 mappings).
3. Set `PRICING_TAX_MODE` and `QUOTE_VALIDITY_MINUTES` only after business approval; publish a cancellation policy by an approved procedure (no API yet).
4. Configure the commercial data in the order in `business-configuration-workbook.md`; activate launch categories deliberately (Bike/Scooty remain blocked, D-29).
5. Existing deferred production items are unchanged: real ClamAV/qpdf, BullMQ delivery verification, encryption-key provisioning and backfill, VPS Dockerfile synchronisation, HTTPS/proxy settings.

## 4. Migration inventory (Phase 12)

| # | Name | Contents |
|---|---|---|
| 38 | `1796003800000-CommercialCatalogue` | `uq_tariff_plans_active_envelope`; code-immutability triggers on `service_types`, `travel_packages`, `tariff_plans`; `fn_check_service_area_overlap` + `trg_service_areas_no_overlap`; `fn_check_quote_offerable` + `trg_quotes_offerable` |

Totals: **38** migrations locked (37 previous unchanged byte-for-byte; the lock file records SHA-256 per migration), 317 generated files. No existing table was altered destructively; no constraint was weakened.
Reversible: `down()` drops the new index, triggers and functions (verified on a scratch database; see the closure report).
