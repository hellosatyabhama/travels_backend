# Requirements traceability

Maps each SRS requirement (`Travel_Booking_Platform_Requirements`) to the schema element that supports it. "Schema" means the data model is in place; behaviour, validation and APIs belong to later phases. Items marked **Deferred** or **Business decision** are listed honestly in [phase-8-progress.md](phase-8-progress.md).

| Req | Supported by | Status |
|---|---|---|
| CUS-01 mobile OTP / profile / addresses / contacts / preferences | `users`, `auth_identities`, `customer_profiles`, `customer_addresses`, `emergency_contacts`, `customer_preferences`, `notification_preferences`. OTP delivery is configurable (`AUTH_SMS_OTP_ENABLED=false`); mobile+password is the launch method | Schema; **Phase 10 API**: `/me`, `/me/addresses`, `/me/emergency-contacts`, `/me/preferences`, `/me/privacy` (`docs/customers/`); email change via `/auth/email/change/*` (Phase 10.19, table `email_change_requests`) |
| CUS-02 trip types | `service_types` (seeded), `bookings.service_type_id`, `quotes.service_type_id` | Schema + seed |
| CUS-03 locations, stops, passengers, luggage, instructions | `booking_stops`, `quote_stops`, `search_request_stops`, `booking_passengers`, `booking_requirements`, `bookings.passenger_count`, luggage counts, `special_instructions` | Schema |
| CUS-04 autocomplete / saved addresses | `places` (geometry + GiST), `customer_addresses` | Schema (autocomplete provider is Phase 9+) |
| CUS-05 eligible categories and fare inclusions | `vehicle_categories`, `vehicle_category_features`, `inventory_pools`, `quote_fare_components.charge_status` (included / estimated / payable at actual) | Schema |
| CUS-06 itemised quote, policy, expiry, Book Now flag | `quotes` (expiry, totals check), `quote_fare_components`, `booking_policy_snapshots`, `system_settings` flag `features.book_now_enabled=false` | Schema + seed |
| CUS-07 reference, assigned driver and vehicle, status | `bookings.booking_number`, `booking_assignments`, `booking_status_history` | Schema |
| CUS-08 changes and cancellations with price difference | `booking_change_requests`, `booking_change_items`, `booking_change_history`, `booking_reschedule_requests`, `booking_cancellations`, `cancellation_charges`, `cancellation_policy_rules`, `rescheduling_policy_rules` | Schema |
| CUS-09 history, invoices, ratings, support | `bookings`, `invoices`, `reviews`, `support_tickets` | Schema |
| CUS-10 deletion requests | `account_deletion_requests`, `users.deleted_at`, retention notes | Schema; **Business decision** on retention periods; Phase 10 records requests only (`/me/deletion-request`), no erasure |
| BKG-01 explicit booking states | `bookings.booking_status` (CHECK), `payment_status` | Schema |
| BKG-02 unique reference, status history with actor | `fn_generate_reference`, `bookings.booking_number` unique, `booking_status_history` | Tested |
| BKG-03 inventory hold, atomic confirmation | `inventory_pools`, `inventory_holds`, `inventory_reservations`, `fn_allocate_inventory_hold`, `fn_convert_hold_to_reservation`, `fn_reclaim_expired_holds` | Tested incl. concurrency |
| BKG-04 manual assignment, optional auto dispatch | `dispatch_requests`, `dispatch_attempts`, `booking_assignments`, `fn_check_assignment_eligibility`; flag `features.auto_dispatch_enabled=false` | Tested (eligibility) |
| BKG-05 start OTP, evidence, waiting time, extra charges | `trips`, `trip_events`, `trip_stops`, `trip_expenses`, `trip_completion_records`, `booking_adjustments` | Schema |
| BKG-06 rejection, no-show, breakdown, replacement | `booking_assignments.status`, `replaced_by_assignment_id`, `reassignment_reason`, `assignment_status_history`, `dispatch_attempts` | Schema |
| BKG-07 notify and protect capacity on replacement | `notification_events`, `notifications`, capacity trigger on bookings, assignment eligibility | Schema |
| PAY-01 tariffs by category/route/city/type/date | `tariff_plans`, `tariff_versions` (published validity exclusion), `tariff_rules` | Schema; **no rates seeded** |
| PAY-02 allowances, night, waiting, extras, taxes, fees, charge status | `pricing_components` (seeded), `surcharge_rules`, `tax_rates`, `commission_versions`, `quote_fare_components.charge_status` | Schema + seed |
| PAY-03 distance rules, preserve accepted quote | `tariff_versions.content_sha256`, `quotes.price_hash`, immutable `bookings` snapshot columns and `booking_fare_components` | Tested |
| PAY-04 gateway payments, advance or full | `payment_orders`, `payment_attempts`, `payment_transactions`, `payment_allocations` | Tested |
| PAY-05 verified callbacks, idempotent, reconciled | `webhook_events`, `idempotency_records`, unique provider transaction ids, `payment_reconciliations`, `reconciliation_items` | Schema + unique tests |
| PAY-06 cancellation charges and refund states | `cancellation_charges`, `refunds`, `refund_transactions`, `refund_status_history`, `fn_check_refund_limit` | Tested incl. concurrency |
| PAY-07 invoices and credit notes | `invoices`, `invoice_items`, `invoice_tax_components`, `invoice_sequences`, `fn_next_invoice_number`, `credit_notes`, `credit_note_items`, `billing_profiles` | Tested incl. concurrency; **GST treatment is a business decision** |
| PAY-08 promotions | `promotions`, `promotion_rules`, `promotion_redemptions` | Schema |
| DRV-01 registration, verification, approval | `driver_profiles`, `driver_documents`, `document_verifications`, `driver_status_history`, `payout_accounts` | Schema |
| DRV-02 assigned trips, contact methods | `booking_assignments`, `trips`, `booking_contacts` | Schema |
| DRV-03 availability, response window | `driver_availability` (no-overlap), `booking_assignments.respond_by` | Schema |
| DRV-04 trip actions, receipts, cash | `trip_events`, `trip_status_history`, `trip_expenses`, `financial_ledger_entries (cash_collected)` | Schema |
| DRV-05 location sharing, stale detection | `tracking_sessions`, `driver_locations` (monthly partitions), `driver_location_latest` | Schema |
| DRV-06 offline sync without duplicates | client-supplied dedupe keys: `financial_ledger_entries.dedupe_key`, `idempotency_records`, trip events | Schema; sync logic Phase 9+ |
| DRV-07 earnings, payouts | `driver_earnings`, `fleet_partner_earnings`, `payouts`, `payout_items`, `payout_transactions`, `financial_ledger_entries` | Schema; **payout schedule is a business decision** |
| VEH-01 categories 4–16 seats | `vehicle_categories` seeded as draft placeholders | Seed |
| VEH-02 vehicle attributes | `vehicles`, `vehicle_category_features`, `vehicle_status_history` | Schema |
| VEH-03 documents, expiry, restrict assignment | `document_types` (seeded), `vehicle_documents`, `driver_documents`, `fn_check_assignment_eligibility` | Tested |
| VEH-04 availability calendar, no overlaps | `availability_blocks` with exclusion constraint, `vehicle_maintenance_records` | Tested incl. concurrency |
| VEH-05 suitable categories, guarantee type | `bookings.guarantee_type`, `vehicle_categories.passenger_capacity`, capacity trigger | Schema |
| ADM-01/02 website and public pages | `cms_pages`, `cms_page_versions`, `enquiries`, `enquiry_status_history`, `legal_documents` | Schema; **no legal text seeded** |
| ADM-03 dashboards, ADM-07 reports | read models over existing tables (no dedicated tables by design) | Deferred |
| ADM-04 manage entities | `service_areas`, `fleet_partners`, `promotions`, maintenance records | Schema |
| ADM-05 bookings on behalf, reassign, refund approvals | `bookings.created_by_user_id`, `bookings.booking_source`, `refunds.approved_by`, RBAC permissions | Schema + seed |
| ADM-06 support workflow | `support_tickets`, `support_ticket_messages`, `support_ticket_assignments`, `support_ticket_attachments`, `support_ticket_status_history`, `support_categories` (seeded) | Schema + seed |
| ADM-08 audit of sensitive changes | `audit_logs` (append-only), `administrative_notes`, `mfa_reset_events`; masking is an application concern | Schema |
| ADM-09 partner isolation | partner-scoped roles (`roles.scope`), `user_roles.partner_id` FK, `fleet_partner_users` | Schema |
| TRK-01 live location and ETA | `driver_location_latest`, `tracking_sessions`, `driver_locations.recorded_at` for staleness | Schema |
| NTF-01 configurable notifications | `notification_templates` + versions, `notification_events`, `notifications`, `notification_preferences`, `device_tokens`; template definitions seeded without copy | Schema + seed |
| NTF-02 delivery attempts, retries, no OTP in logs | `notification_delivery_attempts`, outbox FK; OTPs never stored in cleartext (hash columns) | Schema |
| SAF-01 SOS, trip sharing | `sos_alerts`, `safety_incidents`, `safety_incident_events`; response workflow is **Business decision** | Schema |
| SAF-02 support during trips, masking | `support_tickets.booking_id`, `trips`; masking provider is future work | Schema |
| NFR-01 performance | spatial and FK indexing, partial indexes; load profile not yet agreed | Partial; **load test deferred** |
| NFR-02 availability / NFR-05 reliability | transactional constraints, idempotency, outbox, exclusion constraints; backup and restore drill not performed | Partial |
| NFR-03 security | Argon2id check, hashed tokens, encrypted MFA and licence fields, role guards, `select:false`; see [database security](../security/database-security.md) | Partial |
| NFR-04 privacy / compliance | `consent_records`, `legal_documents`, `account_deletion_requests`; legal review pending | **Business decision** |
| NFR-06 accessibility | not a database concern | N/A |
| NFR-07 timestamps and timezone | all instants `timestamptz`; `business.timezone` setting; `bookings.business_timezone` | Schema + seed |
| NFR-08 observability | existing NestJS Observe wiring; stale-location and reconciliation data modelled | Partial |
