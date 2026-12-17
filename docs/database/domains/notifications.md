# Notifications

_Generated: 9 tables. See the [data dictionary](../data-dictionary.md) for every column._

## ERD

```mermaid
erDiagram
  device_tokens {
    uuid id
    uuid user_id
    text platform
    text token
    varchar device_id
    varchar app_version
    timestamptz last_seen_at
    timestamptz revoked_at
  }
  notification_delivery_attempts {
    uuid id
    uuid notification_id
    int4 attempt_number
    varchar provider
    varchar provider_reference
    text status
    varchar error_code
    text error_message
  }
  notification_event_ledger {
    uuid outbox_event_id
    varchar event_type
    text outcome
    int4 notifications_created
    int4 attempts
    timestamptz next_attempt_at
    varchar last_error_code
    timestamptz processed_at
  }
  notification_events {
    uuid id
    uuid notification_id
    text event_type
    timestamptz occurred_at
    jsonb metadata
  }
  notification_orchestrator_state {
    int2 id
    timestamptz activated_at
    timestamptz scan_from
    timestamptz created_at
    timestamptz updated_at
  }
  notification_preferences {
    uuid id
    uuid user_id
    varchar event_category
    text channel
    bool is_enabled
    timestamptz created_at
    timestamptz updated_at
  }
  notification_template_versions {
    uuid id
    uuid template_id
    int4 version_number
    varchar language
    varchar subject
    text body
    text status
    timestamptz published_at
  }
  notification_templates {
    uuid id
    varchar code
    varchar event_type
    text channel
    varchar name
    text status
    timestamptz created_at
    timestamptz updated_at
  }
  notifications {
    uuid id
    uuid user_id
    varchar event_type
    text channel
    uuid template_version_id
    varchar title
    text body
    jsonb data
  }
  notifications ||--o{ notification_delivery_attempts : "notification_id"
  notifications ||--o{ notification_events : "notification_id"
  notification_templates ||--o{ notification_template_versions : "template_id"
  notification_template_versions ||--o{ notifications : "template_version_id"
```

## Tables

| Table | Kind | Purpose |
|---|---|---|
| `device_tokens` | master | Registered push device tokens; revoked rather than deleted. |
| `notification_delivery_attempts` | transactional | Per-attempt delivery results and provider references (safe retries). |
| `notification_event_ledger` | transactional | One row per outbox event handled by the notification orchestrator (idempotent processing marker, retry state for poison events). |
| `notification_events` | event | Append-only lifecycle events of a notification (queued, delivered, opened ...). |
| `notification_orchestrator_state` | configuration | Single-row activation boundary and scan window of the notification orchestrator (no historical replay). |
| `notification_preferences` | configuration | Per-user channel preferences by event category. |
| `notification_template_versions` | configuration | Localised, versioned template bodies. At most one published version per template and language. |
| `notification_templates` | configuration | Template definitions per event and channel. Seeded definitions; content lives in versions. |
| `notifications` | transactional | Notification instances per recipient and channel. dedupe_key prevents duplicate sends. |

## Cross-domain references

- `device_tokens` references `user_sessions`
- `device_tokens` references `users`
- `notification_event_ledger` references `outbox_events`
- `notification_preferences` references `users`
- `notification_template_versions` references `users`
- `notifications` references `bookings`
- `notifications` references `outbox_events`
- `notifications` references `trips`
- `notifications` references `users`

## Database-enforced invariants

- `notification_events`: trigger `trg_notification_events_append_only`
- `notification_template_versions`: trigger `trg_notification_template_versions_locked`
- `notifications`: trigger `trg_notifications_transition`
