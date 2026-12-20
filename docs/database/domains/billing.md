# Billing, earnings and payouts

_Generated: 22 tables. See the [data dictionary](../data-dictionary.md) for every column._

## ERD

```mermaid
erDiagram
  billing_profiles {
    uuid id
    text profile_type
    uuid customer_id
    uuid fleet_partner_id
    varchar legal_name
    varchar gstin
    varchar pan
    citext email
  }
  commission_rules {
    uuid id
    varchar code
    varchar name
    text scope
    uuid fleet_partner_id
    uuid driver_id
    uuid service_type_id
    text status
  }
  commission_versions {
    uuid id
    uuid commission_rule_id
    int4 version_number
    text status
    int4 commission_bps
    int8 flat_fee_minor
    timestamptz effective_from
    timestamptz effective_until
  }
  credit_note_items {
    uuid id
    uuid credit_note_id
    uuid invoice_item_id
    int2 line_number
    varchar description
    int8 taxable_amount_minor
    int8 tax_minor
    timestamptz created_at
  }
  credit_notes {
    uuid id
    varchar credit_note_number
    uuid invoice_sequence_id
    int8 sequence_value
    uuid invoice_id
    text reason
    text status
    bpchar currency
  }
  driver_earnings {
    uuid id
    uuid driver_id
    uuid trip_id
    uuid trip_completion_id
    uuid commission_version_id
    int4 bill_version
    bpchar currency
    int8 gross_fare_minor
  }
  financial_journals {
    uuid id
    varchar journal_ref
    text classification
    varchar source_type
    uuid source_id
    varchar source_event_ref
    bpchar currency
    timestamptz effective_at
  }
  financial_ledger_entries {
    uuid id
    uuid journal_id
    text account_type
    uuid driver_id
    uuid fleet_partner_id
    uuid customer_id
    text entry_type
    text direction
  }
  fleet_partner_earnings {
    uuid id
    uuid fleet_partner_id
    uuid trip_id
    uuid driver_earning_id
    uuid commission_version_id
    int4 bill_version
    bpchar currency
    int8 gross_fare_minor
  }
  invoice_items {
    uuid id
    uuid invoice_id
    int2 line_number
    varchar description
    varchar hsn_sac_code
    numeric quantity
    int8 unit_amount_minor
    int8 taxable_amount_minor
  }
  invoice_sequences {
    uuid id
    varchar series_code
    bpchar financial_year
    varchar prefix
    int8 next_value
    timestamptz created_at
    timestamptz updated_at
  }
  invoice_tax_components {
    uuid id
    uuid invoice_id
    uuid invoice_item_id
    text tax_type
    int4 rate_bps
    int8 taxable_minor
    int8 tax_minor
    timestamptz created_at
  }
  invoices {
    uuid id
    varchar invoice_number
    uuid invoice_sequence_id
    int8 sequence_value
    uuid booking_id
    uuid customer_id
    uuid buyer_billing_profile_id
    uuid issuer_billing_profile_id
  }
  payout_accounts {
    uuid id
    uuid driver_id
    uuid fleet_partner_id
    text account_type
    varchar account_holder_name
    varchar bank_name
    varchar ifsc
    text account_number_encrypted
  }
  payout_items {
    uuid id
    uuid payout_id
    uuid driver_earning_id
    uuid fleet_partner_earning_id
    int8 amount_minor
    text status
    timestamptz created_at
  }
  payout_provider_events {
    uuid id
    varchar provider
    varchar provider_event_id
    uuid payout_id
    varchar event_type
    bpchar payload_sha256
    varchar outcome
    timestamptz created_at
  }
  payout_status_history {
    uuid id
    uuid payout_id
    text from_status
    text to_status
    uuid actor_user_id
    text reason
    timestamptz occurred_at
  }
  payout_transactions {
    uuid id
    uuid payout_id
    text direction
    int8 amount_minor
    bpchar currency
    text status
    varchar provider
    varchar provider_transaction_id
  }
  payouts {
    uuid id
    varchar payout_reference
    uuid payout_account_id
    int8 amount_minor
    bpchar currency
    text status
    date period_start
    date period_end
  }
  settlement_items {
    uuid id
    uuid settlement_id
    uuid driver_earning_id
    uuid fleet_partner_earning_id
    int8 amount_minor
    text status
    timestamptz created_at
  }
  settlements {
    uuid id
    varchar settlement_reference
    uuid driver_id
    uuid fleet_partner_id
    bpchar currency
    text status
    int8 total_minor
    int4 item_count
  }
  tax_policy_versions {
    uuid id
    int4 version_number
    text status
    uuid supplier_billing_profile_id
    text tax_mode
    jsonb components
    text rounding_mode
    timestamptz effective_from
  }
  commission_rules ||--o{ commission_versions : "commission_rule_id"
  credit_notes ||--o{ credit_note_items : "credit_note_id"
  invoice_items ||--o{ credit_note_items : "invoice_item_id"
  invoices ||--o{ credit_notes : "invoice_id"
  invoice_sequences ||--o{ credit_notes : "invoice_sequence_id"
  commission_versions ||--o{ driver_earnings : "commission_version_id"
  financial_journals ||--o{ driver_earnings : "journal_id"
  financial_journals ||--o{ driver_earnings : "reversal_journal_id"
  financial_journals ||--o{ financial_journals : "reversal_of_journal_id"
  financial_journals ||--o{ financial_ledger_entries : "journal_id"
  commission_versions ||--o{ fleet_partner_earnings : "commission_version_id"
  driver_earnings ||--o{ fleet_partner_earnings : "driver_earning_id"
  financial_journals ||--o{ fleet_partner_earnings : "journal_id"
  financial_journals ||--o{ fleet_partner_earnings : "reversal_journal_id"
  invoices ||--o{ invoice_items : "invoice_id"
  invoices ||--o{ invoice_tax_components : "invoice_id"
  invoice_items ||--o{ invoice_tax_components : "invoice_item_id"
  billing_profiles ||--o{ invoices : "buyer_billing_profile_id"
  invoice_sequences ||--o{ invoices : "invoice_sequence_id"
  billing_profiles ||--o{ invoices : "issuer_billing_profile_id"
  tax_policy_versions ||--o{ invoices : "tax_policy_version_id"
  driver_earnings ||--o{ payout_items : "driver_earning_id"
  fleet_partner_earnings ||--o{ payout_items : "fleet_partner_earning_id"
  payouts ||--o{ payout_items : "payout_id"
  payouts ||--o{ payout_provider_events : "payout_id"
  payouts ||--o{ payout_status_history : "payout_id"
  payouts ||--o{ payout_transactions : "payout_id"
  financial_journals ||--o{ payouts : "journal_id"
  payout_accounts ||--o{ payouts : "payout_account_id"
  settlements ||--o{ payouts : "settlement_id"
  driver_earnings ||--o{ settlement_items : "driver_earning_id"
  fleet_partner_earnings ||--o{ settlement_items : "fleet_partner_earning_id"
  settlements ||--o{ settlement_items : "settlement_id"
  billing_profiles ||--o{ tax_policy_versions : "supplier_billing_profile_id"
```

## Tables

| Table | Kind | Purpose |
|---|---|---|
| `billing_profiles` | master | Legal/tax identity used on invoices: the platform issuer, a customer, or a fleet partner. |
| `commission_rules` | configuration | Commission rule envelopes (default, per partner, per driver). No rates are seeded. |
| `commission_versions` | configuration | Effective-dated, immutable-once-published commission parameters. |
| `credit_note_items` | historical | Credit note lines. |
| `credit_notes` | transactional | Credit notes against an issued invoice. Immutable once issued. |
| `driver_earnings` | transactional | Per-trip driver earning snapshot; unique per (driver, trip, bill version) so repeated completion cannot duplicate earnings. |
| `financial_journals` | audit | Journal headers of the financial ledger: one row per atomic posting, with its source, idempotency reference and optional reversal link. Lines are financial_ledger_entries. |
| `financial_ledger_entries` | audit | Append-only single-entry sub-ledger with explicit debit/credit and journal grouping. Each journal must balance at commit (deferred trigger). |
| `fleet_partner_earnings` | transactional | Per-trip fleet partner earning snapshot. |
| `invoice_items` | historical | Invoice line items (immutable). |
| `invoice_sequences` | configuration | Gap-free per-series, per-financial-year counters. Allocate with fn_next_invoice_number (row lock). |
| `invoice_tax_components` | historical | Tax breakdown (CGST/SGST/IGST/cess) per invoice or item. |
| `invoices` | transactional | Issued tax documents. Immutable once issued; corrections go through credit notes. |
| `payout_accounts` | master | Beneficiary accounts. Account numbers / UPI IDs are encrypted and excluded from default selection. |
| `payout_items` | association | Earnings included in a payout. An earning can be in at most one included payout. |
| `payout_provider_events` | integration | Replay protection and audit of payout provider callbacks/status polls: one row per provider event id. Only a hash of the payload is kept. |
| `payout_status_history` | historical | Append-only payout status transitions. |
| `payout_transactions` | transactional | Provider payout executions (outbound money movement). |
| `payouts` | transactional | Payout requests with maker-checker approval. |
| `settlement_items` | association | Earnings included in a settlement. An earning can be in at most one ACTIVE settlement (partial unique indexes). |
| `settlements` | transactional | A settlement groups the available earnings of ONE beneficiary that are proposed for payment. Approval is maker-checker and freezes the amount. |
| `tax_policy_versions` | configuration | Effective-dated, immutable-once-published tax presentation policy for invoices. No rates live here: tax amounts come from the booking's frozen quote; the policy only says how they are split into components and rounded. No version is seeded. |

## Cross-domain references

- `billing_profiles` references `customer_profiles`
- `billing_profiles` references `fleet_partners`
- `commission_rules` references `driver_profiles`
- `commission_rules` references `fleet_partners`
- `commission_rules` references `service_types`
- `commission_versions` references `users`
- `credit_notes` references `refunds`
- `credit_notes` references `stored_files`
- `credit_notes` references `users`
- `driver_earnings` references `driver_profiles`
- `driver_earnings` references `trip_completion_records`
- `driver_earnings` references `trips`
- `financial_journals` references `users`
- `financial_ledger_entries` references `bookings`
- `financial_ledger_entries` references `customer_profiles`
- `financial_ledger_entries` references `driver_profiles`
- `financial_ledger_entries` references `fleet_partners`
- `financial_ledger_entries` references `trips`
- `fleet_partner_earnings` references `fleet_partners`
- `fleet_partner_earnings` references `trips`
- `invoices` references `bookings`
- `invoices` references `customer_profiles`
- `invoices` references `stored_files`
- `invoices` references `users`
- `payout_accounts` references `driver_profiles`
- `payout_accounts` references `fleet_partners`
- `payout_accounts` references `users`
- `payout_status_history` references `users`
- `payouts` references `users`
- `settlements` references `driver_profiles`
- `settlements` references `fleet_partners`
- `settlements` references `users`
- `tax_policy_versions` references `users`

## Database-enforced invariants

- `commission_versions`: exclusion `ex_commission_versions_no_overlap_published`
- `commission_versions`: trigger `trg_commission_versions_locked`
- `credit_note_items`: trigger `trg_credit_note_items_append_only`
- `credit_note_items`: trigger `trg_credit_note_items_draft_only`
- `credit_notes`: trigger `trg_credit_notes_limit`
- `credit_notes`: trigger `trg_credit_notes_locked`
- `credit_notes`: trigger `trg_credit_notes_no_delete`
- `driver_earnings`: trigger `trg_driver_earnings_guard`
- `driver_earnings`: trigger `trg_driver_earnings_no_delete`
- `financial_journals`: trigger `trg_financial_journals_append_only`
- `financial_journals`: trigger `trg_financial_journals_shape`
- `financial_ledger_entries`: trigger `trg_financial_ledger_entries_append_only`
- `financial_ledger_entries`: trigger `trg_financial_ledger_entries_guard`
- `financial_ledger_entries`: trigger `trg_ledger_journal_balance`
- `fleet_partner_earnings`: trigger `trg_fleet_partner_earnings_guard`
- `fleet_partner_earnings`: trigger `trg_fleet_partner_earnings_no_delete`
- `invoice_items`: trigger `trg_invoice_items_append_only`
- `invoice_items`: trigger `trg_invoice_items_draft_only`
- `invoice_tax_components`: trigger `trg_invoice_tax_components_append_only`
- `invoice_tax_components`: trigger `trg_invoice_tax_components_draft_only`
- `invoices`: trigger `trg_invoices_locked`
- `invoices`: trigger `trg_invoices_no_delete`
- `invoices`: trigger `trg_invoices_transition`
- `payout_accounts`: trigger `trg_payout_accounts_guard`
- `payout_provider_events`: trigger `trg_payout_provider_events_append_only`
- `payout_status_history`: trigger `trg_payout_status_history_append_only`
- `payout_transactions`: trigger `trg_payout_transactions_no_delete`
- `payouts`: trigger `trg_payouts_guard`
- `payouts`: trigger `trg_payouts_no_delete`
- `payouts`: trigger `trg_payouts_release_items`
- `settlement_items`: trigger `trg_settlement_items_guard`
- `settlements`: trigger `trg_settlements_guard`
- `settlements`: trigger `trg_settlements_no_delete`
- `settlements`: trigger `trg_settlements_release_items`
- `tax_policy_versions`: exclusion `ex_tax_policy_versions_no_overlap_published`
- `tax_policy_versions`: trigger `trg_tax_policy_versions_locked`
