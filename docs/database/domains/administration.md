# Administration, audit, CMS and settings

_Generated: 10 tables. See the [data dictionary](../data-dictionary.md) for every column._

## ERD

```mermaid
erDiagram
  administrative_notes {
    uuid id
    uuid author_user_id
    uuid booking_id
    uuid customer_id
    uuid driver_id
    uuid vehicle_id
    uuid fleet_partner_id
    uuid support_ticket_id
  }
  audit_logs {
    uuid id
    uuid actor_user_id
    _text actor_roles
    varchar action
    varchar entity_type
    varchar entity_id
    varchar correlation_id
    jsonb before_values
  }
  cms_page_versions {
    uuid id
    uuid page_id
    int4 version_number
    varchar language
    varchar title
    text body
    uuid legal_document_id
    text status
  }
  cms_pages {
    uuid id
    varchar slug
    text page_type
    text status
    timestamptz created_at
    timestamptz updated_at
    timestamptz deleted_at
  }
  enquiries {
    uuid id
    varchar enquiry_number
    varchar full_name
    citext email
    varchar phone
    uuid service_type_id
    varchar pickup_text
    varchar drop_text
  }
  enquiry_status_history {
    uuid id
    uuid enquiry_id
    text from_status
    text to_status
    text note
    timestamptz follow_up_at
    uuid changed_by
    timestamptz occurred_at
  }
  file_access_records {
    uuid id
    uuid file_id
    uuid accessed_by
    text access_type
    inet ip_address
    varchar correlation_id
    timestamptz occurred_at
  }
  setting_versions {
    uuid id
    uuid setting_id
    int4 version_number
    jsonb value
    timestamptz effective_from
    timestamptz effective_until
    tstzrange validity
    uuid changed_by
  }
  stored_files {
    uuid id
    text storage_provider
    varchar storage_key
    varchar original_filename
    varchar mime_type
    int8 size_bytes
    bpchar sha256
    text category
  }
  system_settings {
    uuid id
    varchar setting_key
    text scope
    uuid service_area_id
    text value_type
    bool is_feature_flag
    text description
    timestamptz created_at
  }
  cms_pages ||--o{ cms_page_versions : "page_id"
  enquiries ||--o{ enquiry_status_history : "enquiry_id"
  stored_files ||--o{ file_access_records : "file_id"
  system_settings ||--o{ setting_versions : "setting_id"
```

## Tables

| Table | Kind | Purpose |
|---|---|---|
| `administrative_notes` | historical | Staff-only notes attached to exactly one explicit subject (no polymorphic references). |
| `audit_logs` | audit | Append-only administrative/sensitive-action audit trail. Top-level secret keys are rejected by CHECK. entity_id is deliberately not a FK (audited rows may be anywhere). |
| `cms_page_versions` | historical | Versioned page content. Policy pages may reference a legal document instead of duplicating text. |
| `cms_pages` | master | CMS page shells (slug + type). Content lives in versions. |
| `enquiries` | transactional | Public travel enquiries captured from website/app/phone. |
| `enquiry_status_history` | historical | Append-only follow-up and status history of an enquiry. |
| `file_access_records` | audit | Append-only log of access to stored files (no public paths are ever issued). |
| `setting_versions` | historical | Append-only effective-dated values of a setting. Non-overlapping validity per setting. |
| `stored_files` | master | Metadata for files held in private storage. Binary content is never stored in PostgreSQL. |
| `system_settings` | configuration | Typed configuration keys and feature flags. Application secrets are rejected by CHECK. |

## Cross-domain references

- `administrative_notes` references `bookings`
- `administrative_notes` references `customer_profiles`
- `administrative_notes` references `driver_profiles`
- `administrative_notes` references `fleet_partners`
- `administrative_notes` references `support_tickets`
- `administrative_notes` references `users`
- `administrative_notes` references `vehicles`
- `audit_logs` references `users`
- `cms_page_versions` references `legal_documents`
- `cms_page_versions` references `users`
- `enquiries` references `bookings`
- `enquiries` references `service_types`
- `enquiries` references `users`
- `enquiry_status_history` references `users`
- `file_access_records` references `users`
- `setting_versions` references `users`
- `stored_files` references `users`
- `system_settings` references `service_areas`

## Database-enforced invariants

- `administrative_notes`: trigger `trg_administrative_notes_append_only`
- `audit_logs`: trigger `trg_audit_logs_append_only`
- `cms_page_versions`: trigger `trg_cms_page_versions_locked`
- `enquiry_status_history`: trigger `trg_enquiry_status_history_append_only`
- `file_access_records`: trigger `trg_file_access_records_append_only`
- `setting_versions`: exclusion `ex_setting_versions_no_overlap`
- `setting_versions`: trigger `trg_setting_versions_append_only`
- `stored_files`: trigger `trg_stored_files_guard`
