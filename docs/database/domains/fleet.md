# Fleet, drivers and vehicles

_Generated: 19 tables. See the [data dictionary](../data-dictionary.md) for every column._

## ERD

```mermaid
erDiagram
  availability_blocks {
    uuid id
    uuid vehicle_id
    uuid driver_id
    uuid resource_id
    text kind
    text status
    timestamptz starts_at
    timestamptz ends_at
  }
  document_types {
    uuid id
    varchar code
    text owner_type
    varchar name
    bool requires_expiry
    bool is_required
    bool blocks_assignment_when_expired
    int4 reminder_days_before_expiry
  }
  document_verifications {
    uuid id
    uuid vehicle_document_id
    uuid driver_document_id
    uuid partner_document_id
    text action
    uuid performed_by
    text reason
    timestamptz occurred_at
  }
  driver_availability {
    uuid id
    uuid driver_id
    int2 day_of_week
    time start_time
    time end_time
    date valid_from
    date valid_until
    daterange validity
  }
  driver_documents {
    uuid id
    uuid driver_id
    uuid document_type_id
    varchar document_number
    uuid file_id
    date issued_on
    date expires_on
    text status
  }
  driver_profiles {
    uuid id
    uuid user_id
    uuid fleet_partner_id
    text licence_number_encrypted
    bpchar licence_number_hash
    varchar licence_number_last4
    varchar licence_class
    date licence_issued_on
  }
  driver_status_history {
    uuid id
    uuid driver_id
    text status_type
    text from_status
    text to_status
    text reason
    uuid changed_by
    timestamptz occurred_at
  }
  driver_vehicle_assignments {
    uuid id
    uuid driver_id
    uuid vehicle_id
    timestamptz starts_at
    timestamptz ends_at
    tstzrange valid_during
    text status
    uuid assigned_by
  }
  fleet_partner_addresses {
    uuid id
    uuid partner_id
    text address_type
    varchar line1
    varchar line2
    varchar city
    varchar state_name
    varchar postal_code
  }
  fleet_partner_documents {
    uuid id
    uuid partner_id
    uuid document_type_id
    varchar document_number
    uuid file_id
    date issued_on
    date expires_on
    text status
  }
  fleet_partner_users {
    uuid id
    uuid partner_id
    uuid user_id
    text membership_role
    bool is_active
    timestamptz created_at
    timestamptz updated_at
  }
  fleet_partners {
    uuid id
    text partner_type
    varchar legal_name
    varchar trade_name
    varchar gstin
    varchar pan
    varchar contact_name
    citext contact_email
  }
  licence_vehicle_class_rules {
    uuid id
    varchar licence_class
    text vehicle_class
    date effective_from
    date effective_until
    text status
    varchar source_reference
    uuid approved_by
  }
  vehicle_document_policies {
    uuid id
    uuid document_type_id
    text vehicle_class
    uuid vehicle_category_id
    uuid state_id
    uuid city_id
    text requirement
    date effective_from
  }
  vehicle_documents {
    uuid id
    uuid vehicle_id
    uuid document_type_id
    varchar document_number
    uuid file_id
    date issued_on
    date expires_on
    text status
  }
  vehicle_maintenance_records {
    uuid id
    uuid vehicle_id
    text maintenance_type
    text status
    timestamptz scheduled_start
    timestamptz scheduled_end
    timestamptz completed_at
    numeric odometer_km
  }
  vehicle_photos {
    uuid id
    uuid vehicle_id
    uuid file_id
    int2 position
    bool is_primary
    timestamptz created_at
    timestamptz updated_at
  }
  vehicle_status_history {
    uuid id
    uuid vehicle_id
    text from_status
    text to_status
    text reason
    uuid changed_by
    timestamptz occurred_at
  }
  vehicles {
    uuid id
    varchar registration_number
    uuid fleet_partner_id
    uuid vehicle_category_id
    uuid service_area_id
    varchar manufacturer
    varchar model
    int2 manufacturing_year
  }
  driver_profiles ||--o{ availability_blocks : "driver_id"
  vehicle_maintenance_records ||--o{ availability_blocks : "maintenance_record_id"
  vehicles ||--o{ availability_blocks : "vehicle_id"
  driver_documents ||--o{ document_verifications : "driver_document_id"
  fleet_partner_documents ||--o{ document_verifications : "partner_document_id"
  vehicle_documents ||--o{ document_verifications : "vehicle_document_id"
  driver_profiles ||--o{ driver_availability : "driver_id"
  document_types ||--o{ driver_documents : "document_type_id"
  driver_profiles ||--o{ driver_documents : "driver_id"
  vehicles ||--o{ driver_profiles : "default_vehicle_id"
  fleet_partners ||--o{ driver_profiles : "fleet_partner_id"
  driver_profiles ||--o{ driver_status_history : "driver_id"
  driver_profiles ||--o{ driver_vehicle_assignments : "driver_id"
  vehicles ||--o{ driver_vehicle_assignments : "vehicle_id"
  fleet_partners ||--o{ fleet_partner_addresses : "partner_id"
  document_types ||--o{ fleet_partner_documents : "document_type_id"
  fleet_partners ||--o{ fleet_partner_documents : "partner_id"
  fleet_partners ||--o{ fleet_partner_users : "partner_id"
  document_types ||--o{ vehicle_document_policies : "document_type_id"
  document_types ||--o{ vehicle_documents : "document_type_id"
  vehicles ||--o{ vehicle_documents : "vehicle_id"
  vehicles ||--o{ vehicle_maintenance_records : "vehicle_id"
  vehicles ||--o{ vehicle_photos : "vehicle_id"
  vehicles ||--o{ vehicle_status_history : "vehicle_id"
  fleet_partners ||--o{ vehicles : "fleet_partner_id"
```

## Tables

| Table | Kind | Purpose |
|---|---|---|
| `availability_blocks` | transactional | Single calendar of concrete resource (vehicle/driver) occupancy: holds, bookings, buffers, maintenance, leave. Exclusion constraint prevents double booking. |
| `document_types` | configuration | Document type catalogue (registration, insurance, licence ...). Seeded reference data. |
| `document_verifications` | audit | Append-only review trail for vehicle, driver and partner documents (explicit FKs, no polymorphism). |
| `driver_availability` | configuration | Recurring weekly working windows in local (Asia/Kolkata) time. Overnight windows are split. |
| `driver_documents` | master | Driver documents (licence, ID, police verification ...). |
| `driver_profiles` | master | Driver domain profile. Approval/eligibility is independent of authentication status. |
| `driver_status_history` | historical | Append-only driver approval/eligibility transitions. |
| `driver_vehicle_assignments` | association | Standing driver-to-vehicle assignments. No overlapping active assignment per driver or vehicle. |
| `fleet_partner_addresses` | master | Registered / operating / billing addresses of a partner. |
| `fleet_partner_documents` | master | Partner KYC / business documents. |
| `fleet_partner_users` | association | Membership of platform users in a fleet partner organisation. |
| `fleet_partners` | master | Fleet operators (individual or business). Self-service portal is a future phase. |
| `licence_vehicle_class_rules` | configuration | Approved driving-licence class to vehicle class compatibility rules (Phase 11.18, D-30). No official mapping is seeded; no rule means incompatible. |
| `vehicle_document_policies` | configuration | Vehicle document requirement policies (Phase 11.10, D-31). Override document_types.is_required per scope; most specific active policy wins. No statutory content is seeded. |
| `vehicle_documents` | master | Vehicle compliance documents (registration, insurance, fitness, permit). |
| `vehicle_maintenance_records` | transactional | Maintenance work; scheduled windows are mirrored as availability_blocks (kind=maintenance). |
| `vehicle_photos` | association | Vehicle photo gallery (Phase 11.9). AUTHORITATIVE primary-photo state: vehicles.primary_photo_file_id is a mirror written only by the sync trigger. |
| `vehicle_status_history` | historical | Append-only vehicle status transitions. |
| `vehicles` | master | Concrete vehicles. Document validity is derived from approved vehicle_documents. |

## Cross-domain references

- `availability_blocks` references `bookings`
- `availability_blocks` references `users`
- `document_verifications` references `users`
- `driver_documents` references `stored_files`
- `driver_documents` references `users`
- `driver_profiles` references `users`
- `driver_status_history` references `users`
- `driver_vehicle_assignments` references `users`
- `fleet_partner_documents` references `stored_files`
- `fleet_partner_documents` references `users`
- `fleet_partner_users` references `users`
- `fleet_partners` references `users`
- `licence_vehicle_class_rules` references `users`
- `vehicle_document_policies` references `cities`
- `vehicle_document_policies` references `states`
- `vehicle_document_policies` references `users`
- `vehicle_document_policies` references `vehicle_categories`
- `vehicle_documents` references `stored_files`
- `vehicle_documents` references `users`
- `vehicle_maintenance_records` references `users`
- `vehicle_photos` references `stored_files`
- `vehicle_status_history` references `users`
- `vehicles` references `service_areas`
- `vehicles` references `stored_files`
- `vehicles` references `vehicle_categories`

## Database-enforced invariants

- `availability_blocks`: exclusion `ex_availability_blocks_no_overlap`
- `document_verifications`: trigger `trg_document_verifications_append_only`
- `driver_availability`: exclusion `ex_driver_availability_one_window_per_day`
- `driver_documents`: trigger `trg_driver_documents_file_guard`
- `driver_status_history`: trigger `trg_driver_status_history_append_only`
- `driver_vehicle_assignments`: exclusion `ex_driver_vehicle_assignments_driver_no_overlap`
- `driver_vehicle_assignments`: exclusion `ex_driver_vehicle_assignments_vehicle_no_overlap`
- `driver_vehicle_assignments`: trigger `trg_driver_vehicle_assignments_default_vehicle`
- `driver_vehicle_assignments`: trigger `trg_driver_vehicle_assignments_guard`
- `fleet_partner_documents`: trigger `trg_fleet_partner_documents_file_guard`
- `fleet_partner_users`: trigger `trg_fleet_partner_users_check`
- `licence_vehicle_class_rules`: exclusion `ex_licence_vehicle_class_rules_one_active_per_pair_period`
- `vehicle_document_policies`: exclusion `ex_vehicle_document_policies_one_active_per_scope_period`
- `vehicle_documents`: trigger `trg_vehicle_documents_file_guard`
- `vehicle_photos`: trigger `trg_vehicle_photos_guard`
- `vehicle_photos`: trigger `trg_vehicle_photos_sync_primary`
- `vehicle_status_history`: trigger `trg_vehicle_status_history_append_only`
