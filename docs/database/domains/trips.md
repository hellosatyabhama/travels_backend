# Dispatch, trips and tracking

_Generated: 13 tables. See the [data dictionary](../data-dictionary.md) for every column._

## ERD

```mermaid
erDiagram
  assignment_status_history {
    uuid id
    uuid assignment_id
    text from_status
    text to_status
    text actor_type
    uuid actor_user_id
    text reason
    timestamptz occurred_at
  }
  booking_assignments {
    uuid id
    uuid booking_id
    uuid dispatch_request_id
    uuid driver_id
    uuid vehicle_id
    uuid assigned_by
    timestamptz assigned_at
    text status
  }
  dispatch_attempts {
    uuid id
    uuid dispatch_request_id
    uuid attempted_by
    uuid candidate_driver_id
    uuid candidate_vehicle_id
    text outcome
    text reason
    timestamptz occurred_at
  }
  dispatch_requests {
    uuid id
    uuid booking_id
    text status
    int2 priority
    timestamptz due_by
    timestamptz requested_at
    timestamptz closed_at
    text notes
  }
  driver_location_latest {
    uuid driver_id
    uuid trip_id
    geometry location
    numeric accuracy_m
    numeric speed_mps
    numeric heading_deg
    timestamptz recorded_at
    timestamptz received_at
  }
  driver_locations {
    uuid id
    timestamptz recorded_at
    uuid driver_id
    uuid trip_id
    uuid tracking_session_id
    geometry location
    numeric accuracy_m
    numeric speed_mps
  }
  tracking_sessions {
    uuid id
    uuid trip_id
    uuid driver_id
    text status
    varchar device_id
    timestamptz consent_given_at
    timestamptz started_at
    timestamptz ended_at
  }
  trip_completion_records {
    uuid id
    uuid trip_id
    uuid completed_by
    timestamptz completed_at
    numeric final_distance_km
    int4 final_duration_minutes
    int4 bill_version
    int8 final_fare_minor
  }
  trip_events {
    uuid id
    uuid trip_id
    uuid driver_id
    varchar client_event_id
    int4 client_seq
    text event_type
    timestamptz occurred_at
    timestamptz received_at
  }
  trip_expenses {
    uuid id
    uuid trip_id
    text expense_type
    int8 amount_minor
    bpchar currency
    uuid receipt_file_id
    text status
    uuid added_by
  }
  trip_status_history {
    uuid id
    uuid trip_id
    text from_status
    text to_status
    text actor_type
    uuid actor_user_id
    text reason
    timestamptz occurred_at
  }
  trip_stops {
    uuid id
    uuid trip_id
    uuid booking_stop_id
    int2 stop_sequence
    text stop_type
    timestamptz planned_at
    timestamptz arrived_at
    timestamptz departed_at
  }
  trips {
    uuid id
    uuid booking_id
    uuid current_assignment_id
    text trip_status
    bpchar start_pin_hash
    int2 pin_attempts
    timestamptz scheduled_start_at
    timestamptz scheduled_end_at
  }
  booking_assignments ||--o{ assignment_status_history : "assignment_id"
  dispatch_requests ||--o{ booking_assignments : "dispatch_request_id"
  booking_assignments ||--o{ booking_assignments : "replaced_by_assignment_id"
  dispatch_requests ||--o{ dispatch_attempts : "dispatch_request_id"
  trips ||--o{ driver_location_latest : "trip_id"
  tracking_sessions ||--o{ driver_locations : "tracking_session_id"
  trips ||--o{ driver_locations : "trip_id"
  trips ||--o{ tracking_sessions : "trip_id"
  trips ||--o{ trip_completion_records : "trip_id"
  trips ||--o{ trip_events : "trip_id"
  trips ||--o{ trip_expenses : "trip_id"
  trips ||--o{ trip_status_history : "trip_id"
  trips ||--o{ trip_stops : "trip_id"
  booking_assignments ||--o{ trips : "current_assignment_id"
```

## Tables

| Table | Kind | Purpose |
|---|---|---|
| `assignment_status_history` | historical | Append-only assignment status transitions. |
| `booking_assignments` | transactional | Driver+vehicle assignment history per booking. Overlapping active assignments are impossible per driver and per vehicle. |
| `dispatch_attempts` | historical | Append-only log of offers/attempts made while dispatching. |
| `dispatch_requests` | transactional | Work item asking operations to assign a driver and vehicle to a confirmed booking. |
| `driver_location_latest` | transactional | Latest known location per driver (upserted). Supports nearest-driver spatial queries. |
| `driver_locations` | event | High-volume location history, range-partitioned monthly by recorded_at (retention by dropping partitions). |
| `tracking_sessions` | transactional | Defined period during which a driver shares location for a trip. |
| `trip_completion_records` | historical | Final trip outcome. Unique per trip; completion idempotency key prevents duplicate completion. |
| `trip_events` | event | Append-only trip event log. (driver_id, client_event_id) dedupes offline replays. |
| `trip_expenses` | transactional | Additional charges recorded during a trip (tolls, parking, permits, waiting ...). |
| `trip_status_history` | historical | Append-only trip status transitions. |
| `trip_stops` | transactional | Actual stop execution (arrival / departure / waiting) per planned booking stop. |
| `trips` | transactional | Trip execution aggregate, independent of booking and payment state. One per booking. |

## Cross-domain references

- `assignment_status_history` references `users`
- `booking_assignments` references `availability_blocks`
- `booking_assignments` references `bookings`
- `booking_assignments` references `driver_profiles`
- `booking_assignments` references `users`
- `booking_assignments` references `vehicles`
- `dispatch_attempts` references `driver_profiles`
- `dispatch_attempts` references `users`
- `dispatch_attempts` references `vehicles`
- `dispatch_requests` references `bookings`
- `driver_location_latest` references `driver_profiles`
- `driver_locations` references `driver_profiles`
- `tracking_sessions` references `driver_profiles`
- `trip_completion_records` references `users`
- `trip_events` references `driver_profiles`
- `trip_expenses` references `stored_files`
- `trip_expenses` references `users`
- `trip_status_history` references `users`
- `trip_stops` references `booking_stops`
- `trips` references `bookings`

## Database-enforced invariants

- `assignment_status_history`: trigger `trg_assignment_status_history_append_only`
- `booking_assignments`: exclusion `ex_booking_assignments_driver_no_overlap`
- `booking_assignments`: exclusion `ex_booking_assignments_vehicle_no_overlap`
- `booking_assignments`: trigger `trg_booking_assignments_eligibility`
- `dispatch_attempts`: trigger `trg_dispatch_attempts_append_only`
- `trip_completion_records`: trigger `trg_trip_completion_records_append_only`
- `trip_events`: trigger `trg_trip_events_append_only`
- `trip_status_history`: trigger `trg_trip_status_history_append_only`
