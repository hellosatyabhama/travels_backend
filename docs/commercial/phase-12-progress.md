# Phase 12 — progress and verification

Status: **development-complete; not production-ready** (business configuration, a cancellation policy, tax mode and quotation validity are still required; see `business-configuration-workbook.md`).

## Batches

| Batch | Title | Status |
|---|---|---|
| 12.0 | Assessment, plan, development seed sync, migration 38 `CommercialCatalogue` | Done |
| 12.1 | Service types (admin + customer discovery) | Done |
| 12.2 | Service areas, states, cities | Done |
| 12.3 | Places (admin + customer search) | Done |
| 12.4 | Routes | Done |
| 12.5 | Travel packages | Done |
| 12.6 | Tariffs (plans, versions, publish/retire) and tax rates | Done |
| 12.7 | Pricing engine, D-41 offerability, customer vehicle catalogue | Done |
| 12.8 | Promotions (quote-time validation only) | Done |
| 12.9 | Customer search and fare estimation | Done |
| 12.10 | Quotations | Done |
| 12.11 | Concurrency, security tests, documentation, mobile guide, workbook, final verification | Done |

## Verification (final code, run sequentially)

| Check | Result |
|---|---|
| `npm run build` | exit 0 |
| `db:generate:check` | ok, 317 files deterministic |
| Unit (`npm test -- --runInBand`) | 22 suites, **167 passed**, 0 failed (13 are the pricing-engine tests) |
| Database (`npm run test:db`) | 20 suites, **197 passed**, 0 failed (186 + 11 new) |
| E2E, 45 suites in 8 sequential batches of ≤ 6 | **616 passed**, 0 skipped. One Phase 11 test (`vehicle-categories`, 25) failed in batch 06 and was fixed and re-run (see below); the other 44 suites ran once, unchanged, after it |
| Migrations | 38 applied; fresh apply, revert of #38 (objects removed) and re-apply verified on a scratch database, since dropped |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `git diff --check` | clean |
| Docker | `sb_travels_postgres`, `sb_travels_redis` healthy |

Unique total: 167 + 197 + 616 = **980** (Phase 11 baseline 879; +101 = 14 unit (the baseline reported 153), 11 DB, 76 E2E).
Caveat: the 14 unit-test delta exceeds the 13 engine tests I can attribute; the Phase 11 baseline figure was taken from the earlier report and was not re-derived.

## Defects found and fixed by the new tests

1. Informational "charged at actual" fare lines had quantity `0`; the schema requires `> 0`, so **every quotation insert failed (500)**. Now `1`; unit-test pinned.
2. Promotion validation took `FOR SHARE` inside the read-only search/estimate snapshot (500 on any promo code in search/estimate). Lock now only when creating a quotation.
3. OpenAPI documented nullable amounts/strings as `object` (52 properties in Phase 12 DTOs). Typed explicitly; a contract test pins money as integer.
4. Existing guard tests (`hardening.db-spec.ts`) counted 40 functions / 198 triggers; updated to 42 / 203 for the 2 + 5 objects migration 38 adds, and `db:docs` regenerated.
5. Phase 11 test `vehicle-categories` inserted a quote for a draft, `compliance_pending` category; the new offerability trigger correctly refuses that. The test now makes its own private category offerable before the final valid insert. The capacity assertion is unchanged.
6. `DbFactory.serviceArea()` produced identical overlapping active areas; now a unique cell per call (test infrastructure).

One earlier full DB run reported a third failing test that did not recur once the generated docs were regenerated; the cause was not isolated.
