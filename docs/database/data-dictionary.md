# Data dictionary

_Generated from the live schema. Money columns are `bigint` minor units (paise)._

## `account_deletion_requests`

Account deletion / erasure requests (CUS-10), subject to record-retention obligations.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| status | text | no | 'requested'::text |  |
| requested_at | timestamptz | no | now() |  |
| scheduled_for | timestamptz | yes |  |  |
| completed_at | timestamptz | yes |  |  |
| decided_by | uuid | yes |  | FK to users |
| reason | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_account_deletion_requests_status` (check): `CHECK ((status = ANY (ARRAY['requested'::text, 'scheduled'::text, 'completed'::text, 'rejected'::text, 'cancelled'::text])))`

**Triggers:** `trg_account_deletion_requests_updated_at`

## `administrative_notes`

Staff-only notes attached to exactly one explicit subject (no polymorphic references).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| author_user_id | uuid | no |  | FK to users |
| booking_id | uuid | yes |  | FK to bookings |
| customer_id | uuid | yes |  | FK to customer_profiles |
| driver_id | uuid | yes |  | FK to driver_profiles |
| vehicle_id | uuid | yes |  | FK to vehicles |
| fleet_partner_id | uuid | yes |  | FK to fleet_partners |
| support_ticket_id | uuid | yes |  | FK to support_tickets |
| note | text | no |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_administrative_notes_one_subject` (check): `CHECK ((num_nonnulls(booking_id, customer_id, driver_id, vehicle_id, fleet_partner_id, support_ticket_id) = 1))`

**Triggers:** `trg_administrative_notes_append_only`

## `assignment_status_history`

Append-only assignment status transitions.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| assignment_id | uuid | no |  | FK to booking_assignments |
| from_status | text | yes |  |  |
| to_status | text | no |  |  |
| actor_type | text | no |  |  |
| actor_user_id | uuid | yes |  | FK to users |
| reason | text | yes |  |  |
| occurred_at | timestamptz | no | now() |  |

**Constraints**

- `ck_assignment_status_history_actor_type` (check): `CHECK ((actor_type = ANY (ARRAY['customer'::text, 'driver'::text, 'staff'::text, 'system'::text, 'provider'::text])))`

**Triggers:** `trg_assignment_status_history_append_only`

## `audit_logs`

Append-only administrative/sensitive-action audit trail. Top-level secret keys are rejected by CHECK. entity_id is deliberately not a FK (audited rows may be anywhere).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| actor_user_id | uuid | yes |  | FK to users |
| actor_roles | _text | no | '{}'::text[] |  |
| action | varchar(100) | no |  |  |
| entity_type | varchar(100) | no |  |  |
| entity_id | varchar(100) | yes |  |  |
| correlation_id | varchar(100) | yes |  |  |
| before_values | jsonb | yes |  |  |
| after_values | jsonb | yes |  |  |
| reason | text | yes |  |  |
| ip_address | inet | yes |  |  |
| user_agent | text | yes |  |  |
| request_method | varchar(10) | yes |  |  |
| request_path | varchar(500) | yes |  |  |
| occurred_at | timestamptz | no | now() |  |

**Constraints**

- `ck_audit_logs_no_secrets_after` (check): `CHECK (((after_values IS NULL) OR (NOT (after_values ?\| ARRAY['password'::text, 'password_hash'::text, 'token'::text, 'refresh_token'::text, 'access_token'::text, 'secret'::text, 'totp_secret'::text, 'otp'::text, 'api_key'::text, 'card_number'::text, 'cvv'::text]))))`
- `ck_audit_logs_no_secrets_before` (check): `CHECK (((before_values IS NULL) OR (NOT (before_values ?\| ARRAY['password'::text, 'password_hash'::text, 'token'::text, 'refresh_token'::text, 'access_token'::text, 'secret'::text, 'totp_secret'::text, 'otp'::text, 'api_key'::text, 'card_number'::text, 'cvv'::text]))))`

**Triggers:** `trg_audit_logs_append_only`

## `auth_identities`

Login methods per user (google, email+password, mobile+password). Google uses the immutable provider subject; accounts are never merged on email alone.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| provider | text | no |  |  |
| provider_subject | varchar(255) | no |  |  |
| status | text | no | 'active'::text |  |
| verified_at | timestamptz | yes |  |  |
| revoked_at | timestamptz | yes |  |  |
| revoked_reason | varchar(100) | yes |  |  |
| last_used_at | timestamptz | yes |  |  |
| metadata | jsonb | no | '{}'::jsonb |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_auth_identities_email_subject_lower` (check): `CHECK (((provider <> 'email_password'::text) OR ((provider_subject)::text = lower((provider_subject)::text))))`
- `ck_auth_identities_mobile_subject_e164` (check): `CHECK (((provider <> 'mobile_password'::text) OR ((provider_subject)::text ~ '^\+[1-9][0-9]{7,14}$'::text)))`
- `ck_auth_identities_provider` (check): `CHECK ((provider = ANY (ARRAY['google'::text, 'email_password'::text, 'mobile_password'::text])))`
- `ck_auth_identities_revoked_consistent` (check): `CHECK (((status = 'revoked'::text) = (revoked_at IS NOT NULL)))`
- `ck_auth_identities_status` (check): `CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'revoked'::text])))`

**Triggers:** `trg_auth_identities_check`, `trg_auth_identities_immutable`, `trg_auth_identities_updated_at`

## `authentication_events`

Append-only authentication audit trail (logins, failures, MFA, token reuse).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | yes |  | FK to users |
| session_id | uuid | yes |  | FK to user_sessions |
| event_type | text | no |  |  |
| auth_method | text | yes |  |  |
| identifier_hash | bpchar(64) | yes |  |  |
| ip_address | inet | yes |  |  |
| user_agent | text | yes |  |  |
| correlation_id | varchar(100) | yes |  |  |
| failure_reason | varchar(100) | yes |  |  |
| occurred_at | timestamptz | no | now() |  |
| metadata | jsonb | no | '{}'::jsonb |  |

**Constraints**

- `ck_authentication_events_auth_method` (check): `CHECK ((auth_method = ANY (ARRAY['google'::text, 'email_password'::text, 'mobile_password'::text, 'totp'::text, 'recovery_code'::text])))`
- `ck_authentication_events_event_type` (check): `CHECK ((event_type = ANY (ARRAY['login_succeeded'::text, 'login_failed'::text, 'logout'::text, 'token_refreshed'::text, 'refresh_reuse_detected'::text, 'password_changed'::text, 'password_reset_requested'::text, 'password_reset_completed'::text, 'email_verified'::text, 'mfa_enrolled'::text, 'mfa_verified'::text, 'mfa_failed'::text, 'mfa_reset'::text, 'recovery_code_used'::text, 'session_revoked'::text, 'account_locked'::text, 'account_linked'::text, 'account_unlinked'::text, 'contact_claim_released'::text, 'contact_verified'::text, 'step_up_succeeded'::text, 'step_up_failed'::text, 'registration_completed'::text, 'google_authenticated'::text, 'email_verification_requested'::text, 'password_set'::text, 'recovery_codes_regenerated'::text, 'account_provisioned'::text, 'authorization_denied'::text, 'role_changed'::text, 'email_change_requested'::text, 'email_changed'::text])))`
- `ck_authentication_events_identifier_hash_fmt` (check): `CHECK ((identifier_hash ~ '^[0-9a-f]{64}$'::text))`

**Triggers:** `trg_authentication_events_append_only`

## `availability_blocks`

Single calendar of concrete resource (vehicle/driver) occupancy: holds, bookings, buffers, maintenance, leave. Exclusion constraint prevents double booking.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| vehicle_id | uuid | yes |  | FK to vehicles |
| driver_id | uuid | yes |  | FK to driver_profiles |
| resource_id | uuid | yes |  | generated |
| kind | text | no |  |  |
| status | text | no | 'active'::text |  |
| starts_at | timestamptz | no |  |  |
| ends_at | timestamptz | no |  |  |
| period | tstzrange | yes |  | generated |
| expires_at | timestamptz | yes |  |  |
| booking_id | uuid | yes |  | FK to bookings |
| maintenance_record_id | uuid | yes |  | FK to vehicle_maintenance_records |
| reason | text | yes |  |  |
| created_by | uuid | yes |  | FK to users |
| released_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_availability_blocks_booking_kinds_need_booking` (check): `CHECK (((kind <> ALL (ARRAY['hold'::text, 'booked'::text, 'buffer'::text])) OR (booking_id IS NOT NULL)))`
- `ck_availability_blocks_hold_has_expiry` (check): `CHECK (((kind <> 'hold'::text) OR (expires_at IS NOT NULL)))`
- `ck_availability_blocks_kind` (check): `CHECK ((kind = ANY (ARRAY['hold'::text, 'booked'::text, 'buffer'::text, 'maintenance'::text, 'operator_block'::text, 'leave'::text, 'temporary_unavailability'::text])))`
- `ck_availability_blocks_one_resource` (check): `CHECK ((num_nonnulls(vehicle_id, driver_id) = 1))`
- `ck_availability_blocks_released_consistent` (check): `CHECK (((status = 'active'::text) = (released_at IS NULL)))`
- `ck_availability_blocks_status` (check): `CHECK ((status = ANY (ARRAY['active'::text, 'released'::text, 'expired'::text])))`
- `ck_availability_blocks_window_order` (check): `CHECK ((ends_at > starts_at))`
- `ex_availability_blocks_no_overlap` (exclusion): `EXCLUDE USING gist (resource_id WITH =, COALESCE(booking_id, id) WITH <>, period WITH &&) WHERE ((status = 'active'::text))`

**Triggers:** `trg_availability_blocks_updated_at`

## `billing_profiles`

Legal/tax identity used on invoices: the platform issuer, a customer, or a fleet partner.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| profile_type | text | no |  |  |
| customer_id | uuid | yes |  | FK to customer_profiles |
| fleet_partner_id | uuid | yes |  | FK to fleet_partners |
| legal_name | varchar(200) | no |  |  |
| gstin | varchar(15) | yes |  |  |
| pan | varchar(10) | yes |  |  |
| email | citext | yes |  |  |
| address_line1 | varchar(200) | no |  |  |
| address_line2 | varchar(200) | yes |  |  |
| city | varchar(100) | no |  |  |
| state_code | bpchar(2) | yes |  |  |
| postal_code | varchar(12) | yes |  |  |
| country_code | bpchar(2) | no | 'IN'::bpchar |  |
| is_default | bool | no | false |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_billing_profiles_gstin_format` (check): `CHECK (((gstin IS NULL) OR ((gstin)::text ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'::text)))`
- `ck_billing_profiles_owner_matches_type` (check): `CHECK ((((profile_type = 'platform'::text) AND (customer_id IS NULL) AND (fleet_partner_id IS NULL)) OR ((profile_type = 'customer'::text) AND (customer_id IS NOT NULL) AND (fleet_partner_id IS NULL)) OR ((profile_type = 'fleet_partner'::text) AND (fleet_partner_id IS NOT NULL) AND (customer_id IS NULL))))`
- `ck_billing_profiles_profile_type` (check): `CHECK ((profile_type = ANY (ARRAY['platform'::text, 'customer'::text, 'fleet_partner'::text])))`
- `ck_billing_profiles_state_code_numeric` (check): `CHECK (((state_code IS NULL) OR (state_code ~ '^[0-9]{2}$'::text)))`

**Triggers:** `trg_billing_profiles_updated_at`

## `booking_adjustments`

Signed monetary adjustments layered on top of the immutable booking snapshot.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| change_request_id | uuid | yes |  | FK to booking_change_requests |
| adjustment_type | text | no |  |  |
| amount_minor | int8 | no |  |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| reason | text | no |  |  |
| created_by | uuid | yes |  | FK to users |
| approved_by | uuid | yes |  | FK to users |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_booking_adjustments_adjustment_type` (check): `CHECK ((adjustment_type = ANY (ARRAY['fare_difference'::text, 'discount'::text, 'goodwill'::text, 'penalty'::text, 'correction'::text])))`
- `ck_booking_adjustments_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_booking_adjustments_nonzero` (check): `CHECK ((amount_minor <> 0))`

**Triggers:** `trg_booking_adjustments_append_only`

## `booking_assignments`

Driver+vehicle assignment history per booking. Overlapping active assignments are impossible per driver and per vehicle.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| dispatch_request_id | uuid | yes |  | FK to dispatch_requests |
| driver_id | uuid | no |  | FK to driver_profiles |
| vehicle_id | uuid | no |  | FK to vehicles |
| assigned_by | uuid | no |  | FK to users |
| assigned_at | timestamptz | no | now() |  |
| status | text | no | 'offered'::text |  |
| respond_by | timestamptz | yes |  |  |
| responded_at | timestamptz | yes |  |  |
| rejection_reason | text | yes |  |  |
| replaced_by_assignment_id | uuid | yes |  | FK to booking_assignments |
| reassignment_reason | text | yes |  |  |
| starts_at | timestamptz | no |  |  |
| ends_at | timestamptz | no |  |  |
| period | tstzrange | yes |  | generated |
| driver_block_id | uuid | yes |  | FK to availability_blocks |
| vehicle_block_id | uuid | yes |  | FK to availability_blocks |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_booking_assignments_rejection_has_reason` (check): `CHECK (((status <> 'rejected'::text) OR (rejection_reason IS NOT NULL)))`
- `ck_booking_assignments_response_recorded` (check): `CHECK (((status <> ALL (ARRAY['accepted'::text, 'rejected'::text])) OR (responded_at IS NOT NULL)))`
- `ck_booking_assignments_status` (check): `CHECK ((status = ANY (ARRAY['offered'::text, 'accepted'::text, 'rejected'::text, 'expired'::text, 'withdrawn'::text, 'completed'::text, 'replaced'::text])))`
- `ck_booking_assignments_window_order` (check): `CHECK ((ends_at > starts_at))`
- `ex_booking_assignments_driver_no_overlap` (exclusion): `EXCLUDE USING gist (driver_id WITH =, period WITH &&) WHERE ((status = ANY (ARRAY['offered'::text, 'accepted'::text])))`
- `ex_booking_assignments_vehicle_no_overlap` (exclusion): `EXCLUDE USING gist (vehicle_id WITH =, period WITH &&) WHERE ((status = ANY (ARRAY['offered'::text, 'accepted'::text])))`

**Triggers:** `trg_booking_assignments_eligibility`, `trg_booking_assignments_end_tracking`, `trg_booking_assignments_transition`, `trg_booking_assignments_updated_at`

## `booking_cancellations`

One cancellation per booking with policy version, fee and refund eligibility.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| reason_code | text | no |  |  |
| reason_detail | text | yes |  |  |
| cancelled_by | uuid | yes |  | FK to users |
| cancelled_by_type | text | no |  |  |
| policy_version_id | uuid | no |  | FK to policy_versions |
| hours_before_pickup | numeric | no |  |  |
| charge_minor | int8 | no |  |  |
| refundable_minor | int8 | no |  |  |
| refund_eligibility | text | no |  |  |
| status | text | no | 'requested'::text |  |
| requires_approval | bool | no | false |  |
| approved_by | uuid | yes |  | FK to users |
| approved_at | timestamptz | yes |  |  |
| cancelled_at | timestamptz | no | now() |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_booking_cancellations_approval_complete` (check): `CHECK (((status <> ALL (ARRAY['approved'::text, 'completed'::text])) OR (NOT requires_approval) OR ((approved_by IS NOT NULL) AND (approved_at IS NOT NULL))))`
- `ck_booking_cancellations_cancelled_by_type` (check): `CHECK ((cancelled_by_type = ANY (ARRAY['customer'::text, 'staff'::text, 'system'::text])))`
- `ck_booking_cancellations_charge_minor_fmt` (check): `CHECK ((charge_minor >= 0))`
- `ck_booking_cancellations_no_refund_when_ineligible` (check): `CHECK (((refund_eligibility <> 'none'::text) OR (refundable_minor = 0)))`
- `ck_booking_cancellations_reason_code` (check): `CHECK ((reason_code = ANY (ARRAY['customer_request'::text, 'ops_unable_to_fulfil'::text, 'driver_unavailable'::text, 'payment_failed'::text, 'no_show'::text, 'duplicate'::text, 'other'::text])))`
- `ck_booking_cancellations_refund_eligibility` (check): `CHECK ((refund_eligibility = ANY (ARRAY['full'::text, 'partial'::text, 'none'::text])))`
- `ck_booking_cancellations_refundable_minor_fmt` (check): `CHECK ((refundable_minor >= 0))`
- `ck_booking_cancellations_status` (check): `CHECK ((status = ANY (ARRAY['requested'::text, 'approved'::text, 'completed'::text, 'rejected'::text])))`

**Triggers:** `trg_booking_cancellations_updated_at`

## `booking_change_history`

Append-only lifecycle of change requests.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| change_request_id | uuid | no |  | FK to booking_change_requests |
| from_status | text | yes |  |  |
| to_status | text | no |  |  |
| actor_type | text | no |  |  |
| actor_user_id | uuid | yes |  | FK to users |
| reason | text | yes |  |  |
| occurred_at | timestamptz | no | now() |  |

**Constraints**

- `ck_booking_change_history_actor_type` (check): `CHECK ((actor_type = ANY (ARRAY['customer'::text, 'staff'::text, 'system'::text])))`

**Triggers:** `trg_booking_change_history_append_only`

## `booking_change_items`

Field-level before/after values of a change request.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| change_request_id | uuid | no |  | FK to booking_change_requests |
| item_type | text | no |  |  |
| old_value | jsonb | yes |  |  |
| new_value | jsonb | yes |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_booking_change_items_item_type` (check): `CHECK ((item_type = ANY (ARRAY['pickup_at'::text, 'pickup_location'::text, 'drop_location'::text, 'vehicle_category'::text, 'stop_added'::text, 'stop_removed'::text, 'passenger_count'::text, 'other'::text])))`

**Triggers:** `trg_booking_change_items_append_only`

## `booking_change_requests`

Customer/staff change requests. The original booking and reservation stay valid until the change is applied.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| requested_by | uuid | no |  | FK to users |
| requested_by_type | text | no |  |  |
| change_type | text | no |  |  |
| status | text | no | 'quoted'::text |  |
| new_quote_id | uuid | yes |  | FK to quotes |
| requires_approval | bool | no | false |  |
| approved_by | uuid | yes |  | FK to users |
| approved_at | timestamptz | yes |  |  |
| rejection_reason | text | yes |  |  |
| price_difference_minor | int8 | no | 0 |  |
| amount_due_minor | int8 | no | 0 |  |
| refund_due_minor | int8 | no | 0 |  |
| expires_at | timestamptz | yes |  |  |
| applied_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| version | int4 | no | 1 |  |

**Constraints**

- `ck_booking_change_requests_amount_due_minor_fmt` (check): `CHECK ((amount_due_minor >= 0))`
- `ck_booking_change_requests_applied_has_timestamp` (check): `CHECK (((status <> 'applied'::text) OR (applied_at IS NOT NULL)))`
- `ck_booking_change_requests_approval_complete` (check): `CHECK (((status <> ALL (ARRAY['approved'::text, 'applied'::text])) OR (NOT requires_approval) OR ((approved_by IS NOT NULL) AND (approved_at IS NOT NULL))))`
- `ck_booking_change_requests_change_type` (check): `CHECK ((change_type = ANY (ARRAY['reschedule'::text, 'pickup_change'::text, 'drop_change'::text, 'category_change'::text, 'add_stop'::text, 'multiple'::text])))`
- `ck_booking_change_requests_due_or_refund` (check): `CHECK ((NOT ((amount_due_minor > 0) AND (refund_due_minor > 0))))`
- `ck_booking_change_requests_refund_due_minor_fmt` (check): `CHECK ((refund_due_minor >= 0))`
- `ck_booking_change_requests_rejected_has_reason` (check): `CHECK (((status <> 'rejected'::text) OR (rejection_reason IS NOT NULL)))`
- `ck_booking_change_requests_requested_by_type` (check): `CHECK ((requested_by_type = ANY (ARRAY['customer'::text, 'staff'::text])))`
- `ck_booking_change_requests_status` (check): `CHECK ((status = ANY (ARRAY['quoted'::text, 'pending_payment'::text, 'pending_approval'::text, 'approved'::text, 'applied'::text, 'rejected'::text, 'failed'::text, 'expired'::text, 'cancelled'::text])))`

**Triggers:** `trg_booking_change_requests_updated_at`

## `booking_contacts`

Operational contacts for pick-up / drop-off / billing.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| contact_role | text | no |  |  |
| full_name | varchar(150) | no |  |  |
| phone | varchar(16) | no |  |  |
| email | citext | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_booking_contacts_contact_role` (check): `CHECK ((contact_role = ANY (ARRAY['lead_passenger'::text, 'pickup_contact'::text, 'drop_contact'::text, 'billing'::text])))`
- `ck_booking_contacts_phone_fmt` (check): `CHECK (((phone)::text ~ '^\+[1-9][0-9]{7,14}$'::text))`

**Triggers:** `trg_booking_contacts_updated_at`

## `booking_fare_components`

Immutable fare snapshot lines copied from the accepted quote.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| pricing_component_id | uuid | no |  | FK to pricing_components |
| source_quote_component_id | uuid | yes |  | FK to quote_fare_components |
| line_kind | text | no |  |  |
| charge_status | text | no |  |  |
| counts_toward_total | bool | no | true |  |
| description | varchar(300) | no |  |  |
| quantity | numeric | no | 1 |  |
| unit_amount_minor | int8 | no |  |  |
| amount_minor | int8 | no |  |  |
| tax_rate_bps | int4 | yes |  |  |
| line_order | int2 | no | 0 |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_booking_fare_components_charge_status` (check): `CHECK ((charge_status = ANY (ARRAY['included'::text, 'estimated'::text, 'payable_at_actual'::text])))`
- `ck_booking_fare_components_line_kind` (check): `CHECK ((line_kind = ANY (ARRAY['charge'::text, 'discount'::text, 'tax'::text])))`
- `ck_booking_fare_components_line_order_nonneg` (check): `CHECK ((line_order >= 0))`
- `ck_booking_fare_components_quantity_positive` (check): `CHECK ((quantity > (0)::numeric))`
- `ck_booking_fare_components_sign_by_kind` (check): `CHECK ((((line_kind = 'discount'::text) AND (amount_minor <= 0)) OR ((line_kind <> 'discount'::text) AND (amount_minor >= 0))))`

**Triggers:** `trg_booking_fare_components_append_only`

## `booking_notes`

Append-only notes on a booking (internal or customer-visible).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| author_user_id | uuid | no |  | FK to users |
| visibility | text | no | 'internal'::text |  |
| note | text | no |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_booking_notes_visibility` (check): `CHECK ((visibility = ANY (ARRAY['internal'::text, 'customer_visible'::text])))`

**Triggers:** `trg_booking_notes_append_only`

## `booking_passengers`

Passengers travelling on a booking (one lead passenger).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| full_name | varchar(150) | no |  |  |
| age_group | text | yes |  |  |
| phone | varchar(16) | yes |  |  |
| is_lead | bool | no | false |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_booking_passengers_age_group` (check): `CHECK ((age_group = ANY (ARRAY['adult'::text, 'child'::text, 'infant'::text])))`
- `ck_booking_passengers_phone_fmt` (check): `CHECK (((phone)::text ~ '^\+[1-9][0-9]{7,14}$'::text))`

**Triggers:** `trg_booking_passengers_updated_at`

## `booking_policy_snapshots`

Policy rules exactly as accepted by the customer at booking time.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| policy_version_id | uuid | no |  | FK to policy_versions |
| policy_type | text | no |  |  |
| snapshot | jsonb | no |  |  |
| accepted_at | timestamptz | no | now() |  |
| accepted_by | uuid | yes |  | FK to users |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_booking_policy_snapshots_policy_type` (check): `CHECK ((policy_type = ANY (ARRAY['cancellation'::text, 'rescheduling'::text, 'no_show'::text])))`

**Triggers:** `trg_booking_policy_snapshots_append_only`

## `booking_requirements`

Special requirements requested for a booking.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| requirement_type | text | no |  |  |
| details | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_booking_requirements_requirement_type` (check): `CHECK ((requirement_type = ANY (ARRAY['child_seat'::text, 'wheelchair'::text, 'extra_luggage'::text, 'pet'::text, 'language'::text, 'other'::text])))`

**Triggers:** `trg_booking_requirements_updated_at`

## `booking_reschedule_requests`

Reschedule specifics. The replacement hold is secured before the original reservation is released.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| change_request_id | uuid | no |  | FK to booking_change_requests |
| original_reservation_id | uuid | no |  | FK to inventory_reservations |
| new_hold_id | uuid | yes |  | FK to inventory_holds |
| original_start_at | timestamptz | no |  |  |
| original_end_at | timestamptz | no |  |  |
| new_start_at | timestamptz | no |  |  |
| new_end_at | timestamptz | no |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_booking_reschedule_requests_actually_changes` (check): `CHECK (((new_start_at <> original_start_at) OR (new_end_at <> original_end_at)))`
- `ck_booking_reschedule_requests_new_window_order` (check): `CHECK ((new_end_at > new_start_at))`

**Triggers:** `trg_booking_reschedule_requests_updated_at`

## `booking_status_history`

Append-only booking state transitions with responsible actor (BKG-02).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| from_status | text | yes |  |  |
| to_status | text | no |  |  |
| actor_type | text | no |  |  |
| actor_user_id | uuid | yes |  | FK to users |
| reason | text | yes |  |  |
| correlation_id | varchar(100) | yes |  |  |
| occurred_at | timestamptz | no | now() |  |

**Constraints**

- `ck_booking_status_history_actor_type` (check): `CHECK ((actor_type = ANY (ARRAY['customer'::text, 'driver'::text, 'staff'::text, 'system'::text])))`

**Triggers:** `trg_booking_status_history_append_only`

## `booking_stops`

Ordered pick-up, intermediate and drop stops of a booking.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| stop_sequence | int2 | no |  |  |
| stop_type | text | no |  |  |
| place_id | uuid | yes |  | FK to places |
| address | text | no |  |  |
| location | geometry | no |  |  |
| planned_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_booking_stops_location_fmt` (check): `CHECK ((((st_x(location) >= ('-180'::integer)::double precision) AND (st_x(location) <= (180)::double precision)) AND ((st_y(location) >= ('-90'::integer)::double precision) AND (st_y(location) <= (90)::double precision))))`
- `ck_booking_stops_stop_sequence_pos` (check): `CHECK ((stop_sequence > 0))`
- `ck_booking_stops_stop_type` (check): `CHECK ((stop_type = ANY (ARRAY['pickup'::text, 'stop'::text, 'drop'::text, 'return_pickup'::text])))`

**Triggers:** `trg_booking_stops_updated_at`

## `bookings`

Booking aggregate root. Booking state only: payment, assignment and trip states live in their own tables.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_number | varchar(20) | no | fn_generate_reference('SB'::text, 10) |  |
| customer_id | uuid | no |  | FK to customer_profiles |
| created_by_user_id | uuid | yes |  | FK to users |
| quote_id | uuid | no |  | FK to quotes |
| service_type_id | uuid | no |  | FK to service_types |
| service_area_id | uuid | no |  | FK to service_areas |
| vehicle_category_id | uuid | no |  | FK to vehicle_categories |
| guarantee_type | text | no | 'category'::text |  |
| booking_source | text | no |  |  |
| booking_status | text | no | 'pending_payment'::text |  |
| payment_status | text | no | 'unpaid'::text |  |
| passenger_count | int2 | no |  |  |
| large_luggage_count | int2 | no | 0 |  |
| small_luggage_count | int2 | no | 0 |  |
| scheduled_start_at | timestamptz | no |  |  |
| scheduled_end_at | timestamptz | no |  |  |
| business_timezone | varchar(64) | no | 'Asia/Kolkata'::character varying |  |
| service_period | tstzrange | yes |  | generated |
| tariff_version_id | uuid | no |  | FK to tariff_versions |
| cancellation_policy_version_id | uuid | no |  | FK to policy_versions |
| rescheduling_policy_version_id | uuid | yes |  | FK to policy_versions |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| subtotal_minor | int8 | no |  |  |
| discount_minor | int8 | no |  |  |
| tax_minor | int8 | no |  |  |
| total_minor | int8 | no |  |  |
| amount_due_now_minor | int8 | no |  |  |
| special_instructions | text | yes |  |  |
| confirmed_at | timestamptz | yes |  |  |
| cancelled_at | timestamptz | yes |  |  |
| completed_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| version | int4 | no | 1 |  |

**Constraints**

- `ck_bookings_amount_due_now_minor_fmt` (check): `CHECK ((amount_due_now_minor >= 0))`
- `ck_bookings_booking_source` (check): `CHECK ((booking_source = ANY (ARRAY['customer_app'::text, 'customer_web'::text, 'admin'::text, 'enquiry_conversion'::text])))`
- `ck_bookings_booking_status` (check): `CHECK ((booking_status = ANY (ARRAY['draft'::text, 'pending_payment'::text, 'awaiting_confirmation'::text, 'confirmed'::text, 'completed'::text, 'cancelled'::text, 'expired'::text, 'no_show'::text])))`
- `ck_bookings_cancelled_has_timestamp` (check): `CHECK (((booking_status <> 'cancelled'::text) OR (cancelled_at IS NOT NULL)))`
- `ck_bookings_completed_has_timestamp` (check): `CHECK (((booking_status <> 'completed'::text) OR (completed_at IS NOT NULL)))`
- `ck_bookings_confirmed_has_timestamp` (check): `CHECK (((booking_status <> ALL (ARRAY['confirmed'::text, 'completed'::text])) OR (confirmed_at IS NOT NULL)))`
- `ck_bookings_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_bookings_discount_le_subtotal` (check): `CHECK ((discount_minor <= subtotal_minor))`
- `ck_bookings_discount_minor_fmt` (check): `CHECK ((discount_minor >= 0))`
- `ck_bookings_due_le_total` (check): `CHECK ((amount_due_now_minor <= total_minor))`
- `ck_bookings_guarantee_type` (check): `CHECK ((guarantee_type = ANY (ARRAY['category'::text, 'vehicle'::text])))`
- `ck_bookings_large_luggage_count_nonneg` (check): `CHECK ((large_luggage_count >= 0))`
- `ck_bookings_number_format` (check): `CHECK (((booking_number)::text ~ '^SB[0-9A-Z]{8,18}$'::text))`
- `ck_bookings_passenger_count_pos` (check): `CHECK ((passenger_count > 0))`
- `ck_bookings_passengers_max` (check): `CHECK ((passenger_count <= 16))`
- `ck_bookings_payment_status` (check): `CHECK ((payment_status = ANY (ARRAY['unpaid'::text, 'partially_paid'::text, 'paid'::text, 'refund_pending'::text, 'partially_refunded'::text, 'refunded'::text])))`
- `ck_bookings_schedule_order` (check): `CHECK ((scheduled_end_at > scheduled_start_at))`
- `ck_bookings_small_luggage_count_nonneg` (check): `CHECK ((small_luggage_count >= 0))`
- `ck_bookings_subtotal_minor_fmt` (check): `CHECK ((subtotal_minor >= 0))`
- `ck_bookings_tax_minor_fmt` (check): `CHECK ((tax_minor >= 0))`
- `ck_bookings_total_consistent` (check): `CHECK ((total_minor = ((subtotal_minor - discount_minor) + tax_minor)))`
- `ck_bookings_total_minor_fmt` (check): `CHECK ((total_minor >= 0))`

**Triggers:** `trg_bookings_capacity`, `trg_bookings_commercial`, `trg_bookings_fare_totals`, `trg_bookings_match_quote`, `trg_bookings_no_delete`, `trg_bookings_snapshot_immutable`, `trg_bookings_terminal`, `trg_bookings_updated_at`

## `cancellation_charges`

Itemised cancellation charges (policy fee, retained platform fee, tax).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| cancellation_id | uuid | no |  | FK to booking_cancellations |
| charge_type | text | no |  |  |
| amount_minor | int8 | no |  |  |
| description | varchar(300) | yes |  |  |
| source_rule_id | uuid | yes |  | FK to cancellation_policy_rules |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_cancellation_charges_amount_minor_fmt` (check): `CHECK ((amount_minor >= 0))`
- `ck_cancellation_charges_charge_type` (check): `CHECK ((charge_type = ANY (ARRAY['policy_fee'::text, 'platform_fee_retained'::text, 'driver_compensation'::text, 'tax'::text])))`

**Triggers:** `trg_cancellation_charges_append_only`

## `cancellation_policy_rules`

Time-before-pickup tiers: fee and refundable share. Non-overlapping tiers per version.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| policy_version_id | uuid | no |  | FK to policy_versions |
| min_hours_before_pickup | int4 | no |  |  |
| max_hours_before_pickup | int4 | yes |  |  |
| charge_type | text | no |  |  |
| charge_amount_minor | int8 | yes |  |  |
| charge_bps | int4 | yes |  |  |
| refundable_bps | int4 | no | 10000 |  |
| display_order | int2 | no | 0 |  |
| hours_range | int4range | yes |  | generated |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_cancellation_policy_rules_charge_amount_minor_fmt` (check): `CHECK ((charge_amount_minor >= 0))`
- `ck_cancellation_policy_rules_charge_bps_fmt` (check): `CHECK (((charge_bps >= 0) AND (charge_bps <= 10000)))`
- `ck_cancellation_policy_rules_charge_matches_type` (check): `CHECK ((((charge_type = 'none'::text) AND (charge_amount_minor IS NULL) AND (charge_bps IS NULL)) OR ((charge_type = 'flat'::text) AND (charge_amount_minor IS NOT NULL) AND (charge_bps IS NULL)) OR ((charge_type = ANY (ARRAY['percent_of_total'::text, 'percent_of_paid'::text])) AND (charge_bps IS NOT NULL) AND (charge_amount_minor IS NULL))))`
- `ck_cancellation_policy_rules_charge_type` (check): `CHECK ((charge_type = ANY (ARRAY['none'::text, 'flat'::text, 'percent_of_total'::text, 'percent_of_paid'::text])))`
- `ck_cancellation_policy_rules_display_order_nonneg` (check): `CHECK ((display_order >= 0))`
- `ck_cancellation_policy_rules_hours_order` (check): `CHECK (((max_hours_before_pickup IS NULL) OR (max_hours_before_pickup > min_hours_before_pickup)))`
- `ck_cancellation_policy_rules_min_hours_before_pickup_nonneg` (check): `CHECK ((min_hours_before_pickup >= 0))`
- `ck_cancellation_policy_rules_refundable_bps_fmt` (check): `CHECK (((refundable_bps >= 0) AND (refundable_bps <= 10000)))`
- `ex_cancellation_policy_rules_no_overlapping_tiers` (exclusion): `EXCLUDE USING gist (policy_version_id WITH =, hours_range WITH &&)`

**Triggers:** `trg_cancellation_policy_rules_parent_locked`, `trg_cancellation_policy_rules_updated_at`

## `cities`

Cities in which the platform may operate.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| state_id | uuid | no |  | FK to states |
| name | varchar(100) | no |  |  |
| location | geometry | yes |  |  |
| timezone | varchar(64) | no | 'Asia/Kolkata'::character varying |  |
| is_active | bool | no | true |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_cities_location_fmt` (check): `CHECK ((((st_x(location) >= ('-180'::integer)::double precision) AND (st_x(location) <= (180)::double precision)) AND ((st_y(location) >= ('-90'::integer)::double precision) AND (st_y(location) <= (90)::double precision))))`

**Triggers:** `trg_cities_updated_at`

## `cms_page_versions`

Versioned page content. Policy pages may reference a legal document instead of duplicating text.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| page_id | uuid | no |  | FK to cms_pages |
| version_number | int4 | no |  |  |
| language | varchar(10) | no | 'en'::character varying |  |
| title | varchar(200) | no |  |  |
| body | text | yes |  |  |
| legal_document_id | uuid | yes |  | FK to legal_documents |
| status | text | no | 'draft'::text |  |
| seo | jsonb | no | '{}'::jsonb |  |
| created_by | uuid | yes |  | FK to users |
| published_by | uuid | yes |  | FK to users |
| published_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_cms_page_versions_content_present` (check): `CHECK (((body IS NOT NULL) OR (legal_document_id IS NOT NULL)))`
- `ck_cms_page_versions_published_has_timestamp` (check): `CHECK (((status <> 'published'::text) OR (published_at IS NOT NULL)))`
- `ck_cms_page_versions_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'retired'::text])))`
- `ck_cms_page_versions_version_number_pos` (check): `CHECK ((version_number > 0))`

**Triggers:** `trg_cms_page_versions_locked`, `trg_cms_page_versions_updated_at`

## `cms_pages`

CMS page shells (slug + type). Content lives in versions.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| slug | varchar(150) | no |  |  |
| page_type | text | no |  |  |
| status | text | no | 'draft'::text |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_cms_pages_page_type` (check): `CHECK ((page_type = ANY (ARRAY['static'::text, 'faq'::text, 'policy'::text, 'landing'::text, 'service'::text, 'fleet'::text])))`
- `ck_cms_pages_slug_format` (check): `CHECK (((slug)::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text))`
- `ck_cms_pages_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'archived'::text])))`

**Triggers:** `trg_cms_pages_updated_at`

## `commission_rules`

Commission rule envelopes (default, per partner, per driver). No rates are seeded.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| code | varchar(60) | no |  |  |
| name | varchar(150) | no |  |  |
| scope | text | no |  |  |
| fleet_partner_id | uuid | yes |  | FK to fleet_partners |
| driver_id | uuid | yes |  | FK to driver_profiles |
| service_type_id | uuid | yes |  | FK to service_types |
| status | text | no | 'draft'::text |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_commission_rules_scope` (check): `CHECK ((scope = ANY (ARRAY['default'::text, 'fleet_partner'::text, 'driver'::text])))`
- `ck_commission_rules_scope_matches_target` (check): `CHECK ((((scope = 'default'::text) AND (fleet_partner_id IS NULL) AND (driver_id IS NULL)) OR ((scope = 'fleet_partner'::text) AND (fleet_partner_id IS NOT NULL) AND (driver_id IS NULL)) OR ((scope = 'driver'::text) AND (driver_id IS NOT NULL) AND (fleet_partner_id IS NULL))))`
- `ck_commission_rules_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'archived'::text])))`

**Triggers:** `trg_commission_rules_updated_at`

## `commission_versions`

Effective-dated, immutable-once-published commission parameters.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| commission_rule_id | uuid | no |  | FK to commission_rules |
| version_number | int4 | no |  |  |
| status | text | no | 'draft'::text |  |
| commission_bps | int4 | no |  |  |
| flat_fee_minor | int8 | no | 0 |  |
| effective_from | timestamptz | no |  |  |
| effective_until | timestamptz | yes |  |  |
| published_at | timestamptz | yes |  |  |
| published_by | uuid | yes |  | FK to users |
| validity | tstzrange | yes |  | generated |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_commission_versions_commission_bps_fmt` (check): `CHECK (((commission_bps >= 0) AND (commission_bps <= 10000)))`
- `ck_commission_versions_effective_order` (check): `CHECK (((effective_until IS NULL) OR (effective_until > effective_from)))`
- `ck_commission_versions_flat_fee_minor_fmt` (check): `CHECK ((flat_fee_minor >= 0))`
- `ck_commission_versions_published_has_timestamp` (check): `CHECK (((status <> 'published'::text) OR (published_at IS NOT NULL)))`
- `ck_commission_versions_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'retired'::text])))`
- `ck_commission_versions_version_number_pos` (check): `CHECK ((version_number > 0))`
- `ex_commission_versions_no_overlap_published` (exclusion): `EXCLUDE USING gist (commission_rule_id WITH =, validity WITH &&) WHERE ((status = 'published'::text))`

**Triggers:** `trg_commission_versions_locked`, `trg_commission_versions_updated_at`

## `consent_records`

Append-only consent grants and withdrawals against a specific legal document version.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| legal_document_id | uuid | no |  | FK to legal_documents |
| action | text | no |  |  |
| source | text | no | 'app'::text |  |
| ip_address | inet | yes |  |  |
| user_agent | text | yes |  |  |
| occurred_at | timestamptz | no | now() |  |

**Constraints**

- `ck_consent_records_action` (check): `CHECK ((action = ANY (ARRAY['granted'::text, 'withdrawn'::text])))`
- `ck_consent_records_source` (check): `CHECK ((source = ANY (ARRAY['app'::text, 'web'::text, 'admin'::text, 'import'::text])))`

**Triggers:** `trg_consent_records_append_only`

## `countries`

ISO 3166 countries (India-first).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| iso2 | bpchar(2) | no |  |  |
| iso3 | bpchar(3) | no |  |  |
| name | varchar(100) | no |  |  |
| currency_code | bpchar(3) | no | 'INR'::bpchar |  |
| phone_code | varchar(6) | yes |  |  |
| is_active | bool | no | true |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_countries_currency_code_fmt` (check): `CHECK ((currency_code ~ '^[A-Z]{3}$'::text))`
- `ck_countries_iso2_upper` (check): `CHECK ((iso2 ~ '^[A-Z]{2}$'::text))`
- `ck_countries_iso3_upper` (check): `CHECK ((iso3 ~ '^[A-Z]{3}$'::text))`

**Triggers:** `trg_countries_updated_at`

## `credit_note_items`

Credit note lines.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| credit_note_id | uuid | no |  | FK to credit_notes |
| invoice_item_id | uuid | yes |  | FK to invoice_items |
| line_number | int2 | no |  |  |
| description | varchar(300) | no |  |  |
| taxable_amount_minor | int8 | no |  |  |
| tax_minor | int8 | no |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_credit_note_items_line_number_pos` (check): `CHECK ((line_number > 0))`
- `ck_credit_note_items_tax_minor_fmt` (check): `CHECK ((tax_minor >= 0))`
- `ck_credit_note_items_taxable_amount_minor_fmt` (check): `CHECK ((taxable_amount_minor >= 0))`

**Triggers:** `trg_credit_note_items_append_only`, `trg_credit_note_items_draft_only`

## `credit_notes`

Credit notes against an issued invoice. Immutable once issued.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| credit_note_number | varchar(40) | yes |  |  |
| invoice_sequence_id | uuid | yes |  | FK to invoice_sequences |
| sequence_value | int8 | yes |  |  |
| invoice_id | uuid | no |  | FK to invoices |
| reason | text | no |  |  |
| status | text | no | 'draft'::text |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| subtotal_minor | int8 | no |  |  |
| tax_minor | int8 | no |  |  |
| total_minor | int8 | no |  |  |
| pdf_file_id | uuid | yes |  | FK to stored_files |
| issued_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| refund_id | uuid | yes |  | FK to refunds |
| idempotency_key | varchar(200) | yes |  |  |
| created_by | uuid | yes |  | FK to users |
| issued_by | uuid | yes |  | FK to users |

**Constraints**

- `ck_credit_notes_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_credit_notes_issued_has_number` (check): `CHECK (((status <> 'issued'::text) OR ((credit_note_number IS NOT NULL) AND (invoice_sequence_id IS NOT NULL) AND (sequence_value IS NOT NULL))))`
- `ck_credit_notes_issued_has_timestamp` (check): `CHECK (((status <> 'issued'::text) OR (issued_at IS NOT NULL)))`
- `ck_credit_notes_sequence_value_pos` (check): `CHECK ((sequence_value > 0))`
- `ck_credit_notes_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'issued'::text])))`
- `ck_credit_notes_subtotal_minor_fmt` (check): `CHECK ((subtotal_minor >= 0))`
- `ck_credit_notes_tax_minor_fmt` (check): `CHECK ((tax_minor >= 0))`
- `ck_credit_notes_total_consistent` (check): `CHECK ((total_minor = (subtotal_minor + tax_minor)))`
- `ck_credit_notes_total_minor_fmt` (check): `CHECK ((total_minor >= 0))`

**Triggers:** `trg_credit_notes_limit`, `trg_credit_notes_locked`, `trg_credit_notes_no_delete`, `trg_credit_notes_updated_at`

## `customer_addresses`

Saved customer addresses with validated coordinates.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| customer_id | uuid | no |  | FK to customer_profiles |
| label | text | no |  |  |
| custom_label | varchar(60) | yes |  |  |
| line1 | varchar(200) | no |  |  |
| line2 | varchar(200) | yes |  |  |
| landmark | varchar(200) | yes |  |  |
| city | varchar(100) | no |  |  |
| state_name | varchar(100) | yes |  |  |
| postal_code | varchar(12) | yes |  |  |
| country_code | bpchar(2) | no | 'IN'::bpchar |  |
| location | geometry | no |  |  |
| place_ref | varchar(200) | yes |  |  |
| contact_name | varchar(150) | yes |  |  |
| contact_phone | varchar(16) | yes |  |  |
| is_default | bool | no | false |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_customer_addresses_contact_phone_fmt` (check): `CHECK (((contact_phone)::text ~ '^\+[1-9][0-9]{7,14}$'::text))`
- `ck_customer_addresses_country_code_upper` (check): `CHECK ((country_code ~ '^[A-Z]{2}$'::text))`
- `ck_customer_addresses_custom_label_required` (check): `CHECK (((label <> 'custom'::text) OR (custom_label IS NOT NULL)))`
- `ck_customer_addresses_label` (check): `CHECK ((label = ANY (ARRAY['home'::text, 'work'::text, 'airport'::text, 'hotel'::text, 'custom'::text])))`
- `ck_customer_addresses_location_fmt` (check): `CHECK ((((st_x(location) >= ('-180'::integer)::double precision) AND (st_x(location) <= (180)::double precision)) AND ((st_y(location) >= ('-90'::integer)::double precision) AND (st_y(location) <= (90)::double precision))))`

**Triggers:** `trg_customer_addresses_updated_at`

## `customer_preferences`

Language and privacy preferences. Notification channel preferences live in notification_preferences.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| customer_id | uuid | no |  | PK; FK to customer_profiles |
| language | varchar(10) | no | 'en'::character varying |  |
| analytics_opt_in | bool | no | false |  |
| location_sharing_opt_in | bool | no | false |  |
| default_trip_type | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_customer_preferences_default_trip_type` (check): `CHECK ((default_trip_type = ANY (ARRAY['one_way'::text, 'round_trip'::text, 'hourly_rental'::text, 'multi_day'::text, 'airport_transfer'::text])))`

**Triggers:** `trg_customer_preferences_updated_at`

## `customer_profiles`

Customer domain profile linked 1:1 to a centralised user. No credentials stored here.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| profile_status | text | no | 'active'::text |  |
| alternate_contact_name | varchar(150) | yes |  |  |
| alternate_contact_phone | varchar(16) | yes |  |  |
| date_of_birth | date | yes |  |  |
| marketing_opt_in | bool | no | false |  |
| deletion_requested_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |
| profile_photo_file_id | uuid | yes |  | FK to stored_files |

**Constraints**

- `ck_customer_profiles_alternate_contact_phone_fmt` (check): `CHECK (((alternate_contact_phone)::text ~ '^\+[1-9][0-9]{7,14}$'::text))`
- `ck_customer_profiles_profile_status` (check): `CHECK ((profile_status = ANY (ARRAY['active'::text, 'restricted'::text, 'closed'::text])))`

**Triggers:** `trg_customer_profiles_updated_at`

## `customer_status_history`

Append-only history of customer account status changes.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| customer_id | uuid | no |  | FK to customer_profiles |
| from_status | text | yes |  |  |
| to_status | text | no |  |  |
| reason | text | yes |  |  |
| changed_by | uuid | yes |  | FK to users |
| occurred_at | timestamptz | no | now() |  |

**Triggers:** `trg_customer_status_history_append_only`

## `device_tokens`

Registered push device tokens; revoked rather than deleted.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| platform | text | no |  |  |
| token | text | yes |  |  |
| device_id | varchar(200) | yes |  |  |
| app_version | varchar(40) | yes |  |  |
| last_seen_at | timestamptz | no | now() |  |
| revoked_at | timestamptz | yes |  |  |
| revoked_reason | varchar(100) | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| token_encrypted | text | yes |  |  |
| token_last4 | varchar(4) | yes |  |  |
| token_hash | bpchar(64) | yes |  |  |
| provider | varchar(20) | no | 'fcm'::character varying |  |
| auth_session_id | uuid | yes |  | FK to user_sessions |

**Constraints**

- `ck_device_tokens_no_plaintext_for_new` (check): `CHECK (((token IS NULL) OR (revoked_at IS NOT NULL)))`
- `ck_device_tokens_platform` (check): `CHECK ((platform = ANY (ARRAY['android'::text, 'ios'::text, 'web'::text])))`
- `ck_device_tokens_protected` (check): `CHECK (((token IS NOT NULL) OR ((token_encrypted IS NOT NULL) AND (token_hash IS NOT NULL))))`
- `ck_device_tokens_provider` (check): `CHECK (((provider)::text = ANY ((ARRAY['fcm'::character varying, 'apns'::character varying, 'webpush'::character varying])::text[])))`
- `ck_device_tokens_revocation_pair` (check): `CHECK (((revoked_at IS NULL) = (revoked_reason IS NULL)))`

**Triggers:** `trg_device_tokens_updated_at`

## `dispatch_attempts`

Append-only log of offers/attempts made while dispatching.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| dispatch_request_id | uuid | no |  | FK to dispatch_requests |
| attempted_by | uuid | yes |  | FK to users |
| candidate_driver_id | uuid | yes |  | FK to driver_profiles |
| candidate_vehicle_id | uuid | yes |  | FK to vehicles |
| outcome | text | no |  |  |
| reason | text | yes |  |  |
| occurred_at | timestamptz | no | now() |  |

**Constraints**

- `ck_dispatch_attempts_outcome` (check): `CHECK ((outcome = ANY (ARRAY['offered'::text, 'accepted'::text, 'rejected'::text, 'expired'::text, 'withdrawn'::text, 'failed'::text])))`

**Triggers:** `trg_dispatch_attempts_append_only`

## `dispatch_requests`

Work item asking operations to assign a driver and vehicle to a confirmed booking.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| status | text | no | 'open'::text |  |
| priority | int2 | no | 0 |  |
| due_by | timestamptz | yes |  |  |
| requested_at | timestamptz | no | now() |  |
| closed_at | timestamptz | yes |  |  |
| notes | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_dispatch_requests_priority_nonneg` (check): `CHECK ((priority >= 0))`
- `ck_dispatch_requests_status` (check): `CHECK ((status = ANY (ARRAY['open'::text, 'assigned'::text, 'cancelled'::text, 'escalated'::text])))`

**Triggers:** `trg_dispatch_requests_updated_at`

## `document_types`

Document type catalogue (registration, insurance, licence ...). Seeded reference data.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| code | varchar(60) | no |  |  |
| owner_type | text | no |  |  |
| name | varchar(150) | no |  |  |
| requires_expiry | bool | no | true |  |
| is_required | bool | no | true |  |
| blocks_assignment_when_expired | bool | no | true |  |
| reminder_days_before_expiry | int4 | yes |  |  |
| status | text | no | 'active'::text |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_document_types_owner_type` (check): `CHECK ((owner_type = ANY (ARRAY['vehicle'::text, 'driver'::text, 'fleet_partner'::text])))`
- `ck_document_types_status` (check): `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`

**Triggers:** `trg_document_types_updated_at`

## `document_verifications`

Append-only review trail for vehicle, driver and partner documents (explicit FKs, no polymorphism).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| vehicle_document_id | uuid | yes |  | FK to vehicle_documents |
| driver_document_id | uuid | yes |  | FK to driver_documents |
| partner_document_id | uuid | yes |  | FK to fleet_partner_documents |
| action | text | no |  |  |
| performed_by | uuid | yes |  | FK to users |
| reason | text | yes |  |  |
| occurred_at | timestamptz | no | now() |  |

**Constraints**

- `ck_document_verifications_action` (check): `CHECK ((action = ANY (ARRAY['submitted'::text, 'review_started'::text, 'approved'::text, 'rejected'::text, 'changes_requested'::text, 'expired'::text, 'superseded'::text])))`
- `ck_document_verifications_one_subject` (check): `CHECK ((num_nonnulls(vehicle_document_id, driver_document_id, partner_document_id) = 1))`

**Triggers:** `trg_document_verifications_append_only`

## `driver_availability`

Recurring weekly working windows in local (Asia/Kolkata) time. Overnight windows are split.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| driver_id | uuid | no |  | FK to driver_profiles |
| day_of_week | int2 | no |  |  |
| start_time | time | no |  |  |
| end_time | time | no |  |  |
| valid_from | date | no |  |  |
| valid_until | date | yes |  |  |
| validity | daterange | yes |  | generated |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_driver_availability_dow_range` (check): `CHECK (((day_of_week >= 0) AND (day_of_week <= 6)))`
- `ck_driver_availability_time_order` (check): `CHECK ((end_time > start_time))`
- `ck_driver_availability_validity_order` (check): `CHECK (((valid_until IS NULL) OR (valid_until >= valid_from)))`
- `ex_driver_availability_one_window_per_day` (exclusion): `EXCLUDE USING gist (driver_id WITH =, day_of_week WITH =, validity WITH &&)`

**Triggers:** `trg_driver_availability_updated_at`

## `driver_documents`

Driver documents (licence, ID, police verification ...).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| driver_id | uuid | no |  | FK to driver_profiles |
| document_type_id | uuid | no |  | FK to document_types |
| document_number | varchar(100) | yes |  |  |
| file_id | uuid | no |  | FK to stored_files |
| issued_on | date | yes |  |  |
| expires_on | date | yes |  |  |
| status | text | no | 'uploaded'::text |  |
| reviewed_by | uuid | yes |  | FK to users |
| reviewed_at | timestamptz | yes |  |  |
| rejection_reason | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| document_number_encrypted | text | yes |  |  |
| document_number_last4 | varchar(4) | yes |  |  |

**Constraints**

- `ck_driver_documents_document_number_last4_needs_value` (check): `CHECK (((document_number_last4 IS NULL) OR (document_number_encrypted IS NOT NULL)))`
- `ck_driver_documents_no_plaintext_document_number` (check): `CHECK ((document_number IS NULL)) NOT VALID`
- `ck_driver_documents_rejection_has_reason` (check): `CHECK (((status <> 'rejected'::text) OR (rejection_reason IS NOT NULL)))`
- `ck_driver_documents_review_complete` (check): `CHECK (((status <> ALL (ARRAY['approved'::text, 'rejected'::text])) OR ((reviewed_by IS NOT NULL) AND (reviewed_at IS NOT NULL))))`
- `ck_driver_documents_status` (check): `CHECK ((status = ANY (ARRAY['uploaded'::text, 'under_review'::text, 'approved'::text, 'rejected'::text, 'expired'::text, 'superseded'::text])))`
- `ck_driver_documents_validity_order` (check): `CHECK (((expires_on IS NULL) OR (issued_on IS NULL) OR (expires_on >= issued_on)))`

**Triggers:** `trg_driver_documents_file_guard`, `trg_driver_documents_updated_at`

## `driver_earnings`

Per-trip driver earning snapshot; unique per (driver, trip, bill version) so repeated completion cannot duplicate earnings.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| driver_id | uuid | no |  | FK to driver_profiles |
| trip_id | uuid | no |  | FK to trips |
| trip_completion_id | uuid | no |  | FK to trip_completion_records |
| commission_version_id | uuid | yes |  | FK to commission_versions |
| bill_version | int4 | no | 1 |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| gross_fare_minor | int8 | no |  |  |
| commission_minor | int8 | no |  |  |
| adjustments_minor | int8 | no | 0 |  |
| net_earning_minor | int8 | no |  |  |
| cash_collected_minor | int8 | no | 0 |  |
| status | text | no | 'pending'::text |  |
| earned_at | timestamptz | no | now() |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| policy_snapshot | jsonb | no | '{}'::jsonb |  |
| beneficiary_snapshot | jsonb | no | '{}'::jsonb |  |
| journal_id | uuid | yes |  | FK to financial_journals |
| reversal_journal_id | uuid | yes |  | FK to financial_journals |

**Constraints**

- `ck_driver_earnings_bill_version_pos` (check): `CHECK ((bill_version > 0))`
- `ck_driver_earnings_cash_collected_minor_fmt` (check): `CHECK ((cash_collected_minor >= 0))`
- `ck_driver_earnings_commission_le_gross` (check): `CHECK ((commission_minor <= gross_fare_minor))`
- `ck_driver_earnings_commission_minor_fmt` (check): `CHECK ((commission_minor >= 0))`
- `ck_driver_earnings_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_driver_earnings_gross_fare_minor_fmt` (check): `CHECK ((gross_fare_minor >= 0))`
- `ck_driver_earnings_net_consistent` (check): `CHECK ((net_earning_minor = ((gross_fare_minor - commission_minor) + adjustments_minor)))`
- `ck_driver_earnings_status` (check): `CHECK ((status = ANY (ARRAY['pending'::text, 'available'::text, 'on_hold'::text, 'settled'::text, 'reversed'::text])))`

**Triggers:** `trg_driver_earnings_guard`, `trg_driver_earnings_no_delete`, `trg_driver_earnings_updated_at`

## `driver_location_latest`

Latest accepted location per driver while a tracking session is active (upserted in event order, deleted when the session ends). Supports nearest-driver spatial queries.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| driver_id | uuid | no |  | PK; FK to driver_profiles |
| trip_id | uuid | no |  | FK to trips |
| location | geometry | no |  |  |
| accuracy_m | numeric | yes |  |  |
| speed_mps | numeric | yes |  |  |
| heading_deg | numeric | yes |  |  |
| recorded_at | timestamptz | no |  |  |
| received_at | timestamptz | no | now() |  |
| tracking_session_id | uuid | no |  | FK to tracking_sessions |
| assignment_id | uuid | no |  |  |
| vehicle_id | uuid | no |  |  |
| event_id | uuid | no |  |  |
| client_sequence | int8 | no |  |  |

**Constraints**

- `ck_driver_location_latest_client_sequence_nonneg` (check): `CHECK ((client_sequence >= 0))`
- `ck_driver_location_latest_heading_range` (check): `CHECK (((heading_deg IS NULL) OR ((heading_deg >= (0)::numeric) AND (heading_deg < (360)::numeric))))`
- `ck_driver_location_latest_location_fmt` (check): `CHECK ((((st_x(location) >= ('-180'::integer)::double precision) AND (st_x(location) <= (180)::double precision)) AND ((st_y(location) >= ('-90'::integer)::double precision) AND (st_y(location) <= (90)::double precision))))`
- `ck_driver_location_latest_location_not_empty` (check): `CHECK ((NOT st_isempty(location)))`

## `driver_locations`

High-volume location history, range-partitioned monthly by recorded_at. Every point names its tracking session, trip, driver, assignment and vehicle; retention is a separate, not yet approved, operation.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| recorded_at | timestamptz | no |  | PK |
| driver_id | uuid | no |  | FK to driver_profiles |
| trip_id | uuid | no |  | FK to trips |
| tracking_session_id | uuid | no |  | FK to tracking_sessions |
| location | geometry | no |  |  |
| accuracy_m | numeric | yes |  |  |
| speed_mps | numeric | yes |  |  |
| heading_deg | numeric | yes |  |  |
| received_at | timestamptz | no | now() |  |
| assignment_id | uuid | no |  |  |
| vehicle_id | uuid | no |  |  |
| client_event_id | varchar(64) | no |  |  |
| client_sequence | int8 | no |  |  |
| altitude_m | numeric | yes |  |  |
| source | text | no | 'unknown'::text |  |
| quality_flags | _text | no | '{}'::text[] |  |

**Constraints**

- `ck_driver_locations_accuracy_nonneg` (check): `CHECK (((accuracy_m IS NULL) OR (accuracy_m >= (0)::numeric)))`
- `ck_driver_locations_altitude_range` (check): `CHECK (((altitude_m IS NULL) OR ((altitude_m >= ('-500'::integer)::numeric) AND (altitude_m <= (20000)::numeric))))`
- `ck_driver_locations_client_sequence_nonneg` (check): `CHECK ((client_sequence >= 0))`
- `ck_driver_locations_event_id_format` (check): `CHECK (((client_event_id)::text ~ '^[A-Za-z0-9_-]{8,64}$'::text))`
- `ck_driver_locations_heading_range` (check): `CHECK (((heading_deg IS NULL) OR ((heading_deg >= (0)::numeric) AND (heading_deg < (360)::numeric))))`
- `ck_driver_locations_location_fmt` (check): `CHECK ((((st_x(location) >= ('-180'::integer)::double precision) AND (st_x(location) <= (180)::double precision)) AND ((st_y(location) >= ('-90'::integer)::double precision) AND (st_y(location) <= (90)::double precision))))`
- `ck_driver_locations_location_not_empty` (check): `CHECK ((NOT st_isempty(location)))`
- `ck_driver_locations_source` (check): `CHECK ((source = ANY (ARRAY['gps'::text, 'fused'::text, 'network'::text, 'unknown'::text])))`
- `ck_driver_locations_speed_nonneg` (check): `CHECK (((speed_mps IS NULL) OR (speed_mps >= (0)::numeric)))`

**Triggers:** `trg_driver_locations_event_guard`

## `driver_profiles`

Driver domain profile. Approval/eligibility is independent of authentication status.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| fleet_partner_id | uuid | yes |  | FK to fleet_partners |
| licence_number_encrypted | text | yes |  |  |
| licence_number_hash | bpchar(64) | yes |  |  |
| licence_number_last4 | varchar(4) | yes |  |  |
| licence_class | varchar(30) | yes |  |  |
| licence_issued_on | date | yes |  |  |
| licence_valid_until | date | yes |  |  |
| approval_status | text | no | 'pending_documents'::text |  |
| eligibility_status | text | no | 'ineligible'::text |  |
| eligibility_reason | varchar(200) | yes |  |  |
| availability_status | text | no | 'offline'::text |  |
| default_vehicle_id | uuid | yes |  | FK to vehicles |
| rating_average | numeric | yes |  |  |
| rating_count | int4 | no | 0 |  |
| date_of_birth | date | yes |  |  |
| approved_by | uuid | yes |  | FK to users |
| approved_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_driver_profiles_approval_status` (check): `CHECK ((approval_status = ANY (ARRAY['pending_documents'::text, 'under_review'::text, 'approved'::text, 'changes_requested'::text, 'suspended'::text, 'rejected'::text])))`
- `ck_driver_profiles_approved_has_actor` (check): `CHECK (((approval_status <> 'approved'::text) OR ((approved_at IS NOT NULL) AND (approved_by IS NOT NULL))))`
- `ck_driver_profiles_availability_status` (check): `CHECK ((availability_status = ANY (ARRAY['offline'::text, 'online'::text])))`
- `ck_driver_profiles_eligibility_status` (check): `CHECK ((eligibility_status = ANY (ARRAY['ineligible'::text, 'eligible'::text])))`
- `ck_driver_profiles_eligible_requires_approval` (check): `CHECK (((eligibility_status <> 'eligible'::text) OR (approval_status = 'approved'::text)))`
- `ck_driver_profiles_licence_all_or_none` (check): `CHECK ((((licence_number_encrypted IS NULL) = (licence_number_hash IS NULL)) AND ((licence_number_hash IS NULL) = (licence_number_last4 IS NULL))))`
- `ck_driver_profiles_licence_number_hash_fmt` (check): `CHECK ((licence_number_hash ~ '^[0-9a-f]{64}$'::text))`
- `ck_driver_profiles_rating_count_nonneg` (check): `CHECK ((rating_count >= 0))`
- `ck_driver_profiles_rating_range` (check): `CHECK (((rating_average IS NULL) OR ((rating_average >= (1)::numeric) AND (rating_average <= (5)::numeric))))`
- `ck_driver_profiles_review_requires_licence` (check): `CHECK (((approval_status = ANY (ARRAY['pending_documents'::text, 'changes_requested'::text, 'rejected'::text, 'suspended'::text])) OR ((licence_number_hash IS NOT NULL) AND (licence_valid_until IS NOT NULL))))`

**Triggers:** `trg_driver_profiles_updated_at`

## `driver_status_history`

Append-only driver approval/eligibility transitions.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| driver_id | uuid | no |  | FK to driver_profiles |
| status_type | text | no |  |  |
| from_status | text | yes |  |  |
| to_status | text | no |  |  |
| reason | text | yes |  |  |
| changed_by | uuid | yes |  | FK to users |
| occurred_at | timestamptz | no | now() |  |

**Constraints**

- `ck_driver_status_history_status_type` (check): `CHECK ((status_type = ANY (ARRAY['approval'::text, 'eligibility'::text, 'availability'::text])))`

**Triggers:** `trg_driver_status_history_append_only`

## `driver_vehicle_assignments`

Standing driver-to-vehicle assignments. No overlapping active assignment per driver or vehicle.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| driver_id | uuid | no |  | FK to driver_profiles |
| vehicle_id | uuid | no |  | FK to vehicles |
| starts_at | timestamptz | no |  |  |
| ends_at | timestamptz | yes |  |  |
| valid_during | tstzrange | yes |  | generated |
| status | text | no | 'active'::text |  |
| assigned_by | uuid | yes |  | FK to users |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_driver_vehicle_assignments_status` (check): `CHECK ((status = ANY (ARRAY['active'::text, 'ended'::text])))`
- `ck_driver_vehicle_assignments_window_order` (check): `CHECK (((ends_at IS NULL) OR (ends_at > starts_at)))`
- `ex_driver_vehicle_assignments_driver_no_overlap` (exclusion): `EXCLUDE USING gist (driver_id WITH =, valid_during WITH &&) WHERE ((status = 'active'::text))`
- `ex_driver_vehicle_assignments_vehicle_no_overlap` (exclusion): `EXCLUDE USING gist (vehicle_id WITH =, valid_during WITH &&) WHERE ((status = 'active'::text))`

**Triggers:** `trg_driver_vehicle_assignments_default_vehicle`, `trg_driver_vehicle_assignments_guard`, `trg_driver_vehicle_assignments_updated_at`

## `email_change_requests`

Pending email address changes: hashed single-use token bound to the account, its current address and the requested address. The account email changes only when the token is confirmed.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| current_email | citext | no |  |  |
| new_email | citext | no |  |  |
| token_hash | bpchar(64) | no |  |  |
| expires_at | timestamptz | no |  |  |
| consumed_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_email_change_requests_emails_differ` (check): `CHECK ((current_email <> new_email))`
- `ck_email_change_requests_expires_after_created` (check): `CHECK ((expires_at > created_at))`
- `ck_email_change_requests_token_hash_fmt` (check): `CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))`

## `email_verification_tokens`

Hashed single-use email verification tokens.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| email | citext | no |  |  |
| token_hash | bpchar(64) | no |  |  |
| expires_at | timestamptz | no |  |  |
| consumed_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_email_verification_tokens_expires_after_created` (check): `CHECK ((expires_at > created_at))`
- `ck_email_verification_tokens_token_hash_fmt` (check): `CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))`

**Triggers:** `trg_email_verification_tokens_check`

## `emergency_contacts`

Emergency contacts of any platform user (customers and drivers share this single table).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| full_name | varchar(150) | no |  |  |
| relationship | varchar(60) | yes |  |  |
| phone | varchar(16) | no |  |  |
| is_primary | bool | no | false |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_emergency_contacts_phone_fmt` (check): `CHECK (((phone)::text ~ '^\+[1-9][0-9]{7,14}$'::text))`

**Triggers:** `trg_emergency_contacts_updated_at`

## `enquiries`

Public travel enquiries captured from website/app/phone.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| enquiry_number | varchar(20) | no | fn_generate_reference('EQ'::text, 8) |  |
| full_name | varchar(150) | no |  |  |
| email | citext | yes |  |  |
| phone | varchar(16) | yes |  |  |
| service_type_id | uuid | yes |  | FK to service_types |
| pickup_text | varchar(300) | yes |  |  |
| drop_text | varchar(300) | yes |  |  |
| travel_date | date | yes |  |  |
| passenger_count | int2 | yes |  |  |
| message | text | yes |  |  |
| source | text | no | 'website'::text |  |
| status | text | no | 'new'::text |  |
| assigned_to | uuid | yes |  | FK to users |
| converted_booking_id | uuid | yes |  | FK to bookings |
| ip_address | inet | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_enquiries_contact_present` (check): `CHECK (((email IS NOT NULL) OR (phone IS NOT NULL)))`
- `ck_enquiries_converted_has_booking` (check): `CHECK (((status <> 'converted'::text) OR (converted_booking_id IS NOT NULL)))`
- `ck_enquiries_passengers_positive` (check): `CHECK (((passenger_count IS NULL) OR (passenger_count > 0)))`
- `ck_enquiries_phone_fmt` (check): `CHECK (((phone)::text ~ '^\+[1-9][0-9]{7,14}$'::text))`
- `ck_enquiries_source` (check): `CHECK ((source = ANY (ARRAY['website'::text, 'app'::text, 'phone'::text, 'walk_in'::text])))`
- `ck_enquiries_status` (check): `CHECK ((status = ANY (ARRAY['new'::text, 'contacted'::text, 'quoted'::text, 'converted'::text, 'closed'::text, 'spam'::text])))`

**Triggers:** `trg_enquiries_updated_at`

## `enquiry_status_history`

Append-only follow-up and status history of an enquiry.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| enquiry_id | uuid | no |  | FK to enquiries |
| from_status | text | yes |  |  |
| to_status | text | no |  |  |
| note | text | yes |  |  |
| follow_up_at | timestamptz | yes |  |  |
| changed_by | uuid | yes |  | FK to users |
| occurred_at | timestamptz | no | now() |  |

**Triggers:** `trg_enquiry_status_history_append_only`

## `file_access_records`

Append-only log of access to stored files (no public paths are ever issued).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| file_id | uuid | no |  | FK to stored_files |
| accessed_by | uuid | yes |  | FK to users |
| access_type | text | no |  |  |
| ip_address | inet | yes |  |  |
| correlation_id | varchar(100) | yes |  |  |
| occurred_at | timestamptz | no | now() |  |

**Constraints**

- `ck_file_access_records_access_type` (check): `CHECK ((access_type = ANY (ARRAY['upload'::text, 'download'::text, 'view'::text, 'delete'::text, 'signed_url_issued'::text])))`

**Triggers:** `trg_file_access_records_append_only`

## `financial_exceptions`

Financial exceptions: blocked operations (missing policy or configuration) and reconciliation discrepancies. Resolved only through an authorised, audited action; records are never silently corrected.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| exception_type | text | no |  |  |
| severity | text | no | 'blocking'::text |  |
| status | text | no | 'open'::text |  |
| dedupe_key | varchar(200) | no |  |  |
| source_type | varchar(40) | yes |  |  |
| source_id | uuid | yes |  |  |
| booking_id | uuid | yes |  | FK to bookings |
| trip_id | uuid | yes |  | FK to trips |
| reconciliation_run_id | uuid | yes |  | FK to financial_reconciliation_runs |
| summary | varchar(300) | no |  |  |
| details | jsonb | no | '{}'::jsonb |  |
| resolved_by | uuid | yes |  | FK to users |
| resolved_at | timestamptz | yes |  |  |
| resolution_note | text | yes |  |  |
| adjustment_ref | varchar(100) | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| version | int4 | no | 1 |  |

**Constraints**

- `ck_financial_exceptions_exception_type` (check): `CHECK ((exception_type = ANY (ARRAY['missing_commission_policy'::text, 'missing_tax_configuration'::text, 'missing_invoice_sequence'::text, 'compensation_model_unconfigured'::text, 'rounding_policy_unconfigured'::text, 'beneficiary_unresolved'::text, 'amount_mismatch'::text, 'currency_mismatch'::text, 'unbalanced_journal'::text, 'duplicate_record'::text, 'orphaned_reservation'::text, 'unknown_provider_outcome'::text, 'provider_mismatch'::text, 'post_settlement_refund'::text, 'invalid_transition'::text, 'other'::text])))`
- `ck_financial_exceptions_resolution_complete` (check): `CHECK (((status <> ALL (ARRAY['resolved'::text, 'dismissed'::text])) OR ((resolved_by IS NOT NULL) AND (resolved_at IS NOT NULL) AND (resolution_note IS NOT NULL))))`
- `ck_financial_exceptions_severity` (check): `CHECK ((severity = ANY (ARRAY['warning'::text, 'blocking'::text])))`
- `ck_financial_exceptions_status` (check): `CHECK ((status = ANY (ARRAY['open'::text, 'under_review'::text, 'resolved'::text, 'dismissed'::text])))`

**Triggers:** `trg_financial_exceptions_updated_at`

## `financial_journals`

Journal headers of the financial ledger: one row per atomic posting, with its source, idempotency reference and optional reversal link. Lines are financial_ledger_entries.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| journal_ref | varchar(30) | no | fn_generate_reference('JR'::text, 12) |  |
| classification | text | no |  |  |
| source_type | varchar(40) | no |  |  |
| source_id | uuid | no |  |  |
| source_event_ref | varchar(120) | yes |  |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| effective_at | timestamptz | no |  |  |
| recorded_at | timestamptz | no | now() |  |
| tx_id | int8 | no | txid_current() |  |
| reversal_of_journal_id | uuid | yes |  | FK to financial_journals |
| idempotency_key | varchar(200) | no |  |  |
| actor_user_id | uuid | yes |  | FK to users |
| metadata | jsonb | no | '{}'::jsonb |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_financial_journals_classification` (check): `CHECK ((classification = ANY (ARRAY['earning_recognition'::text, 'earning_reversal'::text, 'payout_completion'::text, 'payout_reversal'::text, 'adjustment'::text])))`
- `ck_financial_journals_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_financial_journals_reversal_classification` (check): `CHECK (((reversal_of_journal_id IS NULL) OR (classification = ANY (ARRAY['earning_reversal'::text, 'payout_reversal'::text, 'adjustment'::text]))))`

**Triggers:** `trg_financial_journals_append_only`, `trg_financial_journals_shape`

## `financial_ledger_entries`

Append-only single-entry sub-ledger with explicit debit/credit and journal grouping. Each journal must balance at commit (deferred trigger).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| journal_id | uuid | no |  | FK to financial_journals |
| account_type | text | no |  |  |
| driver_id | uuid | yes |  | FK to driver_profiles |
| fleet_partner_id | uuid | yes |  | FK to fleet_partners |
| customer_id | uuid | yes |  | FK to customer_profiles |
| entry_type | text | no |  |  |
| direction | text | no |  |  |
| amount_minor | int8 | no |  |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| trip_id | uuid | yes |  | FK to trips |
| booking_id | uuid | yes |  | FK to bookings |
| bill_version | int4 | yes |  |  |
| dedupe_key | varchar(200) | no |  |  |
| description | varchar(300) | yes |  |  |
| posted_at | timestamptz | no | now() |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_financial_ledger_entries_account_matches_owner` (check): `CHECK ((((account_type = 'platform'::text) AND (driver_id IS NULL) AND (fleet_partner_id IS NULL) AND (customer_id IS NULL)) OR ((account_type = 'driver'::text) AND (driver_id IS NOT NULL) AND (fleet_partner_id IS NULL) AND (customer_id IS NULL)) OR ((account_type = 'fleet_partner'::text) AND (fleet_partner_id IS NOT NULL) AND (driver_id IS NULL) AND (customer_id IS NULL)) OR ((account_type = 'customer'::text) AND (customer_id IS NOT NULL) AND (driver_id IS NULL) AND (fleet_partner_id IS NULL))))`
- `ck_financial_ledger_entries_account_type` (check): `CHECK ((account_type = ANY (ARRAY['platform'::text, 'driver'::text, 'fleet_partner'::text, 'customer'::text])))`
- `ck_financial_ledger_entries_amount_minor_pos` (check): `CHECK ((amount_minor > 0))`
- `ck_financial_ledger_entries_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_financial_ledger_entries_direction` (check): `CHECK ((direction = ANY (ARRAY['debit'::text, 'credit'::text])))`
- `ck_financial_ledger_entries_entry_type` (check): `CHECK ((entry_type = ANY (ARRAY['trip_earning'::text, 'commission'::text, 'cash_collected'::text, 'incentive'::text, 'adjustment'::text, 'payout'::text, 'refund'::text, 'reversal'::text, 'payment_received'::text])))`

**Triggers:** `trg_financial_ledger_entries_append_only`, `trg_financial_ledger_entries_guard`, `trg_ledger_journal_balance`

## `financial_reconciliation_runs`

Read-only financial reconciliation runs. A run records what was checked and which exceptions it raised; it never changes financial records.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| run_type | text | no |  |  |
| status | text | no | 'running'::text |  |
| started_by | uuid | no |  | FK to users |
| checks_run | int4 | no | 0 |  |
| exceptions_raised | int4 | no | 0 |  |
| completed_at | timestamptz | yes |  |  |
| summary | jsonb | no | '{}'::jsonb |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_financial_reconciliation_runs_checks_run_nonneg` (check): `CHECK ((checks_run >= 0))`
- `ck_financial_reconciliation_runs_exceptions_raised_nonneg` (check): `CHECK ((exceptions_raised >= 0))`
- `ck_financial_reconciliation_runs_run_type` (check): `CHECK ((run_type = ANY (ARRAY['ledger'::text, 'earnings'::text, 'invoices'::text, 'settlements'::text, 'payouts'::text, 'all'::text])))`
- `ck_financial_reconciliation_runs_status` (check): `CHECK ((status = ANY (ARRAY['running'::text, 'completed'::text, 'failed'::text])))`

## `fleet_partner_addresses`

Registered / operating / billing addresses of a partner.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| partner_id | uuid | no |  | FK to fleet_partners |
| address_type | text | no |  |  |
| line1 | varchar(200) | no |  |  |
| line2 | varchar(200) | yes |  |  |
| city | varchar(100) | no |  |  |
| state_name | varchar(100) | yes |  |  |
| postal_code | varchar(12) | yes |  |  |
| country_code | bpchar(2) | no | 'IN'::bpchar |  |
| location | geometry | yes |  |  |
| is_primary | bool | no | false |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_fleet_partner_addresses_address_type` (check): `CHECK ((address_type = ANY (ARRAY['registered'::text, 'operating'::text, 'billing'::text])))`
- `ck_fleet_partner_addresses_location_fmt` (check): `CHECK ((((st_x(location) >= ('-180'::integer)::double precision) AND (st_x(location) <= (180)::double precision)) AND ((st_y(location) >= ('-90'::integer)::double precision) AND (st_y(location) <= (90)::double precision))))`

**Triggers:** `trg_fleet_partner_addresses_updated_at`

## `fleet_partner_documents`

Partner KYC / business documents.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| partner_id | uuid | no |  | FK to fleet_partners |
| document_type_id | uuid | no |  | FK to document_types |
| document_number | varchar(100) | yes |  |  |
| file_id | uuid | no |  | FK to stored_files |
| issued_on | date | yes |  |  |
| expires_on | date | yes |  |  |
| status | text | no | 'uploaded'::text |  |
| reviewed_by | uuid | yes |  | FK to users |
| reviewed_at | timestamptz | yes |  |  |
| rejection_reason | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| document_number_encrypted | text | yes |  |  |
| document_number_last4 | varchar(4) | yes |  |  |

**Constraints**

- `ck_fleet_partner_documents_document_number_last4_needs_value` (check): `CHECK (((document_number_last4 IS NULL) OR (document_number_encrypted IS NOT NULL)))`
- `ck_fleet_partner_documents_no_plaintext_document_number` (check): `CHECK ((document_number IS NULL)) NOT VALID`
- `ck_fleet_partner_documents_rejection_has_reason` (check): `CHECK (((status <> 'rejected'::text) OR (rejection_reason IS NOT NULL)))`
- `ck_fleet_partner_documents_review_complete` (check): `CHECK (((status <> ALL (ARRAY['approved'::text, 'rejected'::text])) OR ((reviewed_by IS NOT NULL) AND (reviewed_at IS NOT NULL))))`
- `ck_fleet_partner_documents_status` (check): `CHECK ((status = ANY (ARRAY['uploaded'::text, 'under_review'::text, 'approved'::text, 'rejected'::text, 'expired'::text, 'superseded'::text])))`
- `ck_fleet_partner_documents_validity_order` (check): `CHECK (((expires_on IS NULL) OR (issued_on IS NULL) OR (expires_on >= issued_on)))`

**Triggers:** `trg_fleet_partner_documents_file_guard`, `trg_fleet_partner_documents_updated_at`

## `fleet_partner_earnings`

Per-trip fleet partner earning snapshot.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| fleet_partner_id | uuid | no |  | FK to fleet_partners |
| trip_id | uuid | no |  | FK to trips |
| driver_earning_id | uuid | yes |  | FK to driver_earnings |
| commission_version_id | uuid | yes |  | FK to commission_versions |
| bill_version | int4 | no | 1 |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| gross_fare_minor | int8 | no |  |  |
| commission_minor | int8 | no |  |  |
| adjustments_minor | int8 | no | 0 |  |
| net_earning_minor | int8 | no |  |  |
| status | text | no | 'pending'::text |  |
| earned_at | timestamptz | no | now() |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| policy_snapshot | jsonb | no | '{}'::jsonb |  |
| beneficiary_snapshot | jsonb | no | '{}'::jsonb |  |
| journal_id | uuid | yes |  | FK to financial_journals |
| reversal_journal_id | uuid | yes |  | FK to financial_journals |

**Constraints**

- `ck_fleet_partner_earnings_bill_version_pos` (check): `CHECK ((bill_version > 0))`
- `ck_fleet_partner_earnings_commission_le_gross` (check): `CHECK ((commission_minor <= gross_fare_minor))`
- `ck_fleet_partner_earnings_commission_minor_fmt` (check): `CHECK ((commission_minor >= 0))`
- `ck_fleet_partner_earnings_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_fleet_partner_earnings_gross_fare_minor_fmt` (check): `CHECK ((gross_fare_minor >= 0))`
- `ck_fleet_partner_earnings_net_consistent` (check): `CHECK ((net_earning_minor = ((gross_fare_minor - commission_minor) + adjustments_minor)))`
- `ck_fleet_partner_earnings_status` (check): `CHECK ((status = ANY (ARRAY['pending'::text, 'available'::text, 'on_hold'::text, 'settled'::text, 'reversed'::text])))`

**Triggers:** `trg_fleet_partner_earnings_guard`, `trg_fleet_partner_earnings_no_delete`, `trg_fleet_partner_earnings_updated_at`

## `fleet_partner_users`

Membership of platform users in a fleet partner organisation.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| partner_id | uuid | no |  | FK to fleet_partners |
| user_id | uuid | no |  | FK to users |
| membership_role | text | no |  |  |
| is_active | bool | no | true |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_fleet_partner_users_membership_role` (check): `CHECK ((membership_role = ANY (ARRAY['owner'::text, 'manager'::text, 'staff'::text])))`

**Triggers:** `trg_fleet_partner_users_check`, `trg_fleet_partner_users_updated_at`

## `fleet_partners`

Fleet operators (individual or business). Self-service portal is a future phase.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| partner_type | text | no |  |  |
| legal_name | varchar(200) | no |  |  |
| trade_name | varchar(200) | yes |  |  |
| gstin | varchar(15) | yes |  |  |
| pan | varchar(10) | yes |  |  |
| contact_name | varchar(150) | no |  |  |
| contact_email | citext | yes |  |  |
| contact_phone | varchar(16) | no |  |  |
| operational_status | text | no | 'inactive'::text |  |
| approval_status | text | no | 'pending'::text |  |
| self_service_enabled | bool | no | false |  |
| approved_by | uuid | yes |  | FK to users |
| approved_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |
| pan_encrypted | text | yes |  |  |
| pan_last4 | varchar(4) | yes |  |  |

**Constraints**

- `ck_fleet_partners_active_requires_approval` (check): `CHECK (((operational_status <> 'active'::text) OR (approval_status = 'approved'::text)))`
- `ck_fleet_partners_approval_status` (check): `CHECK ((approval_status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'suspended'::text])))`
- `ck_fleet_partners_approved_has_actor` (check): `CHECK (((approval_status <> 'approved'::text) OR ((approved_at IS NOT NULL) AND (approved_by IS NOT NULL))))`
- `ck_fleet_partners_contact_phone_fmt` (check): `CHECK (((contact_phone)::text ~ '^\+[1-9][0-9]{7,14}$'::text))`
- `ck_fleet_partners_gstin_format` (check): `CHECK (((gstin IS NULL) OR ((gstin)::text ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'::text)))`
- `ck_fleet_partners_no_plaintext_pan` (check): `CHECK ((pan IS NULL)) NOT VALID`
- `ck_fleet_partners_operational_status` (check): `CHECK ((operational_status = ANY (ARRAY['inactive'::text, 'active'::text, 'suspended'::text])))`
- `ck_fleet_partners_pan_encrypted_all_or_none` (check): `CHECK (((pan_encrypted IS NULL) = (pan_last4 IS NULL)))`
- `ck_fleet_partners_pan_format` (check): `CHECK (((pan IS NULL) OR ((pan)::text ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'::text)))`
- `ck_fleet_partners_partner_type` (check): `CHECK ((partner_type = ANY (ARRAY['individual'::text, 'business'::text])))`

**Triggers:** `trg_fleet_partners_updated_at`

## `idempotency_records`

Scoped idempotency keys with request fingerprints. Same key + different fingerprint = conflict.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| scope | varchar(80) | no |  |  |
| actor_id | uuid | yes |  | FK to users |
| idempotency_key | varchar(200) | no |  |  |
| request_fingerprint | bpchar(64) | no |  |  |
| status | text | no | 'in_progress'::text |  |
| response_code | int2 | yes |  |  |
| response_body | jsonb | yes |  |  |
| resource_type | varchar(60) | yes |  |  |
| resource_id | uuid | yes |  |  |
| locked_until | timestamptz | yes |  |  |
| expires_at | timestamptz | no |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_idempotency_records_expires_after_created` (check): `CHECK ((expires_at > created_at))`
- `ck_idempotency_records_request_fingerprint_fmt` (check): `CHECK ((request_fingerprint ~ '^[0-9a-f]{64}$'::text))`
- `ck_idempotency_records_status` (check): `CHECK ((status = ANY (ARRAY['in_progress'::text, 'completed'::text, 'failed'::text])))`

## `inventory_holds`

Temporary category-capacity holds placed at checkout; expire automatically.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| service_area_id | uuid | no |  | FK to service_areas |
| vehicle_category_id | uuid | no |  | FK to vehicle_categories |
| units | int2 | no | 1 |  |
| starts_at | timestamptz | no |  |  |
| ends_at | timestamptz | no |  |  |
| period | tstzrange | yes |  | generated |
| status | text | no | 'active'::text |  |
| expires_at | timestamptz | no |  |  |
| change_request_id | uuid | yes |  | FK to booking_change_requests |
| converted_at | timestamptz | yes |  |  |
| released_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_inventory_holds_converted_has_timestamp` (check): `CHECK (((status <> 'converted'::text) OR (converted_at IS NOT NULL)))`
- `ck_inventory_holds_expiry_after_created` (check): `CHECK ((expires_at > created_at))`
- `ck_inventory_holds_released_has_timestamp` (check): `CHECK (((status <> ALL (ARRAY['released'::text, 'expired'::text])) OR (released_at IS NOT NULL)))`
- `ck_inventory_holds_status` (check): `CHECK ((status = ANY (ARRAY['active'::text, 'converted'::text, 'released'::text, 'expired'::text])))`
- `ck_inventory_holds_units_pos` (check): `CHECK ((units > 0))`
- `ck_inventory_holds_window_order` (check): `CHECK ((ends_at > starts_at))`

**Triggers:** `trg_inventory_holds_updated_at`

## `inventory_pools`

Sellable category capacity per service area. The row lock on a pool serialises category-level allocation.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| service_area_id | uuid | no |  | FK to service_areas |
| vehicle_category_id | uuid | no |  | FK to vehicle_categories |
| sellable_units | int4 | no |  |  |
| is_active | bool | no | true |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_inventory_pools_sellable_units_nonneg` (check): `CHECK ((sellable_units >= 0))`

**Triggers:** `trg_inventory_pools_updated_at`

## `inventory_reservations`

Confirmed category reservations, optionally bound to a concrete vehicle (availability block).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| hold_id | uuid | yes |  | FK to inventory_holds |
| service_area_id | uuid | no |  | FK to service_areas |
| vehicle_category_id | uuid | no |  | FK to vehicle_categories |
| units | int2 | no | 1 |  |
| starts_at | timestamptz | no |  |  |
| ends_at | timestamptz | no |  |  |
| period | tstzrange | yes |  | generated |
| status | text | no | 'confirmed'::text |  |
| allocated_vehicle_id | uuid | yes |  | FK to vehicles |
| availability_block_id | uuid | yes |  | FK to availability_blocks |
| released_at | timestamptz | yes |  |  |
| release_reason | varchar(200) | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_inventory_reservations_released_has_timestamp` (check): `CHECK (((status = 'confirmed'::text) OR (released_at IS NOT NULL)))`
- `ck_inventory_reservations_status` (check): `CHECK ((status = ANY (ARRAY['confirmed'::text, 'released'::text, 'cancelled'::text])))`
- `ck_inventory_reservations_units_pos` (check): `CHECK ((units > 0))`
- `ck_inventory_reservations_window_order` (check): `CHECK ((ends_at > starts_at))`

**Triggers:** `trg_inventory_reservations_updated_at`

## `invoice_items`

Invoice line items (immutable).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| invoice_id | uuid | no |  | FK to invoices |
| line_number | int2 | no |  |  |
| description | varchar(300) | no |  |  |
| hsn_sac_code | varchar(8) | yes |  |  |
| quantity | numeric | no | 1 |  |
| unit_amount_minor | int8 | no |  |  |
| taxable_amount_minor | int8 | no |  |  |
| tax_minor | int8 | no |  |  |
| total_minor | int8 | no |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_invoice_items_line_number_pos` (check): `CHECK ((line_number > 0))`
- `ck_invoice_items_quantity_positive` (check): `CHECK ((quantity > (0)::numeric))`
- `ck_invoice_items_tax_minor_fmt` (check): `CHECK ((tax_minor >= 0))`
- `ck_invoice_items_total_consistent` (check): `CHECK ((total_minor = (taxable_amount_minor + tax_minor)))`

**Triggers:** `trg_invoice_items_append_only`, `trg_invoice_items_draft_only`

## `invoice_sequences`

Gap-free per-series, per-financial-year counters. Allocate with fn_next_invoice_number (row lock).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| series_code | varchar(20) | no |  |  |
| financial_year | bpchar(7) | no |  |  |
| prefix | varchar(20) | no |  |  |
| next_value | int8 | no | 1 |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_invoice_sequences_financial_year_format` (check): `CHECK ((financial_year ~ '^[0-9]{4}-[0-9]{2}$'::text))`
- `ck_invoice_sequences_next_value_pos` (check): `CHECK ((next_value > 0))`

**Triggers:** `trg_invoice_sequences_updated_at`

## `invoice_tax_components`

Tax breakdown (CGST/SGST/IGST/cess) per invoice or item.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| invoice_id | uuid | no |  | FK to invoices |
| invoice_item_id | uuid | yes |  | FK to invoice_items |
| tax_type | text | no |  |  |
| rate_bps | int4 | no |  |  |
| taxable_minor | int8 | no |  |  |
| tax_minor | int8 | no |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_invoice_tax_components_rate_bps_fmt` (check): `CHECK (((rate_bps >= 0) AND (rate_bps <= 10000)))`
- `ck_invoice_tax_components_tax_minor_fmt` (check): `CHECK ((tax_minor >= 0))`
- `ck_invoice_tax_components_tax_type` (check): `CHECK ((tax_type = ANY (ARRAY['cgst'::text, 'sgst'::text, 'igst'::text, 'cess'::text, 'tcs'::text, 'other'::text])))`

**Triggers:** `trg_invoice_tax_components_append_only`, `trg_invoice_tax_components_draft_only`

## `invoices`

Issued tax documents. Immutable once issued; corrections go through credit notes.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| invoice_number | varchar(40) | yes |  |  |
| invoice_sequence_id | uuid | yes |  | FK to invoice_sequences |
| sequence_value | int8 | yes |  |  |
| booking_id | uuid | no |  | FK to bookings |
| customer_id | uuid | no |  | FK to customer_profiles |
| buyer_billing_profile_id | uuid | yes |  | FK to billing_profiles |
| issuer_billing_profile_id | uuid | no |  | FK to billing_profiles |
| invoice_type | text | no |  |  |
| status | text | no | 'draft'::text |  |
| final_bill_version | int4 | no | 1 |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| subtotal_minor | int8 | no |  |  |
| discount_minor | int8 | no |  |  |
| tax_minor | int8 | no |  |  |
| total_minor | int8 | no |  |  |
| place_of_supply_state_code | bpchar(2) | yes |  |  |
| buyer_snapshot | jsonb | no | '{}'::jsonb |  |
| issuer_snapshot | jsonb | no | '{}'::jsonb |  |
| pdf_file_id | uuid | yes |  | FK to stored_files |
| issued_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| tax_policy_version_id | uuid | yes |  | FK to tax_policy_versions |
| created_by | uuid | yes |  | FK to users |
| issued_by | uuid | yes |  | FK to users |

**Constraints**

- `ck_invoices_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_invoices_discount_minor_fmt` (check): `CHECK ((discount_minor >= 0))`
- `ck_invoices_final_bill_version_pos` (check): `CHECK ((final_bill_version > 0))`
- `ck_invoices_invoice_type` (check): `CHECK ((invoice_type = ANY (ARRAY['invoice'::text, 'receipt'::text, 'proforma'::text])))`
- `ck_invoices_issued_has_number` (check): `CHECK (((status <> 'issued'::text) OR ((invoice_number IS NOT NULL) AND (invoice_sequence_id IS NOT NULL) AND (sequence_value IS NOT NULL))))`
- `ck_invoices_issued_has_timestamp` (check): `CHECK (((status <> 'issued'::text) OR (issued_at IS NOT NULL)))`
- `ck_invoices_sequence_value_pos` (check): `CHECK ((sequence_value > 0))`
- `ck_invoices_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'issued'::text, 'cancelled'::text])))`
- `ck_invoices_subtotal_minor_fmt` (check): `CHECK ((subtotal_minor >= 0))`
- `ck_invoices_tax_minor_fmt` (check): `CHECK ((tax_minor >= 0))`
- `ck_invoices_total_consistent` (check): `CHECK ((total_minor = ((subtotal_minor - discount_minor) + tax_minor)))`
- `ck_invoices_total_minor_fmt` (check): `CHECK ((total_minor >= 0))`

**Triggers:** `trg_invoices_locked`, `trg_invoices_no_delete`, `trg_invoices_transition`, `trg_invoices_updated_at`

## `legal_documents`

Versioned legal texts (terms, privacy, cancellation policy, consents). Reused by CMS policy pages.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| doc_type | text | no |  |  |
| version | varchar(30) | no |  |  |
| language | varchar(10) | no | 'en'::character varying |  |
| title | varchar(200) | no |  |  |
| content | text | no |  |  |
| status | text | no | 'draft'::text |  |
| effective_from | timestamptz | no |  |  |
| effective_until | timestamptz | yes |  |  |
| published_at | timestamptz | yes |  |  |
| published_by | uuid | yes |  | FK to users |
| content_sha256 | bpchar(64) | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_legal_documents_content_sha256_fmt` (check): `CHECK ((content_sha256 ~ '^[0-9a-f]{64}$'::text))`
- `ck_legal_documents_doc_type` (check): `CHECK ((doc_type = ANY (ARRAY['terms_and_conditions'::text, 'privacy_policy'::text, 'cancellation_refund_policy'::text, 'marketing_consent'::text, 'location_consent'::text, 'driver_agreement'::text])))`
- `ck_legal_documents_effective_order` (check): `CHECK (((effective_until IS NULL) OR (effective_until > effective_from)))`
- `ck_legal_documents_published_has_timestamp` (check): `CHECK (((status <> 'published'::text) OR (published_at IS NOT NULL)))`
- `ck_legal_documents_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'retired'::text])))`
- `ex_legal_documents_no_overlapping_published` (exclusion): `EXCLUDE USING gist (doc_type WITH =, language WITH =, tstzrange(effective_from, effective_until, '[)'::text) WITH &&) WHERE ((status = 'published'::text))`

**Triggers:** `trg_legal_documents_locked`, `trg_legal_documents_updated_at`

## `licence_vehicle_class_rules`

Approved driving-licence class to vehicle class compatibility rules (Phase 11.18, D-30). No official mapping is seeded; no rule means incompatible.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| licence_class | varchar(30) | no |  |  |
| vehicle_class | text | no |  |  |
| effective_from | date | no | CURRENT_DATE |  |
| effective_until | date | yes |  |  |
| status | text | no | 'draft'::text |  |
| source_reference | varchar(300) | yes |  |  |
| approved_by | uuid | yes |  | FK to users |
| approved_at | timestamptz | yes |  |  |
| validity | daterange | yes |  | generated |
| scope_key | text | yes |  | generated |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_licence_vehicle_class_rules_active_requires_approval` (check): `CHECK (((status <> 'active'::text) OR ((approved_by IS NOT NULL) AND (approved_at IS NOT NULL))))`
- `ck_licence_vehicle_class_rules_effective_order` (check): `CHECK (((effective_until IS NULL) OR (effective_until >= effective_from)))`
- `ck_licence_vehicle_class_rules_normalised_class` (check): `CHECK ((((licence_class)::text = upper(btrim((licence_class)::text))) AND (length((licence_class)::text) >= 1)))`
- `ck_licence_vehicle_class_rules_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'retired'::text])))`
- `ck_licence_vehicle_class_rules_vehicle_class` (check): `CHECK ((vehicle_class = ANY (ARRAY['hatchback'::text, 'sedan'::text, 'suv'::text, 'mpv'::text, 'van'::text, 'tempo_traveller'::text, 'mini_bus'::text, 'motorcycle'::text, 'scooter'::text, 'other'::text])))`
- `ex_licence_vehicle_class_rules_one_active_per_pair_period` (exclusion): `EXCLUDE USING gist (scope_key WITH =, validity WITH &&) WHERE ((status = 'active'::text))`

**Triggers:** `trg_licence_vehicle_class_rules_updated_at`

## `mfa_recovery_codes`

Hashed single-use MFA recovery codes.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_mfa_id | uuid | no |  | FK to user_mfa |
| code_hash | bpchar(64) | no |  |  |
| consumed_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_mfa_recovery_codes_code_hash_fmt` (check): `CHECK ((code_hash ~ '^[0-9a-f]{64}$'::text))`

## `mfa_reset_events`

Append-only history of MFA resets.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| reset_by | uuid | yes |  | FK to users |
| reason | text | no |  |  |
| occurred_at | timestamptz | no | now() |  |

**Triggers:** `trg_mfa_reset_events_append_only`

## `notification_delivery_attempts`

Per-attempt delivery results and provider references (safe retries).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| notification_id | uuid | no |  | FK to notifications |
| attempt_number | int4 | no |  |  |
| provider | varchar(40) | no |  |  |
| provider_reference | varchar(150) | yes |  |  |
| status | text | no |  |  |
| error_code | varchar(100) | yes |  |  |
| error_message | text | yes |  |  |
| attempted_at | timestamptz | no | now() |  |
| completed_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_notification_delivery_attempts_attempt_number_pos` (check): `CHECK ((attempt_number > 0))`
- `ck_notification_delivery_attempts_status` (check): `CHECK ((status = ANY (ARRAY['queued'::text, 'accepted'::text, 'sent'::text, 'delivered'::text, 'failed'::text, 'bounced'::text, 'unknown'::text])))`

**Triggers:** `trg_notification_delivery_attempts_updated_at`

## `notification_event_ledger`

One row per outbox event handled by the notification orchestrator (idempotent processing marker, retry state for poison events).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| outbox_event_id | uuid | no |  | PK; FK to outbox_events |
| event_type | varchar(150) | no |  |  |
| outcome | text | no |  |  |
| notifications_created | int4 | no | 0 |  |
| attempts | int4 | no | 0 |  |
| next_attempt_at | timestamptz | yes |  |  |
| last_error_code | varchar(100) | yes |  |  |
| processed_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_notification_event_ledger_attempts_nonneg` (check): `CHECK ((attempts >= 0))`
- `ck_notification_event_ledger_notifications_created_nonneg` (check): `CHECK ((notifications_created >= 0))`
- `ck_notification_event_ledger_outcome` (check): `CHECK ((outcome = ANY (ARRAY['processed'::text, 'skipped'::text, 'retry'::text, 'failed'::text])))`
- `ck_notification_event_ledger_retry_has_next` (check): `CHECK (((outcome <> 'retry'::text) OR (next_attempt_at IS NOT NULL)))`

**Triggers:** `trg_notification_event_ledger_updated_at`

## `notification_events`

Append-only lifecycle events of a notification (queued, delivered, opened ...).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| notification_id | uuid | no |  | FK to notifications |
| event_type | text | no |  |  |
| occurred_at | timestamptz | no | now() |  |
| metadata | jsonb | no | '{}'::jsonb |  |

**Constraints**

- `ck_notification_events_event_type` (check): `CHECK ((event_type = ANY (ARRAY['created'::text, 'queued'::text, 'sent'::text, 'delivered'::text, 'opened'::text, 'clicked'::text, 'failed'::text, 'read'::text, 'bounced'::text])))`

**Triggers:** `trg_notification_events_append_only`

## `notification_orchestrator_state`

Single-row activation boundary and scan window of the notification orchestrator (no historical replay).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | int2 | no | 1 | PK |
| activated_at | timestamptz | no |  |  |
| scan_from | timestamptz | no |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_notification_orchestrator_state_scan_from` (check): `CHECK ((scan_from >= activated_at))`
- `ck_notification_orchestrator_state_singleton` (check): `CHECK ((id = 1))`

**Triggers:** `trg_notification_orchestrator_state_updated_at`

## `notification_preferences`

Per-user channel preferences by event category.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| event_category | varchar(60) | no |  |  |
| channel | text | no |  |  |
| is_enabled | bool | no | true |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_notification_preferences_channel` (check): `CHECK ((channel = ANY (ARRAY['in_app'::text, 'email'::text, 'push'::text, 'sms'::text, 'whatsapp'::text])))`

**Triggers:** `trg_notification_preferences_updated_at`

## `notification_template_versions`

Localised, versioned template bodies. At most one published version per template and language.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| template_id | uuid | no |  | FK to notification_templates |
| version_number | int4 | no |  |  |
| language | varchar(10) | no | 'en'::character varying |  |
| subject | varchar(255) | yes |  |  |
| body | text | no |  |  |
| status | text | no | 'draft'::text |  |
| published_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| provider_template_ref | varchar(150) | yes |  |  |
| created_by | uuid | yes |  | FK to users |
| published_by | uuid | yes |  | FK to users |

**Constraints**

- `ck_notification_template_versions_published_has_timestamp` (check): `CHECK (((status <> 'published'::text) OR (published_at IS NOT NULL)))`
- `ck_notification_template_versions_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'retired'::text])))`
- `ck_notification_template_versions_version_number_pos` (check): `CHECK ((version_number > 0))`

**Triggers:** `trg_notification_template_versions_locked`, `trg_notification_template_versions_updated_at`

## `notification_templates`

Template definitions per event and channel. Seeded definitions; content lives in versions.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| code | varchar(80) | no |  |  |
| event_type | varchar(100) | no |  |  |
| channel | text | no |  |  |
| name | varchar(150) | no |  |  |
| status | text | no | 'active'::text |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_notification_templates_channel` (check): `CHECK ((channel = ANY (ARRAY['in_app'::text, 'email'::text, 'push'::text, 'sms'::text, 'whatsapp'::text])))`
- `ck_notification_templates_status` (check): `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`

**Triggers:** `trg_notification_templates_updated_at`

## `notifications`

Notification instances per recipient and channel. dedupe_key prevents duplicate sends.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| event_type | varchar(100) | no |  |  |
| channel | text | no |  |  |
| template_version_id | uuid | yes |  | FK to notification_template_versions |
| title | varchar(255) | yes |  |  |
| body | text | no |  |  |
| data | jsonb | no | '{}'::jsonb |  |
| status | text | no | 'pending'::text |  |
| scheduled_for | timestamptz | yes |  |  |
| sent_at | timestamptz | yes |  |  |
| read_at | timestamptz | yes |  |  |
| dedupe_key | varchar(200) | yes |  |  |
| booking_id | uuid | yes |  | FK to bookings |
| trip_id | uuid | yes |  | FK to trips |
| outbox_event_id | uuid | yes |  | FK to outbox_events |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| managed | bool | no | false |  |
| classification | varchar(20) | yes |  |  |
| category | varchar(40) | yes |  |  |
| locale | varchar(10) | yes |  |  |
| attempt_count | int4 | no | 0 |  |
| manual_retry_count | int4 | no | 0 |  |
| next_attempt_at | timestamptz | yes |  |  |
| locked_until | timestamptz | yes |  |  |
| last_error_code | varchar(100) | yes |  |  |
| suppressed_reason | varchar(100) | yes |  |  |

**Constraints**

- `ck_notifications_attempt_count_nonneg` (check): `CHECK ((attempt_count >= 0))`
- `ck_notifications_channel` (check): `CHECK ((channel = ANY (ARRAY['in_app'::text, 'email'::text, 'push'::text, 'sms'::text, 'whatsapp'::text])))`
- `ck_notifications_classification` (check): `CHECK (((classification IS NULL) OR ((classification)::text = ANY ((ARRAY['transactional'::character varying, 'operational'::character varying, 'security'::character varying, 'safety'::character varying, 'marketing'::character varying])::text[]))))`
- `ck_notifications_managed_has_classification` (check): `CHECK (((NOT managed) OR ((classification IS NOT NULL) AND (category IS NOT NULL) AND (dedupe_key IS NOT NULL))))`
- `ck_notifications_manual_retry_count_nonneg` (check): `CHECK ((manual_retry_count >= 0))`
- `ck_notifications_read_in_app_only` (check): `CHECK (((read_at IS NULL) OR (channel = 'in_app'::text)))`
- `ck_notifications_retry_has_next` (check): `CHECK (((status <> 'retry_scheduled'::text) OR (next_attempt_at IS NOT NULL)))`
- `ck_notifications_status` (check): `CHECK ((status = ANY (ARRAY['pending'::text, 'scheduled'::text, 'queued'::text, 'processing'::text, 'sent'::text, 'delivered'::text, 'retry_scheduled'::text, 'failed'::text, 'delivery_unknown'::text, 'suppressed'::text, 'cancelled'::text])))`

**Triggers:** `trg_notifications_transition`, `trg_notifications_updated_at`

## `outbox_events`

Transactional outbox (pre-existing infrastructure)

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| event_type | varchar(150) | no |  |  |
| aggregate_type | varchar(100) | no |  |  |
| aggregate_id | varchar(150) | no |  |  |
| payload | jsonb | no |  |  |
| status | varchar(20) | no | 'pending'::character varying |  |
| attempts | int4 | no | 0 |  |
| available_at | timestamptz | no | now() |  |
| published_at | timestamptz | yes |  |  |
| last_error | text | yes |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `chk_outbox_attempts` (check): `CHECK ((attempts >= 0))`
- `chk_outbox_status` (check): `CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'published'::character varying, 'failed'::character varying])::text[])))`

## `package_exclusions`

What a package excludes.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| package_id | uuid | no |  | FK to travel_packages |
| description | varchar(300) | no |  |  |
| display_order | int2 | no | 0 |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_package_exclusions_display_order_nonneg` (check): `CHECK ((display_order >= 0))`

**Triggers:** `trg_package_exclusions_updated_at`

## `package_inclusions`

What a package includes.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| package_id | uuid | no |  | FK to travel_packages |
| description | varchar(300) | no |  |  |
| display_order | int2 | no | 0 |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_package_inclusions_display_order_nonneg` (check): `CHECK ((display_order >= 0))`

**Triggers:** `trg_package_inclusions_updated_at`

## `package_routes`

Routes included in a package.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| package_id | uuid | no |  | PK; FK to travel_packages |
| route_id | uuid | no |  | PK; FK to routes |
| display_order | int2 | no | 0 |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_package_routes_display_order_nonneg` (check): `CHECK ((display_order >= 0))`

## `password_reset_tokens`

Hashed single-use password reset tokens.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| token_hash | bpchar(64) | no |  |  |
| expires_at | timestamptz | no |  |  |
| consumed_at | timestamptz | yes |  |  |
| requested_ip | inet | yes |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_password_reset_tokens_expires_after_created` (check): `CHECK ((expires_at > created_at))`
- `ck_password_reset_tokens_token_hash_fmt` (check): `CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))`

**Triggers:** `trg_password_reset_tokens_check`

## `payment_allocations`

Allocation of a captured payment to a booking. One allocation per transaction makes duplicate callbacks harmless (AC-05).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| payment_transaction_id | uuid | no |  | FK to payment_transactions |
| booking_id | uuid | no |  | FK to bookings |
| allocation_type | text | no |  |  |
| amount_minor | int8 | no |  |  |
| allocated_at | timestamptz | no | now() |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_payment_allocations_allocation_type` (check): `CHECK ((allocation_type = ANY (ARRAY['advance'::text, 'balance'::text, 'full'::text, 'change'::text, 'cancellation_charge'::text])))`
- `ck_payment_allocations_amount_minor_pos` (check): `CHECK ((amount_minor > 0))`

**Triggers:** `trg_payment_allocations_append_only`, `trg_payment_allocations_check`

## `payment_attempts`

Individual attempts to pay an order (retries, method switches).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| payment_order_id | uuid | no |  | FK to payment_orders |
| attempt_number | int4 | no |  |  |
| method | text | no |  |  |
| status | text | no | 'initiated'::text |  |
| provider | varchar(40) | no |  |  |
| provider_payment_id | varchar(100) | yes |  |  |
| failure_code | varchar(100) | yes |  |  |
| failure_reason | text | yes |  |  |
| request_fingerprint | bpchar(64) | yes |  |  |
| initiated_at | timestamptz | no | now() |  |
| completed_at | timestamptz | yes |  |  |
| provider_metadata | jsonb | no | '{}'::jsonb |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_payment_attempts_attempt_number_pos` (check): `CHECK ((attempt_number > 0))`
- `ck_payment_attempts_method` (check): `CHECK ((method = ANY (ARRAY['upi'::text, 'card'::text, 'netbanking'::text, 'wallet'::text, 'cash'::text, 'bank_transfer'::text, 'other'::text])))`
- `ck_payment_attempts_request_fingerprint_fmt` (check): `CHECK ((request_fingerprint ~ '^[0-9a-f]{64}$'::text))`
- `ck_payment_attempts_status` (check): `CHECK ((status = ANY (ARRAY['initiated'::text, 'pending'::text, 'succeeded'::text, 'failed'::text, 'expired'::text, 'cancelled'::text])))`

**Triggers:** `trg_payment_attempts_updated_at`

## `payment_exceptions`

Phase 14: cases for money that could not be applied normally (late, excess, duplicate, mismatched or unsettled captures). Never deleted; closing needs a reason.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| payment_order_id | uuid | yes |  | FK to payment_orders |
| payment_transaction_id | uuid | yes |  | FK to payment_transactions |
| change_request_id | uuid | yes |  | FK to booking_change_requests |
| kind | text | no |  |  |
| status | text | no | 'open'::text |  |
| amount_minor | int8 | no |  |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| reason_code | varchar(60) | no |  |  |
| detail | jsonb | no | '{}'::jsonb |  |
| resolution | text | yes |  |  |
| resolution_note | text | yes |  |  |
| resolved_by | uuid | yes |  | FK to users |
| resolved_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| version | int4 | no | 1 |  |

**Constraints**

- `ck_payment_exceptions_amount_minor_pos` (check): `CHECK ((amount_minor > 0))`
- `ck_payment_exceptions_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_payment_exceptions_kind` (check): `CHECK ((kind = ANY (ARRAY['late_payment'::text, 'booking_not_payable'::text, 'excess_payment'::text, 'duplicate_payment'::text, 'amount_mismatch'::text, 'currency_mismatch'::text, 'change_not_applicable'::text, 'settlement_failed'::text, 'status_conflict'::text, 'refund_mismatch'::text])))`
- `ck_payment_exceptions_resolution` (check): `CHECK (((resolution IS NULL) OR (resolution = ANY (ARRAY['refunded'::text, 'settled'::text, 'accepted'::text]))))`
- `ck_payment_exceptions_resolved_complete` (check): `CHECK (((status <> 'resolved'::text) OR ((resolution IS NOT NULL) AND (resolution_note IS NOT NULL) AND (resolved_by IS NOT NULL) AND (resolved_at IS NOT NULL))))`
- `ck_payment_exceptions_status` (check): `CHECK ((status = ANY (ARRAY['open'::text, 'refund_requested'::text, 'resolved'::text])))`

**Triggers:** `trg_payment_exceptions_guard`, `trg_payment_exceptions_immutable`, `trg_payment_exceptions_no_delete`, `trg_payment_exceptions_updated_at`

## `payment_orders`

Provider-agnostic payment intent for a booking (or change request).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| change_request_id | uuid | yes |  | FK to booking_change_requests |
| purpose | text | no |  |  |
| amount_minor | int8 | no |  |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| status | text | no | 'created'::text |  |
| provider | varchar(40) | no |  |  |
| provider_order_id | varchar(100) | yes |  |  |
| expires_at | timestamptz | yes |  |  |
| created_by | uuid | yes |  | FK to users |
| provider_metadata | jsonb | no | '{}'::jsonb |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| version | int4 | no | 1 |  |

**Constraints**

- `ck_payment_orders_amount_minor_pos` (check): `CHECK ((amount_minor > 0))`
- `ck_payment_orders_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_payment_orders_purpose` (check): `CHECK ((purpose = ANY (ARRAY['advance'::text, 'full'::text, 'balance'::text, 'change'::text, 'cancellation_charge'::text])))`
- `ck_payment_orders_status` (check): `CHECK ((status = ANY (ARRAY['created'::text, 'pending'::text, 'partially_paid'::text, 'paid'::text, 'failed'::text, 'expired'::text, 'cancelled'::text])))`

**Triggers:** `trg_payment_orders_immutable`, `trg_payment_orders_transition`, `trg_payment_orders_updated_at`

## `payment_reconciliations`

Reconciliation runs against provider settlement reports.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| provider | varchar(40) | no |  |  |
| period_start | date | no |  |  |
| period_end | date | no |  |  |
| status | text | no | 'open'::text |  |
| provider_total_minor | int8 | yes |  |  |
| internal_total_minor | int8 | yes |  |  |
| run_by | uuid | yes |  | FK to users |
| completed_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_payment_reconciliations_period_order` (check): `CHECK ((period_end >= period_start))`
- `ck_payment_reconciliations_status` (check): `CHECK ((status = ANY (ARRAY['open'::text, 'in_progress'::text, 'completed'::text, 'has_discrepancies'::text])))`

**Triggers:** `trg_payment_reconciliations_updated_at`

## `payment_status_history`

Append-only payment order status transitions.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| payment_order_id | uuid | no |  | FK to payment_orders |
| from_status | text | yes |  |  |
| to_status | text | no |  |  |
| actor_type | text | no |  |  |
| actor_user_id | uuid | yes |  | FK to users |
| reason | text | yes |  |  |
| occurred_at | timestamptz | no | now() |  |

**Constraints**

- `ck_payment_status_history_actor_type` (check): `CHECK ((actor_type = ANY (ARRAY['customer'::text, 'driver'::text, 'staff'::text, 'system'::text, 'provider'::text])))`

**Triggers:** `trg_payment_status_history_append_only`

## `payment_transactions`

Money movements with explicit direction. Never deleted.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| payment_order_id | uuid | no |  | FK to payment_orders |
| payment_attempt_id | uuid | yes |  | FK to payment_attempts |
| direction | text | no |  |  |
| transaction_type | text | no |  |  |
| amount_minor | int8 | no |  |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| status | text | no | 'pending'::text |  |
| provider | varchar(40) | no |  |  |
| provider_transaction_id | varchar(100) | no |  |  |
| fee_minor | int8 | no | 0 |  |
| occurred_at | timestamptz | no | now() |  |
| provider_metadata | jsonb | no | '{}'::jsonb |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_payment_transactions_amount_minor_pos` (check): `CHECK ((amount_minor > 0))`
- `ck_payment_transactions_capture_is_inbound` (check): `CHECK (((transaction_type <> ALL (ARRAY['authorization'::text, 'capture'::text])) OR (direction = 'inbound'::text)))`
- `ck_payment_transactions_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_payment_transactions_direction` (check): `CHECK ((direction = ANY (ARRAY['inbound'::text, 'outbound'::text])))`
- `ck_payment_transactions_fee_minor_fmt` (check): `CHECK ((fee_minor >= 0))`
- `ck_payment_transactions_status` (check): `CHECK ((status = ANY (ARRAY['pending'::text, 'succeeded'::text, 'failed'::text, 'reversed'::text])))`
- `ck_payment_transactions_transaction_type` (check): `CHECK ((transaction_type = ANY (ARRAY['authorization'::text, 'capture'::text, 'void'::text, 'chargeback'::text, 'settlement'::text])))`

**Triggers:** `trg_payment_transactions_immutable`, `trg_payment_transactions_no_delete`, `trg_payment_transactions_transition`, `trg_payment_transactions_updated_at`

## `payout_accounts`

Beneficiary accounts. Account numbers / UPI IDs are encrypted and excluded from default selection.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| driver_id | uuid | yes |  | FK to driver_profiles |
| fleet_partner_id | uuid | yes |  | FK to fleet_partners |
| account_type | text | no |  |  |
| account_holder_name | varchar(150) | no |  |  |
| bank_name | varchar(150) | yes |  |  |
| ifsc | varchar(11) | yes |  |  |
| account_number_encrypted | text | yes |  |  |
| upi_id_encrypted | text | yes |  |  |
| account_last4 | varchar(4) | no |  |  |
| encryption_key_version | int4 | no |  |  |
| status | text | no | 'pending_verification'::text |  |
| verified_at | timestamptz | yes |  |  |
| is_default | bool | no | false |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |
| identifier_hash | varchar(64) | yes |  |  |
| verified_by | uuid | yes |  | FK to users |

**Constraints**

- `ck_payout_accounts_account_type` (check): `CHECK ((account_type = ANY (ARRAY['bank'::text, 'upi'::text])))`
- `ck_payout_accounts_encryption_key_version_pos` (check): `CHECK ((encryption_key_version > 0))`
- `ck_payout_accounts_ifsc_format` (check): `CHECK (((ifsc IS NULL) OR ((ifsc)::text ~ '^[A-Z]{4}0[A-Z0-9]{6}$'::text)))`
- `ck_payout_accounts_instrument_present` (check): `CHECK ((((account_type = 'bank'::text) AND (account_number_encrypted IS NOT NULL)) OR ((account_type = 'upi'::text) AND (upi_id_encrypted IS NOT NULL))))`
- `ck_payout_accounts_one_owner` (check): `CHECK ((num_nonnulls(driver_id, fleet_partner_id) = 1))`
- `ck_payout_accounts_status` (check): `CHECK ((status = ANY (ARRAY['pending_verification'::text, 'verified'::text, 'disabled'::text])))`
- `ck_payout_accounts_verified_has_timestamp` (check): `CHECK (((status <> 'verified'::text) OR (verified_at IS NOT NULL)))`

**Triggers:** `trg_payout_accounts_guard`, `trg_payout_accounts_updated_at`

## `payout_items`

Earnings included in a payout. An earning can be in at most one included payout.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| payout_id | uuid | no |  | FK to payouts |
| driver_earning_id | uuid | yes |  | FK to driver_earnings |
| fleet_partner_earning_id | uuid | yes |  | FK to fleet_partner_earnings |
| amount_minor | int8 | no |  |  |
| status | text | no | 'included'::text |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_payout_items_amount_minor_pos` (check): `CHECK ((amount_minor > 0))`
- `ck_payout_items_one_earning` (check): `CHECK ((num_nonnulls(driver_earning_id, fleet_partner_earning_id) = 1))`
- `ck_payout_items_status` (check): `CHECK ((status = ANY (ARRAY['included'::text, 'released'::text])))`

## `payout_provider_events`

Replay protection and audit of payout provider callbacks/status polls: one row per provider event id. Only a hash of the payload is kept.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| provider | varchar(40) | no |  |  |
| provider_event_id | varchar(120) | no |  |  |
| payout_id | uuid | yes |  | FK to payouts |
| event_type | varchar(60) | no |  |  |
| payload_sha256 | bpchar(64) | no |  |  |
| outcome | varchar(40) | no |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_payout_provider_events_payload_sha256_fmt` (check): `CHECK ((payload_sha256 ~ '^[0-9a-f]{64}$'::text))`

**Triggers:** `trg_payout_provider_events_append_only`

## `payout_status_history`

Append-only payout status transitions.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| payout_id | uuid | no |  | FK to payouts |
| from_status | text | yes |  |  |
| to_status | text | no |  |  |
| actor_user_id | uuid | yes |  | FK to users |
| reason | text | yes |  |  |
| occurred_at | timestamptz | no | now() |  |

**Triggers:** `trg_payout_status_history_append_only`

## `payout_transactions`

Provider payout executions (outbound money movement).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| payout_id | uuid | no |  | FK to payouts |
| direction | text | no | 'outbound'::text |  |
| amount_minor | int8 | no |  |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| status | text | no | 'pending'::text |  |
| provider | varchar(40) | no |  |  |
| provider_transaction_id | varchar(100) | yes |  |  |
| utr | varchar(50) | yes |  |  |
| failure_reason | text | yes |  |  |
| occurred_at | timestamptz | no | now() |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_payout_transactions_amount_minor_pos` (check): `CHECK ((amount_minor > 0))`
- `ck_payout_transactions_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_payout_transactions_direction` (check): `CHECK ((direction = 'outbound'::text))`
- `ck_payout_transactions_direction_outbound` (check): `CHECK ((direction = 'outbound'::text))`
- `ck_payout_transactions_status` (check): `CHECK ((status = ANY (ARRAY['pending'::text, 'succeeded'::text, 'failed'::text, 'reversed'::text])))`

**Triggers:** `trg_payout_transactions_no_delete`, `trg_payout_transactions_updated_at`

## `payouts`

Payout requests with maker-checker approval.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| payout_reference | varchar(30) | no | fn_generate_reference('PO'::text, 10) |  |
| payout_account_id | uuid | no |  | FK to payout_accounts |
| amount_minor | int8 | no |  |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| status | text | no | 'draft'::text |  |
| period_start | date | yes |  |  |
| period_end | date | yes |  |  |
| requested_by | uuid | no |  | FK to users |
| approved_by | uuid | yes |  | FK to users |
| approved_at | timestamptz | yes |  |  |
| provider | varchar(40) | yes |  |  |
| provider_reference | varchar(100) | yes |  |  |
| failure_reason | text | yes |  |  |
| completed_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| version | int4 | no | 1 |  |
| settlement_id | uuid | yes |  | FK to settlements |
| destination_snapshot | jsonb | no | '{}'::jsonb |  |
| idempotency_key | varchar(200) | yes |  |  |
| attempt_count | int4 | no | 0 |  |
| locked_until | timestamptz | yes |  |  |
| unknown_since | timestamptz | yes |  |  |
| reviewed_by | uuid | yes |  | FK to users |
| reviewed_at | timestamptz | yes |  |  |
| journal_id | uuid | yes |  | FK to financial_journals |

**Constraints**

- `ck_payouts_amount_minor_pos` (check): `CHECK ((amount_minor > 0))`
- `ck_payouts_approval_complete` (check): `CHECK (((status <> ALL (ARRAY['approved'::text, 'submitted'::text, 'processing'::text, 'processing_unknown'::text, 'reconciliation_required'::text, 'completed'::text])) OR ((approved_by IS NOT NULL) AND (approved_at IS NOT NULL))))`
- `ck_payouts_attempt_count_nonneg` (check): `CHECK ((attempt_count >= 0))`
- `ck_payouts_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_payouts_maker_checker` (check): `CHECK (((approved_by IS NULL) OR (approved_by <> requested_by)))`
- `ck_payouts_period_order` (check): `CHECK (((period_end IS NULL) OR (period_start IS NULL) OR (period_end >= period_start)))`
- `ck_payouts_review_separation` (check): `CHECK (((reviewed_by IS NULL) OR (reviewed_by <> requested_by)))`
- `ck_payouts_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'under_review'::text, 'approved'::text, 'submitted'::text, 'processing'::text, 'processing_unknown'::text, 'reconciliation_required'::text, 'completed'::text, 'failed'::text, 'cancelled'::text, 'rejected'::text])))`

**Triggers:** `trg_payouts_guard`, `trg_payouts_no_delete`, `trg_payouts_release_items`, `trg_payouts_updated_at`

## `permissions`

Granular permission definitions in resource:action form.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| code | varchar(100) | no |  |  |
| resource | varchar(60) | no |  |  |
| action | varchar(40) | no |  |  |
| description | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_permissions_code_format` (check): `CHECK (((code)::text ~ '^[a-z_]+:[a-z_]+$'::text))`
- `ck_permissions_code_matches_parts` (check): `CHECK (((code)::text = (((resource)::text \|\| ':'::text) \|\| (action)::text)))`

**Triggers:** `trg_permissions_updated_at`

## `places`

Airports, railway stations, hotels, landmarks and other pick-up / drop-off locations.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| city_id | uuid | yes |  | FK to cities |
| place_type | text | no |  |  |
| name | varchar(200) | no |  |  |
| code | varchar(10) | yes |  |  |
| address | text | yes |  |  |
| location | geometry | no |  |  |
| provider_place_id | varchar(200) | yes |  |  |
| is_active | bool | no | true |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_places_location_fmt` (check): `CHECK ((((st_x(location) >= ('-180'::integer)::double precision) AND (st_x(location) <= (180)::double precision)) AND ((st_y(location) >= ('-90'::integer)::double precision) AND (st_y(location) <= (90)::double precision))))`
- `ck_places_place_type` (check): `CHECK ((place_type = ANY (ARRAY['airport'::text, 'railway_station'::text, 'bus_station'::text, 'hotel'::text, 'landmark'::text, 'address'::text, 'other'::text])))`

**Triggers:** `trg_places_updated_at`

## `policy_definitions`

Policy families (cancellation, rescheduling, no-show).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| code | varchar(60) | no |  |  |
| policy_type | text | no |  |  |
| name | varchar(150) | no |  |  |
| description | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_policy_definitions_policy_type` (check): `CHECK ((policy_type = ANY (ARRAY['cancellation'::text, 'rescheduling'::text, 'no_show'::text])))`

**Triggers:** `trg_policy_definitions_updated_at`

## `policy_versions`

Immutable-once-published policy versions. Bookings snapshot the version accepted.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| policy_definition_id | uuid | no |  | FK to policy_definitions |
| version_number | int4 | no |  |  |
| status | text | no | 'draft'::text |  |
| effective_from | timestamptz | no |  |  |
| effective_until | timestamptz | yes |  |  |
| acknowledgement_text | text | yes |  |  |
| published_at | timestamptz | yes |  |  |
| published_by | uuid | yes |  | FK to users |
| content_sha256 | bpchar(64) | yes |  |  |
| validity | tstzrange | yes |  | generated |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_policy_versions_content_sha256_fmt` (check): `CHECK ((content_sha256 ~ '^[0-9a-f]{64}$'::text))`
- `ck_policy_versions_effective_order` (check): `CHECK (((effective_until IS NULL) OR (effective_until > effective_from)))`
- `ck_policy_versions_published_has_audit` (check): `CHECK (((status <> 'published'::text) OR ((published_at IS NOT NULL) AND (content_sha256 IS NOT NULL))))`
- `ck_policy_versions_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'retired'::text])))`
- `ck_policy_versions_version_number_pos` (check): `CHECK ((version_number > 0))`
- `ex_policy_versions_no_overlap_published` (exclusion): `EXCLUDE USING gist (policy_definition_id WITH =, validity WITH &&) WHERE ((status = 'published'::text))`

**Triggers:** `trg_policy_versions_locked`, `trg_policy_versions_updated_at`

## `pricing_components`

Catalogue of fare component types (base fare, distance, night, toll, tax, discount ...). Seeded reference data.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| code | varchar(60) | no |  |  |
| name | varchar(120) | no |  |  |
| component_kind | text | no |  |  |
| default_charge_status | text | no | 'included'::text |  |
| display_order | int2 | no | 0 |  |
| status | text | no | 'active'::text |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_pricing_components_code_format` (check): `CHECK (((code)::text ~ '^[a-z0-9_]+$'::text))`
- `ck_pricing_components_component_kind` (check): `CHECK ((component_kind = ANY (ARRAY['charge'::text, 'fee'::text, 'tax'::text, 'discount'::text, 'adjustment'::text])))`
- `ck_pricing_components_default_charge_status` (check): `CHECK ((default_charge_status = ANY (ARRAY['included'::text, 'estimated'::text, 'payable_at_actual'::text])))`
- `ck_pricing_components_display_order_nonneg` (check): `CHECK ((display_order >= 0))`
- `ck_pricing_components_status` (check): `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`

**Triggers:** `trg_pricing_components_updated_at`

## `promotion_redemptions`

Redemption of a promotion by a user for a booking (one per booking).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| promotion_id | uuid | no |  | FK to promotions |
| user_id | uuid | no |  | FK to users |
| booking_id | uuid | no |  | FK to bookings |
| discount_minor | int8 | no |  |  |
| status | text | no | 'reserved'::text |  |
| redeemed_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_promotion_redemptions_discount_minor_fmt` (check): `CHECK ((discount_minor >= 0))`
- `ck_promotion_redemptions_status` (check): `CHECK ((status = ANY (ARRAY['reserved'::text, 'redeemed'::text, 'released'::text])))`

**Triggers:** `trg_promotion_redemptions_limits`, `trg_promotion_redemptions_updated_at`

## `promotion_rules`

Eligibility rules; exactly one explicit target FK per row (no polymorphism).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| promotion_id | uuid | no |  | FK to promotions |
| service_area_id | uuid | yes |  | FK to service_areas |
| vehicle_category_id | uuid | yes |  | FK to vehicle_categories |
| service_type_id | uuid | yes |  | FK to service_types |
| route_id | uuid | yes |  | FK to routes |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_promotion_rules_one_target` (check): `CHECK ((num_nonnulls(service_area_id, vehicle_category_id, service_type_id, route_id) = 1))`

**Triggers:** `trg_promotion_rules_updated_at`

## `promotions`

Promo codes with validity and redemption limits.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| code | varchar(40) | no |  |  |
| name | varchar(150) | no |  |  |
| description | text | yes |  |  |
| discount_type | text | no |  |  |
| discount_bps | int4 | yes |  |  |
| discount_amount_minor | int8 | yes |  |  |
| max_discount_minor | int8 | yes |  |  |
| min_booking_amount_minor | int8 | no | 0 |  |
| valid_from | timestamptz | no |  |  |
| valid_until | timestamptz | no |  |  |
| total_redemption_limit | int4 | yes |  |  |
| per_user_limit | int4 | yes |  |  |
| status | text | no | 'draft'::text |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_promotions_code_format` (check): `CHECK (((code)::text ~ '^[A-Z0-9_-]{3,40}$'::text))`
- `ck_promotions_discount_amount_minor_fmt` (check): `CHECK ((discount_amount_minor >= 0))`
- `ck_promotions_discount_bps_fmt` (check): `CHECK (((discount_bps >= 0) AND (discount_bps <= 10000)))`
- `ck_promotions_discount_matches_type` (check): `CHECK ((((discount_type = 'percent'::text) AND (discount_bps IS NOT NULL) AND (discount_amount_minor IS NULL)) OR ((discount_type = 'flat'::text) AND (discount_amount_minor IS NOT NULL) AND (discount_bps IS NULL))))`
- `ck_promotions_discount_type` (check): `CHECK ((discount_type = ANY (ARRAY['percent'::text, 'flat'::text])))`
- `ck_promotions_limits_positive` (check): `CHECK ((((total_redemption_limit IS NULL) OR (total_redemption_limit > 0)) AND ((per_user_limit IS NULL) OR (per_user_limit > 0))))`
- `ck_promotions_max_discount_minor_fmt` (check): `CHECK ((max_discount_minor >= 0))`
- `ck_promotions_min_booking_amount_minor_fmt` (check): `CHECK ((min_booking_amount_minor >= 0))`
- `ck_promotions_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'paused'::text, 'expired'::text])))`
- `ck_promotions_validity_order` (check): `CHECK ((valid_until > valid_from))`

**Triggers:** `trg_promotions_updated_at`

## `quote_fare_components`

Itemised fare lines of a quote (discounts negative). Sum is verified against quote totals at commit.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| quote_id | uuid | no |  | FK to quotes |
| quote_item_id | uuid | yes |  | FK to quote_items |
| pricing_component_id | uuid | no |  | FK to pricing_components |
| line_kind | text | no |  |  |
| charge_status | text | no |  |  |
| counts_toward_total | bool | no | true |  |
| description | varchar(300) | no |  |  |
| quantity | numeric | no | 1 |  |
| unit_amount_minor | int8 | no |  |  |
| amount_minor | int8 | no |  |  |
| tax_rate_id | uuid | yes |  | FK to tax_rates |
| tax_rate_bps | int4 | yes |  |  |
| line_order | int2 | no | 0 |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_quote_fare_components_charge_status` (check): `CHECK ((charge_status = ANY (ARRAY['included'::text, 'estimated'::text, 'payable_at_actual'::text])))`
- `ck_quote_fare_components_line_kind` (check): `CHECK ((line_kind = ANY (ARRAY['charge'::text, 'discount'::text, 'tax'::text])))`
- `ck_quote_fare_components_line_order_nonneg` (check): `CHECK ((line_order >= 0))`
- `ck_quote_fare_components_quantity_positive` (check): `CHECK ((quantity > (0)::numeric))`
- `ck_quote_fare_components_sign_by_kind` (check): `CHECK ((((line_kind = 'discount'::text) AND (amount_minor <= 0)) OR ((line_kind <> 'discount'::text) AND (amount_minor >= 0))))`

**Triggers:** `trg_quote_fare_components_append_only`

## `quote_items`

Trip legs / days priced inside a quote.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| quote_id | uuid | no |  | FK to quotes |
| item_sequence | int2 | no |  |  |
| item_type | text | no |  |  |
| description | varchar(300) | no |  |  |
| distance_km | numeric | yes |  |  |
| duration_minutes | int4 | yes |  |  |
| amount_minor | int8 | no |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_quote_items_amount_minor_fmt` (check): `CHECK ((amount_minor >= 0))`
- `ck_quote_items_item_sequence_pos` (check): `CHECK ((item_sequence > 0))`
- `ck_quote_items_item_type` (check): `CHECK ((item_type = ANY (ARRAY['leg'::text, 'day'::text, 'package'::text, 'return_leg'::text])))`

**Triggers:** `trg_quote_items_append_only`

## `quote_stops`

Pick-up, intermediate, drop and return stops frozen with the quote.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| quote_id | uuid | no |  | FK to quotes |
| stop_sequence | int2 | no |  |  |
| stop_type | text | no |  |  |
| place_id | uuid | yes |  | FK to places |
| address | text | no |  |  |
| location | geometry | no |  |  |
| planned_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_quote_stops_location_fmt` (check): `CHECK ((((st_x(location) >= ('-180'::integer)::double precision) AND (st_x(location) <= (180)::double precision)) AND ((st_y(location) >= ('-90'::integer)::double precision) AND (st_y(location) <= (90)::double precision))))`
- `ck_quote_stops_stop_sequence_pos` (check): `CHECK ((stop_sequence > 0))`
- `ck_quote_stops_stop_type` (check): `CHECK ((stop_type = ANY (ARRAY['pickup'::text, 'stop'::text, 'drop'::text, 'return_pickup'::text])))`

**Triggers:** `trg_quote_stops_append_only`

## `quotes`

Immutable priced offer. Reproducible from tariff/policy versions and the pricing snapshot.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| search_request_id | uuid | yes |  | FK to search_requests |
| service_type_id | uuid | no |  | FK to service_types |
| service_area_id | uuid | no |  | FK to service_areas |
| vehicle_category_id | uuid | no |  | FK to vehicle_categories |
| package_id | uuid | yes |  | FK to travel_packages |
| route_id | uuid | yes |  | FK to routes |
| guarantee_type | text | no | 'category'::text |  |
| pickup_at | timestamptz | no |  |  |
| estimated_end_at | timestamptz | no |  |  |
| passenger_count | int2 | no |  |  |
| large_luggage_count | int2 | no | 0 |  |
| small_luggage_count | int2 | no | 0 |  |
| estimated_distance_km | numeric | yes |  |  |
| estimated_duration_minutes | int4 | yes |  |  |
| tariff_version_id | uuid | no |  | FK to tariff_versions |
| cancellation_policy_version_id | uuid | no |  | FK to policy_versions |
| rescheduling_policy_version_id | uuid | yes |  | FK to policy_versions |
| promotion_id | uuid | yes |  | FK to promotions |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| subtotal_minor | int8 | no |  |  |
| discount_minor | int8 | no |  |  |
| tax_minor | int8 | no |  |  |
| total_minor | int8 | no |  |  |
| amount_due_now_minor | int8 | no |  |  |
| status | text | no | 'active'::text |  |
| expires_at | timestamptz | no |  |  |
| accepted_at | timestamptz | yes |  |  |
| price_hash | bpchar(64) | no |  |  |
| pricing_snapshot | jsonb | no | '{}'::jsonb |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_quotes_accepted_has_timestamp` (check): `CHECK (((status <> 'accepted'::text) OR (accepted_at IS NOT NULL)))`
- `ck_quotes_amount_due_now_minor_fmt` (check): `CHECK ((amount_due_now_minor >= 0))`
- `ck_quotes_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_quotes_discount_le_subtotal` (check): `CHECK ((discount_minor <= subtotal_minor))`
- `ck_quotes_discount_minor_fmt` (check): `CHECK ((discount_minor >= 0))`
- `ck_quotes_due_le_total` (check): `CHECK ((amount_due_now_minor <= total_minor))`
- `ck_quotes_end_after_pickup` (check): `CHECK ((estimated_end_at > pickup_at))`
- `ck_quotes_expiry_after_created` (check): `CHECK ((expires_at > created_at))`
- `ck_quotes_guarantee_type` (check): `CHECK ((guarantee_type = ANY (ARRAY['category'::text, 'vehicle'::text])))`
- `ck_quotes_large_luggage_count_nonneg` (check): `CHECK ((large_luggage_count >= 0))`
- `ck_quotes_passenger_count_pos` (check): `CHECK ((passenger_count > 0))`
- `ck_quotes_price_hash_fmt` (check): `CHECK ((price_hash ~ '^[0-9a-f]{64}$'::text))`
- `ck_quotes_small_luggage_count_nonneg` (check): `CHECK ((small_luggage_count >= 0))`
- `ck_quotes_status` (check): `CHECK ((status = ANY (ARRAY['active'::text, 'accepted'::text, 'expired'::text, 'superseded'::text, 'cancelled'::text])))`
- `ck_quotes_subtotal_minor_fmt` (check): `CHECK ((subtotal_minor >= 0))`
- `ck_quotes_tax_minor_fmt` (check): `CHECK ((tax_minor >= 0))`
- `ck_quotes_total_consistent` (check): `CHECK ((total_minor = ((subtotal_minor - discount_minor) + tax_minor)))`
- `ck_quotes_total_minor_fmt` (check): `CHECK ((total_minor >= 0))`

**Triggers:** `trg_quotes_capacity`, `trg_quotes_fare_totals`, `trg_quotes_immutable`, `trg_quotes_no_delete`, `trg_quotes_offerable`, `trg_quotes_updated_at`

## `reconciliation_items`

Per-reference reconciliation outcomes.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| reconciliation_id | uuid | no |  | FK to payment_reconciliations |
| payment_transaction_id | uuid | yes |  | FK to payment_transactions |
| refund_transaction_id | uuid | yes |  | FK to refund_transactions |
| provider_reference | varchar(100) | no |  |  |
| provider_amount_minor | int8 | yes |  |  |
| internal_amount_minor | int8 | yes |  |  |
| match_status | text | no |  |  |
| resolved_by | uuid | yes |  | FK to users |
| resolved_at | timestamptz | yes |  |  |
| notes | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| reason_code | varchar(60) | yes |  |  |

**Constraints**

- `ck_reconciliation_items_at_most_one_subject` (check): `CHECK ((num_nonnulls(payment_transaction_id, refund_transaction_id) <= 1))`
- `ck_reconciliation_items_match_status` (check): `CHECK ((match_status = ANY (ARRAY['matched'::text, 'amount_mismatch'::text, 'missing_internal'::text, 'missing_provider'::text, 'resolved'::text])))`

**Triggers:** `trg_reconciliation_items_updated_at`

## `refresh_tokens`

Rotating refresh tokens (SHA-256 hash only). Reuse of a rotated token is detected via used_at.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| session_id | uuid | no |  | FK to user_sessions |
| token_hash | bpchar(64) | no |  |  |
| parent_token_id | uuid | yes |  | FK to refresh_tokens |
| replaced_by_token_id | uuid | yes |  | FK to refresh_tokens |
| issued_at | timestamptz | no | now() |  |
| expires_at | timestamptz | no |  |  |
| used_at | timestamptz | yes |  |  |
| revoked_at | timestamptz | yes |  |  |
| reuse_detected_at | timestamptz | yes |  |  |
| reuse_detected_ip | inet | yes |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_refresh_tokens_expires_after_issued` (check): `CHECK ((expires_at > issued_at))`
- `ck_refresh_tokens_token_hash_fmt` (check): `CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))`

## `refund_status_history`

Append-only refund status transitions.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| refund_id | uuid | no |  | FK to refunds |
| from_status | text | yes |  |  |
| to_status | text | no |  |  |
| actor_type | text | no |  |  |
| actor_user_id | uuid | yes |  | FK to users |
| reason | text | yes |  |  |
| occurred_at | timestamptz | no | now() |  |

**Constraints**

- `ck_refund_status_history_actor_type` (check): `CHECK ((actor_type = ANY (ARRAY['customer'::text, 'driver'::text, 'staff'::text, 'system'::text, 'provider'::text])))`

**Triggers:** `trg_refund_status_history_append_only`

## `refund_transactions`

Provider-side refund executions (outbound).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| refund_id | uuid | no |  | FK to refunds |
| direction | text | no | 'outbound'::text |  |
| amount_minor | int8 | no |  |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| status | text | no | 'pending'::text |  |
| provider | varchar(40) | no |  |  |
| provider_refund_id | varchar(100) | yes |  |  |
| attempted_at | timestamptz | no | now() |  |
| completed_at | timestamptz | yes |  |  |
| failure_reason | text | yes |  |  |
| provider_metadata | jsonb | no | '{}'::jsonb |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_refund_transactions_amount_minor_pos` (check): `CHECK ((amount_minor > 0))`
- `ck_refund_transactions_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_refund_transactions_direction` (check): `CHECK ((direction = 'outbound'::text))`
- `ck_refund_transactions_direction_outbound` (check): `CHECK ((direction = 'outbound'::text))`
- `ck_refund_transactions_status` (check): `CHECK ((status = ANY (ARRAY['pending'::text, 'succeeded'::text, 'failed'::text])))`

**Triggers:** `trg_refund_transactions_immutable`, `trg_refund_transactions_limit`, `trg_refund_transactions_no_delete`, `trg_refund_transactions_transition`, `trg_refund_transactions_updated_at`

## `refunds`

Refund requests against a captured transaction; over-refund is blocked by a locking trigger.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| payment_transaction_id | uuid | no |  | FK to payment_transactions |
| cancellation_id | uuid | yes |  | FK to booking_cancellations |
| change_request_id | uuid | yes |  | FK to booking_change_requests |
| amount_minor | int8 | no |  |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| reason | text | no |  |  |
| status | text | no | 'requested'::text |  |
| requested_by | uuid | yes |  | FK to users |
| approved_by | uuid | yes |  | FK to users |
| approved_at | timestamptz | yes |  |  |
| attempts | int4 | no | 0 |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| version | int4 | no | 1 |  |

**Constraints**

- `ck_refunds_amount_minor_pos` (check): `CHECK ((amount_minor > 0))`
- `ck_refunds_approval_complete` (check): `CHECK (((status <> ALL (ARRAY['approved'::text, 'processing'::text, 'succeeded'::text])) OR ((approved_by IS NOT NULL) AND (approved_at IS NOT NULL))))`
- `ck_refunds_attempts_nonneg` (check): `CHECK ((attempts >= 0))`
- `ck_refunds_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_refunds_status` (check): `CHECK ((status = ANY (ARRAY['requested'::text, 'approved'::text, 'rejected'::text, 'processing'::text, 'succeeded'::text, 'failed'::text])))`

**Triggers:** `trg_refunds_immutable`, `trg_refunds_limit`, `trg_refunds_no_delete`, `trg_refunds_transition`, `trg_refunds_updated_at`

## `rescheduling_policy_rules`

Time-before-pickup tiers for rescheduling: allowed flag, fee, max reschedules.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| policy_version_id | uuid | no |  | FK to policy_versions |
| min_hours_before_pickup | int4 | no |  |  |
| max_hours_before_pickup | int4 | yes |  |  |
| is_allowed | bool | no | true |  |
| fee_type | text | no |  |  |
| fee_amount_minor | int8 | yes |  |  |
| fee_bps | int4 | yes |  |  |
| max_reschedules | int4 | yes |  |  |
| hours_range | int4range | yes |  | generated |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_rescheduling_policy_rules_fee_amount_minor_fmt` (check): `CHECK ((fee_amount_minor >= 0))`
- `ck_rescheduling_policy_rules_fee_bps_fmt` (check): `CHECK (((fee_bps >= 0) AND (fee_bps <= 10000)))`
- `ck_rescheduling_policy_rules_fee_matches_type` (check): `CHECK ((((fee_type = 'none'::text) AND (fee_amount_minor IS NULL) AND (fee_bps IS NULL)) OR ((fee_type = 'flat'::text) AND (fee_amount_minor IS NOT NULL) AND (fee_bps IS NULL)) OR ((fee_type = 'percent_of_total'::text) AND (fee_bps IS NOT NULL) AND (fee_amount_minor IS NULL))))`
- `ck_rescheduling_policy_rules_fee_type` (check): `CHECK ((fee_type = ANY (ARRAY['none'::text, 'flat'::text, 'percent_of_total'::text])))`
- `ck_rescheduling_policy_rules_hours_order` (check): `CHECK (((max_hours_before_pickup IS NULL) OR (max_hours_before_pickup > min_hours_before_pickup)))`
- `ck_rescheduling_policy_rules_min_hours_before_pickup_nonneg` (check): `CHECK ((min_hours_before_pickup >= 0))`
- `ex_rescheduling_policy_rules_no_overlapping_tiers` (exclusion): `EXCLUDE USING gist (policy_version_id WITH =, hours_range WITH &&)`

**Triggers:** `trg_rescheduling_policy_rules_parent_locked`, `trg_rescheduling_policy_rules_updated_at`

## `review_moderation_history`

Append-only review moderation trail.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| review_id | uuid | no |  | FK to reviews |
| from_status | text | yes |  |  |
| to_status | text | no |  |  |
| actor_user_id | uuid | yes |  | FK to users |
| reason | text | yes |  |  |
| occurred_at | timestamptz | no | now() |  |

**Triggers:** `trg_review_moderation_history_append_only`

## `review_responses`

Staff/driver responses to reviews.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| review_id | uuid | no |  | FK to reviews |
| responder_user_id | uuid | no |  | FK to users |
| body | text | no |  |  |
| created_at | timestamptz | no | now() |  |

## `reviews`

Ratings/reviews tied to a completed booking. One review per booking, reviewer and target.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| trip_id | uuid | yes |  | FK to trips |
| reviewer_user_id | uuid | no |  | FK to users |
| review_target | text | no |  |  |
| driver_id | uuid | yes |  | FK to driver_profiles |
| rating | int2 | no |  |  |
| tags | _text | no | '{}'::text[] |  |
| comment | text | yes |  |  |
| status | text | no | 'pending'::text |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_reviews_driver_target_has_driver` (check): `CHECK (((review_target <> 'driver'::text) OR (driver_id IS NOT NULL)))`
- `ck_reviews_rating_scale` (check): `CHECK (((rating >= 1) AND (rating <= 5)))`
- `ck_reviews_review_target` (check): `CHECK ((review_target = ANY (ARRAY['driver'::text, 'trip_experience'::text, 'customer'::text])))`
- `ck_reviews_status` (check): `CHECK ((status = ANY (ARRAY['pending'::text, 'published'::text, 'rejected'::text, 'hidden'::text])))`

**Triggers:** `trg_reviews_eligibility`, `trg_reviews_updated_at`

## `role_permissions`

Role to permission grants.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| role_id | uuid | no |  | PK; FK to roles |
| permission_id | uuid | no |  | PK; FK to permissions |
| created_at | timestamptz | no | now() |  |

## `roles`

RBAC roles. System roles are seeded and immutable by convention.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| code | varchar(40) | no |  |  |
| name | varchar(100) | no |  |  |
| description | text | yes |  |  |
| scope | text | no | 'platform'::text |  |
| account_type | text | no |  |  |
| is_system | bool | no | false |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_roles_account_type` (check): `CHECK ((account_type = ANY (ARRAY['customer'::text, 'driver'::text, 'staff'::text, 'fleet_partner'::text])))`
- `ck_roles_code_format` (check): `CHECK (((code)::text ~ '^[A-Z][A-Z0-9_]*$'::text))`
- `ck_roles_scope` (check): `CHECK ((scope = ANY (ARRAY['platform'::text, 'partner'::text])))`

**Triggers:** `trg_roles_updated_at`

## `route_stops`

Ordered intermediate stops on a route.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| route_id | uuid | no |  | FK to routes |
| place_id | uuid | no |  | FK to places |
| stop_sequence | int2 | no |  |  |
| distance_from_origin_km | numeric | no |  |  |
| duration_from_origin_minutes | int4 | no |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_route_stops_distance_from_origin_km_nonneg` (check): `CHECK ((distance_from_origin_km >= (0)::numeric))`
- `ck_route_stops_duration_from_origin_minutes_nonneg` (check): `CHECK ((duration_from_origin_minutes >= 0))`
- `ck_route_stops_stop_sequence_pos` (check): `CHECK ((stop_sequence > 0))`

**Triggers:** `trg_route_stops_updated_at`

## `routes`

Priced/available place-to-place route legs with distance and duration.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| origin_place_id | uuid | no |  | FK to places |
| destination_place_id | uuid | no |  | FK to places |
| service_type_id | uuid | yes |  | FK to service_types |
| distance_km | numeric | no |  |  |
| estimated_duration_minutes | int4 | no |  |  |
| geometry | geometry | yes |  |  |
| is_available | bool | no | true |  |
| status | text | no | 'draft'::text |  |
| effective_from | timestamptz | no | now() |  |
| effective_until | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_routes_distance_positive` (check): `CHECK ((distance_km > (0)::numeric))`
- `ck_routes_distinct_endpoints` (check): `CHECK ((origin_place_id <> destination_place_id))`
- `ck_routes_effective_order` (check): `CHECK (((effective_until IS NULL) OR (effective_until > effective_from)))`
- `ck_routes_estimated_duration_minutes_pos` (check): `CHECK ((estimated_duration_minutes > 0))`
- `ck_routes_geometry_fmt` (check): `CHECK (st_isvalid(geometry))`
- `ck_routes_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'inactive'::text])))`

**Triggers:** `trg_routes_updated_at`

## `safety_incident_events`

Append-only event timeline of a safety incident.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| safety_incident_id | uuid | no |  | FK to safety_incidents |
| event_type | text | no |  |  |
| actor_user_id | uuid | yes |  | FK to users |
| notes | text | yes |  |  |
| occurred_at | timestamptz | no | now() |  |

**Constraints**

- `ck_safety_incident_events_event_type` (check): `CHECK ((event_type = ANY (ARRAY['reported'::text, 'acknowledged'::text, 'escalated'::text, 'contacted_user'::text, 'contacted_authorities'::text, 'note'::text, 'resolved'::text, 'closed'::text])))`

**Triggers:** `trg_safety_incident_events_append_only`

## `safety_incidents`

Safety incidents (always highest operational priority).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | yes |  | FK to bookings |
| trip_id | uuid | yes |  | FK to trips |
| reported_by | uuid | no |  | FK to users |
| incident_type | text | no |  |  |
| severity | text | no |  |  |
| status | text | no | 'open'::text |  |
| location | geometry | yes |  |  |
| description | text | yes |  |  |
| acknowledged_by | uuid | yes |  | FK to users |
| acknowledged_at | timestamptz | yes |  |  |
| resolved_by | uuid | yes |  | FK to users |
| resolved_at | timestamptz | yes |  |  |
| resolution_notes | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_safety_incidents_ack_complete` (check): `CHECK (((status = 'open'::text) OR ((acknowledged_by IS NOT NULL) AND (acknowledged_at IS NOT NULL))))`
- `ck_safety_incidents_incident_type` (check): `CHECK ((incident_type = ANY (ARRAY['sos'::text, 'accident'::text, 'harassment'::text, 'breakdown'::text, 'route_deviation'::text, 'medical'::text, 'other'::text])))`
- `ck_safety_incidents_location_fmt` (check): `CHECK ((((st_x(location) >= ('-180'::integer)::double precision) AND (st_x(location) <= (180)::double precision)) AND ((st_y(location) >= ('-90'::integer)::double precision) AND (st_y(location) <= (90)::double precision))))`
- `ck_safety_incidents_resolved_complete` (check): `CHECK (((status <> ALL (ARRAY['resolved'::text, 'closed'::text])) OR ((resolved_by IS NOT NULL) AND (resolved_at IS NOT NULL))))`
- `ck_safety_incidents_severity` (check): `CHECK ((severity = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text, 'critical'::text])))`
- `ck_safety_incidents_status` (check): `CHECK ((status = ANY (ARRAY['open'::text, 'acknowledged'::text, 'in_progress'::text, 'resolved'::text, 'closed'::text])))`

**Triggers:** `trg_safety_incidents_updated_at`

## `schema_migrations`

TypeORM migration history

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | int4 | no | nextval('schema_migrations_id_seq'::regclass) | PK |
| timestamp | int8 | no |  |  |
| name | varchar | no |  |  |

## `search_request_stops`

Intermediate stops of a search request.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| search_request_id | uuid | no |  | FK to search_requests |
| stop_sequence | int2 | no |  |  |
| place_id | uuid | yes |  | FK to places |
| address | text | no |  |  |
| location | geometry | no |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_search_request_stops_location_fmt` (check): `CHECK ((((st_x(location) >= ('-180'::integer)::double precision) AND (st_x(location) <= (180)::double precision)) AND ((st_y(location) >= ('-90'::integer)::double precision) AND (st_y(location) <= (90)::double precision))))`
- `ck_search_request_stops_stop_sequence_pos` (check): `CHECK ((stop_sequence > 0))`

## `search_requests`

Search parameters submitted by a customer (retention-limited).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| search_session_id | uuid | no |  | FK to search_sessions |
| service_type_id | uuid | no |  | FK to service_types |
| service_area_id | uuid | yes |  | FK to service_areas |
| pickup_place_id | uuid | yes |  | FK to places |
| pickup_address | text | no |  |  |
| pickup_location | geometry | no |  |  |
| drop_place_id | uuid | yes |  | FK to places |
| drop_address | text | yes |  |  |
| drop_location | geometry | yes |  |  |
| pickup_at | timestamptz | no |  |  |
| return_at | timestamptz | yes |  |  |
| passenger_count | int2 | no |  |  |
| large_luggage_count | int2 | no | 0 |  |
| small_luggage_count | int2 | no | 0 |  |
| vehicle_category_id | uuid | yes |  | FK to vehicle_categories |
| estimated_distance_km | numeric | yes |  |  |
| estimated_duration_minutes | int4 | yes |  |  |
| result_summary | jsonb | no | '{}'::jsonb |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_search_requests_drop_location_fmt` (check): `CHECK ((((st_x(drop_location) >= ('-180'::integer)::double precision) AND (st_x(drop_location) <= (180)::double precision)) AND ((st_y(drop_location) >= ('-90'::integer)::double precision) AND (st_y(drop_location) <= (90)::double precision))))`
- `ck_search_requests_large_luggage_count_nonneg` (check): `CHECK ((large_luggage_count >= 0))`
- `ck_search_requests_passenger_count_pos` (check): `CHECK ((passenger_count > 0))`
- `ck_search_requests_passengers_max` (check): `CHECK ((passenger_count <= 16))`
- `ck_search_requests_pickup_location_fmt` (check): `CHECK ((((st_x(pickup_location) >= ('-180'::integer)::double precision) AND (st_x(pickup_location) <= (180)::double precision)) AND ((st_y(pickup_location) >= ('-90'::integer)::double precision) AND (st_y(pickup_location) <= (90)::double precision))))`
- `ck_search_requests_return_after_pickup` (check): `CHECK (((return_at IS NULL) OR (return_at > pickup_at)))`
- `ck_search_requests_small_luggage_count_nonneg` (check): `CHECK ((small_luggage_count >= 0))`

## `search_sessions`

A customer (or anonymous device) search session.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | yes |  | FK to users |
| device_id | varchar(200) | yes |  |  |
| channel | text | no |  |  |
| expires_at | timestamptz | no |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_search_sessions_channel` (check): `CHECK ((channel = ANY (ARRAY['android'::text, 'ios'::text, 'web'::text, 'admin'::text])))`
- `ck_search_sessions_expires_after_created` (check): `CHECK ((expires_at > created_at))`

## `service_areas`

Operating zones with PostGIS boundaries and operational lead/buffer settings.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| city_id | uuid | no |  | FK to cities |
| code | varchar(40) | no |  |  |
| name | varchar(150) | no |  |  |
| boundary | geometry | no |  |  |
| timezone | varchar(64) | no | 'Asia/Kolkata'::character varying |  |
| min_lead_time_minutes | int4 | no | 0 |  |
| pre_buffer_minutes | int4 | no | 0 |  |
| post_buffer_minutes | int4 | no | 0 |  |
| book_now_enabled | bool | no | false |  |
| status | text | no | 'draft'::text |  |
| effective_from | timestamptz | no | now() |  |
| effective_until | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_service_areas_boundary_fmt` (check): `CHECK (st_isvalid(boundary))`
- `ck_service_areas_code_format` (check): `CHECK (((code)::text ~ '^[A-Z0-9_]+$'::text))`
- `ck_service_areas_effective_order` (check): `CHECK (((effective_until IS NULL) OR (effective_until > effective_from)))`
- `ck_service_areas_min_lead_time_minutes_nonneg` (check): `CHECK ((min_lead_time_minutes >= 0))`
- `ck_service_areas_post_buffer_minutes_nonneg` (check): `CHECK ((post_buffer_minutes >= 0))`
- `ck_service_areas_pre_buffer_minutes_nonneg` (check): `CHECK ((pre_buffer_minutes >= 0))`
- `ck_service_areas_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'inactive'::text])))`

**Triggers:** `trg_service_areas_no_overlap`, `trg_service_areas_updated_at`

## `service_types`

Travel service types (local, airport transfer, outstation, ...). Seeded reference data.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| code | varchar(40) | no |  |  |
| name | varchar(100) | no |  |  |
| trip_type | text | no |  |  |
| billing_basis | text | no |  |  |
| requires_return | bool | no | false |  |
| description | text | yes |  |  |
| display_order | int2 | no | 0 |  |
| status | text | no | 'active'::text |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_service_types_billing_basis` (check): `CHECK ((billing_basis = ANY (ARRAY['distance'::text, 'hourly'::text, 'package'::text, 'multi_day'::text])))`
- `ck_service_types_code_format` (check): `CHECK (((code)::text ~ '^[A-Z0-9_]+$'::text))`
- `ck_service_types_display_order_nonneg` (check): `CHECK ((display_order >= 0))`
- `ck_service_types_status` (check): `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`
- `ck_service_types_trip_type` (check): `CHECK ((trip_type = ANY (ARRAY['one_way'::text, 'round_trip'::text, 'hourly_rental'::text, 'multi_day'::text, 'airport_transfer'::text])))`

**Triggers:** `trg_service_types_code_immutable`, `trg_service_types_updated_at`

## `setting_versions`

Append-only effective-dated values of a setting. Non-overlapping validity per setting.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| setting_id | uuid | no |  | FK to system_settings |
| version_number | int4 | no |  |  |
| value | jsonb | no |  |  |
| effective_from | timestamptz | no | now() |  |
| effective_until | timestamptz | yes |  |  |
| validity | tstzrange | yes |  | generated |
| changed_by | uuid | yes |  | FK to users |
| reason | text | yes |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_setting_versions_effective_order` (check): `CHECK (((effective_until IS NULL) OR (effective_until > effective_from)))`
- `ck_setting_versions_version_number_pos` (check): `CHECK ((version_number > 0))`
- `ex_setting_versions_no_overlap` (exclusion): `EXCLUDE USING gist (setting_id WITH =, validity WITH &&)`

**Triggers:** `trg_setting_versions_append_only`

## `settlement_items`

Earnings included in a settlement. An earning can be in at most one ACTIVE settlement (partial unique indexes).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| settlement_id | uuid | no |  | FK to settlements |
| driver_earning_id | uuid | yes |  | FK to driver_earnings |
| fleet_partner_earning_id | uuid | yes |  | FK to fleet_partner_earnings |
| amount_minor | int8 | no |  |  |
| status | text | no | 'active'::text |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_settlement_items_amount_minor_pos` (check): `CHECK ((amount_minor > 0))`
- `ck_settlement_items_one_earning` (check): `CHECK ((num_nonnulls(driver_earning_id, fleet_partner_earning_id) = 1))`
- `ck_settlement_items_status` (check): `CHECK ((status = ANY (ARRAY['active'::text, 'released'::text])))`

**Triggers:** `trg_settlement_items_guard`

## `settlements`

A settlement groups the available earnings of ONE beneficiary that are proposed for payment. Approval is maker-checker and freezes the amount.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| settlement_reference | varchar(30) | no | fn_generate_reference('ST'::text, 10) |  |
| driver_id | uuid | yes |  | FK to driver_profiles |
| fleet_partner_id | uuid | yes |  | FK to fleet_partners |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| status | text | no | 'draft'::text |  |
| total_minor | int8 | no |  |  |
| item_count | int4 | no |  |  |
| created_by | uuid | no |  | FK to users |
| approved_by | uuid | yes |  | FK to users |
| approved_at | timestamptz | yes |  |  |
| closed_reason | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| version | int4 | no | 1 |  |

**Constraints**

- `ck_settlements_approval_complete` (check): `CHECK (((status <> ALL (ARRAY['approved'::text, 'paid'::text])) OR ((approved_by IS NOT NULL) AND (approved_at IS NOT NULL))))`
- `ck_settlements_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_settlements_item_count_pos` (check): `CHECK ((item_count > 0))`
- `ck_settlements_maker_checker` (check): `CHECK (((approved_by IS NULL) OR (approved_by <> created_by)))`
- `ck_settlements_one_beneficiary` (check): `CHECK ((num_nonnulls(driver_id, fleet_partner_id) = 1))`
- `ck_settlements_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text, 'paid'::text])))`
- `ck_settlements_total_minor_pos` (check): `CHECK ((total_minor > 0))`

**Triggers:** `trg_settlements_guard`, `trg_settlements_no_delete`, `trg_settlements_release_items`, `trg_settlements_updated_at`

## `sos_alerts`

SOS triggers with location snapshot. Response workflow is operational, not guaranteed emergency response.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| trip_id | uuid | yes |  | FK to trips |
| booking_id | uuid | yes |  | FK to bookings |
| location | geometry | yes |  |  |
| status | text | no | 'triggered'::text |  |
| triggered_at | timestamptz | no | now() |  |
| acknowledged_by | uuid | yes |  | FK to users |
| acknowledged_at | timestamptz | yes |  |  |
| safety_incident_id | uuid | yes |  | FK to safety_incidents |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_sos_alerts_ack_complete` (check): `CHECK (((status = 'triggered'::text) OR ((acknowledged_by IS NOT NULL) AND (acknowledged_at IS NOT NULL))))`
- `ck_sos_alerts_location_fmt` (check): `CHECK ((((st_x(location) >= ('-180'::integer)::double precision) AND (st_x(location) <= (180)::double precision)) AND ((st_y(location) >= ('-90'::integer)::double precision) AND (st_y(location) <= (90)::double precision))))`
- `ck_sos_alerts_status` (check): `CHECK ((status = ANY (ARRAY['triggered'::text, 'acknowledged'::text, 'resolved'::text, 'false_alarm'::text])))`

**Triggers:** `trg_sos_alerts_updated_at`

## `states`

States / union territories.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| country_id | uuid | no |  | FK to countries |
| name | varchar(100) | no |  |  |
| code | varchar(10) | yes |  |  |
| gst_state_code | bpchar(2) | yes |  |  |
| is_active | bool | no | true |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_states_gst_code_numeric` (check): `CHECK (((gst_state_code IS NULL) OR (gst_state_code ~ '^[0-9]{2}$'::text)))`

**Triggers:** `trg_states_updated_at`

## `stored_files`

Metadata for files held in private storage. Binary content is never stored in PostgreSQL.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| storage_provider | text | no | 'local'::text |  |
| storage_key | varchar(500) | no |  |  |
| original_filename | varchar(255) | no |  |  |
| mime_type | varchar(150) | no |  |  |
| size_bytes | int8 | no |  |  |
| sha256 | bpchar(64) | no |  |  |
| category | text | no |  |  |
| uploaded_by | uuid | yes |  | FK to users |
| verification_status | text | no | 'unverified'::text |  |
| scan_status | text | no | 'pending'::text |  |
| retention_until | timestamptz | yes |  |  |
| expires_at | timestamptz | yes |  |  |
| metadata | jsonb | no | '{}'::jsonb |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |
| scan_engine | varchar(60) | yes |  |  |
| scan_engine_version | varchar(120) | yes |  |  |
| scanned_at | timestamptz | yes |  |  |
| scanned_sha256 | bpchar(64) | yes |  |  |
| scan_attempts | int4 | no | 0 |  |
| scan_next_attempt_at | timestamptz | yes |  |  |
| scan_lease_until | timestamptz | yes |  |  |
| scan_failure_code | varchar(60) | yes |  |  |

**Constraints**

- `ck_stored_files_category` (check): `CHECK ((category = ANY (ARRAY['vehicle_document'::text, 'driver_document'::text, 'partner_document'::text, 'support_attachment'::text, 'trip_receipt'::text, 'invoice_pdf'::text, 'profile_photo'::text, 'vehicle_photo'::text, 'enquiry_attachment'::text, 'cms_asset'::text, 'other'::text])))`
- `ck_stored_files_documents_never_skip_scan` (check): `CHECK (((category <> ALL (ARRAY['vehicle_document'::text, 'driver_document'::text, 'partner_document'::text])) OR (scan_status <> 'skipped'::text)))`
- `ck_stored_files_mime_format` (check): `CHECK (((mime_type)::text ~ '^[a-z0-9.+-]+/[a-z0-9.+-]+$'::text))`
- `ck_stored_files_scan_attempts_nonneg` (check): `CHECK ((scan_attempts >= 0))`
- `ck_stored_files_scan_clean_bound` (check): `CHECK (((scan_status <> 'clean'::text) OR ((scanned_at IS NOT NULL) AND (scanned_sha256 = sha256) AND (scan_engine IS NOT NULL))))`
- `ck_stored_files_scan_infected_recorded` (check): `CHECK (((scan_status <> 'infected'::text) OR ((scanned_at IS NOT NULL) AND (scanned_sha256 = sha256))))`
- `ck_stored_files_scan_status` (check): `CHECK ((scan_status = ANY (ARRAY['pending'::text, 'clean'::text, 'infected'::text, 'failed'::text, 'skipped'::text])))`
- `ck_stored_files_scanned_sha256_fmt` (check): `CHECK (((scanned_sha256 IS NULL) OR (scanned_sha256 ~ '^[0-9a-f]{64}$'::text)))`
- `ck_stored_files_sha256_fmt` (check): `CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text))`
- `ck_stored_files_size_bytes_pos` (check): `CHECK ((size_bytes > 0))`
- `ck_stored_files_storage_key_relative` (check): `CHECK (((storage_key)::text !~ '(^/\|\.\.\|^[A-Za-z]:)'::text))`
- `ck_stored_files_storage_provider` (check): `CHECK ((storage_provider = ANY (ARRAY['local'::text, 's3'::text])))`
- `ck_stored_files_verification_status` (check): `CHECK ((verification_status = ANY (ARRAY['unverified'::text, 'verified'::text, 'rejected'::text])))`
- `ck_stored_files_verified_requires_clean_scan` (check): `CHECK (((verification_status <> 'verified'::text) OR (scan_status = 'clean'::text)))`

**Triggers:** `trg_stored_files_guard`, `trg_stored_files_updated_at`

## `support_categories`

Support ticket categories. Seeded reference data.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| code | varchar(60) | no |  |  |
| name | varchar(120) | no |  |  |
| default_priority | text | no | 'normal'::text |  |
| requires_booking | bool | no | false |  |
| display_order | int2 | no | 0 |  |
| status | text | no | 'active'::text |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_support_categories_default_priority` (check): `CHECK ((default_priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text])))`
- `ck_support_categories_display_order_nonneg` (check): `CHECK ((display_order >= 0))`
- `ck_support_categories_status` (check): `CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))`

**Triggers:** `trg_support_categories_updated_at`

## `support_ticket_assignments`

Assignment history of tickets; at most one active assignment.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| ticket_id | uuid | no |  | FK to support_tickets |
| assigned_to | uuid | no |  | FK to users |
| assigned_by | uuid | yes |  | FK to users |
| assigned_at | timestamptz | no | now() |  |
| unassigned_at | timestamptz | yes |  |  |

## `support_ticket_attachments`

Files attached to a ticket (explicit FKs, no polymorphism).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| ticket_id | uuid | no |  | FK to support_tickets |
| message_id | uuid | yes |  | FK to support_ticket_messages |
| file_id | uuid | no |  | FK to stored_files |
| uploaded_by | uuid | no |  | FK to users |
| created_at | timestamptz | no | now() |  |

## `support_ticket_messages`

Append-only ticket conversation including internal notes.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| ticket_id | uuid | no |  | FK to support_tickets |
| author_user_id | uuid | no |  | FK to users |
| body | text | no |  |  |
| is_internal | bool | no | false |  |
| created_at | timestamptz | no | now() |  |

**Triggers:** `trg_support_ticket_messages_append_only`

## `support_ticket_status_history`

Append-only ticket status transitions.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| ticket_id | uuid | no |  | FK to support_tickets |
| from_status | text | yes |  |  |
| to_status | text | no |  |  |
| actor_user_id | uuid | yes |  | FK to users |
| reason | text | yes |  |  |
| occurred_at | timestamptz | no | now() |  |

**Triggers:** `trg_support_ticket_status_history_append_only`

## `support_tickets`

Support tickets for customers, drivers and partners, optionally linked to booking/payment/trip.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| ticket_number | varchar(20) | no | fn_generate_reference('TK'::text, 8) |  |
| requester_user_id | uuid | no |  | FK to users |
| requester_type | text | no |  |  |
| booking_id | uuid | yes |  | FK to bookings |
| payment_order_id | uuid | yes |  | FK to payment_orders |
| trip_id | uuid | yes |  | FK to trips |
| category_id | uuid | no |  | FK to support_categories |
| subject | varchar(200) | no |  |  |
| description | text | no |  |  |
| priority | text | no | 'normal'::text |  |
| status | text | no | 'open'::text |  |
| assigned_to | uuid | yes |  | FK to users |
| team | varchar(60) | yes |  |  |
| sla_due_at | timestamptz | yes |  |  |
| resolved_at | timestamptz | yes |  |  |
| closed_at | timestamptz | yes |  |  |
| reopened_count | int4 | no | 0 |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| version | int4 | no | 1 |  |

**Constraints**

- `ck_support_tickets_closed_has_timestamp` (check): `CHECK (((status <> 'closed'::text) OR (closed_at IS NOT NULL)))`
- `ck_support_tickets_priority` (check): `CHECK ((priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text])))`
- `ck_support_tickets_reopened_count_nonneg` (check): `CHECK ((reopened_count >= 0))`
- `ck_support_tickets_requester_type` (check): `CHECK ((requester_type = ANY (ARRAY['customer'::text, 'driver'::text, 'fleet_partner'::text])))`
- `ck_support_tickets_resolved_has_timestamp` (check): `CHECK (((status <> ALL (ARRAY['resolved'::text, 'closed'::text])) OR (resolved_at IS NOT NULL)))`
- `ck_support_tickets_status` (check): `CHECK ((status = ANY (ARRAY['open'::text, 'in_progress'::text, 'pending_customer'::text, 'escalated'::text, 'resolved'::text, 'closed'::text])))`

**Triggers:** `trg_support_tickets_updated_at`

## `surcharge_rules`

Cross-tariff surcharges (airport fee, peak periods, permits) with scope and effective dating.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| code | varchar(60) | no |  |  |
| name | varchar(150) | no |  |  |
| pricing_component_id | uuid | no |  | FK to pricing_components |
| service_area_id | uuid | yes |  | FK to service_areas |
| service_type_id | uuid | yes |  | FK to service_types |
| vehicle_category_id | uuid | yes |  | FK to vehicle_categories |
| adjustment_type | text | no |  |  |
| flat_amount_minor | int8 | yes |  |  |
| rate_bps | int4 | yes |  |  |
| conditions | jsonb | no | '{}'::jsonb |  |
| effective_from | timestamptz | no |  |  |
| effective_until | timestamptz | yes |  |  |
| priority | int2 | no | 0 |  |
| status | text | no | 'draft'::text |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_surcharge_rules_adjustment_matches_type` (check): `CHECK ((((adjustment_type = 'flat'::text) AND (flat_amount_minor IS NOT NULL) AND (rate_bps IS NULL)) OR ((adjustment_type = 'percent'::text) AND (rate_bps IS NOT NULL) AND (flat_amount_minor IS NULL))))`
- `ck_surcharge_rules_adjustment_type` (check): `CHECK ((adjustment_type = ANY (ARRAY['flat'::text, 'percent'::text])))`
- `ck_surcharge_rules_effective_order` (check): `CHECK (((effective_until IS NULL) OR (effective_until > effective_from)))`
- `ck_surcharge_rules_flat_amount_minor_fmt` (check): `CHECK ((flat_amount_minor >= 0))`
- `ck_surcharge_rules_priority_nonneg` (check): `CHECK ((priority >= 0))`
- `ck_surcharge_rules_rate_range` (check): `CHECK (((rate_bps IS NULL) OR ((rate_bps >= 0) AND (rate_bps <= 100000))))`
- `ck_surcharge_rules_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'inactive'::text])))`

**Triggers:** `trg_surcharge_rules_updated_at`

## `system_settings`

Typed configuration keys and feature flags. Application secrets are rejected by CHECK.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| setting_key | varchar(120) | no |  |  |
| scope | text | no |  |  |
| service_area_id | uuid | yes |  | FK to service_areas |
| value_type | text | no |  |  |
| is_feature_flag | bool | no | false |  |
| description | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_system_settings_key_format` (check): `CHECK (((setting_key)::text ~ '^[a-z0-9_.]+$'::text))`
- `ck_system_settings_no_secret_names` (check): `CHECK (((setting_key)::text !~* '(secret\|password\|token\|api_?key\|private_key)'::text))`
- `ck_system_settings_scope` (check): `CHECK ((scope = ANY (ARRAY['global'::text, 'service_area'::text])))`
- `ck_system_settings_scope_matches_area` (check): `CHECK ((((scope = 'global'::text) AND (service_area_id IS NULL)) OR ((scope = 'service_area'::text) AND (service_area_id IS NOT NULL))))`
- `ck_system_settings_value_type` (check): `CHECK ((value_type = ANY (ARRAY['string'::text, 'integer'::text, 'boolean'::text, 'decimal'::text, 'json'::text])))`

**Triggers:** `trg_system_settings_updated_at`

## `tariff_plans`

Applicability envelope of a tariff (service type x area x category x route x package).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| code | varchar(60) | no |  |  |
| name | varchar(150) | no |  |  |
| service_type_id | uuid | no |  | FK to service_types |
| service_area_id | uuid | yes |  | FK to service_areas |
| vehicle_category_id | uuid | yes |  | FK to vehicle_categories |
| route_id | uuid | yes |  | FK to routes |
| package_id | uuid | yes |  | FK to travel_packages |
| status | text | no | 'draft'::text |  |
| priority | int2 | no | 0 |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_tariff_plans_priority_nonneg` (check): `CHECK ((priority >= 0))`
- `ck_tariff_plans_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'archived'::text])))`

**Triggers:** `trg_tariff_plans_code_immutable`, `trg_tariff_plans_updated_at`

## `tariff_rules`

Conditional adjustments attached to a tariff version (peak, time-of-day, date-range, slabs).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| tariff_version_id | uuid | no |  | FK to tariff_versions |
| name | varchar(120) | no |  |  |
| rule_type | text | no |  |  |
| pricing_component_id | uuid | no |  | FK to pricing_components |
| adjustment_type | text | no |  |  |
| flat_amount_minor | int8 | yes |  |  |
| rate_bps | int4 | yes |  |  |
| applies_from_time | time | yes |  |  |
| applies_until_time | time | yes |  |  |
| applies_from_date | date | yes |  |  |
| applies_until_date | date | yes |  |  |
| conditions | jsonb | no | '{}'::jsonb |  |
| priority | int2 | no | 0 |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_tariff_rules_adjustment_matches_type` (check): `CHECK ((((adjustment_type = 'flat'::text) AND (flat_amount_minor IS NOT NULL) AND (rate_bps IS NULL)) OR ((adjustment_type = 'percent'::text) AND (rate_bps IS NOT NULL) AND (flat_amount_minor IS NULL))))`
- `ck_tariff_rules_adjustment_type` (check): `CHECK ((adjustment_type = ANY (ARRAY['flat'::text, 'percent'::text])))`
- `ck_tariff_rules_date_order` (check): `CHECK (((applies_until_date IS NULL) OR (applies_from_date IS NULL) OR (applies_until_date >= applies_from_date)))`
- `ck_tariff_rules_flat_amount_minor_fmt` (check): `CHECK ((flat_amount_minor >= 0))`
- `ck_tariff_rules_priority_nonneg` (check): `CHECK ((priority >= 0))`
- `ck_tariff_rules_rate_range` (check): `CHECK (((rate_bps IS NULL) OR ((rate_bps >= 0) AND (rate_bps <= 100000))))`
- `ck_tariff_rules_rule_type` (check): `CHECK ((rule_type = ANY (ARRAY['peak_period'::text, 'time_of_day'::text, 'date_range'::text, 'weekend'::text, 'distance_slab'::text, 'duration_slab'::text, 'minimum_fare'::text, 'other'::text])))`

**Triggers:** `trg_tariff_rules_parent_locked`, `trg_tariff_rules_updated_at`

## `tariff_versions`

Immutable-once-published tariff parameters. Quotes/bookings keep the version they accepted.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| tariff_plan_id | uuid | no |  | FK to tariff_plans |
| version_number | int4 | no |  |  |
| status | text | no | 'draft'::text |  |
| effective_from | timestamptz | no |  |  |
| effective_until | timestamptz | yes |  |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| base_fare_minor | int8 | no | 0 |  |
| per_km_minor | int8 | no | 0 |  |
| per_hour_minor | int8 | no | 0 |  |
| minimum_billing_minor | int8 | no | 0 |  |
| included_km | int4 | yes |  |  |
| included_hours | int4 | yes |  |  |
| min_km_per_day | int4 | yes |  |  |
| extra_km_minor | int8 | no | 0 |  |
| extra_hour_minor | int8 | no | 0 |  |
| driver_allowance_per_day_minor | int8 | no | 0 |  |
| night_window_start | time | yes |  |  |
| night_window_end | time | yes |  |  |
| night_charge_minor | int8 | no | 0 |  |
| waiting_free_minutes | int4 | no | 0 |  |
| waiting_per_minute_minor | int8 | no | 0 |  |
| toll_handling | text | no | 'payable_at_actual'::text |  |
| parking_handling | text | no | 'payable_at_actual'::text |  |
| distance_basis | text | no | 'pickup_to_drop'::text |  |
| platform_fee_minor | int8 | no | 0 |  |
| published_at | timestamptz | yes |  |  |
| published_by | uuid | yes |  | FK to users |
| content_sha256 | bpchar(64) | yes |  |  |
| validity | tstzrange | yes |  | generated |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_tariff_versions_base_fare_minor_fmt` (check): `CHECK ((base_fare_minor >= 0))`
- `ck_tariff_versions_content_sha256_fmt` (check): `CHECK ((content_sha256 ~ '^[0-9a-f]{64}$'::text))`
- `ck_tariff_versions_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_tariff_versions_distance_basis` (check): `CHECK ((distance_basis = ANY (ARRAY['pickup_to_drop'::text, 'garage_to_garage'::text])))`
- `ck_tariff_versions_driver_allowance_per_day_minor_fmt` (check): `CHECK ((driver_allowance_per_day_minor >= 0))`
- `ck_tariff_versions_effective_order` (check): `CHECK (((effective_until IS NULL) OR (effective_until > effective_from)))`
- `ck_tariff_versions_extra_hour_minor_fmt` (check): `CHECK ((extra_hour_minor >= 0))`
- `ck_tariff_versions_extra_km_minor_fmt` (check): `CHECK ((extra_km_minor >= 0))`
- `ck_tariff_versions_included_positive` (check): `CHECK ((((included_km IS NULL) OR (included_km >= 0)) AND ((included_hours IS NULL) OR (included_hours >= 0))))`
- `ck_tariff_versions_minimum_billing_minor_fmt` (check): `CHECK ((minimum_billing_minor >= 0))`
- `ck_tariff_versions_night_charge_minor_fmt` (check): `CHECK ((night_charge_minor >= 0))`
- `ck_tariff_versions_night_window_pair` (check): `CHECK (((night_window_start IS NULL) = (night_window_end IS NULL)))`
- `ck_tariff_versions_parking_handling` (check): `CHECK ((parking_handling = ANY (ARRAY['included'::text, 'estimated'::text, 'payable_at_actual'::text])))`
- `ck_tariff_versions_per_hour_minor_fmt` (check): `CHECK ((per_hour_minor >= 0))`
- `ck_tariff_versions_per_km_minor_fmt` (check): `CHECK ((per_km_minor >= 0))`
- `ck_tariff_versions_platform_fee_minor_fmt` (check): `CHECK ((platform_fee_minor >= 0))`
- `ck_tariff_versions_published_has_audit` (check): `CHECK (((status <> 'published'::text) OR ((published_at IS NOT NULL) AND (content_sha256 IS NOT NULL))))`
- `ck_tariff_versions_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'retired'::text])))`
- `ck_tariff_versions_toll_handling` (check): `CHECK ((toll_handling = ANY (ARRAY['included'::text, 'estimated'::text, 'payable_at_actual'::text])))`
- `ck_tariff_versions_version_number_pos` (check): `CHECK ((version_number > 0))`
- `ck_tariff_versions_waiting_free_minutes_nonneg` (check): `CHECK ((waiting_free_minutes >= 0))`
- `ck_tariff_versions_waiting_per_minute_minor_fmt` (check): `CHECK ((waiting_per_minute_minor >= 0))`
- `ex_tariff_versions_no_overlap_published` (exclusion): `EXCLUDE USING gist (tariff_plan_id WITH =, validity WITH &&) WHERE ((status = 'published'::text))`

**Triggers:** `trg_tariff_versions_locked`, `trg_tariff_versions_updated_at`

## `tax_policy_versions`

Effective-dated, immutable-once-published tax presentation policy for invoices. No rates live here: tax amounts come from the booking's frozen quote; the policy only says how they are split into components and rounded. No version is seeded.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| version_number | int4 | no |  |  |
| status | text | no | 'draft'::text |  |
| supplier_billing_profile_id | uuid | no |  | FK to billing_profiles |
| tax_mode | text | no |  |  |
| components | jsonb | no | '[]'::jsonb |  |
| rounding_mode | text | no |  |  |
| effective_from | timestamptz | no |  |  |
| effective_until | timestamptz | yes |  |  |
| published_at | timestamptz | yes |  |  |
| published_by | uuid | yes |  | FK to users |
| created_by | uuid | yes |  | FK to users |
| validity | tstzrange | yes |  | generated |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_tax_policy_versions_components_array` (check): `CHECK ((jsonb_typeof(components) = 'array'::text))`
- `ck_tax_policy_versions_effective_order` (check): `CHECK (((effective_until IS NULL) OR (effective_until > effective_from)))`
- `ck_tax_policy_versions_no_tax_has_no_components` (check): `CHECK (((tax_mode <> 'no_tax_approved'::text) OR (components = '[]'::jsonb)))`
- `ck_tax_policy_versions_published_has_timestamp` (check): `CHECK (((status <> 'published'::text) OR (published_at IS NOT NULL)))`
- `ck_tax_policy_versions_rounding_mode` (check): `CHECK ((rounding_mode = ANY (ARRAY['half_up'::text, 'floor'::text, 'ceil'::text])))`
- `ck_tax_policy_versions_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'retired'::text])))`
- `ck_tax_policy_versions_tax_mode` (check): `CHECK ((tax_mode = ANY (ARRAY['split_booking_tax'::text, 'no_tax_approved'::text])))`
- `ck_tax_policy_versions_version_number_pos` (check): `CHECK ((version_number > 0))`
- `ex_tax_policy_versions_no_overlap_published` (exclusion): `EXCLUDE USING gist (validity WITH &&) WHERE ((status = 'published'::text))`

**Triggers:** `trg_tax_policy_versions_locked`, `trg_tax_policy_versions_updated_at`

## `tax_rates`

Configurable tax rates with effective dating. No rates are seeded (tax treatment requires accounting confirmation).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| code | varchar(40) | no |  |  |
| name | varchar(120) | no |  |  |
| tax_type | text | no |  |  |
| rate_bps | int4 | no |  |  |
| hsn_sac_code | varchar(8) | yes |  |  |
| effective_from | date | no |  |  |
| effective_until | date | yes |  |  |
| status | text | no | 'draft'::text |  |
| validity | daterange | yes |  | generated |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_tax_rates_effective_order` (check): `CHECK (((effective_until IS NULL) OR (effective_until > effective_from)))`
- `ck_tax_rates_rate_bps_fmt` (check): `CHECK (((rate_bps >= 0) AND (rate_bps <= 10000)))`
- `ck_tax_rates_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'retired'::text])))`
- `ck_tax_rates_tax_type` (check): `CHECK ((tax_type = ANY (ARRAY['cgst'::text, 'sgst'::text, 'igst'::text, 'cess'::text, 'tcs'::text, 'other'::text])))`
- `ex_tax_rates_no_overlap_active` (exclusion): `EXCLUDE USING gist (code WITH =, validity WITH &&) WHERE ((status = 'active'::text))`

**Triggers:** `trg_tax_rates_updated_at`

## `tracking_sessions`

Defined period during which a driver shares location for one trip, bound to the driver, trip, accepted assignment, vehicle and the consent evidence (Phase 16).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| trip_id | uuid | no |  | FK to trips |
| driver_id | uuid | no |  | FK to driver_profiles |
| status | text | no | 'active'::text |  |
| device_id | varchar(200) | yes |  |  |
| consent_given_at | timestamptz | no |  |  |
| started_at | timestamptz | no | now() |  |
| ended_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| assignment_id | uuid | no |  | FK to booking_assignments |
| vehicle_id | uuid | no |  | FK to vehicles |
| legal_document_id | uuid | no |  | FK to legal_documents |
| consent_record_id | uuid | no |  | FK to consent_records |
| resumed_from_session_id | uuid | yes |  | FK to tracking_sessions |
| ended_reason | text | yes |  |  |
| ended_note | varchar(500) | yes |  |  |
| ended_by | uuid | yes |  | FK to users |
| resume_approved_at | timestamptz | yes |  |  |
| resume_approved_by | uuid | yes |  | FK to users |

**Constraints**

- `ck_tracking_sessions_ended_after_started` (check): `CHECK (((ended_at IS NULL) OR (ended_at >= started_at)))`
- `ck_tracking_sessions_ended_consistent` (check): `CHECK (((status = 'ended'::text) = ((ended_at IS NOT NULL) AND (ended_reason IS NOT NULL))))`
- `ck_tracking_sessions_ended_note_required` (check): `CHECK (((ended_reason IS NULL) OR (ended_reason <> ALL (ARRAY['privacy_stop'::text, 'consent_withdrawn'::text, 'operator_closed'::text])) OR (ended_note IS NOT NULL)))`
- `ck_tracking_sessions_ended_reason` (check): `CHECK ((ended_reason = ANY (ARRAY['privacy_stop'::text, 'consent_withdrawn'::text, 'trip_completed'::text, 'trip_cancelled'::text, 'trip_interrupted'::text, 'trip_no_show'::text, 'assignment_withdrawn'::text, 'assignment_replaced'::text, 'booking_cancelled'::text, 'booking_rescheduled'::text, 'session_revoked'::text, 'operator_closed'::text])))`
- `ck_tracking_sessions_no_self_resume` (check): `CHECK (((resumed_from_session_id IS NULL) OR (resumed_from_session_id <> id)))`
- `ck_tracking_sessions_resume_approval` (check): `CHECK ((((resume_approved_at IS NULL) OR (COALESCE(ended_reason, ''::text) = 'privacy_stop'::text)) AND ((resume_approved_by IS NULL) OR (resume_approved_at IS NOT NULL))))`
- `ck_tracking_sessions_status` (check): `CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text, 'ended'::text])))`

**Triggers:** `trg_tracking_sessions_guard`, `trg_tracking_sessions_transition`, `trg_tracking_sessions_updated_at`

## `travel_packages`

Configurable travel packages (e.g. hourly rental, multi-day). No price: pricing lives in tariffs.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| code | varchar(40) | no |  |  |
| name | varchar(150) | no |  |  |
| service_type_id | uuid | no |  | FK to service_types |
| service_area_id | uuid | yes |  | FK to service_areas |
| vehicle_category_id | uuid | yes |  | FK to vehicle_categories |
| included_hours | int2 | yes |  |  |
| included_km | int4 | yes |  |  |
| included_days | int2 | yes |  |  |
| description | text | yes |  |  |
| display_order | int2 | no | 0 |  |
| status | text | no | 'draft'::text |  |
| effective_from | timestamptz | no | now() |  |
| effective_until | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_travel_packages_display_order_nonneg` (check): `CHECK ((display_order >= 0))`
- `ck_travel_packages_effective_order` (check): `CHECK (((effective_until IS NULL) OR (effective_until > effective_from)))`
- `ck_travel_packages_included_positive` (check): `CHECK ((((included_hours IS NULL) OR (included_hours > 0)) AND ((included_km IS NULL) OR (included_km > 0)) AND ((included_days IS NULL) OR (included_days > 0))))`
- `ck_travel_packages_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'inactive'::text])))`

**Triggers:** `trg_travel_packages_code_immutable`, `trg_travel_packages_updated_at`

## `trip_completion_records`

Final trip outcome. Unique per trip; completion idempotency key prevents duplicate completion.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| trip_id | uuid | no |  | FK to trips |
| completed_by | uuid | no |  | FK to users |
| completed_at | timestamptz | no | now() |  |
| final_distance_km | numeric | no |  |  |
| final_duration_minutes | int4 | no |  |  |
| bill_version | int4 | no | 1 |  |
| final_fare_minor | int8 | no |  |  |
| extra_charges_minor | int8 | no | 0 |  |
| cash_collected_minor | int8 | no | 0 |  |
| cash_receipt_reference | varchar(100) | yes |  |  |
| completion_idempotency_key | varchar(200) | no |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_trip_completion_records_bill_version_pos` (check): `CHECK ((bill_version > 0))`
- `ck_trip_completion_records_cash_collected_minor_fmt` (check): `CHECK ((cash_collected_minor >= 0))`
- `ck_trip_completion_records_extra_charges_minor_fmt` (check): `CHECK ((extra_charges_minor >= 0))`
- `ck_trip_completion_records_final_fare_minor_fmt` (check): `CHECK ((final_fare_minor >= 0))`

**Triggers:** `trg_trip_completion_records_append_only`

## `trip_events`

Append-only trip event log. (driver_id, client_event_id) dedupes offline replays.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| trip_id | uuid | no |  | FK to trips |
| driver_id | uuid | yes |  | FK to driver_profiles |
| client_event_id | varchar(100) | yes |  |  |
| client_seq | int4 | yes |  |  |
| event_type | text | no |  |  |
| occurred_at | timestamptz | no |  |  |
| received_at | timestamptz | no | now() |  |
| payload | jsonb | no | '{}'::jsonb |  |
| outcome | text | no | 'applied'::text |  |

**Constraints**

- `ck_trip_events_event_type` (check): `CHECK ((event_type = ANY (ARRAY['assigned'::text, 'accepted'::text, 'en_route'::text, 'arrived'::text, 'started'::text, 'stop_arrived'::text, 'stop_departed'::text, 'completed'::text, 'cancelled'::text, 'interrupted'::text, 'no_show'::text, 'pin_failed'::text, 'waiting_started'::text, 'waiting_ended'::text])))`
- `ck_trip_events_outcome` (check): `CHECK ((outcome = ANY (ARRAY['applied'::text, 'duplicate'::text, 'rejected'::text, 'parked'::text])))`

**Triggers:** `trg_trip_events_append_only`

## `trip_expenses`

Additional charges recorded during a trip (tolls, parking, permits, waiting ...).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| trip_id | uuid | no |  | FK to trips |
| expense_type | text | no |  |  |
| amount_minor | int8 | no |  |  |
| currency | bpchar(3) | no | 'INR'::bpchar |  |
| receipt_file_id | uuid | yes |  | FK to stored_files |
| status | text | no | 'pending'::text |  |
| added_by | uuid | no |  | FK to users |
| approved_by | uuid | yes |  | FK to users |
| approved_at | timestamptz | yes |  |  |
| notes | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_trip_expenses_amount_minor_pos` (check): `CHECK ((amount_minor > 0))`
- `ck_trip_expenses_approval_complete` (check): `CHECK (((status <> 'approved'::text) OR ((approved_by IS NOT NULL) AND (approved_at IS NOT NULL))))`
- `ck_trip_expenses_currency_fmt` (check): `CHECK ((currency ~ '^[A-Z]{3}$'::text))`
- `ck_trip_expenses_expense_type` (check): `CHECK ((expense_type = ANY (ARRAY['toll'::text, 'parking'::text, 'permit'::text, 'waiting'::text, 'extra_km'::text, 'extra_hour'::text, 'night'::text, 'other'::text])))`
- `ck_trip_expenses_status` (check): `CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))`

**Triggers:** `trg_trip_expenses_updated_at`

## `trip_status_history`

Append-only trip status transitions.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| trip_id | uuid | no |  | FK to trips |
| from_status | text | yes |  |  |
| to_status | text | no |  |  |
| actor_type | text | no |  |  |
| actor_user_id | uuid | yes |  | FK to users |
| reason | text | yes |  |  |
| occurred_at | timestamptz | no | now() |  |

**Constraints**

- `ck_trip_status_history_actor_type` (check): `CHECK ((actor_type = ANY (ARRAY['customer'::text, 'driver'::text, 'staff'::text, 'system'::text, 'provider'::text])))`

**Triggers:** `trg_trip_status_history_append_only`

## `trip_stops`

Actual stop execution (arrival / departure / waiting) per planned booking stop.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| trip_id | uuid | no |  | FK to trips |
| booking_stop_id | uuid | yes |  | FK to booking_stops |
| stop_sequence | int2 | no |  |  |
| stop_type | text | no |  |  |
| planned_at | timestamptz | yes |  |  |
| arrived_at | timestamptz | yes |  |  |
| departed_at | timestamptz | yes |  |  |
| waiting_minutes | int4 | no | 0 |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_trip_stops_departed_after_arrived` (check): `CHECK (((departed_at IS NULL) OR (arrived_at IS NULL) OR (departed_at >= arrived_at)))`
- `ck_trip_stops_stop_sequence_pos` (check): `CHECK ((stop_sequence > 0))`
- `ck_trip_stops_stop_type` (check): `CHECK ((stop_type = ANY (ARRAY['pickup'::text, 'stop'::text, 'drop'::text, 'return_pickup'::text])))`
- `ck_trip_stops_waiting_minutes_nonneg` (check): `CHECK ((waiting_minutes >= 0))`

**Triggers:** `trg_trip_stops_updated_at`

## `trips`

Trip execution aggregate, independent of booking and payment state. One per booking.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| booking_id | uuid | no |  | FK to bookings |
| current_assignment_id | uuid | yes |  | FK to booking_assignments |
| trip_status | text | no | 'scheduled'::text |  |
| start_pin_hash | bpchar(64) | yes |  |  |
| pin_attempts | int2 | no | 0 |  |
| scheduled_start_at | timestamptz | no |  |  |
| scheduled_end_at | timestamptz | no |  |  |
| arrived_at | timestamptz | yes |  |  |
| started_at | timestamptz | yes |  |  |
| ended_at | timestamptz | yes |  |  |
| odometer_start_km | numeric | yes |  |  |
| odometer_end_km | numeric | yes |  |  |
| gps_distance_km | numeric | yes |  |  |
| actual_distance_km | numeric | yes |  |  |
| actual_duration_minutes | int4 | yes |  |  |
| waiting_minutes | int4 | no | 0 |  |
| cancel_reason | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| version | int4 | no | 1 |  |
| pin_generation | int4 | no | 0 |  |
| pin_issued_at | timestamptz | yes |  |  |
| pin_expires_at | timestamptz | yes |  |  |
| pin_verified_at | timestamptz | yes |  |  |

**Constraints**

- `ck_trips_arrived_has_time` (check): `CHECK (((trip_status <> ALL (ARRAY['driver_arrived'::text, 'in_progress'::text, 'completed'::text])) OR (arrived_at IS NOT NULL)))`
- `ck_trips_completed_has_times` (check): `CHECK (((trip_status <> 'completed'::text) OR ((started_at IS NOT NULL) AND (ended_at IS NOT NULL))))`
- `ck_trips_ended_after_started` (check): `CHECK (((ended_at IS NULL) OR (started_at IS NULL) OR (ended_at >= started_at)))`
- `ck_trips_odometer_order` (check): `CHECK (((odometer_end_km IS NULL) OR (odometer_start_km IS NULL) OR (odometer_end_km >= odometer_start_km)))`
- `ck_trips_pin_attempts_nonneg` (check): `CHECK ((pin_attempts >= 0))`
- `ck_trips_pin_generation_nonneg` (check): `CHECK ((pin_generation >= 0))`
- `ck_trips_pin_issued_complete` (check): `CHECK (((start_pin_hash IS NULL) OR ((pin_issued_at IS NOT NULL) AND (pin_expires_at IS NOT NULL))))`
- `ck_trips_pin_window` (check): `CHECK (((pin_issued_at IS NULL) OR (pin_expires_at IS NULL) OR (pin_expires_at > pin_issued_at)))`
- `ck_trips_schedule_order` (check): `CHECK ((scheduled_end_at > scheduled_start_at))`
- `ck_trips_start_pin_hash_fmt` (check): `CHECK ((start_pin_hash ~ '^[0-9a-f]{64}$'::text))`
- `ck_trips_started_has_time` (check): `CHECK (((trip_status <> ALL (ARRAY['in_progress'::text, 'completed'::text])) OR (started_at IS NOT NULL)))`
- `ck_trips_started_verified` (check): `CHECK (((trip_status <> ALL (ARRAY['in_progress'::text, 'completed'::text])) OR (pin_verified_at IS NOT NULL)))`
- `ck_trips_trip_status` (check): `CHECK ((trip_status = ANY (ARRAY['scheduled'::text, 'driver_assigned'::text, 'driver_accepted'::text, 'driver_en_route'::text, 'driver_arrived'::text, 'in_progress'::text, 'completed'::text, 'cancelled'::text, 'interrupted'::text, 'no_show'::text])))`
- `ck_trips_waiting_minutes_nonneg` (check): `CHECK ((waiting_minutes >= 0))`

**Triggers:** `trg_trips_assignment_booking`, `trg_trips_end_tracking`, `trg_trips_transition`, `trg_trips_updated_at`

## `user_credentials`

Argon2id password hash per user. Absent for Google-only accounts.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| user_id | uuid | no |  | PK; FK to users |
| password_hash | text | no |  |  |
| password_algorithm | varchar(20) | no | 'argon2id'::character varying |  |
| password_changed_at | timestamptz | no | now() |  |
| must_change_password | bool | no | false |  |
| failed_attempts | int4 | no | 0 |  |
| locked_until | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_user_credentials_algorithm_argon2id` (check): `CHECK (((password_algorithm)::text = 'argon2id'::text))`
- `ck_user_credentials_failed_attempts_nonneg` (check): `CHECK ((failed_attempts >= 0))`
- `ck_user_credentials_hash_is_argon2id` (check): `CHECK ((password_hash ~~ '$argon2id$%'::text))`

**Triggers:** `trg_user_credentials_updated_at`

## `user_mfa`

TOTP enrolment. Secret is stored encrypted with a versioned key; never plaintext.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| encrypted_secret | text | no |  |  |
| encryption_key_version | int4 | no |  |  |
| status | text | no | 'pending'::text |  |
| verified_at | timestamptz | yes |  |  |
| last_accepted_time_step | int8 | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_user_mfa_enabled_requires_verification` (check): `CHECK (((status <> 'enabled'::text) OR (verified_at IS NOT NULL)))`
- `ck_user_mfa_encryption_key_version_pos` (check): `CHECK ((encryption_key_version > 0))`
- `ck_user_mfa_secret_not_blank` (check): `CHECK ((length(encrypted_secret) > 0))`
- `ck_user_mfa_status` (check): `CHECK ((status = ANY (ARRAY['pending'::text, 'enabled'::text, 'disabled'::text])))`

**Triggers:** `trg_user_mfa_updated_at`

## `user_roles`

Role assignments. Partner-scoped roles carry partner_id (FK added in cross-domain migration).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| role_id | uuid | no |  | FK to roles |
| partner_id | uuid | yes |  | FK to fleet_partners |
| granted_by | uuid | yes |  | FK to users |
| granted_at | timestamptz | no | now() |  |
| revoked_at | timestamptz | yes |  |  |
| revoked_by | uuid | yes |  | FK to users |
| created_at | timestamptz | no | now() |  |

**Triggers:** `trg_user_roles_check`

## `user_sessions`

Device sessions. device_id is client-asserted metadata, NOT cryptographic device binding.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| user_id | uuid | no |  | FK to users |
| device_id | varchar(200) | yes |  |  |
| device_name | varchar(150) | yes |  |  |
| platform | text | no |  |  |
| auth_method | text | no |  |  |
| ip_address | inet | yes |  |  |
| user_agent | text | yes |  |  |
| refresh_token_family_id | uuid | no | gen_random_uuid() |  |
| mfa_verified_at | timestamptz | yes |  |  |
| step_up_verified_at | timestamptz | yes |  |  |
| last_activity_at | timestamptz | no | now() |  |
| expires_at | timestamptz | no |  |  |
| revoked_at | timestamptz | yes |  |  |
| revoked_reason | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_user_sessions_auth_method` (check): `CHECK ((auth_method = ANY (ARRAY['google'::text, 'email_password'::text, 'mobile_password'::text])))`
- `ck_user_sessions_expires_after_created` (check): `CHECK ((expires_at > created_at))`
- `ck_user_sessions_platform` (check): `CHECK ((platform = ANY (ARRAY['android'::text, 'ios'::text, 'web'::text, 'other'::text])))`
- `ck_user_sessions_revocation_pair` (check): `CHECK (((revoked_at IS NULL) = (revoked_reason IS NULL)))`
- `ck_user_sessions_revoked_reason` (check): `CHECK ((revoked_reason = ANY (ARRAY['logout'::text, 'logout_all'::text, 'password_changed'::text, 'reuse_detected'::text, 'admin_revoked'::text, 'expired'::text, 'mfa_reset'::text, 'email_changed'::text])))`

**Triggers:** `trg_user_sessions_updated_at`

## `users`

Centralised identity root for customers, drivers, staff and partner users. Holds claimed contact data only; credentials live elsewhere.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| account_type | text | no |  |  |
| status | text | no | 'pending'::text |  |
| display_name | varchar(150) | yes |  |  |
| email | citext | yes |  |  |
| email_verified_at | timestamptz | yes |  |  |
| mobile_e164 | varchar(16) | yes |  |  |
| mobile_verified_at | timestamptz | yes |  |  |
| preferred_language | varchar(10) | no | 'en'::character varying |  |
| timezone | varchar(64) | no | 'Asia/Kolkata'::character varying |  |
| provisioning_source | text | no |  |  |
| provisioned_by | uuid | yes |  | FK to users |
| last_login_at | timestamptz | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |
| mobile_verification_method | text | yes |  |  |

**Constraints**

- `ck_users_account_type` (check): `CHECK ((account_type = ANY (ARRAY['customer'::text, 'driver'::text, 'staff'::text, 'fleet_partner'::text])))`
- `ck_users_contact_present` (check): `CHECK (((email IS NOT NULL) OR (mobile_e164 IS NOT NULL) OR (status = ANY (ARRAY['contact_required'::text, 'deleted'::text]))))`
- `ck_users_email_format` (check): `CHECK (((email IS NULL) OR (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'::citext)))`
- `ck_users_email_verified_needs_email` (check): `CHECK (((email_verified_at IS NULL) OR (email IS NOT NULL)))`
- `ck_users_language_format` (check): `CHECK (((preferred_language)::text ~ '^[a-z]{2}(-[A-Z]{2})?$'::text))`
- `ck_users_mobile_e164_fmt` (check): `CHECK (((mobile_e164)::text ~ '^\+[1-9][0-9]{7,14}$'::text))`
- `ck_users_mobile_verification_method` (check): `CHECK ((mobile_verification_method = ANY (ARRAY['sms_otp'::text, 'admin_verified'::text])))`
- `ck_users_mobile_verification_pair` (check): `CHECK (((mobile_verified_at IS NULL) = (mobile_verification_method IS NULL)))`
- `ck_users_mobile_verified_needs_mobile` (check): `CHECK (((mobile_verified_at IS NULL) OR (mobile_e164 IS NOT NULL)))`
- `ck_users_provisioning_source` (check): `CHECK ((provisioning_source = ANY (ARRAY['self_registration'::text, 'google'::text, 'admin_provisioned'::text, 'system_bootstrap'::text])))`
- `ck_users_staff_admin_provisioned` (check): `CHECK (((account_type <> 'staff'::text) OR (provisioning_source = ANY (ARRAY['admin_provisioned'::text, 'system_bootstrap'::text]))))`
- `ck_users_status` (check): `CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'suspended'::text, 'disabled'::text, 'contact_required'::text, 'deleted'::text])))`

**Triggers:** `trg_users_contact_verification`, `trg_users_updated_at`

## `vehicle_categories`

Configurable vehicle categories (1-16 passengers, driver or rider excluded). Carries no pricing.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| code | varchar(40) | no |  |  |
| name | varchar(100) | no |  |  |
| vehicle_class | text | no |  |  |
| passenger_capacity | int2 | no |  |  |
| large_luggage_capacity | int2 | no | 0 |  |
| small_luggage_capacity | int2 | no | 0 |  |
| ac_available | bool | no | true |  |
| rank_order | int2 | no | 0 |  |
| display_order | int2 | no | 0 |  |
| status | text | no | 'draft'::text |  |
| description | text | yes |  |  |
| image_file_id | uuid | yes |  | FK to stored_files |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |
| min_passenger_capacity | int2 | yes |  |  |
| operating_eligibility | text | no | 'eligible'::text |  |

**Constraints**

- `ck_vehicle_categories_capacity_range` (check): `CHECK (((passenger_capacity >= 1) AND (passenger_capacity <= 16)))`
- `ck_vehicle_categories_code_format` (check): `CHECK (((code)::text ~ '^[A-Z0-9_]+$'::text))`
- `ck_vehicle_categories_display_order_nonneg` (check): `CHECK ((display_order >= 0))`
- `ck_vehicle_categories_large_luggage_capacity_nonneg` (check): `CHECK ((large_luggage_capacity >= 0))`
- `ck_vehicle_categories_min_capacity_range` (check): `CHECK (((min_passenger_capacity IS NULL) OR ((min_passenger_capacity >= 1) AND (min_passenger_capacity <= passenger_capacity))))`
- `ck_vehicle_categories_operating_eligibility` (check): `CHECK ((operating_eligibility = ANY (ARRAY['eligible'::text, 'compliance_pending'::text])))`
- `ck_vehicle_categories_rank_order_nonneg` (check): `CHECK ((rank_order >= 0))`
- `ck_vehicle_categories_small_luggage_capacity_nonneg` (check): `CHECK ((small_luggage_capacity >= 0))`
- `ck_vehicle_categories_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'inactive'::text])))`
- `ck_vehicle_categories_vehicle_class` (check): `CHECK ((vehicle_class = ANY (ARRAY['hatchback'::text, 'sedan'::text, 'suv'::text, 'mpv'::text, 'van'::text, 'tempo_traveller'::text, 'mini_bus'::text, 'motorcycle'::text, 'scooter'::text, 'other'::text])))`

**Triggers:** `trg_vehicle_categories_updated_at`

## `vehicle_category_features`

Amenities / features offered by a vehicle category.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| vehicle_category_id | uuid | no |  | FK to vehicle_categories |
| feature_code | varchar(60) | no |  |  |
| label | varchar(120) | no |  |  |
| display_order | int2 | no | 0 |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_vehicle_category_features_display_order_nonneg` (check): `CHECK ((display_order >= 0))`

**Triggers:** `trg_vehicle_category_features_updated_at`

## `vehicle_document_policies`

Vehicle document requirement policies (Phase 11.10, D-31). Override document_types.is_required per scope; most specific active policy wins. No statutory content is seeded.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| document_type_id | uuid | no |  | FK to document_types |
| vehicle_class | text | yes |  |  |
| vehicle_category_id | uuid | yes |  | FK to vehicle_categories |
| state_id | uuid | yes |  | FK to states |
| city_id | uuid | yes |  | FK to cities |
| requirement | text | no |  |  |
| effective_from | date | no | CURRENT_DATE |  |
| effective_until | date | yes |  |  |
| status | text | no | 'draft'::text |  |
| source_reference | varchar(300) | yes |  |  |
| approved_by | uuid | yes |  | FK to users |
| approved_at | timestamptz | yes |  |  |
| validity | daterange | yes |  | generated |
| scope_key | text | yes |  | generated |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_vehicle_document_policies_active_requires_approval` (check): `CHECK (((status <> 'active'::text) OR ((approved_by IS NOT NULL) AND (approved_at IS NOT NULL))))`
- `ck_vehicle_document_policies_effective_order` (check): `CHECK (((effective_until IS NULL) OR (effective_until >= effective_from)))`
- `ck_vehicle_document_policies_requirement` (check): `CHECK ((requirement = ANY (ARRAY['required'::text, 'optional'::text])))`
- `ck_vehicle_document_policies_status` (check): `CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'retired'::text])))`
- `ck_vehicle_document_policies_vehicle_class` (check): `CHECK ((vehicle_class = ANY (ARRAY['hatchback'::text, 'sedan'::text, 'suv'::text, 'mpv'::text, 'van'::text, 'tempo_traveller'::text, 'mini_bus'::text, 'motorcycle'::text, 'scooter'::text, 'other'::text])))`
- `ex_vehicle_document_policies_one_active_per_scope_period` (exclusion): `EXCLUDE USING gist (scope_key WITH =, validity WITH &&) WHERE ((status = 'active'::text))`

**Triggers:** `trg_vehicle_document_policies_updated_at`

## `vehicle_documents`

Vehicle compliance documents (registration, insurance, fitness, permit).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| vehicle_id | uuid | no |  | FK to vehicles |
| document_type_id | uuid | no |  | FK to document_types |
| document_number | varchar(100) | yes |  |  |
| file_id | uuid | no |  | FK to stored_files |
| issued_on | date | yes |  |  |
| expires_on | date | yes |  |  |
| status | text | no | 'uploaded'::text |  |
| reviewed_by | uuid | yes |  | FK to users |
| reviewed_at | timestamptz | yes |  |  |
| rejection_reason | text | yes |  |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| document_number_encrypted | text | yes |  |  |
| document_number_last4 | varchar(4) | yes |  |  |

**Constraints**

- `ck_vehicle_documents_document_number_last4_needs_value` (check): `CHECK (((document_number_last4 IS NULL) OR (document_number_encrypted IS NOT NULL)))`
- `ck_vehicle_documents_no_plaintext_document_number` (check): `CHECK ((document_number IS NULL)) NOT VALID`
- `ck_vehicle_documents_rejection_has_reason` (check): `CHECK (((status <> 'rejected'::text) OR (rejection_reason IS NOT NULL)))`
- `ck_vehicle_documents_review_complete` (check): `CHECK (((status <> ALL (ARRAY['approved'::text, 'rejected'::text])) OR ((reviewed_by IS NOT NULL) AND (reviewed_at IS NOT NULL))))`
- `ck_vehicle_documents_status` (check): `CHECK ((status = ANY (ARRAY['uploaded'::text, 'under_review'::text, 'approved'::text, 'rejected'::text, 'expired'::text, 'superseded'::text])))`
- `ck_vehicle_documents_validity_order` (check): `CHECK (((expires_on IS NULL) OR (issued_on IS NULL) OR (expires_on >= issued_on)))`

**Triggers:** `trg_vehicle_documents_file_guard`, `trg_vehicle_documents_updated_at`

## `vehicle_maintenance_records`

Maintenance work; scheduled windows are mirrored as availability_blocks (kind=maintenance).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| vehicle_id | uuid | no |  | FK to vehicles |
| maintenance_type | text | no |  |  |
| status | text | no | 'scheduled'::text |  |
| scheduled_start | timestamptz | no |  |  |
| scheduled_end | timestamptz | no |  |  |
| completed_at | timestamptz | yes |  |  |
| odometer_km | numeric | yes |  |  |
| cost_minor | int8 | yes |  |  |
| description | text | yes |  |  |
| created_by | uuid | yes |  | FK to users |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_vehicle_maintenance_records_cost_minor_fmt` (check): `CHECK ((cost_minor >= 0))`
- `ck_vehicle_maintenance_records_maintenance_type` (check): `CHECK ((maintenance_type = ANY (ARRAY['routine_service'::text, 'repair'::text, 'accident_repair'::text, 'inspection'::text, 'tyre'::text, 'other'::text])))`
- `ck_vehicle_maintenance_records_status` (check): `CHECK ((status = ANY (ARRAY['scheduled'::text, 'in_progress'::text, 'completed'::text, 'cancelled'::text])))`
- `ck_vehicle_maintenance_records_window_order` (check): `CHECK ((scheduled_end > scheduled_start))`

**Triggers:** `trg_vehicle_maintenance_records_updated_at`

## `vehicle_photos`

Vehicle photo gallery (Phase 11.9). AUTHORITATIVE primary-photo state: vehicles.primary_photo_file_id is a mirror written only by the sync trigger.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| vehicle_id | uuid | no |  | FK to vehicles |
| file_id | uuid | no |  | FK to stored_files |
| position | int2 | no | 0 |  |
| is_primary | bool | no | false |  |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |

**Constraints**

- `ck_vehicle_photos_position_nonneg` (check): `CHECK (("position" >= 0))`

**Triggers:** `trg_vehicle_photos_guard`, `trg_vehicle_photos_sync_primary`, `trg_vehicle_photos_updated_at`

## `vehicle_status_history`

Append-only vehicle status transitions.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| vehicle_id | uuid | no |  | FK to vehicles |
| from_status | text | yes |  |  |
| to_status | text | no |  |  |
| reason | text | yes |  |  |
| changed_by | uuid | yes |  | FK to users |
| occurred_at | timestamptz | no | now() |  |

**Triggers:** `trg_vehicle_status_history_append_only`

## `vehicles`

Concrete vehicles. Document validity is derived from approved vehicle_documents.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| registration_number | varchar(20) | no |  |  |
| fleet_partner_id | uuid | yes |  | FK to fleet_partners |
| vehicle_category_id | uuid | no |  | FK to vehicle_categories |
| service_area_id | uuid | yes |  | FK to service_areas |
| manufacturer | varchar(80) | no |  |  |
| model | varchar(80) | no |  |  |
| manufacturing_year | int2 | no |  |  |
| color | varchar(40) | yes |  |  |
| seating_capacity | int2 | no |  |  |
| large_luggage_capacity | int2 | no | 0 |  |
| small_luggage_capacity | int2 | no | 0 |  |
| ac_available | bool | no | true |  |
| status | text | no | 'pending_approval'::text |  |
| primary_photo_file_id | uuid | yes |  | FK to stored_files |
| created_at | timestamptz | no | now() |  |
| updated_at | timestamptz | no | now() |  |
| deleted_at | timestamptz | yes |  |  |

**Constraints**

- `ck_vehicles_large_luggage_capacity_nonneg` (check): `CHECK ((large_luggage_capacity >= 0))`
- `ck_vehicles_registration_format` (check): `CHECK (((registration_number)::text ~ '^[A-Z0-9]{6,20}$'::text))`
- `ck_vehicles_seating_range` (check): `CHECK (((seating_capacity >= 1) AND (seating_capacity <= 16)))`
- `ck_vehicles_small_luggage_capacity_nonneg` (check): `CHECK ((small_luggage_capacity >= 0))`
- `ck_vehicles_status` (check): `CHECK ((status = ANY (ARRAY['pending_approval'::text, 'active'::text, 'inactive'::text, 'maintenance'::text, 'suspended'::text, 'retired'::text])))`
- `ck_vehicles_year_range` (check): `CHECK (((manufacturing_year >= 1990) AND (manufacturing_year <= 2100)))`

**Triggers:** `trg_vehicles_updated_at`

## `webhook_events`

Inbound provider webhook events. (provider, event_id) uniqueness blocks duplicate processing.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| provider | varchar(40) | no |  |  |
| event_id | varchar(150) | no |  |  |
| event_type | varchar(120) | no |  |  |
| signature_valid | bool | no |  |  |
| raw_body_sha256 | bpchar(64) | yes |  |  |
| payload | jsonb | no |  |  |
| processing_status | text | no | 'received'::text |  |
| attempts | int4 | no | 0 |  |
| received_at | timestamptz | no | now() |  |
| processed_at | timestamptz | yes |  |  |
| outcome | text | yes |  |  |
| created_at | timestamptz | no | now() |  |

**Constraints**

- `ck_webhook_events_attempts_nonneg` (check): `CHECK ((attempts >= 0))`
- `ck_webhook_events_processing_status` (check): `CHECK ((processing_status = ANY (ARRAY['received'::text, 'processing'::text, 'processed'::text, 'ignored'::text, 'failed'::text, 'parked'::text])))`
- `ck_webhook_events_raw_body_sha256_fmt` (check): `CHECK ((raw_body_sha256 ~ '^[0-9a-f]{64}$'::text))`
