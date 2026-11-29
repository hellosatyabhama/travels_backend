# Support, safety and reviews

_Generated: 13 tables. See the [data dictionary](../data-dictionary.md) for every column._

## ERD

```mermaid
erDiagram
  emergency_contacts {
    uuid id
    uuid user_id
    varchar full_name
    varchar relationship
    varchar phone
    bool is_primary
    timestamptz created_at
    timestamptz updated_at
  }
  review_moderation_history {
    uuid id
    uuid review_id
    text from_status
    text to_status
    uuid actor_user_id
    text reason
    timestamptz occurred_at
  }
  review_responses {
    uuid id
    uuid review_id
    uuid responder_user_id
    text body
    timestamptz created_at
  }
  reviews {
    uuid id
    uuid booking_id
    uuid trip_id
    uuid reviewer_user_id
    text review_target
    uuid driver_id
    int2 rating
    _text tags
  }
  safety_incident_events {
    uuid id
    uuid safety_incident_id
    text event_type
    uuid actor_user_id
    text notes
    timestamptz occurred_at
  }
  safety_incidents {
    uuid id
    uuid booking_id
    uuid trip_id
    uuid reported_by
    text incident_type
    text severity
    text status
    geometry location
  }
  sos_alerts {
    uuid id
    uuid user_id
    uuid trip_id
    uuid booking_id
    geometry location
    text status
    timestamptz triggered_at
    uuid acknowledged_by
  }
  support_categories {
    uuid id
    varchar code
    varchar name
    text default_priority
    bool requires_booking
    int2 display_order
    text status
    timestamptz created_at
  }
  support_ticket_assignments {
    uuid id
    uuid ticket_id
    uuid assigned_to
    uuid assigned_by
    timestamptz assigned_at
    timestamptz unassigned_at
  }
  support_ticket_attachments {
    uuid id
    uuid ticket_id
    uuid message_id
    uuid file_id
    uuid uploaded_by
    timestamptz created_at
  }
  support_ticket_messages {
    uuid id
    uuid ticket_id
    uuid author_user_id
    text body
    bool is_internal
    timestamptz created_at
  }
  support_ticket_status_history {
    uuid id
    uuid ticket_id
    text from_status
    text to_status
    uuid actor_user_id
    text reason
    timestamptz occurred_at
  }
  support_tickets {
    uuid id
    varchar ticket_number
    uuid requester_user_id
    text requester_type
    uuid booking_id
    uuid payment_order_id
    uuid trip_id
    uuid category_id
  }
  reviews ||--o{ review_moderation_history : "review_id"
  reviews ||--o{ review_responses : "review_id"
  safety_incidents ||--o{ safety_incident_events : "safety_incident_id"
  safety_incidents ||--o{ sos_alerts : "safety_incident_id"
  support_tickets ||--o{ support_ticket_assignments : "ticket_id"
  support_ticket_messages ||--o{ support_ticket_attachments : "message_id"
  support_tickets ||--o{ support_ticket_attachments : "ticket_id"
  support_tickets ||--o{ support_ticket_messages : "ticket_id"
  support_tickets ||--o{ support_ticket_status_history : "ticket_id"
  support_categories ||--o{ support_tickets : "category_id"
```

## Tables

| Table | Kind | Purpose |
|---|---|---|
| `emergency_contacts` | master | Emergency contacts of any platform user (customers and drivers share this single table). |
| `review_moderation_history` | historical | Append-only review moderation trail. |
| `review_responses` | transactional | Staff/driver responses to reviews. |
| `reviews` | transactional | Ratings/reviews tied to a completed booking. One review per booking, reviewer and target. |
| `safety_incident_events` | historical | Append-only event timeline of a safety incident. |
| `safety_incidents` | transactional | Safety incidents (always highest operational priority). |
| `sos_alerts` | event | SOS triggers with location snapshot. Response workflow is operational, not guaranteed emergency response. |
| `support_categories` | configuration | Support ticket categories. Seeded reference data. |
| `support_ticket_assignments` | historical | Assignment history of tickets; at most one active assignment. |
| `support_ticket_attachments` | association | Files attached to a ticket (explicit FKs, no polymorphism). |
| `support_ticket_messages` | historical | Append-only ticket conversation including internal notes. |
| `support_ticket_status_history` | historical | Append-only ticket status transitions. |
| `support_tickets` | transactional | Support tickets for customers, drivers and partners, optionally linked to booking/payment/trip. |

## Cross-domain references

- `emergency_contacts` references `users`
- `review_moderation_history` references `users`
- `review_responses` references `users`
- `reviews` references `bookings`
- `reviews` references `driver_profiles`
- `reviews` references `trips`
- `reviews` references `users`
- `safety_incident_events` references `users`
- `safety_incidents` references `bookings`
- `safety_incidents` references `trips`
- `safety_incidents` references `users`
- `sos_alerts` references `bookings`
- `sos_alerts` references `trips`
- `sos_alerts` references `users`
- `support_ticket_assignments` references `users`
- `support_ticket_attachments` references `stored_files`
- `support_ticket_attachments` references `users`
- `support_ticket_messages` references `users`
- `support_ticket_status_history` references `users`
- `support_tickets` references `bookings`
- `support_tickets` references `payment_orders`
- `support_tickets` references `trips`
- `support_tickets` references `users`

## Database-enforced invariants

- `review_moderation_history`: trigger `trg_review_moderation_history_append_only`
- `reviews`: trigger `trg_reviews_eligibility`
- `safety_incident_events`: trigger `trg_safety_incident_events_append_only`
- `support_ticket_messages`: trigger `trg_support_ticket_messages_append_only`
- `support_ticket_status_history`: trigger `trg_support_ticket_status_history_append_only`
