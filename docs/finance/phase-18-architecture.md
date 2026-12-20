# Phase 18 — Billing, invoices, earnings, settlements and payouts: architecture

Status: development implementation, **everything disabled by default**. Nothing here is production-ready, tax-compliant or accounting-compliant; every business policy below is an open decision (see `phase-18-decisions-and-deferred-tests.md`).

## 1. Audit of the pre-Phase-18 state and gap analysis

Original SRS / PRD / API-specification / mobile-flow documents are **not in the repository** (same limitation as Phase 17). The audit therefore classifies the *code and schema* only; no requirement was invented.

| Component | State before Phase 18 | Phase 18 action |
|---|---|---|
| Quote snapshot, booking fare, payments, refunds, payment reconciliation (Phases 12–14) | Fully implemented | Reused as the source of truth; not modified |
| Trips / completion records / historical assignments (Phase 15) | Fully implemented | Read only (beneficiary and fare facts) |
| `billing_profiles` | Schema only | Reused as customer *and* supplier billing snapshot source |
| `invoice_sequences`, `fn_next_invoice_number` | Schema + function, no default series | Reused; admin creates series; missing series blocks issuing |
| `invoices`, `invoice_items`, `invoice_tax_components`, `credit_notes`, `credit_note_items` | Schema only (stub module) | Service, APIs, PDF, immutability triggers, credit limits |
| `commission_rules`, `commission_versions` | Schema only | Service + APIs; nothing seeded |
| `driver_earnings`, `fleet_partner_earnings` | Schema only | Recognition, snapshots, reversal, release |
| `financial_ledger_entries` | Lines only; journal id unconstrained | **Extended** with `financial_journals` headers (no second ledger) |
| `payout_accounts`, `payouts`, `payout_items`, `payout_transactions`, `payout_status_history` | Schema only | Services, state machine, provider abstraction, worker |
| Settlements, tax policy versions, provider events, reconciliation runs, financial exceptions | Missing | Seven new tables (migration 45) |
| Controllers / services for billing, invoices, earnings, payouts, reconciliation | Empty placeholders | Implemented; `notifications` untouched |

No conflicting duplicate implementation existed; none was created. `pdfkit` was already a dependency (no new package).

## 2. Source-of-truth matrix

| Financial fact | Authoritative record | Module |
|---|---|---|
| Quoted price and tax | `quotes` + `quote_fare_components` (frozen) | pricing |
| Confirmed booking amount | `bookings.total_minor` | booking |
| Amount collected | `payment_transactions` + `payment_allocations` | payments |
| Amount refunded / pending refund | `refunds` | payments |
| Final bill | `trip_completion_records.final_fare_minor` | trips |
| Tax document | `invoices` (+ items, tax components) — immutable once issued | invoices |
| Customer-facing correction | `credit_notes` — **not** a refund | invoices |
| Earning | `driver_earnings` / `fleet_partner_earnings` with policy and beneficiary snapshots | earnings |
| Journal | `financial_journals` + `financial_ledger_entries` (derived balances only) | earnings |
| Settlement payable | `settlements` + `settlement_items` | payouts |
| Reserved / in transit / paid | `payout_items` (included), `payouts.status` | payouts |
| Provider fact | `payout_transactions`, `payout_provider_events` | payouts |
| Discrepancy / blocked operation | `financial_exceptions` | reconciliation |

Separated on purpose: payment capture ≠ revenue; revenue ≠ cash settlement; earning ≠ payout eligibility; payout approval ≠ payout success; refund initiation ≠ completion; invoice issuance ≠ payment; credit note ≠ refund. **Revenue/receivable/tax-liability journals are not posted** — they depend on the merchant-of-record decision (D-FIN-01). Only earning recognition, earning reversal and payout completion are journalled, and only when `FINANCE_LEDGER_POSTING_ENABLED` is on.

## 3. Lifecycle and transaction boundaries

```
completed trip ──(manual/explicit recognise)──► earning(pending) ──hold──► available
   │                                                   │
   └─► invoice draft ─► issue (number allocated in the same tx) ─► PDF (generated lazily, checksum)
                                                       ▼
                         settlement(draft) ─► approved (maker-checker) ─► payout(requested)
                                       ─► under_review ─► approved ─► submitted ─► processing ─► completed | failed
                                                                         └► accepted / processing_unknown / reconciliation_required
```
Nothing triggers automatically: recognition, release, settlement generation and submission are explicit staff operations (or the disabled worker). Each state change is **one database transaction** containing the row change, status history, audit log, outbox event and (where applicable) the journal. **The provider is never called inside a transaction.**

Financial events published through the existing outbox (ids and status only, never amounts, banking or document data): `invoice.issued`, `credit_note.issued`, `earning.recognized`, `settlement.approved`, `payout.requested|approved|completed|failed`, `finance.exception_raised`. They are *not* registered in the Phase 17 notification registry, so the orchestrator ignores them: **no notification is produced** and Phase 17 stays inactive (its deferred scan-cursor limitation is unchanged).

## 4. Ledger

* `financial_journals` (append-only header: classification, source, currency, effective/recorded time, tx id, reversal link, idempotency key unique) + existing `financial_ledger_entries` (lines, now `journal_id` FK).
* Database enforces: at least two lines; one currency; debits = credits at commit (deferred constraint triggers, two layers); lines only added by the creating transaction; no UPDATE/DELETE; a reversal must be an exact mirror and an original can be reversed once.
* `LedgerService.post` is idempotent (`ON CONFLICT` on the key; reusing a key for a different fact is a conflict). Balances are derived (`payable()`), never stored.
* **Lock order** (always this order, to avoid deadlocks): advisory lock per trip / per beneficiary → settlement row → payout row → earning rows (ordered by id) → journal insert.
* Existing lines are backfilled with header rows by the migration.

## 5. Arithmetic and rounding

`src/modules/finance/money.ts`: BigInt only; internal amounts are BigInt; BIGINT columns are read as text and never converted to `Number` inside the platform. At the REST boundary only, `minorToApi` / `serializeMoney` turn them into JSON integers (exact, +-10^15) and `apiToMinor` accepts only JSON integers; see the complete-closure document, section 6. Percentages use basis points and an explicit rounding mode (`half_up|floor|ceil`, ties away from zero for negatives). **There is no default rounding mode** (`FINANCE_ROUNDING_MODE` unset ⇒ earnings blocked; tax policies carry their own mode). `allocate()` splits a total so parts add up exactly (remainder to the largest share). Financial year is April–March in IST. Maximum amount is 10^15 minor units.

## 6. Integration rules honoured

No pricing logic was duplicated (frozen quote lines are used); inventory and booking code untouched; Phase 14 payment/refund records are read, never written; earnings are derived from the *trip's historical assignment*, not live vehicle ownership; GPS/tracking data is never a billable fact; no provider, worker, notification or tracking feature was enabled.
