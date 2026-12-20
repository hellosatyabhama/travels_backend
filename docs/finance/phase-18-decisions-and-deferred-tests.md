# Phase 18 — business decision register and deferred tests

**Reconciliation (hardening round).** The register previously listed 20 decisions under non-contiguous identifiers (D-FIN-01…28) and the earlier report called them "20 decisions". Eight identifiers were simply missing from the table (04–07, 12, 19, 22, 25), although the brief's mandatory list covers them. They are now present as separate rows, so the register holds **28 decisions with contiguous identifiers D-FIN-01 … D-FIN-28**. Nothing was renumbered.

None of these is approved. "Safe behaviour" is what the system does until a decision exists. Every decision blocks **production activation** of the affected capability.

| ID | Decision | Owner | Affects | Safe behaviour now | Validation needed |
|---|---|---|---|---|---|
| D-FIN-01 | Merchant of record / contracting party for customer bookings | Legal + Finance | Which journals (revenue, receivable, tax liability) exist | No revenue/receivable journals are posted; only earning and payout journals, behind `FINANCE_LEDGER_POSTING_ENABLED` | Qualified accounting review |
| D-FIN-02 | Invoice-issuing legal entity, statutory declarations, branding | Legal + Tax | Supplier profile, PDF wording | No entity exists; a supplier profile must be entered by staff | Tax review of the PDF |
| D-FIN-03 | GST/tax applicability, components, rates, SAC/HSN, place of supply, reverse charge, TCS/TDS | Tax adviser | Tax policies | No rates anywhere; no policy ⇒ no invoice; per-line tax not allocated | Qualified tax review |
| D-FIN-04 | TDS / TCS obligations on commission, payouts or customer collections | Tax adviser | Payouts, invoices | Never computed; `tcs` exists only as a label on an invoice tax component entered from a published policy | Qualified tax review |
| D-FIN-05 | Credit-note requirements (when mandatory, tax treatment, timing) | Tax adviser + Finance | Credit notes | Issued only by an authorised person, only against an issued invoice, capped at the remaining amount, behind `FINANCE_INVOICING_ENABLED`; never treated as a refund | Tax review |
| D-FIN-06 | Supplier GST registration details | Finance + Tax | Supplier billing profile | No registration number is seeded; staff enter a supplier profile; no tax policy without one | Tax review |
| D-FIN-07 | Statutory document types (advance receipt, receipt voucher, tax invoice, bill of supply) | Tax adviser | Invoices | Only one document type (the final invoice) exists; a taxed invoice is additionally blocked (`PER_LINE_TAX_NOT_SUPPORTED`) until `FINANCE_INVOICE_LEVEL_TAX_ACCEPTED` is set | Tax review |
| D-FIN-08 | When an invoice/receipt/advance document is due | Finance + Tax | Draft creation trigger | Manual draft creation for completed bookings only | Statutory timing review |
| D-FIN-09 | Numbering format, series per document type, gapless requirement | Finance + Tax | Sequences | No series seeded; issue blocked until configured; gaplessness not promised | Legal confirmation |
| D-FIN-10 | Financial document retention | Legal | Storage lifecycle | No deletion path exists | Retention policy |
| D-FIN-11 | Rounding policy | Finance + Tax | All calculations | Unset ⇒ earnings blocked; policies carry their own mode | Accountant sign-off |
| D-FIN-12 | Earning recognition timing | Finance | Earnings | Recognition is an explicit authorised action behind `FINANCE_EARNINGS_ENABLED`, only for completed trips with a completed bill | Policy |
| D-FIN-13 | Financial-year boundary | Finance | Numbering | April–March IST (technical assumption, documented) | Confirm |
| D-FIN-14 | Driver / fleet-partner compensation model | Business | Recognition | Unset ⇒ recognition blocked with an exception | Contract review |
| D-FIN-15 | Commission basis, percentage/flat fee, tax on commission | Business + Tax | Recognition | No policy ⇒ blocked, never zero | Finance review |
| D-FIN-16 | Hold period, settlement frequency | Finance | Release / settlement | Unset ⇒ release refused; settlement is manual | Finance review |
| D-FIN-17 | Minimum and maximum payout | Finance | Settlement | Unset ⇒ no threshold | Finance review |
| D-FIN-18 | Allowances, tolls, parking reimbursement, discount allocation, cancellation entitlement | Business | Earnings composition | Not included; only final-fare basis is supported | Business rules |
| D-FIN-19 | Cancellation / partial-trip earning entitlement | Business | Earnings | No earning for anything but a completed trip (`TRIP_NOT_COMPLETED`) | Policy |
| D-FIN-20 | Refund allocation against earnings | Finance | Refund after earning | Exposed earnings are put on hold by reconciliation | Policy |
| D-FIN-21 | Post-settlement refund / negative balance recovery (clawback) | Finance + Legal | Settled earnings | Never automatic: 422 + exception | Policy + legal |
| D-FIN-22 | Beneficiary eligibility to be paid (status, documents, minimum tenure) | Business + Compliance | Settlements, payouts | A payout needs a verified, enabled destination of the beneficiary; no other eligibility rule exists | Policy |
| D-FIN-23 | Destination verification method (penny-drop, document, manual) | Finance + Risk | Destinations | Manual staff attestation only | Risk approval |
| D-FIN-24 | Payout provider selection, charges, webhook | Finance | Processing | Disabled provider; mock for tests; no public webhook | Provider sandbox, certification |
| D-FIN-25 | Failed / unknown payout handling authority and procedure | Finance + Risk | Payouts | A definitive failure releases the reservation; an unknown outcome is never retried automatically and is closed only by reconciliation or by a staff member who is not the requester | Policy |
| D-FIN-26 | Whether beneficiaries may request payouts themselves | Business | Self-service payouts | `FINANCE_SELF_PAYOUT_REQUESTS_ENABLED=false` | Policy |
| D-FIN-27 | Maker-checker scope, who may approve | Finance + Risk | Approvals | Two different people always; ADMIN cannot approve | Policy |
| D-FIN-28 | Dispute handling and maximum payout limits | Business | Settlements | Not modelled | Policy |

## Production activation blockers (in addition to the above)
No live payout provider or certification; no tax/accounting review; no off-server backup/restore test of financial data; Phase 17 activation limits unchanged (scan-cursor late events, consent wording); HTTPS/WSS; the P0 booking-inventory deadlock; previously exposed test-session token revocation; Phase 20 comprehensive testing; Phase 21 hardening.

## Known limitations (Phase 18)
* Original requirement documents were not available; nothing here is a verified SRS/PRD compliance claim.
* Provider acceptance followed by a database failure is covered by an injected-failure test (`test/finance/recovery-refunds.e2e-spec.ts`); a **real** provider without reliable idempotency-key support or a transaction lookup by key cannot be used safely and is a mandatory provider-selection blocker.
* Aggregate reservation is covered by `test/finance/concurrency.e2e-spec.ts` with negative controls (removing the per-beneficiary generation lock and the active-item unique index; removing the live-payout unique index) that make the tests fail.
* Query plans were inspected on a near-empty disposable database only (see the verification report), not at production volume; reconciliation checks are bounded (200 rows per check) and may under-report on large backlogs.
* Per-line tax allocation, advance/receipt document types and multi-currency are not supported.
* No signed provider webhook endpoint exists (internal handler only).
* One transient hang of a Jest run (≈56 minutes without output, `test/finance/invoices`, no database locks found) was observed once and has not recurred in more than ten later runs, including a full finance run with `--detectOpenHandles` that reported no open handle. The cause is **not established**.
* `FINANCE_MIN_PAYOUT_MINOR` / `FINANCE_MAX_PAYOUT_MINOR` are mandatory: unset, partial or invalid values block settlement generation, payout creation, submission and processing (corrected in the pre-commit closure). The values themselves remain business decisions D-FIN-17/28 and are an activation prerequisite.
* The suspension of a driver or the change of a vehicle's partner does not alter recognised earnings (tested); whether a suspended beneficiary may still be paid is decision D-FIN-22.
* `financialYearOf` assumes an April–March financial year in Asia/Kolkata for numbering; a series must be configured for that label by staff (D-FIN-13).

## Deferred (Phase 20) scenarios
Full booking → payment → trip → invoice → earning → settlement → payout lifecycle through real HTTP; production-scale concurrent invoice issuance and payout reservation; high-volume PDF generation and storage failure injection; long-running reconciliation; provider sandbox and live certification (signed webhooks, rate limits, outage recovery); multi-instance payout workers; database/Redis failover; accept-then-database-failure injection; refund after earning/settlement/payout end-to-end; disaster recovery of the ledger; penetration test of financial APIs and PDF access; statutory/tax/accounting review; mobile integration.


## Decision-to-enforcement matrix
Each row is enforced in code or in the database when the decision is missing; "no logic" means the system simply has no code path for it.

| Decision | Workflow | Configuration prerequisite | Enforcing control | Blocked response | Supporting test | Activation impact |
|---|---|---|---|---|---|---|
| 01 | Revenue / receivable posting | none (not implemented) | no journal classification for revenue exists | none: no code path | `finance-phase18.db-spec` (classification set) | Revenue accounting cannot start |
| 02, 06 | Invoice supplier | supplier billing profile + tax policy | `BillingService.effectiveTaxPolicy` | 422 `TAX_POLICY_MISSING` | `invoices.e2e` "blocks drafting while no tax policy" | No invoice |
| 03, 07 | Taxed invoice | published tax policy; `FINANCE_INVOICE_LEVEL_TAX_ACCEPTED` | `InvoicesService.issue` | 422 `TAX_POLICY_MISSING`, 422 `PER_LINE_TAX_NOT_SUPPORTED` | `invoices.e2e` (end to end) + negative control | No taxed invoice |
| 04 | TDS/TCS | none | no calculation exists | none | n/a | Cannot be computed |
| 05, 08 | Credit note / invoice issuance | `FINANCE_INVOICING_ENABLED` | service flag check; issued-invoice and remaining-amount checks | 422 `FINANCE_INVOICING_DISABLED`, 409/422 limits | `invoices.e2e` credit notes | No documents |
| 09, 13 | Numbering | invoice sequence per series and financial year | `fn_next_invoice_number` | 422 `INVOICE_SEQUENCE_UNCONFIGURED` + exception | `invoices.e2e`, `finance-phase18.db-spec` | No issuance |
| 10 | Retention | none | issued documents are immutable and undeletable (triggers); no deletion job | n/a | `invoices.e2e` immutability | No purge |
| 11 | Rounding | `FINANCE_ROUNDING_MODE` | `EarningsService.recognize`, tax policy | 422 `ROUNDING_POLICY_UNCONFIGURED` | `finance-logic.spec`, lifecycle | No earning |
| 12 | Recognition | `FINANCE_EARNINGS_ENABLED` | service flag | 422 `FINANCE_EARNINGS_DISABLED` | `payout-lifecycle.e2e` | No earning |
| 14 | Compensation model | `FINANCE_COMPENSATION_MODEL` | `recognize` | 422 `COMPENSATION_MODEL_UNCONFIGURED` + exception | `payout-lifecycle.e2e` | No earning |
| 15 | Commission | `FINANCE_COMMISSION_BASIS`, a published commission version | `recognize` | 422 `COMMISSION_BASIS_UNCONFIGURED`, `COMMISSION_POLICY_MISSING` (deduplicated exception that persists) | `payout-lifecycle.e2e`, `beneficiary.e2e` | No earning |
| 16 | Hold / frequency | `FINANCE_EARNING_HOLD_HOURS` | `releaseAvailable` | 422 `EARNING_HOLD_UNCONFIGURED` | `payout-lifecycle.e2e` | Nothing becomes payable |
| 17, 28 | Payout limits | `FINANCE_MIN_PAYOUT_MINOR`, `FINANCE_MAX_PAYOUT_MINOR` (both mandatory, positive whole paise, min <= max) | `requirePayoutLimits` in settlement generation, payout create, submit and process | 422 `PAYOUT_LIMITS_UNCONFIGURED` / `PAYOUT_LIMITS_INVALID`, `BELOW_MINIMUM_PAYOUT` / `ABOVE_MAXIMUM_PAYOUT` | `payout-limits.spec.ts`, `payout-limits.e2e` | **Unset = payouts blocked** (never unlimited) |
| 18, 19 | Allowances, reimbursements, cancellation earnings | none | only completed-trip bills are earnable | 422 `TRIP_NOT_COMPLETED` | `beneficiary.e2e` | Not payable |
| 20, 21 | Refund after earning / after payout | none (no recovery rule) | `releaseAvailable` skips refunded bookings; reconciliation hold + exception; `reverse` of a settled earning refused | 422 `SETTLED_EARNING_RECOVERY_BLOCKED` | `recovery-refunds.e2e` | No clawback |
| 22, 23 | Destinations | staff verification | verified destination required; owner cannot verify | 422/403 | `payout-lifecycle.e2e`, `authorization.e2e` | No payout |
| 24 | Provider | `PAYOUT_PROVIDER` (none or mock; mock refused in production) | provider registry | 422 provider unavailable | `payout-lifecycle.e2e` | No live payout |
| 25 | Failed / unknown payouts | none | fenced record, sweep, reconcile with same key, staff resolve (not requester) | `processing_unknown` / `reconciliation_required` | `recovery-refunds.e2e`, `payout-reliability.e2e` | Manual only |
| 26 | Self-service payouts | `FINANCE_SELF_PAYOUT_REQUESTS_ENABLED` | controller flag | 422 | `payout-lifecycle.e2e` | Staff only |
| 27 | Approval authority | permissions + two people | `MAKER_CHECKER` in service; database trigger; step-up | 403 `MAKER_CHECKER`, 403 `STEP_UP_REQUIRED` | `authorization.e2e`, `finance-phase18.db-spec` | Two people always |
