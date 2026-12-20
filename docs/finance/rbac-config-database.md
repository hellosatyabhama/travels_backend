# Finance RBAC, configuration and database changes

## New permissions (11) and mappings (+31)
`invoices:read_own`, `finance:manage_policies`, `finance:reconcile`, `finance:resolve_exceptions`, `settlements:read`, `settlements:approve`, `payouts:process`, `payouts:read_own`, `payouts:request_own`, `payout_accounts:manage_own`, `payout_accounts:verify`.

| Role | Finance permissions (new in Phase 18 marked +) |
|---|---|
| SUPER_ADMIN | all (+11, existing rule: holds every permission) |
| ADMIN | all except `roles:manage, users:assign_roles, payouts:approve, payouts:process, settlements:approve, payout_accounts:verify, finance:manage_policies, finance:resolve_exceptions` (ADMIN cannot approve, process or verify money movement or change policy) |
| FINANCE | existing invoices/earnings/payouts + `settlements:read, settlements:approve, payouts:process, payout_accounts:verify, finance:manage_policies, finance:reconcile, finance:resolve_exceptions` (+7) |
| CUSTOMER | `invoices:read_own` (+1) |
| DRIVER | `payouts:read_own, payouts:request_own, payout_accounts:manage_own` (+3) |
| FLEET_PARTNER | the same three (+3) |
| OPERATIONS, SUPPORT, DISPATCHER | nothing new |

Totals: 9 roles, 125 permissions, 366 mappings (Phase 17: 9 / 114 / 335). The maker-checker is a *role-independent* rule applied in code and SQL. Whether FINANCE alone may both generate and approve is a business decision (D-FIN-27); today two different people are required.

Step-up (recent authentication) is declared on 18 operations: invoice and credit-note issue, invoice sequence creation, tax-policy and commission-version publication, supplier profile creation, earning reversal, settlement approve/cancel, payout approve/submit/resolve, destination verify/create/disable, exception resolution.

## Environment variables (all new, safe defaults; `.env.example` updated)
Flags (default `false`): `FINANCE_LEDGER_POSTING_ENABLED`, `FINANCE_INVOICING_ENABLED`, `FINANCE_EARNINGS_ENABLED`, `FINANCE_SETTLEMENT_ENABLED`, `FINANCE_SELF_PAYOUT_REQUESTS_ENABLED`, `PAYOUT_PROCESSING_ENABLED`, `PAYOUT_WORKER_ENABLED`, `PAYOUT_RECONCILIATION_ENABLED`.
Unset by design (business decisions; the two payout limits are mandatory for any payout activity, unset = blocked): `FINANCE_ROUNDING_MODE`, `FINANCE_COMPENSATION_MODEL`, `FINANCE_COMMISSION_BASIS`, `FINANCE_EARNING_HOLD_HOURS`, `FINANCE_MIN_PAYOUT_MINOR`, `FINANCE_MAX_PAYOUT_MINOR`.
Technical: `PAYOUT_PROVIDER` (`none` default | `mock`; `mock` rejected in production), `PAYOUT_LEASE_SECONDS` (120; must be ≥ timeout + 10 s), `PAYOUT_PROVIDER_TIMEOUT_MS` (15000), `PAYOUT_MAX_ATTEMPTS` (3), `PAYOUT_WORKER_INTERVAL_SECONDS` (30). Cross-checks: processing/worker need a provider; max ≥ min payout.
The application starts with everything off.

## Database (migration 45, `1796004500000-FinancialPlatform`)
* Seven tables: `financial_journals`, `financial_reconciliation_runs`, `financial_exceptions`, `tax_policy_versions`, `settlements`, `settlement_items`, `payout_provider_events`.
* Altered: `invoices` (policy link, creator/issuer, one-draft index, nullable number until issued + `issued_has_number` check), `credit_notes` (refund link, idempotency key, one-per-refund), both earnings tables (policy/beneficiary snapshots, journal ids), `financial_ledger_entries.journal_id` FK (legacy lines backfilled with headers), `payouts` (settlement, destination snapshot, idempotency key, attempts, lease, unknown-since, review fields, extra statuses, one-live-per-settlement), `payout_accounts` (identifier hash, verifier, live-identifier unique indexes).
* 12 functions and 15 triggers (all `SET search_path`, no SECURITY DEFINER): journal shape/balance, ledger-line guard, earning/payout/settlement/invoice transition guards, credit-note limit, document-child guard, payout-account immutability, reservation release.
* Measured: 45 migrations; 179 documented tables (172 + 7); 186 physical tables (179 + 7); 75 functions (63 + 12); 251 triggers (229 + 22, i.e. also the extended existing guards).
* `down()` **refuses** when any journal, issued document, settlement or payout exists (never drops financial records); with empty tables it reverts cleanly. Reverting after use requires a restore from a pre-migration backup.
* Locked hash updated with `npm run db:lock` (migrations 1–44 untouched).
