# Bookings, changes and cancellations

_Generated: 16 tables. See the [data dictionary](../data-dictionary.md) for every column._

## ERD

```mermaid
erDiagram
  booking_adjustments {
    uuid id
    uuid booking_id
    uuid change_request_id
    text adjustment_type
    int8 amount_minor
    bpchar currency
    text reason
    uuid created_by
  }
  booking_cancellations {
    uuid id
    uuid booking_id
    text reason_code
    text reason_detail
    uuid cancelled_by
    text cancelled_by_type
    uuid policy_version_id
    numeric hours_before_pickup
  }
  booking_change_history {
    uuid id
    uuid change_request_id
    text from_status
    text to_status
    text actor_type
    uuid actor_user_id
    text reason
    timestamptz occurred_at
  }
  booking_change_items {
    uuid id
    uuid change_request_id
    text item_type
    jsonb old_value
    jsonb new_value
    timestamptz created_at
  }
  booking_change_requests {
    uuid id
    uuid booking_id
    uuid requested_by
    text requested_by_type
    text change_type
    text status
    uuid new_quote_id
    bool requires_approval
  }
  booking_contacts {
    uuid id
    uuid booking_id
    text contact_role
    varchar full_name
    varchar phone
    citext email
    timestamptz created_at
    timestamptz updated_at
  }
  booking_fare_components {
    uuid id
    uuid booking_id
    uuid pricing_component_id
    uuid source_quote_component_id
    text line_kind
    text charge_status
    bool counts_toward_total
    varchar description
  }
  booking_notes {
    uuid id
    uuid booking_id
    uuid author_user_id
    text visibility
    text note
    timestamptz created_at
  }
  booking_passengers {
    uuid id
    uuid booking_id
    varchar full_name
    text age_group
    varchar phone
    bool is_lead
    timestamptz created_at
    timestamptz updated_at
  }
  booking_policy_snapshots {
    uuid id
    uuid booking_id
    uuid policy_version_id
    text policy_type
    jsonb snapshot
    timestamptz accepted_at
    uuid accepted_by
    timestamptz created_at
  }
  booking_requirements {
    uuid id
    uuid booking_id
    text requirement_type
    text details
    timestamptz created_at
    timestamptz updated_at
  }
  booking_reschedule_requests {
    uuid id
    uuid change_request_id
    uuid original_reservation_id
    uuid new_hold_id
    timestamptz original_start_at
    timestamptz original_end_at
    timestamptz new_start_at
    timestamptz new_end_at
  }
  booking_status_history {
    uuid id
    uuid booking_id
    text from_status
    text to_status
    text actor_type
    uuid actor_user_id
    text reason
    varchar correlation_id
  }
  booking_stops {
    uuid id
    uuid booking_id
    int2 stop_sequence
    text stop_type
    uuid place_id
    text address
    geometry location
    timestamptz planned_at
  }
  bookings {
    uuid id
    varchar booking_number
    uuid customer_id
    uuid created_by_user_id
    uuid quote_id
    uuid service_type_id
    uuid service_area_id
    uuid vehicle_category_id
  }
  cancellation_charges {
    uuid id
    uuid cancellation_id
    text charge_type
    int8 amount_minor
    varchar description
    uuid source_rule_id
    timestamptz created_at
  }
  bookings ||--o{ booking_adjustments : "booking_id"
  booking_change_requests ||--o{ booking_adjustments : "change_request_id"
  bookings ||--o{ booking_cancellations : "booking_id"
  booking_change_requests ||--o{ booking_change_history : "change_request_id"
  booking_change_requests ||--o{ booking_change_items : "change_request_id"
  bookings ||--o{ booking_change_requests : "booking_id"
  bookings ||--o{ booking_contacts : "booking_id"
  bookings ||--o{ booking_fare_components : "booking_id"
  bookings ||--o{ booking_notes : "booking_id"
  bookings ||--o{ booking_passengers : "booking_id"
  bookings ||--o{ booking_policy_snapshots : "booking_id"
  bookings ||--o{ booking_requirements : "booking_id"
  booking_change_requests ||--o{ booking_reschedule_requests : "change_request_id"
  bookings ||--o{ booking_status_history : "booking_id"
  bookings ||--o{ booking_stops : "booking_id"
  booking_cancellations ||--o{ cancellation_charges : "cancellation_id"
```

## Tables

| Table | Kind | Purpose |
|---|---|---|
| `booking_adjustments` | historical | Signed monetary adjustments layered on top of the immutable booking snapshot. |
| `booking_cancellations` | transactional | One cancellation per booking with policy version, fee and refund eligibility. |
| `booking_change_history` | historical | Append-only lifecycle of change requests. |
| `booking_change_items` | transactional | Field-level before/after values of a change request. |
| `booking_change_requests` | transactional | Customer/staff change requests. The original booking and reservation stay valid until the change is applied. |
| `booking_contacts` | transactional | Operational contacts for pick-up / drop-off / billing. |
| `booking_fare_components` | historical | Immutable fare snapshot lines copied from the accepted quote. |
| `booking_notes` | historical | Append-only notes on a booking (internal or customer-visible). |
| `booking_passengers` | transactional | Passengers travelling on a booking (one lead passenger). |
| `booking_policy_snapshots` | historical | Policy rules exactly as accepted by the customer at booking time. |
| `booking_requirements` | transactional | Special requirements requested for a booking. |
| `booking_reschedule_requests` | transactional | Reschedule specifics. The replacement hold is secured before the original reservation is released. |
| `booking_status_history` | historical | Append-only booking state transitions with responsible actor (BKG-02). |
| `booking_stops` | transactional | Ordered pick-up, intermediate and drop stops of a booking. |
| `bookings` | transactional | Booking aggregate root. Booking state only: payment, assignment and trip states live in their own tables. |
| `cancellation_charges` | historical | Itemised cancellation charges (policy fee, retained platform fee, tax). |

## Cross-domain references

- `booking_adjustments` references `users`
- `booking_cancellations` references `policy_versions`
- `booking_cancellations` references `users`
- `booking_change_history` references `users`
- `booking_change_requests` references `quotes`
- `booking_change_requests` references `users`
- `booking_fare_components` references `pricing_components`
- `booking_fare_components` references `quote_fare_components`
- `booking_notes` references `users`
- `booking_policy_snapshots` references `policy_versions`
- `booking_policy_snapshots` references `users`
- `booking_reschedule_requests` references `inventory_holds`
- `booking_reschedule_requests` references `inventory_reservations`
- `booking_status_history` references `users`
- `booking_stops` references `places`
- `bookings` references `customer_profiles`
- `bookings` references `policy_versions`
- `bookings` references `quotes`
- `bookings` references `service_areas`
- `bookings` references `service_types`
- `bookings` references `tariff_versions`
- `bookings` references `users`
- `bookings` references `vehicle_categories`
- `cancellation_charges` references `cancellation_policy_rules`

## Database-enforced invariants

- `booking_adjustments`: trigger `trg_booking_adjustments_append_only`
- `booking_change_history`: trigger `trg_booking_change_history_append_only`
- `booking_change_items`: trigger `trg_booking_change_items_append_only`
- `booking_fare_components`: trigger `trg_booking_fare_components_append_only`
- `booking_notes`: trigger `trg_booking_notes_append_only`
- `booking_policy_snapshots`: trigger `trg_booking_policy_snapshots_append_only`
- `booking_status_history`: trigger `trg_booking_status_history_append_only`
- `bookings`: trigger `trg_bookings_capacity`
- `bookings`: trigger `trg_bookings_commercial`
- `bookings`: trigger `trg_bookings_fare_totals`
- `bookings`: trigger `trg_bookings_match_quote`
- `bookings`: trigger `trg_bookings_no_delete`
- `bookings`: trigger `trg_bookings_snapshot_immutable`
- `bookings`: trigger `trg_bookings_terminal`
- `cancellation_charges`: trigger `trg_cancellation_charges_append_only`
