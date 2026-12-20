# Indexing strategy

_Generated counts: 804 indexes (164 unique, 8 spatial GiST)._

## Principles

- Every foreign key column leads at least one index (enforced by a database test).
- Natural-key uniqueness uses partial unique indexes scoped to live rows (`WHERE deleted_at IS NULL`) so soft-deleted identifiers can be reused.
- Time-range overlap prevention uses GiST exclusion constraints, never application locks.
- Spatial columns are `geometry(...,4326)` with a GiST index, plus a functional GiST index on `(col::geography)` for metre-accurate distance queries.
- Partial indexes serve hot queue and expiry scans (for example active holds by `expires_at`).

## All indexes

| Table | Index | Definition |
|---|---|---|
| account_deletion_requests | `ix_account_deletion_requests_decided_by_fk` | `account_deletion_requests USING btree (decided_by)` |
| account_deletion_requests | `ix_account_deletion_requests_status_time` | `account_deletion_requests USING btree (status, requested_at)` |
| account_deletion_requests | `pk_account_deletion_requests` | `UNIQUE account_deletion_requests USING btree (id)` |
| account_deletion_requests | `uq_account_deletion_requests_one_open_per_user` | `UNIQUE account_deletion_requests USING btree (user_id) WHERE (status = ANY (ARRAY['requested'::text, 'scheduled'::text]))` |
| administrative_notes | `ix_administrative_notes_author_user_id_fk` | `administrative_notes USING btree (author_user_id)` |
| administrative_notes | `ix_administrative_notes_booking` | `administrative_notes USING btree (booking_id) WHERE (booking_id IS NOT NULL)` |
| administrative_notes | `ix_administrative_notes_customer` | `administrative_notes USING btree (customer_id) WHERE (customer_id IS NOT NULL)` |
| administrative_notes | `ix_administrative_notes_driver` | `administrative_notes USING btree (driver_id) WHERE (driver_id IS NOT NULL)` |
| administrative_notes | `ix_administrative_notes_partner` | `administrative_notes USING btree (fleet_partner_id) WHERE (fleet_partner_id IS NOT NULL)` |
| administrative_notes | `ix_administrative_notes_ticket` | `administrative_notes USING btree (support_ticket_id) WHERE (support_ticket_id IS NOT NULL)` |
| administrative_notes | `ix_administrative_notes_vehicle` | `administrative_notes USING btree (vehicle_id) WHERE (vehicle_id IS NOT NULL)` |
| administrative_notes | `pk_administrative_notes` | `UNIQUE administrative_notes USING btree (id)` |
| assignment_status_history | `ix_assignment_status_history_actor_user_id_fk` | `assignment_status_history USING btree (actor_user_id)` |
| assignment_status_history | `ix_assignment_status_history_parent_time` | `assignment_status_history USING btree (assignment_id, occurred_at)` |
| assignment_status_history | `pk_assignment_status_history` | `UNIQUE assignment_status_history USING btree (id)` |
| audit_logs | `ix_audit_logs_actor_time` | `audit_logs USING btree (actor_user_id, occurred_at DESC) WHERE (actor_user_id IS NOT NULL)` |
| audit_logs | `ix_audit_logs_correlation` | `audit_logs USING btree (correlation_id) WHERE (correlation_id IS NOT NULL)` |
| audit_logs | `ix_audit_logs_entity_time` | `audit_logs USING btree (entity_type, entity_id, occurred_at DESC)` |
| audit_logs | `ix_audit_logs_time` | `audit_logs USING btree (occurred_at)` |
| audit_logs | `pk_audit_logs` | `UNIQUE audit_logs USING btree (id)` |
| auth_identities | `pk_auth_identities` | `UNIQUE auth_identities USING btree (id)` |
| auth_identities | `uq_auth_identities_subject_active` | `UNIQUE auth_identities USING btree (provider, provider_subject) WHERE (status <> 'revoked'::text)` |
| auth_identities | `uq_auth_identities_user_provider_active` | `UNIQUE auth_identities USING btree (user_id, provider) WHERE (status <> 'revoked'::text)` |
| authentication_events | `ix_authentication_events_session_id_fk` | `authentication_events USING btree (session_id)` |
| authentication_events | `ix_authentication_events_time` | `authentication_events USING btree (occurred_at)` |
| authentication_events | `ix_authentication_events_type_time` | `authentication_events USING btree (event_type, occurred_at DESC)` |
| authentication_events | `ix_authentication_events_user_time` | `authentication_events USING btree (user_id, occurred_at DESC) WHERE (user_id IS NOT NULL)` |
| authentication_events | `pk_authentication_events` | `UNIQUE authentication_events USING btree (id)` |
| availability_blocks | `ex_availability_blocks_no_overlap` | `availability_blocks USING gist (resource_id, COALESCE(booking_id, id), period) WHERE (status = 'active'::text)` |
| availability_blocks | `ix_availability_blocks_booking` | `availability_blocks USING btree (booking_id) WHERE (booking_id IS NOT NULL)` |
| availability_blocks | `ix_availability_blocks_created_by_fk` | `availability_blocks USING btree (created_by)` |
| availability_blocks | `ix_availability_blocks_driver_period` | `availability_blocks USING btree (driver_id, starts_at) WHERE ((driver_id IS NOT NULL) AND (status = 'active'::text))` |
| availability_blocks | `ix_availability_blocks_expiring_holds` | `availability_blocks USING btree (expires_at) WHERE ((kind = 'hold'::text) AND (status = 'active'::text))` |
| availability_blocks | `ix_availability_blocks_maintenance_record_id_fk` | `availability_blocks USING btree (maintenance_record_id)` |
| availability_blocks | `ix_availability_blocks_vehicle_period` | `availability_blocks USING btree (vehicle_id, starts_at) WHERE ((vehicle_id IS NOT NULL) AND (status = 'active'::text))` |
| availability_blocks | `pk_availability_blocks` | `UNIQUE availability_blocks USING btree (id)` |
| billing_profiles | `pk_billing_profiles` | `UNIQUE billing_profiles USING btree (id)` |
| billing_profiles | `uq_billing_profiles_one_default_per_customer` | `UNIQUE billing_profiles USING btree (customer_id) WHERE (is_default AND (customer_id IS NOT NULL) AND (deleted_at IS NULL))` |
| billing_profiles | `uq_billing_profiles_one_default_per_partner` | `UNIQUE billing_profiles USING btree (fleet_partner_id) WHERE (is_default AND (fleet_partner_id IS NOT NULL) AND (deleted_at IS NULL))` |
| billing_profiles | `uq_billing_profiles_one_default_platform` | `UNIQUE billing_profiles USING btree (profile_type) WHERE ((profile_type = 'platform'::text) AND is_default AND (deleted_at IS NULL))` |
| booking_adjustments | `ix_booking_adjustments_approved_by_fk` | `booking_adjustments USING btree (approved_by)` |
| booking_adjustments | `ix_booking_adjustments_booking` | `booking_adjustments USING btree (booking_id, created_at)` |
| booking_adjustments | `ix_booking_adjustments_change_request_id_fk` | `booking_adjustments USING btree (change_request_id)` |
| booking_adjustments | `ix_booking_adjustments_created_by_fk` | `booking_adjustments USING btree (created_by)` |
| booking_adjustments | `pk_booking_adjustments` | `UNIQUE booking_adjustments USING btree (id)` |
| booking_assignments | `ex_booking_assignments_driver_no_overlap` | `booking_assignments USING gist (driver_id, period) WHERE (status = ANY (ARRAY['offered'::text, 'accepted'::text]))` |
| booking_assignments | `ex_booking_assignments_vehicle_no_overlap` | `booking_assignments USING gist (vehicle_id, period) WHERE (status = ANY (ARRAY['offered'::text, 'accepted'::text]))` |
| booking_assignments | `ix_booking_assignments_assigned_by_fk` | `booking_assignments USING btree (assigned_by)` |
| booking_assignments | `ix_booking_assignments_booking_time` | `booking_assignments USING btree (booking_id, assigned_at DESC)` |
| booking_assignments | `ix_booking_assignments_dispatch_request_id_fk` | `booking_assignments USING btree (dispatch_request_id)` |
| booking_assignments | `ix_booking_assignments_driver_block_id_fk` | `booking_assignments USING btree (driver_block_id)` |
| booking_assignments | `ix_booking_assignments_driver_live` | `booking_assignments USING btree (driver_id, starts_at) WHERE (status = ANY (ARRAY['offered'::text, 'accepted'::text]))` |
| booking_assignments | `ix_booking_assignments_offer_expiry` | `booking_assignments USING btree (respond_by) WHERE ((status = 'offered'::text) AND (respond_by IS NOT NULL))` |
| booking_assignments | `ix_booking_assignments_replaced_by_assignment_id_fk` | `booking_assignments USING btree (replaced_by_assignment_id)` |
| booking_assignments | `ix_booking_assignments_vehicle_block_id_fk` | `booking_assignments USING btree (vehicle_block_id)` |
| booking_assignments | `ix_booking_assignments_vehicle_live` | `booking_assignments USING btree (vehicle_id, starts_at) WHERE (status = ANY (ARRAY['offered'::text, 'accepted'::text]))` |
| booking_assignments | `pk_booking_assignments` | `UNIQUE booking_assignments USING btree (id)` |
| booking_assignments | `uq_booking_assignments_one_live_per_booking` | `UNIQUE booking_assignments USING btree (booking_id) WHERE (status = ANY (ARRAY['offered'::text, 'accepted'::text]))` |
| booking_cancellations | `ix_booking_cancellations_approved_by_fk` | `booking_cancellations USING btree (approved_by)` |
| booking_cancellations | `ix_booking_cancellations_cancelled_by_fk` | `booking_cancellations USING btree (cancelled_by)` |
| booking_cancellations | `ix_booking_cancellations_policy_version_id_fk` | `booking_cancellations USING btree (policy_version_id)` |
| booking_cancellations | `ix_booking_cancellations_status_time` | `booking_cancellations USING btree (status, cancelled_at)` |
| booking_cancellations | `pk_booking_cancellations` | `UNIQUE booking_cancellations USING btree (id)` |
| booking_cancellations | `uq_booking_cancellations_booking_id` | `UNIQUE booking_cancellations USING btree (booking_id)` |
| booking_change_history | `ix_booking_change_history_actor_user_id_fk` | `booking_change_history USING btree (actor_user_id)` |
| booking_change_history | `ix_booking_change_history_request_time` | `booking_change_history USING btree (change_request_id, occurred_at)` |
| booking_change_history | `pk_booking_change_history` | `UNIQUE booking_change_history USING btree (id)` |
| booking_change_items | `ix_booking_change_items_request` | `booking_change_items USING btree (change_request_id)` |
| booking_change_items | `pk_booking_change_items` | `UNIQUE booking_change_items USING btree (id)` |
| booking_change_requests | `ix_booking_change_requests_approved_by_fk` | `booking_change_requests USING btree (approved_by)` |
| booking_change_requests | `ix_booking_change_requests_booking_time` | `booking_change_requests USING btree (booking_id, created_at DESC)` |
| booking_change_requests | `ix_booking_change_requests_expiring` | `booking_change_requests USING btree (expires_at) WHERE ((status = ANY (ARRAY['quoted'::text, 'pending_payment'::text])) AND (expires_at IS NOT NULL))` |
| booking_change_requests | `ix_booking_change_requests_new_quote_id_fk` | `booking_change_requests USING btree (new_quote_id)` |
| booking_change_requests | `ix_booking_change_requests_requested_by_fk` | `booking_change_requests USING btree (requested_by)` |
| booking_change_requests | `pk_booking_change_requests` | `UNIQUE booking_change_requests USING btree (id)` |
| booking_change_requests | `uq_booking_change_requests_one_open_per_booking` | `UNIQUE booking_change_requests USING btree (booking_id) WHERE (status = ANY (ARRAY['quoted'::text, 'pending_payment'::text, 'pending_approval'::text, 'approved'::text]))` |
| booking_contacts | `pk_booking_contacts` | `UNIQUE booking_contacts USING btree (id)` |
| booking_contacts | `uq_booking_contacts_booking_role` | `UNIQUE booking_contacts USING btree (booking_id, contact_role)` |
| booking_fare_components | `ix_booking_fare_components_booking_order` | `booking_fare_components USING btree (booking_id, line_order)` |
| booking_fare_components | `ix_booking_fare_components_pricing_component_id_fk` | `booking_fare_components USING btree (pricing_component_id)` |
| booking_fare_components | `ix_booking_fare_components_source_quote_component_id_fk` | `booking_fare_components USING btree (source_quote_component_id)` |
| booking_fare_components | `pk_booking_fare_components` | `UNIQUE booking_fare_components USING btree (id)` |
| booking_notes | `ix_booking_notes_author_user_id_fk` | `booking_notes USING btree (author_user_id)` |
| booking_notes | `ix_booking_notes_booking_time` | `booking_notes USING btree (booking_id, created_at)` |
| booking_notes | `pk_booking_notes` | `UNIQUE booking_notes USING btree (id)` |
| booking_passengers | `pk_booking_passengers` | `UNIQUE booking_passengers USING btree (id)` |
| booking_passengers | `uq_booking_passengers_one_lead_per_booking` | `UNIQUE booking_passengers USING btree (booking_id) WHERE is_lead` |
| booking_policy_snapshots | `ix_booking_policy_snapshots_accepted_by_fk` | `booking_policy_snapshots USING btree (accepted_by)` |
| booking_policy_snapshots | `ix_booking_policy_snapshots_version` | `booking_policy_snapshots USING btree (policy_version_id)` |
| booking_policy_snapshots | `pk_booking_policy_snapshots` | `UNIQUE booking_policy_snapshots USING btree (id)` |
| booking_policy_snapshots | `uq_booking_policy_snapshots_booking_type` | `UNIQUE booking_policy_snapshots USING btree (booking_id, policy_type)` |
| booking_requirements | `ix_booking_requirements_booking` | `booking_requirements USING btree (booking_id)` |
| booking_requirements | `pk_booking_requirements` | `UNIQUE booking_requirements USING btree (id)` |
| booking_reschedule_requests | `ix_booking_reschedule_requests_original_reservation` | `booking_reschedule_requests USING btree (original_reservation_id)` |
| booking_reschedule_requests | `pk_booking_reschedule_requests` | `UNIQUE booking_reschedule_requests USING btree (id)` |
| booking_reschedule_requests | `uq_booking_reschedule_requests_change_request_id` | `UNIQUE booking_reschedule_requests USING btree (change_request_id)` |
| booking_reschedule_requests | `uq_booking_reschedule_requests_new_hold_id` | `UNIQUE booking_reschedule_requests USING btree (new_hold_id)` |
| booking_status_history | `ix_booking_status_history_actor_user_id_fk` | `booking_status_history USING btree (actor_user_id)` |
| booking_status_history | `ix_booking_status_history_booking_time` | `booking_status_history USING btree (booking_id, occurred_at)` |
| booking_status_history | `pk_booking_status_history` | `UNIQUE booking_status_history USING btree (id)` |
| booking_stops | `ix_booking_stops_place_id_fk` | `booking_stops USING btree (place_id)` |
| booking_stops | `pk_booking_stops` | `UNIQUE booking_stops USING btree (id)` |
| booking_stops | `uq_booking_stops_booking_sequence` | `UNIQUE booking_stops USING btree (booking_id, stop_sequence)` |
| bookings | `gx_bookings_service_period` | `bookings USING gist (service_period)` |
| bookings | `ix_bookings_area_schedule` | `bookings USING btree (service_area_id, scheduled_start_at)` |
| bookings | `ix_bookings_cancellation_policy_version_id_fk` | `bookings USING btree (cancellation_policy_version_id)` |
| bookings | `ix_bookings_created_by_user_id_fk` | `bookings USING btree (created_by_user_id)` |
| bookings | `ix_bookings_customer_history` | `bookings USING btree (customer_id, scheduled_start_at DESC)` |
| bookings | `ix_bookings_payment_status` | `bookings USING btree (payment_status) WHERE (payment_status <> 'paid'::text)` |
| bookings | `ix_bookings_rescheduling_policy_version_id_fk` | `bookings USING btree (rescheduling_policy_version_id)` |
| bookings | `ix_bookings_service_type_id_fk` | `bookings USING btree (service_type_id)` |
| bookings | `ix_bookings_status_schedule` | `bookings USING btree (booking_status, scheduled_start_at)` |
| bookings | `ix_bookings_tariff_version` | `bookings USING btree (tariff_version_id)` |
| bookings | `ix_bookings_upcoming` | `bookings USING btree (scheduled_start_at) WHERE (booking_status = ANY (ARRAY['confirmed'::text, 'awaiting_confirmation'::text]))` |
| bookings | `ix_bookings_vehicle_category_id_fk` | `bookings USING btree (vehicle_category_id)` |
| bookings | `pk_bookings` | `UNIQUE bookings USING btree (id)` |
| bookings | `uq_bookings_booking_number` | `UNIQUE bookings USING btree (booking_number)` |
| bookings | `uq_bookings_quote_id` | `UNIQUE bookings USING btree (quote_id)` |
| cancellation_charges | `ix_cancellation_charges_cancellation` | `cancellation_charges USING btree (cancellation_id)` |
| cancellation_charges | `ix_cancellation_charges_source_rule_id_fk` | `cancellation_charges USING btree (source_rule_id)` |
| cancellation_charges | `pk_cancellation_charges` | `UNIQUE cancellation_charges USING btree (id)` |
| cancellation_policy_rules | `ex_cancellation_policy_rules_no_overlapping_tiers` | `cancellation_policy_rules USING gist (policy_version_id, hours_range)` |
| cancellation_policy_rules | `ix_cancellation_policy_rules_policy_version_id_fk` | `cancellation_policy_rules USING btree (policy_version_id)` |
| cancellation_policy_rules | `pk_cancellation_policy_rules` | `UNIQUE cancellation_policy_rules USING btree (id)` |
| cities | `gx_cities_location` | `cities USING gist (location) WHERE (location IS NOT NULL)` |
| cities | `pk_cities` | `UNIQUE cities USING btree (id)` |
| cities | `uq_cities_state_name` | `UNIQUE cities USING btree (state_id, name)` |
| cms_page_versions | `ix_cms_page_versions_created_by_fk` | `cms_page_versions USING btree (created_by)` |
| cms_page_versions | `ix_cms_page_versions_legal_document_id_fk` | `cms_page_versions USING btree (legal_document_id)` |
| cms_page_versions | `ix_cms_page_versions_published_by_fk` | `cms_page_versions USING btree (published_by)` |
| cms_page_versions | `pk_cms_page_versions` | `UNIQUE cms_page_versions USING btree (id)` |
| cms_page_versions | `uq_cms_page_versions_one_published` | `UNIQUE cms_page_versions USING btree (page_id, language) WHERE (status = 'published'::text)` |
| cms_page_versions | `uq_cms_page_versions_page_language_version` | `UNIQUE cms_page_versions USING btree (page_id, language, version_number)` |
| cms_pages | `pk_cms_pages` | `UNIQUE cms_pages USING btree (id)` |
| cms_pages | `uq_cms_pages_slug_live` | `UNIQUE cms_pages USING btree (slug) WHERE (deleted_at IS NULL)` |
| commission_rules | `ix_commission_rules_driver_id_fk` | `commission_rules USING btree (driver_id)` |
| commission_rules | `ix_commission_rules_fleet_partner_id_fk` | `commission_rules USING btree (fleet_partner_id)` |
| commission_rules | `ix_commission_rules_scope` | `commission_rules USING btree (scope, status) WHERE (deleted_at IS NULL)` |
| commission_rules | `ix_commission_rules_service_type_id_fk` | `commission_rules USING btree (service_type_id)` |
| commission_rules | `pk_commission_rules` | `UNIQUE commission_rules USING btree (id)` |
| commission_rules | `uq_commission_rules_code` | `UNIQUE commission_rules USING btree (code)` |
| commission_versions | `ex_commission_versions_no_overlap_published` | `commission_versions USING gist (commission_rule_id, validity) WHERE (status = 'published'::text)` |
| commission_versions | `ix_commission_versions_published_by_fk` | `commission_versions USING btree (published_by)` |
| commission_versions | `pk_commission_versions` | `UNIQUE commission_versions USING btree (id)` |
| commission_versions | `uq_commission_versions_rule_version` | `UNIQUE commission_versions USING btree (commission_rule_id, version_number)` |
| consent_records | `ix_consent_records_document` | `consent_records USING btree (legal_document_id)` |
| consent_records | `ix_consent_records_user_doc_time` | `consent_records USING btree (user_id, legal_document_id, occurred_at DESC)` |
| consent_records | `pk_consent_records` | `UNIQUE consent_records USING btree (id)` |
| countries | `pk_countries` | `UNIQUE countries USING btree (id)` |
| countries | `uq_countries_iso2` | `UNIQUE countries USING btree (iso2)` |
| countries | `uq_countries_iso3` | `UNIQUE countries USING btree (iso3)` |
| credit_note_items | `ix_credit_note_items_invoice_item_id_fk` | `credit_note_items USING btree (invoice_item_id)` |
| credit_note_items | `pk_credit_note_items` | `UNIQUE credit_note_items USING btree (id)` |
| credit_note_items | `uq_credit_note_items_credit_note_line` | `UNIQUE credit_note_items USING btree (credit_note_id, line_number)` |
| credit_notes | `ix_credit_notes_created_by_fk` | `credit_notes USING btree (created_by)` |
| credit_notes | `ix_credit_notes_invoice` | `credit_notes USING btree (invoice_id)` |
| credit_notes | `ix_credit_notes_issued_by_fk` | `credit_notes USING btree (issued_by)` |
| credit_notes | `ix_credit_notes_pdf_file_id_fk` | `credit_notes USING btree (pdf_file_id)` |
| credit_notes | `pk_credit_notes` | `UNIQUE credit_notes USING btree (id)` |
| credit_notes | `uq_credit_notes_credit_note_number` | `UNIQUE credit_notes USING btree (credit_note_number)` |
| credit_notes | `uq_credit_notes_idempotency_key` | `UNIQUE credit_notes USING btree (idempotency_key)` |
| credit_notes | `uq_credit_notes_one_per_refund` | `UNIQUE credit_notes USING btree (refund_id) WHERE (refund_id IS NOT NULL)` |
| credit_notes | `uq_credit_notes_sequence_value` | `UNIQUE credit_notes USING btree (invoice_sequence_id, sequence_value)` |
| customer_addresses | `ix_customer_addresses_customer_live` | `customer_addresses USING btree (customer_id) WHERE (deleted_at IS NULL)` |
| customer_addresses | `pk_customer_addresses` | `UNIQUE customer_addresses USING btree (id)` |
| customer_addresses | `uq_customer_addresses_one_default_per_customer` | `UNIQUE customer_addresses USING btree (customer_id) WHERE (is_default AND (deleted_at IS NULL))` |
| customer_preferences | `pk_customer_preferences` | `UNIQUE customer_preferences USING btree (customer_id)` |
| customer_profiles | `ix_customer_profiles_status` | `customer_profiles USING btree (profile_status) WHERE (deleted_at IS NULL)` |
| customer_profiles | `pk_customer_profiles` | `UNIQUE customer_profiles USING btree (id)` |
| customer_profiles | `uq_customer_profiles_profile_photo_file` | `UNIQUE customer_profiles USING btree (profile_photo_file_id) WHERE (profile_photo_file_id IS NOT NULL)` |
| customer_profiles | `uq_customer_profiles_user_id` | `UNIQUE customer_profiles USING btree (user_id)` |
| customer_status_history | `ix_customer_status_history_changed_by_fk` | `customer_status_history USING btree (changed_by)` |
| customer_status_history | `ix_customer_status_history_customer_time` | `customer_status_history USING btree (customer_id, occurred_at DESC)` |
| customer_status_history | `pk_customer_status_history` | `UNIQUE customer_status_history USING btree (id)` |
| device_tokens | `ix_device_tokens_auth_session` | `device_tokens USING btree (auth_session_id) WHERE ((auth_session_id IS NOT NULL) AND (revoked_at IS NULL))` |
| device_tokens | `ix_device_tokens_user_active` | `device_tokens USING btree (user_id) WHERE (revoked_at IS NULL)` |
| device_tokens | `pk_device_tokens` | `UNIQUE device_tokens USING btree (id)` |
| device_tokens | `uq_device_tokens_hash_active` | `UNIQUE device_tokens USING btree (token_hash) WHERE ((revoked_at IS NULL) AND (token_hash IS NOT NULL))` |
| device_tokens | `uq_device_tokens_user_device_active` | `UNIQUE device_tokens USING btree (user_id, device_id) WHERE ((revoked_at IS NULL) AND (device_id IS NOT NULL))` |
| dispatch_attempts | `ix_dispatch_attempts_attempted_by_fk` | `dispatch_attempts USING btree (attempted_by)` |
| dispatch_attempts | `ix_dispatch_attempts_candidate_driver_id_fk` | `dispatch_attempts USING btree (candidate_driver_id)` |
| dispatch_attempts | `ix_dispatch_attempts_candidate_vehicle_id_fk` | `dispatch_attempts USING btree (candidate_vehicle_id)` |
| dispatch_attempts | `ix_dispatch_attempts_request_time` | `dispatch_attempts USING btree (dispatch_request_id, occurred_at)` |
| dispatch_attempts | `pk_dispatch_attempts` | `UNIQUE dispatch_attempts USING btree (id)` |
| dispatch_requests | `ix_dispatch_requests_queue` | `dispatch_requests USING btree (priority DESC, due_by) WHERE (status = ANY (ARRAY['open'::text, 'escalated'::text]))` |
| dispatch_requests | `pk_dispatch_requests` | `UNIQUE dispatch_requests USING btree (id)` |
| dispatch_requests | `uq_dispatch_requests_one_open_per_booking` | `UNIQUE dispatch_requests USING btree (booking_id) WHERE (status = ANY (ARRAY['open'::text, 'escalated'::text]))` |
| document_types | `pk_document_types` | `UNIQUE document_types USING btree (id)` |
| document_types | `uq_document_types_code` | `UNIQUE document_types USING btree (code)` |
| document_verifications | `ix_document_verifications_driver_doc` | `document_verifications USING btree (driver_document_id) WHERE (driver_document_id IS NOT NULL)` |
| document_verifications | `ix_document_verifications_partner_doc` | `document_verifications USING btree (partner_document_id) WHERE (partner_document_id IS NOT NULL)` |
| document_verifications | `ix_document_verifications_performed_by_fk` | `document_verifications USING btree (performed_by)` |
| document_verifications | `ix_document_verifications_vehicle_doc` | `document_verifications USING btree (vehicle_document_id) WHERE (vehicle_document_id IS NOT NULL)` |
| document_verifications | `pk_document_verifications` | `UNIQUE document_verifications USING btree (id)` |
| driver_availability | `ex_driver_availability_one_window_per_day` | `driver_availability USING gist (driver_id, day_of_week, validity)` |
| driver_availability | `ix_driver_availability_driver_id_fk` | `driver_availability USING btree (driver_id)` |
| driver_availability | `pk_driver_availability` | `UNIQUE driver_availability USING btree (id)` |
| driver_documents | `ix_driver_documents_document_type_id_fk` | `driver_documents USING btree (document_type_id)` |
| driver_documents | `ix_driver_documents_expiry` | `driver_documents USING btree (expires_on) WHERE ((status = 'approved'::text) AND (expires_on IS NOT NULL))` |
| driver_documents | `ix_driver_documents_owner_status` | `driver_documents USING btree (driver_id, status)` |
| driver_documents | `ix_driver_documents_reviewed_by_fk` | `driver_documents USING btree (reviewed_by)` |
| driver_documents | `pk_driver_documents` | `UNIQUE driver_documents USING btree (id)` |
| driver_documents | `uq_driver_documents_file` | `UNIQUE driver_documents USING btree (file_id)` |
| driver_documents | `uq_driver_documents_one_approved_per_type` | `UNIQUE driver_documents USING btree (driver_id, document_type_id) WHERE (status = 'approved'::text)` |
| driver_earnings | `ix_driver_earnings_commission_version_id_fk` | `driver_earnings USING btree (commission_version_id)` |
| driver_earnings | `ix_driver_earnings_driver_status` | `driver_earnings USING btree (driver_id, status, earned_at DESC)` |
| driver_earnings | `ix_driver_earnings_journal_id_fk` | `driver_earnings USING btree (journal_id)` |
| driver_earnings | `ix_driver_earnings_reversal_journal_id_fk` | `driver_earnings USING btree (reversal_journal_id)` |
| driver_earnings | `ix_driver_earnings_trip` | `driver_earnings USING btree (trip_id)` |
| driver_earnings | `ix_driver_earnings_trip_completion_id_fk` | `driver_earnings USING btree (trip_completion_id)` |
| driver_earnings | `pk_driver_earnings` | `UNIQUE driver_earnings USING btree (id)` |
| driver_earnings | `uq_driver_earnings_driver_trip_version` | `UNIQUE driver_earnings USING btree (driver_id, trip_id, bill_version)` |
| driver_location_latest | `gx_driver_location_latest_location` | `driver_location_latest USING gist (location)` |
| driver_location_latest | `gx_driver_location_latest_location_geog` | `driver_location_latest USING gist (((location)::geography))` |
| driver_location_latest | `ix_driver_location_latest_recorded` | `driver_location_latest USING btree (recorded_at)` |
| driver_location_latest | `ix_driver_location_latest_tracking_session_id_fk` | `driver_location_latest USING btree (tracking_session_id)` |
| driver_location_latest | `ix_driver_location_latest_trip_id_fk` | `driver_location_latest USING btree (trip_id)` |
| driver_location_latest | `pk_driver_location_latest` | `UNIQUE driver_location_latest USING btree (driver_id)` |
| driver_locations | `ix_driver_locations_driver_time` | `CREATE INDEX ix_driver_locations_driver_time ON ONLY public.driver_locations USING btree (driver_id, recorded_at DESC)` |
| driver_locations | `ix_driver_locations_session_event` | `CREATE INDEX ix_driver_locations_session_event ON ONLY public.driver_locations USING btree (tracking_session_id, client_event_id)` |
| driver_locations | `ix_driver_locations_trip_time` | `CREATE INDEX ix_driver_locations_trip_time ON ONLY public.driver_locations USING btree (trip_id, recorded_at) WHERE (trip_id IS NOT NULL)` |
| driver_locations | `pk_driver_locations` | `CREATE UNIQUE INDEX pk_driver_locations ON ONLY public.driver_locations USING btree (id, recorded_at)` |
| driver_profiles | `ix_driver_profiles_approved_by_fk` | `driver_profiles USING btree (approved_by)` |
| driver_profiles | `ix_driver_profiles_default_vehicle_id_fk` | `driver_profiles USING btree (default_vehicle_id)` |
| driver_profiles | `ix_driver_profiles_dispatchable` | `driver_profiles USING btree (availability_status, eligibility_status) WHERE ((deleted_at IS NULL) AND (eligibility_status = 'eligible'::text))` |
| driver_profiles | `ix_driver_profiles_partner` | `driver_profiles USING btree (fleet_partner_id) WHERE (deleted_at IS NULL)` |
| driver_profiles | `pk_driver_profiles` | `UNIQUE driver_profiles USING btree (id)` |
| driver_profiles | `uq_driver_profiles_licence_hash_live` | `UNIQUE driver_profiles USING btree (licence_number_hash) WHERE (deleted_at IS NULL)` |
| driver_profiles | `uq_driver_profiles_user_id` | `UNIQUE driver_profiles USING btree (user_id)` |
| driver_status_history | `ix_driver_status_history_changed_by_fk` | `driver_status_history USING btree (changed_by)` |
| driver_status_history | `ix_driver_status_history_driver_time` | `driver_status_history USING btree (driver_id, occurred_at DESC)` |
| driver_status_history | `pk_driver_status_history` | `UNIQUE driver_status_history USING btree (id)` |
| driver_vehicle_assignments | `ex_driver_vehicle_assignments_driver_no_overlap` | `driver_vehicle_assignments USING gist (driver_id, valid_during) WHERE (status = 'active'::text)` |
| driver_vehicle_assignments | `ex_driver_vehicle_assignments_vehicle_no_overlap` | `driver_vehicle_assignments USING gist (vehicle_id, valid_during) WHERE (status = 'active'::text)` |
| driver_vehicle_assignments | `ix_driver_vehicle_assignments_assigned_by_fk` | `driver_vehicle_assignments USING btree (assigned_by)` |
| driver_vehicle_assignments | `ix_driver_vehicle_assignments_driver_id_fk` | `driver_vehicle_assignments USING btree (driver_id)` |
| driver_vehicle_assignments | `ix_driver_vehicle_assignments_vehicle` | `driver_vehicle_assignments USING btree (vehicle_id)` |
| driver_vehicle_assignments | `pk_driver_vehicle_assignments` | `UNIQUE driver_vehicle_assignments USING btree (id)` |
| email_change_requests | `pk_email_change_requests` | `UNIQUE email_change_requests USING btree (id)` |
| email_change_requests | `uq_email_change_requests_one_pending_per_user` | `UNIQUE email_change_requests USING btree (user_id) WHERE (consumed_at IS NULL)` |
| email_change_requests | `uq_email_change_requests_token_hash` | `UNIQUE email_change_requests USING btree (token_hash)` |
| email_verification_tokens | `ix_email_verification_tokens_user_pending` | `email_verification_tokens USING btree (user_id, expires_at) WHERE (consumed_at IS NULL)` |
| email_verification_tokens | `pk_email_verification_tokens` | `UNIQUE email_verification_tokens USING btree (id)` |
| email_verification_tokens | `uq_email_verification_tokens_token_hash` | `UNIQUE email_verification_tokens USING btree (token_hash)` |
| emergency_contacts | `ix_emergency_contacts_user` | `emergency_contacts USING btree (user_id) WHERE (deleted_at IS NULL)` |
| emergency_contacts | `pk_emergency_contacts` | `UNIQUE emergency_contacts USING btree (id)` |
| emergency_contacts | `uq_emergency_contacts_one_primary_per_user` | `UNIQUE emergency_contacts USING btree (user_id) WHERE (is_primary AND (deleted_at IS NULL))` |
| enquiries | `ix_enquiries_assignee` | `enquiries USING btree (assigned_to) WHERE (assigned_to IS NOT NULL)` |
| enquiries | `ix_enquiries_converted_booking_id_fk` | `enquiries USING btree (converted_booking_id)` |
| enquiries | `ix_enquiries_queue` | `enquiries USING btree (status, created_at) WHERE (status = ANY (ARRAY['new'::text, 'contacted'::text, 'quoted'::text]))` |
| enquiries | `ix_enquiries_service_type_id_fk` | `enquiries USING btree (service_type_id)` |
| enquiries | `pk_enquiries` | `UNIQUE enquiries USING btree (id)` |
| enquiries | `uq_enquiries_enquiry_number` | `UNIQUE enquiries USING btree (enquiry_number)` |
| enquiry_status_history | `ix_enquiry_status_history_changed_by_fk` | `enquiry_status_history USING btree (changed_by)` |
| enquiry_status_history | `ix_enquiry_status_history_enquiry_time` | `enquiry_status_history USING btree (enquiry_id, occurred_at)` |
| enquiry_status_history | `ix_enquiry_status_history_follow_up` | `enquiry_status_history USING btree (follow_up_at) WHERE (follow_up_at IS NOT NULL)` |
| enquiry_status_history | `pk_enquiry_status_history` | `UNIQUE enquiry_status_history USING btree (id)` |
| file_access_records | `ix_file_access_records_file_time` | `file_access_records USING btree (file_id, occurred_at DESC)` |
| file_access_records | `ix_file_access_records_user_time` | `file_access_records USING btree (accessed_by, occurred_at DESC) WHERE (accessed_by IS NOT NULL)` |
| file_access_records | `pk_file_access_records` | `UNIQUE file_access_records USING btree (id)` |
| financial_exceptions | `ix_financial_exceptions_booking_id_fk` | `financial_exceptions USING btree (booking_id)` |
| financial_exceptions | `ix_financial_exceptions_open` | `financial_exceptions USING btree (status, created_at) WHERE (status = ANY (ARRAY['open'::text, 'under_review'::text]))` |
| financial_exceptions | `ix_financial_exceptions_reconciliation_run_id_fk` | `financial_exceptions USING btree (reconciliation_run_id)` |
| financial_exceptions | `ix_financial_exceptions_resolved_by_fk` | `financial_exceptions USING btree (resolved_by)` |
| financial_exceptions | `ix_financial_exceptions_source` | `financial_exceptions USING btree (source_type, source_id) WHERE (source_id IS NOT NULL)` |
| financial_exceptions | `ix_financial_exceptions_trip_id_fk` | `financial_exceptions USING btree (trip_id)` |
| financial_exceptions | `pk_financial_exceptions` | `UNIQUE financial_exceptions USING btree (id)` |
| financial_exceptions | `uq_financial_exceptions_dedupe_key` | `UNIQUE financial_exceptions USING btree (dedupe_key)` |
| financial_journals | `ix_financial_journals_actor_user_id_fk` | `financial_journals USING btree (actor_user_id)` |
| financial_journals | `ix_financial_journals_source` | `financial_journals USING btree (source_type, source_id)` |
| financial_journals | `pk_financial_journals` | `UNIQUE financial_journals USING btree (id)` |
| financial_journals | `uq_financial_journals_idempotency_key` | `UNIQUE financial_journals USING btree (idempotency_key)` |
| financial_journals | `uq_financial_journals_journal_ref` | `UNIQUE financial_journals USING btree (journal_ref)` |
| financial_journals | `uq_financial_journals_reversal_of_journal_id` | `UNIQUE financial_journals USING btree (reversal_of_journal_id)` |
| financial_ledger_entries | `ix_financial_ledger_entries_booking_id_fk` | `financial_ledger_entries USING btree (booking_id)` |
| financial_ledger_entries | `ix_financial_ledger_entries_customer_id_fk` | `financial_ledger_entries USING btree (customer_id)` |
| financial_ledger_entries | `ix_financial_ledger_entries_driver_time` | `financial_ledger_entries USING btree (driver_id, posted_at DESC) WHERE (driver_id IS NOT NULL)` |
| financial_ledger_entries | `ix_financial_ledger_entries_journal` | `financial_ledger_entries USING btree (journal_id)` |
| financial_ledger_entries | `ix_financial_ledger_entries_partner_time` | `financial_ledger_entries USING btree (fleet_partner_id, posted_at DESC) WHERE (fleet_partner_id IS NOT NULL)` |
| financial_ledger_entries | `ix_financial_ledger_entries_trip` | `financial_ledger_entries USING btree (trip_id) WHERE (trip_id IS NOT NULL)` |
| financial_ledger_entries | `pk_financial_ledger_entries` | `UNIQUE financial_ledger_entries USING btree (id)` |
| financial_ledger_entries | `uq_financial_ledger_entries_dedupe_key` | `UNIQUE financial_ledger_entries USING btree (dedupe_key)` |
| financial_reconciliation_runs | `ix_financial_reconciliation_runs_recent` | `financial_reconciliation_runs USING btree (created_at DESC)` |
| financial_reconciliation_runs | `ix_financial_reconciliation_runs_started_by_fk` | `financial_reconciliation_runs USING btree (started_by)` |
| financial_reconciliation_runs | `pk_financial_reconciliation_runs` | `UNIQUE financial_reconciliation_runs USING btree (id)` |
| fleet_partner_addresses | `gx_fleet_partner_addresses_location` | `fleet_partner_addresses USING gist (location) WHERE (location IS NOT NULL)` |
| fleet_partner_addresses | `pk_fleet_partner_addresses` | `UNIQUE fleet_partner_addresses USING btree (id)` |
| fleet_partner_addresses | `uq_fleet_partner_addresses_one_primary_per_type` | `UNIQUE fleet_partner_addresses USING btree (partner_id, address_type) WHERE (is_primary AND (deleted_at IS NULL))` |
| fleet_partner_documents | `ix_fleet_partner_documents_document_type_id_fk` | `fleet_partner_documents USING btree (document_type_id)` |
| fleet_partner_documents | `ix_fleet_partner_documents_expiry` | `fleet_partner_documents USING btree (expires_on) WHERE ((status = 'approved'::text) AND (expires_on IS NOT NULL))` |
| fleet_partner_documents | `ix_fleet_partner_documents_owner_status` | `fleet_partner_documents USING btree (partner_id, status)` |
| fleet_partner_documents | `ix_fleet_partner_documents_reviewed_by_fk` | `fleet_partner_documents USING btree (reviewed_by)` |
| fleet_partner_documents | `pk_fleet_partner_documents` | `UNIQUE fleet_partner_documents USING btree (id)` |
| fleet_partner_documents | `uq_fleet_partner_documents_file` | `UNIQUE fleet_partner_documents USING btree (file_id)` |
| fleet_partner_documents | `uq_fleet_partner_documents_one_approved_per_type` | `UNIQUE fleet_partner_documents USING btree (partner_id, document_type_id) WHERE (status = 'approved'::text)` |
| fleet_partner_earnings | `ix_fleet_partner_earnings_commission_version_id_fk` | `fleet_partner_earnings USING btree (commission_version_id)` |
| fleet_partner_earnings | `ix_fleet_partner_earnings_driver_earning_id_fk` | `fleet_partner_earnings USING btree (driver_earning_id)` |
| fleet_partner_earnings | `ix_fleet_partner_earnings_journal_id_fk` | `fleet_partner_earnings USING btree (journal_id)` |
| fleet_partner_earnings | `ix_fleet_partner_earnings_partner_status` | `fleet_partner_earnings USING btree (fleet_partner_id, status, earned_at DESC)` |
| fleet_partner_earnings | `ix_fleet_partner_earnings_reversal_journal_id_fk` | `fleet_partner_earnings USING btree (reversal_journal_id)` |
| fleet_partner_earnings | `ix_fleet_partner_earnings_trip_id_fk` | `fleet_partner_earnings USING btree (trip_id)` |
| fleet_partner_earnings | `pk_fleet_partner_earnings` | `UNIQUE fleet_partner_earnings USING btree (id)` |
| fleet_partner_earnings | `uq_fleet_partner_earnings_partner_trip_version` | `UNIQUE fleet_partner_earnings USING btree (fleet_partner_id, trip_id, bill_version)` |
| fleet_partner_users | `ix_fleet_partner_users_user` | `fleet_partner_users USING btree (user_id)` |
| fleet_partner_users | `pk_fleet_partner_users` | `UNIQUE fleet_partner_users USING btree (id)` |
| fleet_partner_users | `uq_fleet_partner_users_partner_user` | `UNIQUE fleet_partner_users USING btree (partner_id, user_id)` |
| fleet_partners | `ix_fleet_partners_approval` | `fleet_partners USING btree (approval_status) WHERE (deleted_at IS NULL)` |
| fleet_partners | `ix_fleet_partners_approved_by_fk` | `fleet_partners USING btree (approved_by)` |
| fleet_partners | `pk_fleet_partners` | `UNIQUE fleet_partners USING btree (id)` |
| fleet_partners | `uq_fleet_partners_gstin_live` | `UNIQUE fleet_partners USING btree (gstin) WHERE ((gstin IS NOT NULL) AND (deleted_at IS NULL))` |
| idempotency_records | `ix_idempotency_records_actor_id_fk` | `idempotency_records USING btree (actor_id)` |
| idempotency_records | `ix_idempotency_records_expires` | `idempotency_records USING btree (expires_at)` |
| idempotency_records | `pk_idempotency_records` | `UNIQUE idempotency_records USING btree (id)` |
| idempotency_records | `uq_idempotency_records_scope_actor_key` | `UNIQUE idempotency_records USING btree (scope, COALESCE(actor_id, '00000000-0000-0000-0000-000000000000'::uuid), idempotency_key)` |
| inventory_holds | `gx_inventory_holds_period` | `inventory_holds USING gist (period) WHERE (status = 'active'::text)` |
| inventory_holds | `ix_inventory_holds_change_request_id_fk` | `inventory_holds USING btree (change_request_id)` |
| inventory_holds | `ix_inventory_holds_expiring` | `inventory_holds USING btree (expires_at) WHERE (status = 'active'::text)` |
| inventory_holds | `ix_inventory_holds_pool_active` | `inventory_holds USING btree (service_area_id, vehicle_category_id, starts_at) WHERE (status = 'active'::text)` |
| inventory_holds | `ix_inventory_holds_vehicle_category_id_fk` | `inventory_holds USING btree (vehicle_category_id)` |
| inventory_holds | `pk_inventory_holds` | `UNIQUE inventory_holds USING btree (id)` |
| inventory_holds | `uq_inventory_holds_one_active_per_booking_change` | `UNIQUE inventory_holds USING btree (booking_id, COALESCE(change_request_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE (status = 'active'::text)` |
| inventory_pools | `ix_inventory_pools_category` | `inventory_pools USING btree (vehicle_category_id)` |
| inventory_pools | `pk_inventory_pools` | `UNIQUE inventory_pools USING btree (id)` |
| inventory_pools | `uq_inventory_pools_area_category` | `UNIQUE inventory_pools USING btree (service_area_id, vehicle_category_id)` |
| inventory_reservations | `gx_inventory_reservations_period` | `inventory_reservations USING gist (period) WHERE (status = 'confirmed'::text)` |
| inventory_reservations | `ix_inventory_reservations_pool_confirmed` | `inventory_reservations USING btree (service_area_id, vehicle_category_id, starts_at) WHERE (status = 'confirmed'::text)` |
| inventory_reservations | `ix_inventory_reservations_vehicle` | `inventory_reservations USING btree (allocated_vehicle_id) WHERE (allocated_vehicle_id IS NOT NULL)` |
| inventory_reservations | `ix_inventory_reservations_vehicle_category_id_fk` | `inventory_reservations USING btree (vehicle_category_id)` |
| inventory_reservations | `pk_inventory_reservations` | `UNIQUE inventory_reservations USING btree (id)` |
| inventory_reservations | `uq_inventory_reservations_availability_block_id` | `UNIQUE inventory_reservations USING btree (availability_block_id)` |
| inventory_reservations | `uq_inventory_reservations_hold_id` | `UNIQUE inventory_reservations USING btree (hold_id)` |
| inventory_reservations | `uq_inventory_reservations_one_confirmed_per_booking` | `UNIQUE inventory_reservations USING btree (booking_id) WHERE (status = 'confirmed'::text)` |
| invoice_items | `pk_invoice_items` | `UNIQUE invoice_items USING btree (id)` |
| invoice_items | `uq_invoice_items_invoice_line` | `UNIQUE invoice_items USING btree (invoice_id, line_number)` |
| invoice_sequences | `pk_invoice_sequences` | `UNIQUE invoice_sequences USING btree (id)` |
| invoice_sequences | `uq_invoice_sequences_series_year` | `UNIQUE invoice_sequences USING btree (series_code, financial_year)` |
| invoice_tax_components | `ix_invoice_tax_components_invoice` | `invoice_tax_components USING btree (invoice_id)` |
| invoice_tax_components | `ix_invoice_tax_components_item` | `invoice_tax_components USING btree (invoice_item_id) WHERE (invoice_item_id IS NOT NULL)` |
| invoice_tax_components | `pk_invoice_tax_components` | `UNIQUE invoice_tax_components USING btree (id)` |
| invoices | `ix_invoices_booking` | `invoices USING btree (booking_id)` |
| invoices | `ix_invoices_buyer_billing_profile_id_fk` | `invoices USING btree (buyer_billing_profile_id)` |
| invoices | `ix_invoices_created_by_fk` | `invoices USING btree (created_by)` |
| invoices | `ix_invoices_customer_time` | `invoices USING btree (customer_id, issued_at DESC)` |
| invoices | `ix_invoices_issued_by_fk` | `invoices USING btree (issued_by)` |
| invoices | `ix_invoices_issuer_billing_profile_id_fk` | `invoices USING btree (issuer_billing_profile_id)` |
| invoices | `ix_invoices_pdf_file_id_fk` | `invoices USING btree (pdf_file_id)` |
| invoices | `ix_invoices_status_time` | `invoices USING btree (status, created_at DESC, id)` |
| invoices | `ix_invoices_tax_policy_version_id_fk` | `invoices USING btree (tax_policy_version_id)` |
| invoices | `ix_invoices_time` | `invoices USING btree (created_at DESC, id)` |
| invoices | `pk_invoices` | `UNIQUE invoices USING btree (id)` |
| invoices | `uq_invoices_invoice_number` | `UNIQUE invoices USING btree (invoice_number)` |
| invoices | `uq_invoices_one_draft_per_booking_version` | `UNIQUE invoices USING btree (booking_id, invoice_type, final_bill_version) WHERE (status = 'draft'::text)` |
| invoices | `uq_invoices_one_issued_per_booking_version` | `UNIQUE invoices USING btree (booking_id, invoice_type, final_bill_version) WHERE (status = 'issued'::text)` |
| invoices | `uq_invoices_sequence_value` | `UNIQUE invoices USING btree (invoice_sequence_id, sequence_value)` |
| legal_documents | `ex_legal_documents_no_overlapping_published` | `legal_documents USING gist (doc_type, language, tstzrange(effective_from, effective_until, '[)'::text)) WHERE (status = 'published'::text)` |
| legal_documents | `ix_legal_documents_published_by_fk` | `legal_documents USING btree (published_by)` |
| legal_documents | `pk_legal_documents` | `UNIQUE legal_documents USING btree (id)` |
| legal_documents | `uq_legal_documents_doc_version` | `UNIQUE legal_documents USING btree (doc_type, language, version)` |
| licence_vehicle_class_rules | `ex_licence_vehicle_class_rules_one_active_per_pair_period` | `licence_vehicle_class_rules USING gist (scope_key, validity) WHERE (status = 'active'::text)` |
| licence_vehicle_class_rules | `ix_licence_vehicle_class_rules_approved_by_fk` | `licence_vehicle_class_rules USING btree (approved_by)` |
| licence_vehicle_class_rules | `ix_licence_vehicle_class_rules_lookup` | `licence_vehicle_class_rules USING btree (licence_class, vehicle_class, status)` |
| licence_vehicle_class_rules | `pk_licence_vehicle_class_rules` | `UNIQUE licence_vehicle_class_rules USING btree (id)` |
| mfa_recovery_codes | `ix_mfa_recovery_codes_unused` | `mfa_recovery_codes USING btree (user_mfa_id) WHERE (consumed_at IS NULL)` |
| mfa_recovery_codes | `pk_mfa_recovery_codes` | `UNIQUE mfa_recovery_codes USING btree (id)` |
| mfa_recovery_codes | `uq_mfa_recovery_codes_code_hash` | `UNIQUE mfa_recovery_codes USING btree (code_hash)` |
| mfa_reset_events | `ix_mfa_reset_events_reset_by_fk` | `mfa_reset_events USING btree (reset_by)` |
| mfa_reset_events | `ix_mfa_reset_events_user_time` | `mfa_reset_events USING btree (user_id, occurred_at)` |
| mfa_reset_events | `pk_mfa_reset_events` | `UNIQUE mfa_reset_events USING btree (id)` |
| notification_delivery_attempts | `ix_notification_delivery_attempts_failed` | `notification_delivery_attempts USING btree (attempted_at) WHERE (status = 'failed'::text)` |
| notification_delivery_attempts | `pk_notification_delivery_attempts` | `UNIQUE notification_delivery_attempts USING btree (id)` |
| notification_delivery_attempts | `uq_notification_delivery_attempts_notification_attempt` | `UNIQUE notification_delivery_attempts USING btree (notification_id, attempt_number)` |
| notification_delivery_attempts | `uq_notification_delivery_attempts_provider_reference` | `UNIQUE notification_delivery_attempts USING btree (provider, provider_reference) WHERE (provider_reference IS NOT NULL)` |
| notification_event_ledger | `ix_notification_event_ledger_failed` | `notification_event_ledger USING btree (updated_at DESC) WHERE (outcome = 'failed'::text)` |
| notification_event_ledger | `ix_notification_event_ledger_retry` | `notification_event_ledger USING btree (next_attempt_at) WHERE (outcome = 'retry'::text)` |
| notification_event_ledger | `pk_notification_event_ledger` | `UNIQUE notification_event_ledger USING btree (outbox_event_id)` |
| notification_events | `ix_notification_events_notification_time` | `notification_events USING btree (notification_id, occurred_at)` |
| notification_events | `pk_notification_events` | `UNIQUE notification_events USING btree (id)` |
| notification_orchestrator_state | `pk_notification_orchestrator_state` | `UNIQUE notification_orchestrator_state USING btree (id)` |
| notification_preferences | `pk_notification_preferences` | `UNIQUE notification_preferences USING btree (id)` |
| notification_preferences | `uq_notification_preferences_user_category_channel` | `UNIQUE notification_preferences USING btree (user_id, event_category, channel)` |
| notification_template_versions | `ix_notification_template_versions_created_by_fk` | `notification_template_versions USING btree (created_by) WHERE (created_by IS NOT NULL)` |
| notification_template_versions | `ix_notification_template_versions_published_by_fk` | `notification_template_versions USING btree (published_by) WHERE (published_by IS NOT NULL)` |
| notification_template_versions | `pk_notification_template_versions` | `UNIQUE notification_template_versions USING btree (id)` |
| notification_template_versions | `uq_notification_template_versions_one_published` | `UNIQUE notification_template_versions USING btree (template_id, language) WHERE (status = 'published'::text)` |
| notification_template_versions | `uq_notification_template_versions_template_language_version` | `UNIQUE notification_template_versions USING btree (template_id, language, version_number)` |
| notification_templates | `ix_notification_templates_event` | `notification_templates USING btree (event_type, channel)` |
| notification_templates | `pk_notification_templates` | `UNIQUE notification_templates USING btree (id)` |
| notification_templates | `uq_notification_templates_code_channel` | `UNIQUE notification_templates USING btree (code, channel)` |
| notifications | `ix_notifications_attention` | `notifications USING btree (updated_at DESC) WHERE (managed AND (status = ANY (ARRAY['failed'::text, 'delivery_unknown'::text])))` |
| notifications | `ix_notifications_booking` | `notifications USING btree (booking_id) WHERE (booking_id IS NOT NULL)` |
| notifications | `ix_notifications_delivery_due` | `notifications USING btree (channel, next_attempt_at NULLS FIRST, created_at) WHERE (managed AND (channel <> 'in_app'::text) AND (status = ANY (ARRAY['pending'::text, 'queued'::text, 'retry_scheduled'::text])))` |
| notifications | `ix_notifications_dispatchable` | `notifications USING btree (scheduled_for, created_at) WHERE (status = ANY (ARRAY['pending'::text, 'scheduled'::text]))` |
| notifications | `ix_notifications_inbox` | `notifications USING btree (user_id, created_at DESC) WHERE (channel = 'in_app'::text)` |
| notifications | `ix_notifications_inbox_category` | `notifications USING btree (user_id, category, created_at DESC, id DESC) WHERE (channel = 'in_app'::text)` |
| notifications | `ix_notifications_outbox` | `notifications USING btree (outbox_event_id) WHERE (outbox_event_id IS NOT NULL)` |
| notifications | `ix_notifications_processing_lease` | `notifications USING btree (locked_until) WHERE (managed AND (status = 'processing'::text))` |
| notifications | `ix_notifications_template_version_id_fk` | `notifications USING btree (template_version_id)` |
| notifications | `ix_notifications_trip_id_fk` | `notifications USING btree (trip_id)` |
| notifications | `ix_notifications_unread` | `notifications USING btree (user_id) WHERE ((channel = 'in_app'::text) AND (read_at IS NULL))` |
| notifications | `pk_notifications` | `UNIQUE notifications USING btree (id)` |
| notifications | `uq_notifications_dedupe_key` | `UNIQUE notifications USING btree (dedupe_key)` |
| outbox_events | `idx_outbox_aggregate` | `outbox_events USING btree (aggregate_type, aggregate_id)` |
| outbox_events | `idx_outbox_pending` | `outbox_events USING btree (available_at, created_at) WHERE ((status)::text = 'pending'::text)` |
| outbox_events | `idx_outbox_pending_type` | `outbox_events USING btree (event_type, created_at) WHERE ((status)::text = 'pending'::text)` |
| outbox_events | `ix_outbox_events_type_created` | `outbox_events USING btree (event_type, created_at)` |
| outbox_events | `outbox_events_pkey` | `UNIQUE outbox_events USING btree (id)` |
| package_exclusions | `ix_package_exclusions_package_id_fk` | `package_exclusions USING btree (package_id)` |
| package_exclusions | `pk_package_exclusions` | `UNIQUE package_exclusions USING btree (id)` |
| package_inclusions | `ix_package_inclusions_package_id_fk` | `package_inclusions USING btree (package_id)` |
| package_inclusions | `pk_package_inclusions` | `UNIQUE package_inclusions USING btree (id)` |
| package_routes | `ix_package_routes_route` | `package_routes USING btree (route_id)` |
| package_routes | `pk_package_routes` | `UNIQUE package_routes USING btree (package_id, route_id)` |
| password_reset_tokens | `ix_password_reset_tokens_user_pending` | `password_reset_tokens USING btree (user_id, expires_at) WHERE (consumed_at IS NULL)` |
| password_reset_tokens | `pk_password_reset_tokens` | `UNIQUE password_reset_tokens USING btree (id)` |
| password_reset_tokens | `uq_password_reset_tokens_token_hash` | `UNIQUE password_reset_tokens USING btree (token_hash)` |
| payment_allocations | `ix_payment_allocations_booking` | `payment_allocations USING btree (booking_id)` |
| payment_allocations | `pk_payment_allocations` | `UNIQUE payment_allocations USING btree (id)` |
| payment_allocations | `uq_payment_allocations_payment_transaction_id` | `UNIQUE payment_allocations USING btree (payment_transaction_id)` |
| payment_attempts | `pk_payment_attempts` | `UNIQUE payment_attempts USING btree (id)` |
| payment_attempts | `uq_payment_attempts_order_attempt` | `UNIQUE payment_attempts USING btree (payment_order_id, attempt_number)` |
| payment_attempts | `uq_payment_attempts_provider_payment` | `UNIQUE payment_attempts USING btree (provider, provider_payment_id) WHERE (provider_payment_id IS NOT NULL)` |
| payment_exceptions | `ix_payment_exceptions_booking` | `payment_exceptions USING btree (booking_id)` |
| payment_exceptions | `ix_payment_exceptions_change_request_id_fk` | `payment_exceptions USING btree (change_request_id) WHERE (change_request_id IS NOT NULL)` |
| payment_exceptions | `ix_payment_exceptions_payment_order_id_fk` | `payment_exceptions USING btree (payment_order_id) WHERE (payment_order_id IS NOT NULL)` |
| payment_exceptions | `ix_payment_exceptions_resolved_by_fk` | `payment_exceptions USING btree (resolved_by) WHERE (resolved_by IS NOT NULL)` |
| payment_exceptions | `ix_payment_exceptions_status` | `payment_exceptions USING btree (status, created_at)` |
| payment_exceptions | `pk_payment_exceptions` | `UNIQUE payment_exceptions USING btree (id)` |
| payment_exceptions | `uq_payment_exceptions_open_per_payment_kind` | `UNIQUE payment_exceptions USING btree (payment_transaction_id, kind) WHERE ((payment_transaction_id IS NOT NULL) AND (status <> 'resolved'::text))` |
| payment_orders | `ix_payment_orders_booking_status` | `payment_orders USING btree (booking_id, status)` |
| payment_orders | `ix_payment_orders_change_request_id_fk` | `payment_orders USING btree (change_request_id)` |
| payment_orders | `ix_payment_orders_created_by_fk` | `payment_orders USING btree (created_by)` |
| payment_orders | `ix_payment_orders_expiring` | `payment_orders USING btree (expires_at) WHERE ((status = ANY (ARRAY['created'::text, 'pending'::text])) AND (expires_at IS NOT NULL))` |
| payment_orders | `pk_payment_orders` | `UNIQUE payment_orders USING btree (id)` |
| payment_orders | `uq_payment_orders_one_open_per_obligation` | `UNIQUE payment_orders USING btree (booking_id, purpose, COALESCE(change_request_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE (status = ANY (ARRAY['created'::text, 'pending'::text]))` |
| payment_orders | `uq_payment_orders_provider_order` | `UNIQUE payment_orders USING btree (provider, provider_order_id) WHERE (provider_order_id IS NOT NULL)` |
| payment_reconciliations | `ix_payment_reconciliations_run_by_fk` | `payment_reconciliations USING btree (run_by)` |
| payment_reconciliations | `pk_payment_reconciliations` | `UNIQUE payment_reconciliations USING btree (id)` |
| payment_reconciliations | `uq_payment_reconciliations_provider_period` | `UNIQUE payment_reconciliations USING btree (provider, period_start, period_end)` |
| payment_status_history | `ix_payment_status_history_actor_user_id_fk` | `payment_status_history USING btree (actor_user_id)` |
| payment_status_history | `ix_payment_status_history_parent_time` | `payment_status_history USING btree (payment_order_id, occurred_at)` |
| payment_status_history | `pk_payment_status_history` | `UNIQUE payment_status_history USING btree (id)` |
| payment_transactions | `ix_payment_transactions_order_status` | `payment_transactions USING btree (payment_order_id, status)` |
| payment_transactions | `ix_payment_transactions_payment_attempt_id_fk` | `payment_transactions USING btree (payment_attempt_id)` |
| payment_transactions | `ix_payment_transactions_time` | `payment_transactions USING btree (occurred_at)` |
| payment_transactions | `pk_payment_transactions` | `UNIQUE payment_transactions USING btree (id)` |
| payment_transactions | `uq_payment_transactions_provider_transaction` | `UNIQUE payment_transactions USING btree (provider, provider_transaction_id)` |
| payout_accounts | `ix_payout_accounts_verified_by_fk` | `payout_accounts USING btree (verified_by)` |
| payout_accounts | `pk_payout_accounts` | `UNIQUE payout_accounts USING btree (id)` |
| payout_accounts | `uq_payout_accounts_live_identifier_driver` | `UNIQUE payout_accounts USING btree (driver_id, identifier_hash) WHERE ((driver_id IS NOT NULL) AND (identifier_hash IS NOT NULL) AND (status <> 'disabled'::text) AND (deleted_at IS NULL))` |
| payout_accounts | `uq_payout_accounts_live_identifier_partner` | `UNIQUE payout_accounts USING btree (fleet_partner_id, identifier_hash) WHERE ((fleet_partner_id IS NOT NULL) AND (identifier_hash IS NOT NULL) AND (status <> 'disabled'::text) AND (deleted_at IS NULL))` |
| payout_accounts | `uq_payout_accounts_one_default_per_driver` | `UNIQUE payout_accounts USING btree (driver_id) WHERE (is_default AND (driver_id IS NOT NULL) AND (deleted_at IS NULL))` |
| payout_accounts | `uq_payout_accounts_one_default_per_partner` | `UNIQUE payout_accounts USING btree (fleet_partner_id) WHERE (is_default AND (fleet_partner_id IS NOT NULL) AND (deleted_at IS NULL))` |
| payout_items | `ix_payout_items_payout` | `payout_items USING btree (payout_id)` |
| payout_items | `pk_payout_items` | `UNIQUE payout_items USING btree (id)` |
| payout_items | `uq_payout_items_driver_earning_once` | `UNIQUE payout_items USING btree (driver_earning_id) WHERE ((driver_earning_id IS NOT NULL) AND (status = 'included'::text))` |
| payout_items | `uq_payout_items_partner_earning_once` | `UNIQUE payout_items USING btree (fleet_partner_earning_id) WHERE ((fleet_partner_earning_id IS NOT NULL) AND (status = 'included'::text))` |
| payout_provider_events | `ix_payout_provider_events_payout` | `payout_provider_events USING btree (payout_id) WHERE (payout_id IS NOT NULL)` |
| payout_provider_events | `pk_payout_provider_events` | `UNIQUE payout_provider_events USING btree (id)` |
| payout_provider_events | `uq_payout_provider_events_provider_event` | `UNIQUE payout_provider_events USING btree (provider, provider_event_id)` |
| payout_status_history | `ix_payout_status_history_actor_user_id_fk` | `payout_status_history USING btree (actor_user_id)` |
| payout_status_history | `ix_payout_status_history_parent_time` | `payout_status_history USING btree (payout_id, occurred_at)` |
| payout_status_history | `pk_payout_status_history` | `UNIQUE payout_status_history USING btree (id)` |
| payout_transactions | `ix_payout_transactions_payout` | `payout_transactions USING btree (payout_id)` |
| payout_transactions | `pk_payout_transactions` | `UNIQUE payout_transactions USING btree (id)` |
| payout_transactions | `uq_payout_transactions_provider_transaction` | `UNIQUE payout_transactions USING btree (provider, provider_transaction_id) WHERE (provider_transaction_id IS NOT NULL)` |
| payouts | `ix_payouts_account_status` | `payouts USING btree (payout_account_id, status)` |
| payouts | `ix_payouts_approved_by_fk` | `payouts USING btree (approved_by)` |
| payouts | `ix_payouts_journal_id_fk` | `payouts USING btree (journal_id)` |
| payouts | `ix_payouts_open` | `payouts USING btree (status, created_at) WHERE (status = ANY (ARRAY['draft'::text, 'under_review'::text, 'approved'::text, 'submitted'::text, 'processing'::text, 'processing_unknown'::text, 'reconciliation_required'::text]))` |
| payouts | `ix_payouts_requested_by_fk` | `payouts USING btree (requested_by)` |
| payouts | `ix_payouts_reviewed_by_fk` | `payouts USING btree (reviewed_by)` |
| payouts | `pk_payouts` | `UNIQUE payouts USING btree (id)` |
| payouts | `uq_payouts_idempotency_key` | `UNIQUE payouts USING btree (idempotency_key)` |
| payouts | `uq_payouts_one_live_per_settlement` | `UNIQUE payouts USING btree (settlement_id) WHERE ((settlement_id IS NOT NULL) AND (status <> ALL (ARRAY['failed'::text, 'cancelled'::text, 'rejected'::text])))` |
| payouts | `uq_payouts_payout_reference` | `UNIQUE payouts USING btree (payout_reference)` |
| payouts | `uq_payouts_provider_reference` | `UNIQUE payouts USING btree (provider, provider_reference) WHERE (provider_reference IS NOT NULL)` |
| permissions | `pk_permissions` | `UNIQUE permissions USING btree (id)` |
| permissions | `uq_permissions_code` | `UNIQUE permissions USING btree (code)` |
| places | `gx_places_location` | `places USING gist (location)` |
| places | `gx_places_location_geog` | `places USING gist (((location)::geography))` |
| places | `ix_places_city_type` | `places USING btree (city_id, place_type) WHERE ((deleted_at IS NULL) AND is_active)` |
| places | `pk_places` | `UNIQUE places USING btree (id)` |
| places | `uq_places_provider_place` | `UNIQUE places USING btree (provider_place_id) WHERE ((provider_place_id IS NOT NULL) AND (deleted_at IS NULL))` |
| places | `uq_places_type_code` | `UNIQUE places USING btree (place_type, code) WHERE ((code IS NOT NULL) AND (deleted_at IS NULL))` |
| policy_definitions | `pk_policy_definitions` | `UNIQUE policy_definitions USING btree (id)` |
| policy_definitions | `uq_policy_definitions_code` | `UNIQUE policy_definitions USING btree (code)` |
| policy_versions | `ex_policy_versions_no_overlap_published` | `policy_versions USING gist (policy_definition_id, validity) WHERE (status = 'published'::text)` |
| policy_versions | `ix_policy_versions_published_by_fk` | `policy_versions USING btree (published_by)` |
| policy_versions | `pk_policy_versions` | `UNIQUE policy_versions USING btree (id)` |
| policy_versions | `uq_policy_versions_definition_version` | `UNIQUE policy_versions USING btree (policy_definition_id, version_number)` |
| pricing_components | `pk_pricing_components` | `UNIQUE pricing_components USING btree (id)` |
| pricing_components | `uq_pricing_components_code` | `UNIQUE pricing_components USING btree (code)` |
| promotion_redemptions | `ix_promotion_redemptions_promotion_status` | `promotion_redemptions USING btree (promotion_id, status)` |
| promotion_redemptions | `ix_promotion_redemptions_user_promotion` | `promotion_redemptions USING btree (user_id, promotion_id) WHERE (status <> 'released'::text)` |
| promotion_redemptions | `pk_promotion_redemptions` | `UNIQUE promotion_redemptions USING btree (id)` |
| promotion_redemptions | `uq_promotion_redemptions_booking_id` | `UNIQUE promotion_redemptions USING btree (booking_id)` |
| promotion_rules | `ix_promotion_rules_promotion` | `promotion_rules USING btree (promotion_id)` |
| promotion_rules | `ix_promotion_rules_route_id_fk` | `promotion_rules USING btree (route_id)` |
| promotion_rules | `ix_promotion_rules_service_area_id_fk` | `promotion_rules USING btree (service_area_id)` |
| promotion_rules | `ix_promotion_rules_service_type_id_fk` | `promotion_rules USING btree (service_type_id)` |
| promotion_rules | `ix_promotion_rules_vehicle_category_id_fk` | `promotion_rules USING btree (vehicle_category_id)` |
| promotion_rules | `pk_promotion_rules` | `UNIQUE promotion_rules USING btree (id)` |
| promotions | `ix_promotions_active_validity` | `promotions USING btree (status, valid_from, valid_until) WHERE (deleted_at IS NULL)` |
| promotions | `pk_promotions` | `UNIQUE promotions USING btree (id)` |
| promotions | `uq_promotions_code_live` | `UNIQUE promotions USING btree (code) WHERE (deleted_at IS NULL)` |
| quote_fare_components | `ix_quote_fare_components_pricing_component_id_fk` | `quote_fare_components USING btree (pricing_component_id)` |
| quote_fare_components | `ix_quote_fare_components_quote_item_id_fk` | `quote_fare_components USING btree (quote_item_id)` |
| quote_fare_components | `ix_quote_fare_components_quote_order` | `quote_fare_components USING btree (quote_id, line_order)` |
| quote_fare_components | `ix_quote_fare_components_tax_rate_id_fk` | `quote_fare_components USING btree (tax_rate_id)` |
| quote_fare_components | `pk_quote_fare_components` | `UNIQUE quote_fare_components USING btree (id)` |
| quote_items | `pk_quote_items` | `UNIQUE quote_items USING btree (id)` |
| quote_items | `uq_quote_items_quote_sequence` | `UNIQUE quote_items USING btree (quote_id, item_sequence)` |
| quote_stops | `ix_quote_stops_place_id_fk` | `quote_stops USING btree (place_id)` |
| quote_stops | `pk_quote_stops` | `UNIQUE quote_stops USING btree (id)` |
| quote_stops | `uq_quote_stops_quote_sequence` | `UNIQUE quote_stops USING btree (quote_id, stop_sequence)` |
| quotes | `ix_quotes_cancellation_policy_version_id_fk` | `quotes USING btree (cancellation_policy_version_id)` |
| quotes | `ix_quotes_expiring` | `quotes USING btree (expires_at) WHERE (status = 'active'::text)` |
| quotes | `ix_quotes_package_id_fk` | `quotes USING btree (package_id)` |
| quotes | `ix_quotes_promotion_id_fk` | `quotes USING btree (promotion_id)` |
| quotes | `ix_quotes_rescheduling_policy_version_id_fk` | `quotes USING btree (rescheduling_policy_version_id)` |
| quotes | `ix_quotes_route_id_fk` | `quotes USING btree (route_id)` |
| quotes | `ix_quotes_search_request_id_fk` | `quotes USING btree (search_request_id)` |
| quotes | `ix_quotes_service_area_id_fk` | `quotes USING btree (service_area_id)` |
| quotes | `ix_quotes_service_type_id_fk` | `quotes USING btree (service_type_id)` |
| quotes | `ix_quotes_tariff_version` | `quotes USING btree (tariff_version_id)` |
| quotes | `ix_quotes_user_status` | `quotes USING btree (user_id, status, created_at DESC)` |
| quotes | `ix_quotes_vehicle_category_id_fk` | `quotes USING btree (vehicle_category_id)` |
| quotes | `pk_quotes` | `UNIQUE quotes USING btree (id)` |
| reconciliation_items | `ix_reconciliation_items_open_items` | `reconciliation_items USING btree (reconciliation_id) WHERE (match_status <> ALL (ARRAY['matched'::text, 'resolved'::text]))` |
| reconciliation_items | `ix_reconciliation_items_payment_txn` | `reconciliation_items USING btree (payment_transaction_id) WHERE (payment_transaction_id IS NOT NULL)` |
| reconciliation_items | `ix_reconciliation_items_refund_txn` | `reconciliation_items USING btree (refund_transaction_id) WHERE (refund_transaction_id IS NOT NULL)` |
| reconciliation_items | `ix_reconciliation_items_resolved_by_fk` | `reconciliation_items USING btree (resolved_by)` |
| reconciliation_items | `pk_reconciliation_items` | `UNIQUE reconciliation_items USING btree (id)` |
| reconciliation_items | `uq_reconciliation_items_run_reference` | `UNIQUE reconciliation_items USING btree (reconciliation_id, provider_reference)` |
| refresh_tokens | `ix_refresh_tokens_expires` | `refresh_tokens USING btree (expires_at) WHERE ((used_at IS NULL) AND (revoked_at IS NULL))` |
| refresh_tokens | `ix_refresh_tokens_parent_token_id_fk` | `refresh_tokens USING btree (parent_token_id)` |
| refresh_tokens | `ix_refresh_tokens_replaced_by_token_id_fk` | `refresh_tokens USING btree (replaced_by_token_id)` |
| refresh_tokens | `pk_refresh_tokens` | `UNIQUE refresh_tokens USING btree (id)` |
| refresh_tokens | `uq_refresh_tokens_one_live_per_session` | `UNIQUE refresh_tokens USING btree (session_id) WHERE ((used_at IS NULL) AND (revoked_at IS NULL))` |
| refresh_tokens | `uq_refresh_tokens_token_hash` | `UNIQUE refresh_tokens USING btree (token_hash)` |
| refund_status_history | `ix_refund_status_history_actor_user_id_fk` | `refund_status_history USING btree (actor_user_id)` |
| refund_status_history | `ix_refund_status_history_parent_time` | `refund_status_history USING btree (refund_id, occurred_at)` |
| refund_status_history | `pk_refund_status_history` | `UNIQUE refund_status_history USING btree (id)` |
| refund_transactions | `ix_refund_transactions_refund` | `refund_transactions USING btree (refund_id)` |
| refund_transactions | `pk_refund_transactions` | `UNIQUE refund_transactions USING btree (id)` |
| refund_transactions | `uq_refund_transactions_provider_refund` | `UNIQUE refund_transactions USING btree (provider, provider_refund_id) WHERE (provider_refund_id IS NOT NULL)` |
| refunds | `ix_refunds_approved_by_fk` | `refunds USING btree (approved_by)` |
| refunds | `ix_refunds_booking` | `refunds USING btree (booking_id)` |
| refunds | `ix_refunds_cancellation_id_fk` | `refunds USING btree (cancellation_id)` |
| refunds | `ix_refunds_change_request_id_fk` | `refunds USING btree (change_request_id)` |
| refunds | `ix_refunds_pending` | `refunds USING btree (status, created_at) WHERE (status = ANY (ARRAY['requested'::text, 'approved'::text, 'processing'::text]))` |
| refunds | `ix_refunds_requested_by_fk` | `refunds USING btree (requested_by)` |
| refunds | `pk_refunds` | `UNIQUE refunds USING btree (id)` |
| refunds | `uq_refunds_one_active_per_cancellation_payment` | `UNIQUE refunds USING btree (payment_transaction_id, cancellation_id) WHERE ((cancellation_id IS NOT NULL) AND (status <> ALL (ARRAY['rejected'::text, 'failed'::text])))` |
| rescheduling_policy_rules | `ex_rescheduling_policy_rules_no_overlapping_tiers` | `rescheduling_policy_rules USING gist (policy_version_id, hours_range)` |
| rescheduling_policy_rules | `ix_rescheduling_policy_rules_policy_version_id_fk` | `rescheduling_policy_rules USING btree (policy_version_id)` |
| rescheduling_policy_rules | `pk_rescheduling_policy_rules` | `UNIQUE rescheduling_policy_rules USING btree (id)` |
| review_moderation_history | `ix_review_moderation_history_actor_user_id_fk` | `review_moderation_history USING btree (actor_user_id)` |
| review_moderation_history | `ix_review_moderation_history_parent_time` | `review_moderation_history USING btree (review_id, occurred_at)` |
| review_moderation_history | `pk_review_moderation_history` | `UNIQUE review_moderation_history USING btree (id)` |
| review_responses | `ix_review_responses_responder_user_id_fk` | `review_responses USING btree (responder_user_id)` |
| review_responses | `ix_review_responses_review` | `review_responses USING btree (review_id)` |
| review_responses | `pk_review_responses` | `UNIQUE review_responses USING btree (id)` |
| reviews | `ix_reviews_driver_published` | `reviews USING btree (driver_id, created_at DESC) WHERE ((driver_id IS NOT NULL) AND (status = 'published'::text) AND (deleted_at IS NULL))` |
| reviews | `ix_reviews_moderation` | `reviews USING btree (created_at) WHERE (status = 'pending'::text)` |
| reviews | `ix_reviews_reviewer_user_id_fk` | `reviews USING btree (reviewer_user_id)` |
| reviews | `ix_reviews_trip_id_fk` | `reviews USING btree (trip_id)` |
| reviews | `pk_reviews` | `UNIQUE reviews USING btree (id)` |
| reviews | `uq_reviews_one_per_booking_reviewer_target` | `UNIQUE reviews USING btree (booking_id, reviewer_user_id, review_target)` |
| role_permissions | `ix_role_permissions_permission` | `role_permissions USING btree (permission_id)` |
| role_permissions | `pk_role_permissions` | `UNIQUE role_permissions USING btree (role_id, permission_id)` |
| roles | `pk_roles` | `UNIQUE roles USING btree (id)` |
| roles | `uq_roles_code` | `UNIQUE roles USING btree (code)` |
| route_stops | `ix_route_stops_place` | `route_stops USING btree (place_id)` |
| route_stops | `pk_route_stops` | `UNIQUE route_stops USING btree (id)` |
| route_stops | `uq_route_stops_route_place` | `UNIQUE route_stops USING btree (route_id, place_id)` |
| route_stops | `uq_route_stops_route_sequence` | `UNIQUE route_stops USING btree (route_id, stop_sequence)` |
| routes | `ix_routes_destination` | `routes USING btree (destination_place_id)` |
| routes | `ix_routes_service_type_id_fk` | `routes USING btree (service_type_id)` |
| routes | `pk_routes` | `UNIQUE routes USING btree (id)` |
| routes | `uq_routes_active_pair` | `UNIQUE routes USING btree (origin_place_id, destination_place_id, COALESCE(service_type_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE ((status = 'active'::text) AND (deleted_at IS NULL))` |
| safety_incident_events | `ix_safety_incident_events_actor_user_id_fk` | `safety_incident_events USING btree (actor_user_id)` |
| safety_incident_events | `ix_safety_incident_events_incident_time` | `safety_incident_events USING btree (safety_incident_id, occurred_at)` |
| safety_incident_events | `pk_safety_incident_events` | `UNIQUE safety_incident_events USING btree (id)` |
| safety_incidents | `gx_safety_incidents_location` | `safety_incidents USING gist (location) WHERE (location IS NOT NULL)` |
| safety_incidents | `ix_safety_incidents_acknowledged_by_fk` | `safety_incidents USING btree (acknowledged_by)` |
| safety_incidents | `ix_safety_incidents_active` | `safety_incidents USING btree (severity, created_at) WHERE (status = ANY (ARRAY['open'::text, 'acknowledged'::text, 'in_progress'::text]))` |
| safety_incidents | `ix_safety_incidents_booking_id_fk` | `safety_incidents USING btree (booking_id)` |
| safety_incidents | `ix_safety_incidents_reported_by_fk` | `safety_incidents USING btree (reported_by)` |
| safety_incidents | `ix_safety_incidents_resolved_by_fk` | `safety_incidents USING btree (resolved_by)` |
| safety_incidents | `ix_safety_incidents_trip` | `safety_incidents USING btree (trip_id) WHERE (trip_id IS NOT NULL)` |
| safety_incidents | `pk_safety_incidents` | `UNIQUE safety_incidents USING btree (id)` |
| schema_migrations | `PK_62441bec32630ced9e4cccae336` | `UNIQUE schema_migrations USING btree (id)` |
| search_request_stops | `ix_search_request_stops_place_id_fk` | `search_request_stops USING btree (place_id)` |
| search_request_stops | `pk_search_request_stops` | `UNIQUE search_request_stops USING btree (id)` |
| search_request_stops | `uq_search_request_stops_request_sequence` | `UNIQUE search_request_stops USING btree (search_request_id, stop_sequence)` |
| search_requests | `ix_search_requests_created` | `search_requests USING btree (created_at)` |
| search_requests | `ix_search_requests_drop_place_id_fk` | `search_requests USING btree (drop_place_id)` |
| search_requests | `ix_search_requests_pickup_place_id_fk` | `search_requests USING btree (pickup_place_id)` |
| search_requests | `ix_search_requests_service_area_id_fk` | `search_requests USING btree (service_area_id)` |
| search_requests | `ix_search_requests_service_type_id_fk` | `search_requests USING btree (service_type_id)` |
| search_requests | `ix_search_requests_session` | `search_requests USING btree (search_session_id)` |
| search_requests | `ix_search_requests_vehicle_category_id_fk` | `search_requests USING btree (vehicle_category_id)` |
| search_requests | `pk_search_requests` | `UNIQUE search_requests USING btree (id)` |
| search_sessions | `ix_search_sessions_expires` | `search_sessions USING btree (expires_at)` |
| search_sessions | `ix_search_sessions_user_time` | `search_sessions USING btree (user_id, created_at DESC) WHERE (user_id IS NOT NULL)` |
| search_sessions | `pk_search_sessions` | `UNIQUE search_sessions USING btree (id)` |
| service_areas | `gx_service_areas_boundary` | `service_areas USING gist (boundary)` |
| service_areas | `ix_service_areas_city_status` | `service_areas USING btree (city_id, status) WHERE (deleted_at IS NULL)` |
| service_areas | `pk_service_areas` | `UNIQUE service_areas USING btree (id)` |
| service_areas | `uq_service_areas_code` | `UNIQUE service_areas USING btree (code)` |
| service_types | `pk_service_types` | `UNIQUE service_types USING btree (id)` |
| service_types | `uq_service_types_code` | `UNIQUE service_types USING btree (code)` |
| setting_versions | `ex_setting_versions_no_overlap` | `setting_versions USING gist (setting_id, validity)` |
| setting_versions | `ix_setting_versions_changed_by_fk` | `setting_versions USING btree (changed_by)` |
| setting_versions | `pk_setting_versions` | `UNIQUE setting_versions USING btree (id)` |
| setting_versions | `uq_setting_versions_setting_version` | `UNIQUE setting_versions USING btree (setting_id, version_number)` |
| settlement_items | `ix_settlement_items_settlement` | `settlement_items USING btree (settlement_id)` |
| settlement_items | `pk_settlement_items` | `UNIQUE settlement_items USING btree (id)` |
| settlement_items | `uq_settlement_items_driver_earning_once` | `UNIQUE settlement_items USING btree (driver_earning_id) WHERE ((driver_earning_id IS NOT NULL) AND (status = 'active'::text))` |
| settlement_items | `uq_settlement_items_partner_earning_once` | `UNIQUE settlement_items USING btree (fleet_partner_earning_id) WHERE ((fleet_partner_earning_id IS NOT NULL) AND (status = 'active'::text))` |
| settlements | `ix_settlements_approved_by_fk` | `settlements USING btree (approved_by)` |
| settlements | `ix_settlements_created_by_fk` | `settlements USING btree (created_by)` |
| settlements | `ix_settlements_driver` | `settlements USING btree (driver_id, status) WHERE (driver_id IS NOT NULL)` |
| settlements | `ix_settlements_open` | `settlements USING btree (status, created_at) WHERE (status = ANY (ARRAY['draft'::text, 'approved'::text]))` |
| settlements | `ix_settlements_partner` | `settlements USING btree (fleet_partner_id, status) WHERE (fleet_partner_id IS NOT NULL)` |
| settlements | `pk_settlements` | `UNIQUE settlements USING btree (id)` |
| settlements | `uq_settlements_settlement_reference` | `UNIQUE settlements USING btree (settlement_reference)` |
| sos_alerts | `ix_sos_alerts_acknowledged_by_fk` | `sos_alerts USING btree (acknowledged_by)` |
| sos_alerts | `ix_sos_alerts_booking_id_fk` | `sos_alerts USING btree (booking_id)` |
| sos_alerts | `ix_sos_alerts_open` | `sos_alerts USING btree (triggered_at) WHERE (status = ANY (ARRAY['triggered'::text, 'acknowledged'::text]))` |
| sos_alerts | `ix_sos_alerts_safety_incident_id_fk` | `sos_alerts USING btree (safety_incident_id)` |
| sos_alerts | `ix_sos_alerts_trip_id_fk` | `sos_alerts USING btree (trip_id)` |
| sos_alerts | `ix_sos_alerts_user_time` | `sos_alerts USING btree (user_id, triggered_at DESC)` |
| sos_alerts | `pk_sos_alerts` | `UNIQUE sos_alerts USING btree (id)` |
| sos_alerts | `uq_sos_alerts_one_open_per_user_trip` | `UNIQUE sos_alerts USING btree (user_id, COALESCE(trip_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE (status = ANY (ARRAY['triggered'::text, 'acknowledged'::text]))` |
| spatial_ref_sys | `spatial_ref_sys_pkey` | `UNIQUE spatial_ref_sys USING btree (srid)` |
| states | `pk_states` | `UNIQUE states USING btree (id)` |
| states | `uq_states_country_name` | `UNIQUE states USING btree (country_id, name)` |
| stored_files | `ix_stored_files_category_status` | `stored_files USING btree (category, scan_status) WHERE (deleted_at IS NULL)` |
| stored_files | `ix_stored_files_expiry` | `stored_files USING btree (retention_until) WHERE ((retention_until IS NOT NULL) AND (deleted_at IS NULL))` |
| stored_files | `ix_stored_files_scan_due` | `stored_files USING btree (scan_next_attempt_at) WHERE ((scan_status = ANY (ARRAY['pending'::text, 'failed'::text])) AND (deleted_at IS NULL))` |
| stored_files | `ix_stored_files_sha256` | `stored_files USING btree (sha256)` |
| stored_files | `ix_stored_files_uploader_time` | `stored_files USING btree (uploaded_by, created_at DESC) WHERE (uploaded_by IS NOT NULL)` |
| stored_files | `pk_stored_files` | `UNIQUE stored_files USING btree (id)` |
| stored_files | `uq_stored_files_location` | `UNIQUE stored_files USING btree (storage_provider, storage_key)` |
| support_categories | `pk_support_categories` | `UNIQUE support_categories USING btree (id)` |
| support_categories | `uq_support_categories_code` | `UNIQUE support_categories USING btree (code)` |
| support_ticket_assignments | `ix_support_ticket_assignments_assigned_by_fk` | `support_ticket_assignments USING btree (assigned_by)` |
| support_ticket_assignments | `ix_support_ticket_assignments_assignee_active` | `support_ticket_assignments USING btree (assigned_to) WHERE (unassigned_at IS NULL)` |
| support_ticket_assignments | `pk_support_ticket_assignments` | `UNIQUE support_ticket_assignments USING btree (id)` |
| support_ticket_assignments | `uq_support_ticket_assignments_one_active_per_ticket` | `UNIQUE support_ticket_assignments USING btree (ticket_id) WHERE (unassigned_at IS NULL)` |
| support_ticket_attachments | `ix_support_ticket_attachments_file` | `support_ticket_attachments USING btree (file_id)` |
| support_ticket_attachments | `ix_support_ticket_attachments_message_id_fk` | `support_ticket_attachments USING btree (message_id)` |
| support_ticket_attachments | `ix_support_ticket_attachments_uploaded_by_fk` | `support_ticket_attachments USING btree (uploaded_by)` |
| support_ticket_attachments | `pk_support_ticket_attachments` | `UNIQUE support_ticket_attachments USING btree (id)` |
| support_ticket_attachments | `uq_support_ticket_attachments_ticket_file` | `UNIQUE support_ticket_attachments USING btree (ticket_id, file_id)` |
| support_ticket_messages | `ix_support_ticket_messages_author_user_id_fk` | `support_ticket_messages USING btree (author_user_id)` |
| support_ticket_messages | `ix_support_ticket_messages_ticket_time` | `support_ticket_messages USING btree (ticket_id, created_at)` |
| support_ticket_messages | `pk_support_ticket_messages` | `UNIQUE support_ticket_messages USING btree (id)` |
| support_ticket_status_history | `ix_support_ticket_status_history_actor_user_id_fk` | `support_ticket_status_history USING btree (actor_user_id)` |
| support_ticket_status_history | `ix_support_ticket_status_history_parent_time` | `support_ticket_status_history USING btree (ticket_id, occurred_at)` |
| support_ticket_status_history | `pk_support_ticket_status_history` | `UNIQUE support_ticket_status_history USING btree (id)` |
| support_tickets | `ix_support_tickets_assignee` | `support_tickets USING btree (assigned_to, status) WHERE (assigned_to IS NOT NULL)` |
| support_tickets | `ix_support_tickets_booking` | `support_tickets USING btree (booking_id) WHERE (booking_id IS NOT NULL)` |
| support_tickets | `ix_support_tickets_category_id_fk` | `support_tickets USING btree (category_id)` |
| support_tickets | `ix_support_tickets_payment_order_id_fk` | `support_tickets USING btree (payment_order_id)` |
| support_tickets | `ix_support_tickets_queue` | `support_tickets USING btree (status, priority, sla_due_at) WHERE (status <> ALL (ARRAY['resolved'::text, 'closed'::text]))` |
| support_tickets | `ix_support_tickets_requester_time` | `support_tickets USING btree (requester_user_id, created_at DESC)` |
| support_tickets | `ix_support_tickets_trip_id_fk` | `support_tickets USING btree (trip_id)` |
| support_tickets | `pk_support_tickets` | `UNIQUE support_tickets USING btree (id)` |
| support_tickets | `uq_support_tickets_ticket_number` | `UNIQUE support_tickets USING btree (ticket_number)` |
| surcharge_rules | `ix_surcharge_rules_pricing_component_id_fk` | `surcharge_rules USING btree (pricing_component_id)` |
| surcharge_rules | `ix_surcharge_rules_scope` | `surcharge_rules USING btree (service_area_id, service_type_id, vehicle_category_id, status) WHERE (deleted_at IS NULL)` |
| surcharge_rules | `ix_surcharge_rules_service_type_id_fk` | `surcharge_rules USING btree (service_type_id)` |
| surcharge_rules | `ix_surcharge_rules_vehicle_category_id_fk` | `surcharge_rules USING btree (vehicle_category_id)` |
| surcharge_rules | `pk_surcharge_rules` | `UNIQUE surcharge_rules USING btree (id)` |
| surcharge_rules | `uq_surcharge_rules_code` | `UNIQUE surcharge_rules USING btree (code)` |
| system_settings | `ix_system_settings_service_area_id_fk` | `system_settings USING btree (service_area_id)` |
| system_settings | `pk_system_settings` | `UNIQUE system_settings USING btree (id)` |
| system_settings | `uq_system_settings_key_scope` | `UNIQUE system_settings USING btree (setting_key, COALESCE(service_area_id, '00000000-0000-0000-0000-000000000000'::uuid))` |
| tariff_plans | `ix_tariff_plans_applicability` | `tariff_plans USING btree (service_type_id, service_area_id, vehicle_category_id, route_id, package_id) WHERE (deleted_at IS NULL)` |
| tariff_plans | `ix_tariff_plans_category` | `tariff_plans USING btree (vehicle_category_id) WHERE (vehicle_category_id IS NOT NULL)` |
| tariff_plans | `ix_tariff_plans_package` | `tariff_plans USING btree (package_id) WHERE (package_id IS NOT NULL)` |
| tariff_plans | `ix_tariff_plans_route` | `tariff_plans USING btree (route_id) WHERE (route_id IS NOT NULL)` |
| tariff_plans | `ix_tariff_plans_service_area_id_fk` | `tariff_plans USING btree (service_area_id)` |
| tariff_plans | `pk_tariff_plans` | `UNIQUE tariff_plans USING btree (id)` |
| tariff_plans | `uq_tariff_plans_active_envelope` | `UNIQUE tariff_plans USING btree (service_type_id, COALESCE(service_area_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(vehicle_category_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(route_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(package_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE ((status = 'active'::text) AND (deleted_at IS NULL))` |
| tariff_plans | `uq_tariff_plans_code` | `UNIQUE tariff_plans USING btree (code)` |
| tariff_rules | `ix_tariff_rules_pricing_component_id_fk` | `tariff_rules USING btree (pricing_component_id)` |
| tariff_rules | `ix_tariff_rules_version_priority` | `tariff_rules USING btree (tariff_version_id, priority)` |
| tariff_rules | `pk_tariff_rules` | `UNIQUE tariff_rules USING btree (id)` |
| tariff_versions | `ex_tariff_versions_no_overlap_published` | `tariff_versions USING gist (tariff_plan_id, validity) WHERE (status = 'published'::text)` |
| tariff_versions | `ix_tariff_versions_plan_status` | `tariff_versions USING btree (tariff_plan_id, status, effective_from)` |
| tariff_versions | `ix_tariff_versions_published_by_fk` | `tariff_versions USING btree (published_by)` |
| tariff_versions | `pk_tariff_versions` | `UNIQUE tariff_versions USING btree (id)` |
| tariff_versions | `uq_tariff_versions_plan_version` | `UNIQUE tariff_versions USING btree (tariff_plan_id, version_number)` |
| tax_policy_versions | `ex_tax_policy_versions_no_overlap_published` | `tax_policy_versions USING gist (validity) WHERE (status = 'published'::text)` |
| tax_policy_versions | `ix_tax_policy_versions_created_by_fk` | `tax_policy_versions USING btree (created_by)` |
| tax_policy_versions | `ix_tax_policy_versions_published_by_fk` | `tax_policy_versions USING btree (published_by)` |
| tax_policy_versions | `ix_tax_policy_versions_supplier_billing_profile_id_fk` | `tax_policy_versions USING btree (supplier_billing_profile_id)` |
| tax_policy_versions | `pk_tax_policy_versions` | `UNIQUE tax_policy_versions USING btree (id)` |
| tax_policy_versions | `uq_tax_policy_versions_version_number` | `UNIQUE tax_policy_versions USING btree (version_number)` |
| tax_rates | `ex_tax_rates_no_overlap_active` | `tax_rates USING gist (code, validity) WHERE (status = 'active'::text)` |
| tax_rates | `pk_tax_rates` | `UNIQUE tax_rates USING btree (id)` |
| tax_rates | `uq_tax_rates_code_from` | `UNIQUE tax_rates USING btree (code, effective_from)` |
| tracking_sessions | `ix_tracking_sessions_assignment_id_fk` | `tracking_sessions USING btree (assignment_id)` |
| tracking_sessions | `ix_tracking_sessions_consent_record_id_fk` | `tracking_sessions USING btree (consent_record_id)` |
| tracking_sessions | `ix_tracking_sessions_driver_status` | `tracking_sessions USING btree (driver_id, status)` |
| tracking_sessions | `ix_tracking_sessions_ended_by_fk` | `tracking_sessions USING btree (ended_by)` |
| tracking_sessions | `ix_tracking_sessions_legal_document_id_fk` | `tracking_sessions USING btree (legal_document_id)` |
| tracking_sessions | `ix_tracking_sessions_resume_approved_by_fk` | `tracking_sessions USING btree (resume_approved_by)` |
| tracking_sessions | `ix_tracking_sessions_resumed_from_session_id_fk` | `tracking_sessions USING btree (resumed_from_session_id)` |
| tracking_sessions | `ix_tracking_sessions_vehicle_id_fk` | `tracking_sessions USING btree (vehicle_id)` |
| tracking_sessions | `pk_tracking_sessions` | `UNIQUE tracking_sessions USING btree (id)` |
| tracking_sessions | `uq_tracking_sessions_binding` | `UNIQUE tracking_sessions USING btree (id, trip_id, driver_id, assignment_id, vehicle_id)` |
| tracking_sessions | `uq_tracking_sessions_one_active_per_driver` | `UNIQUE tracking_sessions USING btree (driver_id) WHERE (status = 'active'::text)` |
| tracking_sessions | `uq_tracking_sessions_one_active_per_trip` | `UNIQUE tracking_sessions USING btree (trip_id) WHERE (status = 'active'::text)` |
| travel_packages | `ix_travel_packages_area_category_status` | `travel_packages USING btree (service_area_id, vehicle_category_id, status) WHERE (deleted_at IS NULL)` |
| travel_packages | `ix_travel_packages_service_type_id_fk` | `travel_packages USING btree (service_type_id)` |
| travel_packages | `ix_travel_packages_vehicle_category_id_fk` | `travel_packages USING btree (vehicle_category_id)` |
| travel_packages | `pk_travel_packages` | `UNIQUE travel_packages USING btree (id)` |
| travel_packages | `uq_travel_packages_code` | `UNIQUE travel_packages USING btree (code)` |
| trip_completion_records | `ix_trip_completion_records_completed_by_fk` | `trip_completion_records USING btree (completed_by)` |
| trip_completion_records | `pk_trip_completion_records` | `UNIQUE trip_completion_records USING btree (id)` |
| trip_completion_records | `uq_trip_completion_records_completion_idempotency_key` | `UNIQUE trip_completion_records USING btree (completion_idempotency_key)` |
| trip_completion_records | `uq_trip_completion_records_trip_id` | `UNIQUE trip_completion_records USING btree (trip_id)` |
| trip_events | `ix_trip_events_trip_time` | `trip_events USING btree (trip_id, occurred_at)` |
| trip_events | `pk_trip_events` | `UNIQUE trip_events USING btree (id)` |
| trip_events | `uq_trip_events_driver_client_event` | `UNIQUE trip_events USING btree (driver_id, client_event_id) WHERE (client_event_id IS NOT NULL)` |
| trip_expenses | `ix_trip_expenses_added_by_fk` | `trip_expenses USING btree (added_by)` |
| trip_expenses | `ix_trip_expenses_approved_by_fk` | `trip_expenses USING btree (approved_by)` |
| trip_expenses | `ix_trip_expenses_receipt_file_id_fk` | `trip_expenses USING btree (receipt_file_id)` |
| trip_expenses | `ix_trip_expenses_trip_status` | `trip_expenses USING btree (trip_id, status)` |
| trip_expenses | `pk_trip_expenses` | `UNIQUE trip_expenses USING btree (id)` |
| trip_status_history | `ix_trip_status_history_actor_user_id_fk` | `trip_status_history USING btree (actor_user_id)` |
| trip_status_history | `ix_trip_status_history_parent_time` | `trip_status_history USING btree (trip_id, occurred_at)` |
| trip_status_history | `pk_trip_status_history` | `UNIQUE trip_status_history USING btree (id)` |
| trip_stops | `ix_trip_stops_booking_stop_id_fk` | `trip_stops USING btree (booking_stop_id)` |
| trip_stops | `pk_trip_stops` | `UNIQUE trip_stops USING btree (id)` |
| trip_stops | `uq_trip_stops_trip_sequence` | `UNIQUE trip_stops USING btree (trip_id, stop_sequence)` |
| trips | `ix_trips_assignment` | `trips USING btree (current_assignment_id) WHERE (current_assignment_id IS NOT NULL)` |
| trips | `ix_trips_status_schedule` | `trips USING btree (trip_status, scheduled_start_at) WHERE (trip_status <> ALL (ARRAY['completed'::text, 'cancelled'::text, 'no_show'::text]))` |
| trips | `pk_trips` | `UNIQUE trips USING btree (id)` |
| trips | `uq_trips_booking_id` | `UNIQUE trips USING btree (booking_id)` |
| user_credentials | `pk_user_credentials` | `UNIQUE user_credentials USING btree (user_id)` |
| user_mfa | `pk_user_mfa` | `UNIQUE user_mfa USING btree (id)` |
| user_mfa | `uq_user_mfa_user_id` | `UNIQUE user_mfa USING btree (user_id)` |
| user_roles | `ix_user_roles_granted_by_fk` | `user_roles USING btree (granted_by)` |
| user_roles | `ix_user_roles_partner_id_fk` | `user_roles USING btree (partner_id)` |
| user_roles | `ix_user_roles_revoked_by_fk` | `user_roles USING btree (revoked_by)` |
| user_roles | `ix_user_roles_role_active` | `user_roles USING btree (role_id) WHERE (revoked_at IS NULL)` |
| user_roles | `pk_user_roles` | `UNIQUE user_roles USING btree (id)` |
| user_roles | `uq_user_roles_active_assignment` | `UNIQUE user_roles USING btree (user_id, role_id, COALESCE(partner_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE (revoked_at IS NULL)` |
| user_sessions | `ix_user_sessions_expires` | `user_sessions USING btree (expires_at) WHERE (revoked_at IS NULL)` |
| user_sessions | `ix_user_sessions_user_active` | `user_sessions USING btree (user_id, last_activity_at) WHERE (revoked_at IS NULL)` |
| user_sessions | `pk_user_sessions` | `UNIQUE user_sessions USING btree (id)` |
| user_sessions | `uq_user_sessions_refresh_token_family_id` | `UNIQUE user_sessions USING btree (refresh_token_family_id)` |
| users | `ix_users_provisioned_by_fk` | `users USING btree (provisioned_by)` |
| users | `ix_users_type_status` | `users USING btree (account_type, status) WHERE (deleted_at IS NULL)` |
| users | `pk_users` | `UNIQUE users USING btree (id)` |
| users | `uq_users_email_live` | `UNIQUE users USING btree (email) WHERE ((email IS NOT NULL) AND (deleted_at IS NULL))` |
| users | `uq_users_mobile_live` | `UNIQUE users USING btree (mobile_e164) WHERE ((mobile_e164 IS NOT NULL) AND (deleted_at IS NULL))` |
| vehicle_categories | `ix_vehicle_categories_capacity` | `vehicle_categories USING btree (passenger_capacity)` |
| vehicle_categories | `ix_vehicle_categories_image_file_id_fk` | `vehicle_categories USING btree (image_file_id)` |
| vehicle_categories | `ix_vehicle_categories_status_order` | `vehicle_categories USING btree (status, display_order) WHERE (deleted_at IS NULL)` |
| vehicle_categories | `pk_vehicle_categories` | `UNIQUE vehicle_categories USING btree (id)` |
| vehicle_categories | `uq_vehicle_categories_code` | `UNIQUE vehicle_categories USING btree (code)` |
| vehicle_category_features | `pk_vehicle_category_features` | `UNIQUE vehicle_category_features USING btree (id)` |
| vehicle_category_features | `uq_vehicle_category_features_category_feature` | `UNIQUE vehicle_category_features USING btree (vehicle_category_id, feature_code)` |
| vehicle_document_policies | `ex_vehicle_document_policies_one_active_per_scope_period` | `vehicle_document_policies USING gist (scope_key, validity) WHERE (status = 'active'::text)` |
| vehicle_document_policies | `ix_vehicle_document_policies_approved_by_fk` | `vehicle_document_policies USING btree (approved_by)` |
| vehicle_document_policies | `ix_vehicle_document_policies_city_id_fk` | `vehicle_document_policies USING btree (city_id)` |
| vehicle_document_policies | `ix_vehicle_document_policies_lookup` | `vehicle_document_policies USING btree (document_type_id, status)` |
| vehicle_document_policies | `ix_vehicle_document_policies_state_id_fk` | `vehicle_document_policies USING btree (state_id)` |
| vehicle_document_policies | `ix_vehicle_document_policies_vehicle_category_id_fk` | `vehicle_document_policies USING btree (vehicle_category_id)` |
| vehicle_document_policies | `pk_vehicle_document_policies` | `UNIQUE vehicle_document_policies USING btree (id)` |
| vehicle_documents | `ix_vehicle_documents_document_type_id_fk` | `vehicle_documents USING btree (document_type_id)` |
| vehicle_documents | `ix_vehicle_documents_expiry` | `vehicle_documents USING btree (expires_on) WHERE ((status = 'approved'::text) AND (expires_on IS NOT NULL))` |
| vehicle_documents | `ix_vehicle_documents_owner_status` | `vehicle_documents USING btree (vehicle_id, status)` |
| vehicle_documents | `ix_vehicle_documents_reviewed_by_fk` | `vehicle_documents USING btree (reviewed_by)` |
| vehicle_documents | `pk_vehicle_documents` | `UNIQUE vehicle_documents USING btree (id)` |
| vehicle_documents | `uq_vehicle_documents_file` | `UNIQUE vehicle_documents USING btree (file_id)` |
| vehicle_documents | `uq_vehicle_documents_one_approved_per_type` | `UNIQUE vehicle_documents USING btree (vehicle_id, document_type_id) WHERE (status = 'approved'::text)` |
| vehicle_maintenance_records | `ix_vehicle_maintenance_records_created_by_fk` | `vehicle_maintenance_records USING btree (created_by)` |
| vehicle_maintenance_records | `ix_vehicle_maintenance_records_schedule` | `vehicle_maintenance_records USING btree (scheduled_start) WHERE (status = ANY (ARRAY['scheduled'::text, 'in_progress'::text]))` |
| vehicle_maintenance_records | `ix_vehicle_maintenance_records_vehicle_status` | `vehicle_maintenance_records USING btree (vehicle_id, status)` |
| vehicle_maintenance_records | `pk_vehicle_maintenance_records` | `UNIQUE vehicle_maintenance_records USING btree (id)` |
| vehicle_photos | `ix_vehicle_photos_vehicle_order` | `vehicle_photos USING btree (vehicle_id, "position")` |
| vehicle_photos | `pk_vehicle_photos` | `UNIQUE vehicle_photos USING btree (id)` |
| vehicle_photos | `uq_vehicle_photos_file_id` | `UNIQUE vehicle_photos USING btree (file_id)` |
| vehicle_photos | `uq_vehicle_photos_one_primary_per_vehicle` | `UNIQUE vehicle_photos USING btree (vehicle_id) WHERE is_primary` |
| vehicle_status_history | `ix_vehicle_status_history_changed_by_fk` | `vehicle_status_history USING btree (changed_by)` |
| vehicle_status_history | `ix_vehicle_status_history_vehicle_time` | `vehicle_status_history USING btree (vehicle_id, occurred_at DESC)` |
| vehicle_status_history | `pk_vehicle_status_history` | `UNIQUE vehicle_status_history USING btree (id)` |
| vehicles | `ix_vehicles_area_category_status` | `vehicles USING btree (service_area_id, vehicle_category_id, status) WHERE (deleted_at IS NULL)` |
| vehicles | `ix_vehicles_partner_status` | `vehicles USING btree (fleet_partner_id, status) WHERE (deleted_at IS NULL)` |
| vehicles | `ix_vehicles_primary_photo_file_id_fk` | `vehicles USING btree (primary_photo_file_id)` |
| vehicles | `ix_vehicles_vehicle_category_id_fk` | `vehicles USING btree (vehicle_category_id)` |
| vehicles | `pk_vehicles` | `UNIQUE vehicles USING btree (id)` |
| vehicles | `uq_vehicles_registration_live` | `UNIQUE vehicles USING btree (registration_number) WHERE (deleted_at IS NULL)` |
| webhook_events | `ix_webhook_events_pending` | `webhook_events USING btree (received_at) WHERE (processing_status = ANY (ARRAY['received'::text, 'failed'::text, 'parked'::text]))` |
| webhook_events | `pk_webhook_events` | `UNIQUE webhook_events USING btree (id)` |
| webhook_events | `uq_webhook_events_provider_event` | `UNIQUE webhook_events USING btree (provider, event_id)` |
