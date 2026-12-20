# Earnings, settlements, payouts and reconciliation

## Commission policy
`commission_rules` (scope default | fleet_partner | driver, optional service type) with `commission_versions` (basis points + optional flat fee, effective dates, draft → published, immutable once published). Resolution order: driver > fleet partner > default, service-type match first. **Nothing is seeded and there is no default rate.** Publication needs `finance:manage_policies` + step-up.

## Earning recognition (`POST /admin/finance/earnings/recognize`)
Requires `FINANCE_EARNINGS_ENABLED`, `FINANCE_COMPENSATION_MODEL` (`driver_direct` | `owner_beneficiary`), `FINANCE_COMMISSION_BASIS`, `FINANCE_ROUNDING_MODE` and a published policy — otherwise **422 + a financial exception, and no earning (never zero)**. A completed trip is required. **Exactly one beneficiary** is chosen from the trip's driver and vehicle owner (so the driver and the partner can never both earn). Advisory lock per trip; unique per (beneficiary, trip, bill version); stores `policy_snapshot` and `beneficiary_snapshot` (so later policy or ownership changes never rewrite history); posts a journal when ledger posting is enabled.

`release` makes pending earnings available only after `FINANCE_EARNING_HOLD_HOURS` (unset ⇒ refused) and not while the booking has an open/completed refund. `reverse` (step-up) reverses an unsettled earning with a mirror journal; a **settled** earning is never clawed back automatically: 422 `SETTLED_EARNING_RECOVERY_BLOCKED` + exception (D-FIN-21). Balances: pending / on hold / available / reserved / paid, derived from the rows.

## Settlements
Generate (staff, `FINANCE_SETTLEMENT_ENABLED`) groups a beneficiary's *available* earnings using `FOR UPDATE SKIP LOCKED`; an earning is in at most one active settlement (partial unique indexes); `FINANCE_MIN_PAYOUT_MINOR` and `FINANCE_MAX_PAYOUT_MINOR` are mandatory: generation is blocked (422 `PAYOUT_LIMITS_UNCONFIGURED`) until both are configured. Approve = **maker-checker** (not the generator; step-up). Reject/cancel release the earnings. Totals are immutable after approval. There is no schedule (D-FIN-16).

## Payout destinations
Bank or UPI only. Identifier encrypted with the existing sensitive-data service, blind index `identifier_hash` (unique per live identifier per owner), masked everywhere (`********1234` / `****@…`), never logged, never in outbox payloads. Immutable once created (register a new one); creating or disabling needs step-up. **Verified by staff only (never the owner)** with step-up. Disabling a destination cancels its unsubmitted payouts; a processing payout re-checks the destination right before the provider call.

## Payout workflow and state machine
`requested → under_review → approved → submitted → processing → completed | failed`; side states `accepted`, `processing_unknown`, `reconciliation_required`, `rejected`, `cancelled`. Enforced by `fn_check_payout_change` (database) and the service: requester can never review/approve/resolve their own payout (also checked in SQL), terminal states are final, amount/destination/requester/settlement are immutable. The reservation is the `payout_items` rows (`included`) created with the payout, unique per earning and one live payout per settlement ⇒ concurrent requests cannot over-reserve. SUPER_ADMIN has no special bypass in the services.

## Provider abstraction and worker reliability
`PayoutProvider` (initiate, status by idempotency key). Implemented: **Disabled** (default, sends nothing) and a deterministic **Mock** (idempotent per key; scriptable success/accept/fail/retryable/timeouts). `PAYOUT_PROVIDER=mock` is refused in production. There is **no live provider and no public webhook**; `handleProviderEvent` is an internal, replay-safe entry point for a future signed webhook.
* Claim: `status='submitted'`, eligibility re-check, `attempt_count+1`, lease (`locked_until`) in a short transaction; the provider is then called **outside** any transaction with a timeout; the result is written only if `(status=processing AND attempt_count=claimed attempt)` (fence) ⇒ stale workers change nothing.
* Idempotency key `sb-payout-<ref>` is stable across attempts.
* Provider says accepted ⇒ `accepted`; retryable ⇒ back to `submitted` within `PAYOUT_MAX_ATTEMPTS`; definitive failure ⇒ released reservation; **timeout/ambiguous ⇒ `processing_unknown`, never retried automatically**; an expired lease is swept to `processing_unknown` (+ exception). Reconciliation asks the provider with the *same key* and never re-sends; if the provider does not know the key the payout stays for human `resolve` (staff, not requester, step-up, note required).
* Callbacks: unique `(provider, event id)`; terminal states never regress; unknown keys ignored.
* Provider acceptance followed by a database failure is handled by the lease sweep + status lookup; this exact injection is **not covered by an automated test** (deferred).
* `PayoutWorker` starts only when `PAYOUT_WORKER_ENABLED` **and** processing is enabled **and** a provider is available; unref'd interval, cleared on shutdown.

## Reconciliation
`POST /admin/finance/reconciliation/runs` runs bounded (≤200 per check) read-only checks: obligation vs final bill, final bill vs invoice, invoices vs credit notes, earnings without policy, duplicate/mismatched beneficiaries, settlement vs earning totals, payout reservations vs settlements, unknown/stuck payouts, unbalanced journals, refund exposure on unsettled earnings, and others (13 checks). Offenders raise idempotent `financial_exceptions` (dedupe key). The only protective side effect is putting a pending/available earning with refund exposure **on hold**. Exceptions are resolved/dismissed with a note and an adjustment reference (step-up, `finance:resolve_exceptions`); resolving changes no amount.
