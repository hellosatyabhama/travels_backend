# Constraints and invariants

_Generated counts: 180 primary keys, 440 foreign keys, 699 checks, 17 exclusion constraints, 251 triggers, 75 functions._

## Exclusion constraints

- `availability_blocks.ex_availability_blocks_no_overlap`: `EXCLUDE USING gist (resource_id WITH =, COALESCE(booking_id, id) WITH <>, period WITH &&) WHERE ((status = 'active'::text))`
- `booking_assignments.ex_booking_assignments_driver_no_overlap`: `EXCLUDE USING gist (driver_id WITH =, period WITH &&) WHERE ((status = ANY (ARRAY['offered'::text, 'accepted'::text])))`
- `booking_assignments.ex_booking_assignments_vehicle_no_overlap`: `EXCLUDE USING gist (vehicle_id WITH =, period WITH &&) WHERE ((status = ANY (ARRAY['offered'::text, 'accepted'::text])))`
- `cancellation_policy_rules.ex_cancellation_policy_rules_no_overlapping_tiers`: `EXCLUDE USING gist (policy_version_id WITH =, hours_range WITH &&)`
- `commission_versions.ex_commission_versions_no_overlap_published`: `EXCLUDE USING gist (commission_rule_id WITH =, validity WITH &&) WHERE ((status = 'published'::text))`
- `driver_availability.ex_driver_availability_one_window_per_day`: `EXCLUDE USING gist (driver_id WITH =, day_of_week WITH =, validity WITH &&)`
- `driver_vehicle_assignments.ex_driver_vehicle_assignments_driver_no_overlap`: `EXCLUDE USING gist (driver_id WITH =, valid_during WITH &&) WHERE ((status = 'active'::text))`
- `driver_vehicle_assignments.ex_driver_vehicle_assignments_vehicle_no_overlap`: `EXCLUDE USING gist (vehicle_id WITH =, valid_during WITH &&) WHERE ((status = 'active'::text))`
- `legal_documents.ex_legal_documents_no_overlapping_published`: `EXCLUDE USING gist (doc_type WITH =, language WITH =, tstzrange(effective_from, effective_until, '[)'::text) WITH &&) WHERE ((status = 'published'::text))`
- `licence_vehicle_class_rules.ex_licence_vehicle_class_rules_one_active_per_pair_period`: `EXCLUDE USING gist (scope_key WITH =, validity WITH &&) WHERE ((status = 'active'::text))`
- `policy_versions.ex_policy_versions_no_overlap_published`: `EXCLUDE USING gist (policy_definition_id WITH =, validity WITH &&) WHERE ((status = 'published'::text))`
- `rescheduling_policy_rules.ex_rescheduling_policy_rules_no_overlapping_tiers`: `EXCLUDE USING gist (policy_version_id WITH =, hours_range WITH &&)`
- `setting_versions.ex_setting_versions_no_overlap`: `EXCLUDE USING gist (setting_id WITH =, validity WITH &&)`
- `tariff_versions.ex_tariff_versions_no_overlap_published`: `EXCLUDE USING gist (tariff_plan_id WITH =, validity WITH &&) WHERE ((status = 'published'::text))`
- `tax_policy_versions.ex_tax_policy_versions_no_overlap_published`: `EXCLUDE USING gist (validity WITH &&) WHERE ((status = 'published'::text))`
- `tax_rates.ex_tax_rates_no_overlap_active`: `EXCLUDE USING gist (code WITH =, validity WITH &&) WHERE ((status = 'active'::text))`
- `vehicle_document_policies.ex_vehicle_document_policies_one_active_per_scope_period`: `EXCLUDE USING gist (scope_key WITH =, validity WITH &&) WHERE ((status = 'active'::text))`

## Triggers

| Table | Trigger |
|---|---|
| account_deletion_requests | `trg_account_deletion_requests_updated_at` |
| administrative_notes | `trg_administrative_notes_append_only` |
| assignment_status_history | `trg_assignment_status_history_append_only` |
| audit_logs | `trg_audit_logs_append_only` |
| authentication_events | `trg_authentication_events_append_only` |
| auth_identities | `trg_auth_identities_check` |
| auth_identities | `trg_auth_identities_immutable` |
| auth_identities | `trg_auth_identities_updated_at` |
| availability_blocks | `trg_availability_blocks_updated_at` |
| billing_profiles | `trg_billing_profiles_updated_at` |
| booking_adjustments | `trg_booking_adjustments_append_only` |
| booking_assignments | `trg_booking_assignments_eligibility` |
| booking_assignments | `trg_booking_assignments_end_tracking` |
| booking_assignments | `trg_booking_assignments_transition` |
| booking_assignments | `trg_booking_assignments_updated_at` |
| booking_cancellations | `trg_booking_cancellations_updated_at` |
| booking_change_history | `trg_booking_change_history_append_only` |
| booking_change_items | `trg_booking_change_items_append_only` |
| booking_change_requests | `trg_booking_change_requests_updated_at` |
| booking_contacts | `trg_booking_contacts_updated_at` |
| booking_fare_components | `trg_booking_fare_components_append_only` |
| booking_notes | `trg_booking_notes_append_only` |
| booking_passengers | `trg_booking_passengers_updated_at` |
| booking_policy_snapshots | `trg_booking_policy_snapshots_append_only` |
| booking_requirements | `trg_booking_requirements_updated_at` |
| booking_reschedule_requests | `trg_booking_reschedule_requests_updated_at` |
| bookings | `trg_bookings_capacity` |
| bookings | `trg_bookings_commercial` |
| bookings | `trg_bookings_fare_totals` |
| bookings | `trg_bookings_match_quote` |
| bookings | `trg_bookings_no_delete` |
| bookings | `trg_bookings_snapshot_immutable` |
| bookings | `trg_bookings_terminal` |
| bookings | `trg_bookings_updated_at` |
| booking_status_history | `trg_booking_status_history_append_only` |
| booking_stops | `trg_booking_stops_updated_at` |
| cancellation_charges | `trg_cancellation_charges_append_only` |
| cancellation_policy_rules | `trg_cancellation_policy_rules_parent_locked` |
| cancellation_policy_rules | `trg_cancellation_policy_rules_updated_at` |
| cities | `trg_cities_updated_at` |
| cms_pages | `trg_cms_pages_updated_at` |
| cms_page_versions | `trg_cms_page_versions_locked` |
| cms_page_versions | `trg_cms_page_versions_updated_at` |
| commission_rules | `trg_commission_rules_updated_at` |
| commission_versions | `trg_commission_versions_locked` |
| commission_versions | `trg_commission_versions_updated_at` |
| consent_records | `trg_consent_records_append_only` |
| countries | `trg_countries_updated_at` |
| credit_note_items | `trg_credit_note_items_append_only` |
| credit_note_items | `trg_credit_note_items_draft_only` |
| credit_notes | `trg_credit_notes_limit` |
| credit_notes | `trg_credit_notes_locked` |
| credit_notes | `trg_credit_notes_no_delete` |
| credit_notes | `trg_credit_notes_updated_at` |
| customer_addresses | `trg_customer_addresses_updated_at` |
| customer_preferences | `trg_customer_preferences_updated_at` |
| customer_profiles | `trg_customer_profiles_updated_at` |
| customer_status_history | `trg_customer_status_history_append_only` |
| device_tokens | `trg_device_tokens_updated_at` |
| dispatch_attempts | `trg_dispatch_attempts_append_only` |
| dispatch_requests | `trg_dispatch_requests_updated_at` |
| document_types | `trg_document_types_updated_at` |
| document_verifications | `trg_document_verifications_append_only` |
| driver_availability | `trg_driver_availability_updated_at` |
| driver_documents | `trg_driver_documents_file_guard` |
| driver_documents | `trg_driver_documents_updated_at` |
| driver_earnings | `trg_driver_earnings_guard` |
| driver_earnings | `trg_driver_earnings_no_delete` |
| driver_earnings | `trg_driver_earnings_updated_at` |
| driver_locations | `trg_driver_locations_event_guard` |
| driver_profiles | `trg_driver_profiles_updated_at` |
| driver_status_history | `trg_driver_status_history_append_only` |
| driver_vehicle_assignments | `trg_driver_vehicle_assignments_default_vehicle` |
| driver_vehicle_assignments | `trg_driver_vehicle_assignments_guard` |
| driver_vehicle_assignments | `trg_driver_vehicle_assignments_updated_at` |
| email_verification_tokens | `trg_email_verification_tokens_check` |
| emergency_contacts | `trg_emergency_contacts_updated_at` |
| enquiries | `trg_enquiries_updated_at` |
| enquiry_status_history | `trg_enquiry_status_history_append_only` |
| file_access_records | `trg_file_access_records_append_only` |
| financial_exceptions | `trg_financial_exceptions_updated_at` |
| financial_journals | `trg_financial_journals_append_only` |
| financial_journals | `trg_financial_journals_shape` |
| financial_ledger_entries | `trg_financial_ledger_entries_append_only` |
| financial_ledger_entries | `trg_financial_ledger_entries_guard` |
| financial_ledger_entries | `trg_ledger_journal_balance` |
| fleet_partner_addresses | `trg_fleet_partner_addresses_updated_at` |
| fleet_partner_documents | `trg_fleet_partner_documents_file_guard` |
| fleet_partner_documents | `trg_fleet_partner_documents_updated_at` |
| fleet_partner_earnings | `trg_fleet_partner_earnings_guard` |
| fleet_partner_earnings | `trg_fleet_partner_earnings_no_delete` |
| fleet_partner_earnings | `trg_fleet_partner_earnings_updated_at` |
| fleet_partners | `trg_fleet_partners_updated_at` |
| fleet_partner_users | `trg_fleet_partner_users_check` |
| fleet_partner_users | `trg_fleet_partner_users_updated_at` |
| inventory_holds | `trg_inventory_holds_updated_at` |
| inventory_pools | `trg_inventory_pools_updated_at` |
| inventory_reservations | `trg_inventory_reservations_updated_at` |
| invoice_items | `trg_invoice_items_append_only` |
| invoice_items | `trg_invoice_items_draft_only` |
| invoices | `trg_invoices_locked` |
| invoices | `trg_invoices_no_delete` |
| invoices | `trg_invoices_transition` |
| invoices | `trg_invoices_updated_at` |
| invoice_sequences | `trg_invoice_sequences_updated_at` |
| invoice_tax_components | `trg_invoice_tax_components_append_only` |
| invoice_tax_components | `trg_invoice_tax_components_draft_only` |
| legal_documents | `trg_legal_documents_locked` |
| legal_documents | `trg_legal_documents_updated_at` |
| licence_vehicle_class_rules | `trg_licence_vehicle_class_rules_updated_at` |
| mfa_reset_events | `trg_mfa_reset_events_append_only` |
| notification_delivery_attempts | `trg_notification_delivery_attempts_updated_at` |
| notification_event_ledger | `trg_notification_event_ledger_updated_at` |
| notification_events | `trg_notification_events_append_only` |
| notification_orchestrator_state | `trg_notification_orchestrator_state_updated_at` |
| notification_preferences | `trg_notification_preferences_updated_at` |
| notifications | `trg_notifications_transition` |
| notifications | `trg_notifications_updated_at` |
| notification_templates | `trg_notification_templates_updated_at` |
| notification_template_versions | `trg_notification_template_versions_locked` |
| notification_template_versions | `trg_notification_template_versions_updated_at` |
| package_exclusions | `trg_package_exclusions_updated_at` |
| package_inclusions | `trg_package_inclusions_updated_at` |
| password_reset_tokens | `trg_password_reset_tokens_check` |
| payment_allocations | `trg_payment_allocations_append_only` |
| payment_allocations | `trg_payment_allocations_check` |
| payment_attempts | `trg_payment_attempts_updated_at` |
| payment_exceptions | `trg_payment_exceptions_guard` |
| payment_exceptions | `trg_payment_exceptions_immutable` |
| payment_exceptions | `trg_payment_exceptions_no_delete` |
| payment_exceptions | `trg_payment_exceptions_updated_at` |
| payment_orders | `trg_payment_orders_immutable` |
| payment_orders | `trg_payment_orders_transition` |
| payment_orders | `trg_payment_orders_updated_at` |
| payment_reconciliations | `trg_payment_reconciliations_updated_at` |
| payment_status_history | `trg_payment_status_history_append_only` |
| payment_transactions | `trg_payment_transactions_immutable` |
| payment_transactions | `trg_payment_transactions_no_delete` |
| payment_transactions | `trg_payment_transactions_transition` |
| payment_transactions | `trg_payment_transactions_updated_at` |
| payout_accounts | `trg_payout_accounts_guard` |
| payout_accounts | `trg_payout_accounts_updated_at` |
| payout_provider_events | `trg_payout_provider_events_append_only` |
| payouts | `trg_payouts_guard` |
| payouts | `trg_payouts_no_delete` |
| payouts | `trg_payouts_release_items` |
| payouts | `trg_payouts_updated_at` |
| payout_status_history | `trg_payout_status_history_append_only` |
| payout_transactions | `trg_payout_transactions_no_delete` |
| payout_transactions | `trg_payout_transactions_updated_at` |
| permissions | `trg_permissions_updated_at` |
| places | `trg_places_updated_at` |
| policy_definitions | `trg_policy_definitions_updated_at` |
| policy_versions | `trg_policy_versions_locked` |
| policy_versions | `trg_policy_versions_updated_at` |
| pricing_components | `trg_pricing_components_updated_at` |
| promotion_redemptions | `trg_promotion_redemptions_limits` |
| promotion_redemptions | `trg_promotion_redemptions_updated_at` |
| promotion_rules | `trg_promotion_rules_updated_at` |
| promotions | `trg_promotions_updated_at` |
| quote_fare_components | `trg_quote_fare_components_append_only` |
| quote_items | `trg_quote_items_append_only` |
| quotes | `trg_quotes_capacity` |
| quotes | `trg_quotes_fare_totals` |
| quotes | `trg_quotes_immutable` |
| quotes | `trg_quotes_no_delete` |
| quotes | `trg_quotes_offerable` |
| quotes | `trg_quotes_updated_at` |
| quote_stops | `trg_quote_stops_append_only` |
| reconciliation_items | `trg_reconciliation_items_updated_at` |
| refunds | `trg_refunds_immutable` |
| refunds | `trg_refunds_limit` |
| refunds | `trg_refunds_no_delete` |
| refunds | `trg_refunds_transition` |
| refunds | `trg_refunds_updated_at` |
| refund_status_history | `trg_refund_status_history_append_only` |
| refund_transactions | `trg_refund_transactions_immutable` |
| refund_transactions | `trg_refund_transactions_limit` |
| refund_transactions | `trg_refund_transactions_no_delete` |
| refund_transactions | `trg_refund_transactions_transition` |
| refund_transactions | `trg_refund_transactions_updated_at` |
| rescheduling_policy_rules | `trg_rescheduling_policy_rules_parent_locked` |
| rescheduling_policy_rules | `trg_rescheduling_policy_rules_updated_at` |
| review_moderation_history | `trg_review_moderation_history_append_only` |
| reviews | `trg_reviews_eligibility` |
| reviews | `trg_reviews_updated_at` |
| roles | `trg_roles_updated_at` |
| routes | `trg_routes_updated_at` |
| route_stops | `trg_route_stops_updated_at` |
| safety_incident_events | `trg_safety_incident_events_append_only` |
| safety_incidents | `trg_safety_incidents_updated_at` |
| service_areas | `trg_service_areas_no_overlap` |
| service_areas | `trg_service_areas_updated_at` |
| service_types | `trg_service_types_code_immutable` |
| service_types | `trg_service_types_updated_at` |
| setting_versions | `trg_setting_versions_append_only` |
| settlement_items | `trg_settlement_items_guard` |
| settlements | `trg_settlements_guard` |
| settlements | `trg_settlements_no_delete` |
| settlements | `trg_settlements_release_items` |
| settlements | `trg_settlements_updated_at` |
| sos_alerts | `trg_sos_alerts_updated_at` |
| states | `trg_states_updated_at` |
| stored_files | `trg_stored_files_guard` |
| stored_files | `trg_stored_files_updated_at` |
| support_categories | `trg_support_categories_updated_at` |
| support_ticket_messages | `trg_support_ticket_messages_append_only` |
| support_tickets | `trg_support_tickets_updated_at` |
| support_ticket_status_history | `trg_support_ticket_status_history_append_only` |
| surcharge_rules | `trg_surcharge_rules_updated_at` |
| system_settings | `trg_system_settings_updated_at` |
| tariff_plans | `trg_tariff_plans_code_immutable` |
| tariff_plans | `trg_tariff_plans_updated_at` |
| tariff_rules | `trg_tariff_rules_parent_locked` |
| tariff_rules | `trg_tariff_rules_updated_at` |
| tariff_versions | `trg_tariff_versions_locked` |
| tariff_versions | `trg_tariff_versions_updated_at` |
| tax_policy_versions | `trg_tax_policy_versions_locked` |
| tax_policy_versions | `trg_tax_policy_versions_updated_at` |
| tax_rates | `trg_tax_rates_updated_at` |
| tracking_sessions | `trg_tracking_sessions_guard` |
| tracking_sessions | `trg_tracking_sessions_transition` |
| tracking_sessions | `trg_tracking_sessions_updated_at` |
| travel_packages | `trg_travel_packages_code_immutable` |
| travel_packages | `trg_travel_packages_updated_at` |
| trip_completion_records | `trg_trip_completion_records_append_only` |
| trip_events | `trg_trip_events_append_only` |
| trip_expenses | `trg_trip_expenses_updated_at` |
| trips | `trg_trips_assignment_booking` |
| trips | `trg_trips_end_tracking` |
| trips | `trg_trips_transition` |
| trips | `trg_trips_updated_at` |
| trip_status_history | `trg_trip_status_history_append_only` |
| trip_stops | `trg_trip_stops_updated_at` |
| user_credentials | `trg_user_credentials_updated_at` |
| user_mfa | `trg_user_mfa_updated_at` |
| user_roles | `trg_user_roles_check` |
| users | `trg_users_contact_verification` |
| users | `trg_users_updated_at` |
| user_sessions | `trg_user_sessions_updated_at` |
| vehicle_categories | `trg_vehicle_categories_updated_at` |
| vehicle_category_features | `trg_vehicle_category_features_updated_at` |
| vehicle_document_policies | `trg_vehicle_document_policies_updated_at` |
| vehicle_documents | `trg_vehicle_documents_file_guard` |
| vehicle_documents | `trg_vehicle_documents_updated_at` |
| vehicle_maintenance_records | `trg_vehicle_maintenance_records_updated_at` |
| vehicle_photos | `trg_vehicle_photos_guard` |
| vehicle_photos | `trg_vehicle_photos_sync_primary` |
| vehicle_photos | `trg_vehicle_photos_updated_at` |
| vehicles | `trg_vehicles_updated_at` |
| vehicle_status_history | `trg_vehicle_status_history_append_only` |

## Functions

- `fn_allocate_inventory_hold(p_booking_id uuid, p_service_area_id uuid, p_vehicle_category_id uuid, p_units integer, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_expires_at timestamp with time zone, p_change_request_id uuid DEFAULT NULL::uuid)`
- `fn_assignment_pair_blockers(p_driver uuid, p_vehicle uuid, p_doc_on date, p_policy_on date)`
- `fn_check_assignment_eligibility()`
- `fn_check_assignment_transition()`
- `fn_check_auth_identity()`
- `fn_check_booking_commercial()`
- `fn_check_booking_matches_quote()`
- `fn_check_booking_terminal()`
- `fn_check_category_capacity()`
- `fn_check_contact_verification()`
- `fn_check_credential_token()`
- `fn_check_credit_note_limit()`
- `fn_check_driver_location_event()`
- `fn_check_earning_change()`
- `fn_check_fare_totals()`
- `fn_check_invoice_change()`
- `fn_check_journal_balance()`
- `fn_check_journal_header()`
- `fn_check_notification_transition()`
- `fn_check_partner_membership()`
- `fn_check_payment_allocation()`
- `fn_check_payout_change()`
- `fn_check_promotion_redemption()`
- `fn_check_quote_offerable()`
- `fn_check_refund_limit()`
- `fn_check_refund_transaction_limit()`
- `fn_check_review_eligibility()`
- `fn_check_service_area_overlap()`
- `fn_check_settlement_change()`
- `fn_check_standing_assignment()`
- `fn_check_tracking_session()`
- `fn_check_tracking_session_transition()`
- `fn_check_trip_assignment()`
- `fn_check_trip_transition()`
- `fn_check_user_role_assignment()`
- `fn_convert_hold_to_reservation(p_hold_id uuid)`
- `fn_create_driver_location_partition(p_month date)`
- `fn_document_file_guard()`
- `fn_driver_blocking_gaps(p_driver uuid, p_on date)`
- `fn_driver_document_valid(p_driver uuid, p_type uuid, p_on date, p_ignore_expiry boolean)`
- `fn_driver_eligibility_blockers(p_driver uuid, p_on date)`
- `fn_driver_location_default_rows()`
- `fn_end_tracking_on_assignment_change()`
- `fn_end_tracking_on_trip_change()`
- `fn_end_tracking_sessions(p_trip_id uuid, p_reason text, p_actor uuid, p_note text)`
- `fn_ensure_driver_location_partitions(p_months_ahead integer)`
- `fn_forbid_child_change_when_locked()`
- `fn_forbid_column_change()`
- `fn_forbid_locked_change()`
- `fn_forbid_mutation()`
- `fn_generate_reference(prefix text, len integer)`
- `fn_guard_document_child()`
- `fn_guard_ledger_line()`
- `fn_guard_payout_account()`
- `fn_guard_settlement_item()`
- `fn_licence_class_compatible(p_driver uuid, p_vehicle_class text, p_on date)`
- `fn_next_invoice_number(p_series text, p_financial_year text)`
- `fn_payment_exception_guard()`
- `fn_payment_order_transition()`
- `fn_payment_transaction_transition()`
- `fn_reclaim_expired_holds()`
- `fn_refund_transaction_transition()`
- `fn_refund_transition()`
- `fn_release_payout_items()`
- `fn_release_settlement_items()`
- `fn_set_updated_at()`
- `fn_stored_files_guard()`
- `fn_sync_driver_default_vehicle()`
- `fn_upsert_driver_location_latest(p_driver uuid, p_trip uuid, p_session uuid, p_assignment uuid, p_vehicle uuid, p_event uuid, p_sequence bigint, p_location geometry, p_accuracy numeric, p_speed numeric, p_heading numeric, p_recorded timestamp with time zone, p_received timestamp with time zone)`
- `fn_vehicle_assignment_blockers(p_vehicle uuid, p_doc_on date, p_policy_on date)`
- `fn_vehicle_blocking_gaps(p_vehicle uuid, p_doc_on date, p_policy_on date)`
- `fn_vehicle_document_valid(p_vehicle uuid, p_type uuid, p_on date)`
- `fn_vehicle_effective_requirements(p_vehicle uuid, p_on date)`
- `fn_vehicle_photo_guard()`
- `fn_vehicle_photo_sync_primary()`
