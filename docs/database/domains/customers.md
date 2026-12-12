# Customers, addresses and consent

_Generated: 7 tables. See the [data dictionary](../data-dictionary.md) for every column._

## ERD

```mermaid
erDiagram
  account_deletion_requests {
    uuid id
    uuid user_id
    text status
    timestamptz requested_at
    timestamptz scheduled_for
    timestamptz completed_at
    uuid decided_by
    text reason
  }
  consent_records {
    uuid id
    uuid user_id
    uuid legal_document_id
    text action
    text source
    inet ip_address
    text user_agent
    timestamptz occurred_at
  }
  customer_addresses {
    uuid id
    uuid customer_id
    text label
    varchar custom_label
    varchar line1
    varchar line2
    varchar landmark
    varchar city
  }
  customer_preferences {
    uuid customer_id
    varchar language
    bool analytics_opt_in
    bool location_sharing_opt_in
    text default_trip_type
    timestamptz created_at
    timestamptz updated_at
  }
  customer_profiles {
    uuid id
    uuid user_id
    text profile_status
    varchar alternate_contact_name
    varchar alternate_contact_phone
    date date_of_birth
    bool marketing_opt_in
    timestamptz deletion_requested_at
  }
  customer_status_history {
    uuid id
    uuid customer_id
    text from_status
    text to_status
    text reason
    uuid changed_by
    timestamptz occurred_at
  }
  legal_documents {
    uuid id
    text doc_type
    varchar version
    varchar language
    varchar title
    text content
    text status
    timestamptz effective_from
  }
  legal_documents ||--o{ consent_records : "legal_document_id"
  customer_profiles ||--o{ customer_addresses : "customer_id"
  customer_profiles ||--o{ customer_preferences : "customer_id"
  customer_profiles ||--o{ customer_status_history : "customer_id"
```

## Tables

| Table | Kind | Purpose |
|---|---|---|
| `account_deletion_requests` | transactional | Account deletion / erasure requests (CUS-10), subject to record-retention obligations. |
| `consent_records` | audit | Append-only consent grants and withdrawals against a specific legal document version. |
| `customer_addresses` | master | Saved customer addresses with validated coordinates. |
| `customer_preferences` | configuration | Language and privacy preferences. Notification channel preferences live in notification_preferences. |
| `customer_profiles` | master | Customer domain profile linked 1:1 to a centralised user. No credentials stored here. |
| `customer_status_history` | historical | Append-only history of customer account status changes. |
| `legal_documents` | master | Versioned legal texts (terms, privacy, cancellation policy, consents). Reused by CMS policy pages. |

## Cross-domain references

- `account_deletion_requests` references `users`
- `consent_records` references `users`
- `customer_profiles` references `stored_files`
- `customer_profiles` references `users`
- `customer_status_history` references `users`
- `legal_documents` references `users`

## Database-enforced invariants

- `consent_records`: trigger `trg_consent_records_append_only`
- `customer_status_history`: trigger `trg_customer_status_history_append_only`
- `legal_documents`: exclusion `ex_legal_documents_no_overlapping_published`
- `legal_documents`: trigger `trg_legal_documents_locked`
