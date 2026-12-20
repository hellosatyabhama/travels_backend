# Finance API inventory (Phase 18)

Generated from the live OpenAPI document by `test/finance/swagger-contract.e2e-spec.ts` (75 operations). Money is always a JSON integer of minor units (paise), within +-10^15. Every operation is bearer-authenticated; 401/403/422 contracts are documented on each. Mutations that create state carry stable idempotency (a natural key, an `idempotencyKey` in the body, or a unique constraint). "Step-up" means a recent authentication is required (`@RequireRecentAuth`).

Totals of the whole application: **380 paths, 463 operations** (Phase 17: 316 / 388, so +64 paths, +75 operations, all finance). The 23 notification operations are unchanged.

| Method | Endpoint | Description | Permission | Ownership | Step-up | Feature flag |
|---|---|---|---|---|---|---|
| POST | `/admin/finance/reconciliation/runs` | Run financial reconciliation checks | `finance:reconcile` | staff (permission-gated) | no | - |
| GET | `/admin/finance/reconciliation/runs` | Reconciliation runs | `finance:reconcile` | staff (permission-gated) | no | - |
| GET | `/admin/finance/reconciliation/exceptions` | Financial exceptions (blocked operations and discrepancies) | `finance:reconcile` | staff (permission-gated) | no | - |
| POST | `/admin/finance/reconciliation/exceptions/{id}/resolve` | Move an exception under review, resolve or dismiss it | `finance:resolve_exceptions` | staff (permission-gated) | yes | - |
| GET | `/admin/finance/supplier-profiles` | Supplier (platform) billing profiles | `finance:manage_policies` | staff (permission-gated) | no | - |
| POST | `/admin/finance/supplier-profiles` | Create a supplier billing profile | `finance:manage_policies` | staff (permission-gated) | yes | - |
| GET | `/admin/finance/tax-policies` | Tax policy versions | `finance:manage_policies` | staff (permission-gated) | no | - |
| POST | `/admin/finance/tax-policies` | Create a draft tax policy version | `finance:manage_policies` | staff (permission-gated) | no | - |
| POST | `/admin/finance/tax-policies/{id}/publish` | Publish a tax policy version (immutable afterwards; overlapping published periods are refused) | `finance:manage_policies` | staff (permission-gated) | yes | - |
| GET | `/billing/bookings/{bookingId}/summary` | Financial summary of my booking | `bookings:read_own` | own bookings | no | - |
| GET | `/invoices` | My issued invoices | `invoices:read_own` | own invoices | no | - |
| GET | `/invoices/{id}` | One of my invoices (issued snapshot, lines, tax components, credit notes) | `invoices:read_own` | own invoices | no | - |
| GET | `/invoices/{id}/pdf` | Download my invoice PDF | `invoices:read_own` | own invoices | no | - |
| GET | `/credit-notes` | My issued credit notes | `invoices:read_own` | own credit notes | no | - |
| GET | `/credit-notes/{id}` | One of my credit notes | `invoices:read_own` | own credit notes | no | - |
| GET | `/credit-notes/{id}/pdf` | Download my credit note PDF | `invoices:read_own` | own credit notes | no | - |
| GET | `/admin/finance/bookings/{bookingId}/summary` | Financial summary of a booking (staff) | `invoices:read` | staff (permission-gated) | no | - |
| GET | `/admin/finance/invoices` | Invoices (all customers) | `invoices:read` | staff (permission-gated) | no | - |
| GET | `/admin/finance/invoices/{id}` | Invoice detail | `invoices:read` | staff (permission-gated) | no | - |
| GET | `/admin/finance/invoices/{id}/pdf` | Invoice PDF (generated once from the issued snapshot, then served unchanged) | `invoices:read` | staff (permission-gated) | no | - |
| POST | `/admin/finance/bookings/{bookingId}/invoice-draft` | Draft the invoice of a completed booking | `invoices:issue` | staff (permission-gated) | no | `FINANCE_INVOICING_ENABLED` |
| POST | `/admin/finance/invoices/{id}/issue` | Issue an invoice | `invoices:issue` | staff (permission-gated) | yes | `FINANCE_INVOICING_ENABLED` |
| POST | `/admin/finance/invoices/{id}/cancel` | Cancel a DRAFT invoice (an issued invoice is corrected with a credit note) | `invoices:issue` | staff (permission-gated) | no | - |
| GET | `/admin/finance/invoice-sequences` | Invoice number series (counters) | `finance:manage_policies` | staff (permission-gated) | no | - |
| POST | `/admin/finance/invoice-sequences` | Configure a number series for a financial year | `finance:manage_policies` | staff (permission-gated) | yes | - |
| POST | `/admin/finance/invoices/{id}/credit-notes` | Draft a credit note against an issued invoice | `invoices:credit_note` | staff (permission-gated) | no | - |
| GET | `/admin/finance/credit-notes` | Credit notes | `invoices:read` | staff (permission-gated) | no | - |
| GET | `/admin/finance/credit-notes/{id}` | Credit note detail | `invoices:read` | staff (permission-gated) | no | - |
| GET | `/admin/finance/credit-notes/{id}/pdf` | Credit note PDF | `invoices:read` | staff (permission-gated) | no | - |
| POST | `/admin/finance/credit-notes/{id}/issue` | Issue a credit note | `invoices:credit_note` | staff (permission-gated) | yes | `FINANCE_INVOICING_ENABLED` |
| GET | `/driver/earnings/summary` | My balances | `earnings:read_own` | own earnings | no | - |
| GET | `/driver/earnings` | My trip-wise earnings (history) | `earnings:read_own` | own earnings | no | - |
| GET | `/driver/earnings/statement` | My earnings statement for a period | `earnings:read_own` | own earnings | no | - |
| GET | `/partners/{partnerId}/earnings/summary` | Partner balances | `partner_earnings:read` | own partner (membership checked) | no | - |
| GET | `/partners/{partnerId}/earnings` | Partner trip-wise earnings (filter by vehicle) | `partner_earnings:read` | own partner (membership checked) | no | - |
| GET | `/partners/{partnerId}/earnings/vehicles` | Vehicle-wise earnings of the partner | `partner_earnings:read` | own partner (membership checked) | no | - |
| GET | `/partners/{partnerId}/earnings/statement` | Partner earnings statement for a period | `partner_earnings:read` | own partner (membership checked) | no | - |
| GET | `/admin/finance/earnings` | Earnings of drivers or fleet partners | `earnings:read` | staff (permission-gated) | no | - |
| POST | `/admin/finance/earnings/recognize` | Recognise the earning of a completed trip | `earnings:manage` | staff (permission-gated) | no | `FINANCE_EARNINGS_ENABLED` |
| POST | `/admin/finance/earnings/release` | Make pending earnings available once the hold has passed | `earnings:manage` | staff (permission-gated) | no | `FINANCE_EARNING_HOLD_HOURS` |
| POST | `/admin/finance/earnings/{kind}/{id}/reverse` | Reverse an unsettled earning | `earnings:manage` | staff (permission-gated) | yes | - |
| GET | `/admin/finance/commission-rules` | Commission rules with their versions | `earnings:read` | staff (permission-gated) | no | - |
| POST | `/admin/finance/commission-rules` | Create a commission rule (driver, fleet partner or default scope) | `finance:manage_policies` | staff (permission-gated) | no | - |
| POST | `/admin/finance/commission-rules/{id}/versions` | Add a draft version (percentage and optional fixed fee, effective dates) to a rule | `finance:manage_policies` | staff (permission-gated) | no | - |
| POST | `/admin/finance/commission-versions/{id}/publish` | Publish a commission version (immutable afterwards; overlapping periods of one rule are refused) | `finance:manage_policies` | staff (permission-gated) | yes | - |
| GET | `/driver/finance/settlements` | My settlements | `earnings:read_own` | own settlements | no | - |
| GET | `/driver/finance/payouts` | My payout history (destination shown masked) | `payouts:read_own` | own payouts | no | - |
| POST | `/driver/finance/payouts` | Request the payout of one of my approved settlements | `payouts:request_own` | own settlements | no | `FINANCE_SELF_PAYOUT_REQUESTS_ENABLED` |
| GET | `/driver/finance/payout-accounts` | My payout destinations (masked) | `payout_accounts:manage_own` | own destinations | no | - |
| POST | `/driver/finance/payout-accounts` | Register a payout destination | `payout_accounts:manage_own` | own destinations | yes | - |
| POST | `/driver/finance/payout-accounts/{id}/disable` | Disable a destination (cancels its payouts that were not yet submitted) | `payout_accounts:manage_own` | own destinations | yes | - |
| GET | `/partners/{partnerId}/finance/settlements` | Partner settlements | `partner_earnings:read` | own partner (membership checked) | no | - |
| GET | `/partners/{partnerId}/finance/payouts` | Partner payout history (destination shown masked) | `payouts:read_own` | own partner (membership checked) | no | - |
| POST | `/partners/{partnerId}/finance/payouts` | Request the payout of an approved partner settlement | `payouts:request_own` | own partner (membership checked) | no | `FINANCE_SELF_PAYOUT_REQUESTS_ENABLED` |
| GET | `/partners/{partnerId}/finance/payout-accounts` | Partner payout destinations (masked) | `payout_accounts:manage_own` | own partner (membership checked) | no | - |
| POST | `/partners/{partnerId}/finance/payout-accounts` | Register a partner payout destination (encrypted, never returned, verified by staff) | `payout_accounts:manage_own` | own partner (membership checked) | yes | - |
| POST | `/partners/{partnerId}/finance/payout-accounts/{id}/disable` | Disable a partner destination | `payout_accounts:manage_own` | own partner (membership checked) | yes | - |
| GET | `/admin/finance/settlements` | Settlements | `settlements:read` | staff (permission-gated) | no | - |
| POST | `/admin/finance/settlements` | Generate a draft settlement from a beneficiary's available earnings | `earnings:manage` | staff (permission-gated) | no | `FINANCE_SETTLEMENT_ENABLED` |
| GET | `/admin/finance/settlements/{id}` | Settlement with its earnings | `settlements:read` | staff (permission-gated) | no | - |
| POST | `/admin/finance/settlements/{id}/approve` | Approve a settlement (maker-checker: not the person who generated it) | `settlements:approve` | staff (permission-gated) | yes | - |
| POST | `/admin/finance/settlements/{id}/reject` | Reject a draft settlement (releases its earnings) | `settlements:approve` | staff (permission-gated) | no | - |
| POST | `/admin/finance/settlements/{id}/cancel` | Cancel an approved settlement that has no live payout | `settlements:approve` | staff (permission-gated) | yes | - |
| GET | `/admin/finance/payouts` | Payouts | `payouts:read` | staff (permission-gated) | no | - |
| POST | `/admin/finance/payouts` | Create a payout for an approved settlement (reserves the funds) | `payouts:request` | staff (permission-gated) | no | - |
| GET | `/admin/finance/payouts/{id}` | Payout with its status history | `payouts:read` | staff (permission-gated) | no | - |
| POST | `/admin/finance/payouts/{id}/review` | Mark a payout under review (not by its requester) | `payouts:approve` | staff (permission-gated) | no | - |
| POST | `/admin/finance/payouts/{id}/approve` | Approve a payout (not by its requester; the database also refuses it) | `payouts:approve` | staff (permission-gated) | yes | - |
| POST | `/admin/finance/payouts/{id}/reject` | Reject a payout that has not been approved (releases the reservation) | `payouts:approve` | staff (permission-gated) | no | - |
| POST | `/admin/finance/payouts/{id}/cancel` | Cancel a payout that has not started processing (releases the reservation) | `payouts:approve` | staff (permission-gated) | no | - |
| POST | `/admin/finance/payouts/{id}/submit` | Release an approved payout to the processor | `payouts:process` | staff (permission-gated) | yes | `PAYOUT_PROCESSING_ENABLED` |
| POST | `/admin/finance/payouts/{id}/reconcile` | Ask the provider what happened to an unknown payout (same idempotency key; never re-sends) | `payouts:process` | staff (permission-gated) | no | `PAYOUT_PROVIDER` |
| POST | `/admin/finance/payouts/{id}/resolve` | Settle an outcome the provider could not confirm (not by the requester) | `payouts:process` | staff (permission-gated) | yes | - |
| POST | `/admin/finance/payout-accounts/{id}/verify` | Verify a payout destination (staff attestation; never its owner) | `payout_accounts:verify` | staff (permission-gated) | yes | - |
| GET | `/admin/finance/payout-provider` | Payout provider status (safe fields only) | `payouts:read` | staff (permission-gated) | no | - |
