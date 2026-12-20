# Entity inventory

_Generated from the live schema by `npm run db:docs`. 179 tables._

| Table | Domain | Kind | Columns | FKs | Description |
|---|---|---|---|---|---|
| `account_deletion_requests` | customers | transactional | 10 | 2 | Account deletion / erasure requests (CUS-10), subject to record-retention obligations. |
| `administrative_notes` | administration | historical | 10 | 7 | Staff-only notes attached to exactly one explicit subject (no polymorphic references). |
| `assignment_status_history` | trips | historical | 8 | 2 | Append-only assignment status transitions. |
| `audit_logs` | administration | audit | 15 | 1 | Append-only administrative/sensitive-action audit trail. Top-level secret keys are rejected by CHECK. entity_id is deliberately not a FK (audited rows may be anywhere). |
| `auth_identities` | identity | master | 12 | 1 | Login methods per user (google, email+password, mobile+password). Google uses the immutable provider subject; accounts are never merged on email alone. |
| `authentication_events` | identity | audit | 12 | 2 | Append-only authentication audit trail (logins, failures, MFA, token reuse). |
| `availability_blocks` | fleet | transactional | 17 | 5 | Single calendar of concrete resource (vehicle/driver) occupancy: holds, bookings, buffers, maintenance, leave. Exclusion constraint prevents double booking. |
| `billing_profiles` | billing | master | 18 | 2 | Legal/tax identity used on invoices: the platform issuer, a customer, or a fleet partner. |
| `booking_adjustments` | bookings | historical | 10 | 4 | Signed monetary adjustments layered on top of the immutable booking snapshot. |
| `booking_assignments` | trips | transactional | 20 | 8 | Driver+vehicle assignment history per booking. Overlapping active assignments are impossible per driver and per vehicle. |
| `booking_cancellations` | bookings | transactional | 18 | 4 | One cancellation per booking with policy version, fee and refund eligibility. |
| `booking_change_history` | bookings | historical | 8 | 2 | Append-only lifecycle of change requests. |
| `booking_change_items` | bookings | transactional | 6 | 1 | Field-level before/after values of a change request. |
| `booking_change_requests` | bookings | transactional | 19 | 4 | Customer/staff change requests. The original booking and reservation stay valid until the change is applied. |
| `booking_contacts` | bookings | transactional | 8 | 1 | Operational contacts for pick-up / drop-off / billing. |
| `booking_fare_components` | bookings | historical | 14 | 3 | Immutable fare snapshot lines copied from the accepted quote. |
| `booking_notes` | bookings | historical | 6 | 2 | Append-only notes on a booking (internal or customer-visible). |
| `booking_passengers` | bookings | transactional | 8 | 1 | Passengers travelling on a booking (one lead passenger). |
| `booking_policy_snapshots` | bookings | historical | 8 | 3 | Policy rules exactly as accepted by the customer at booking time. |
| `booking_requirements` | bookings | transactional | 6 | 1 | Special requirements requested for a booking. |
| `booking_reschedule_requests` | bookings | transactional | 10 | 3 | Reschedule specifics. The replacement hold is secured before the original reservation is released. |
| `booking_status_history` | bookings | historical | 9 | 2 | Append-only booking state transitions with responsible actor (BKG-02). |
| `booking_stops` | bookings | transactional | 10 | 2 | Ordered pick-up, intermediate and drop stops of a booking. |
| `bookings` | bookings | transactional | 35 | 9 | Booking aggregate root. Booking state only: payment, assignment and trip states live in their own tables. |
| `cancellation_charges` | bookings | historical | 7 | 2 | Itemised cancellation charges (policy fee, retained platform fee, tax). |
| `cancellation_policy_rules` | pricing | configuration | 12 | 1 | Time-before-pickup tiers: fee and refundable share. Non-overlapping tiers per version. |
| `cities` | catalogue | master | 8 | 1 | Cities in which the platform may operate. |
| `cms_page_versions` | administration | historical | 14 | 4 | Versioned page content. Policy pages may reference a legal document instead of duplicating text. |
| `cms_pages` | administration | master | 7 | 0 | CMS page shells (slug + type). Content lives in versions. |
| `commission_rules` | billing | configuration | 11 | 3 | Commission rule envelopes (default, per partner, per driver). No rates are seeded. |
| `commission_versions` | billing | configuration | 13 | 2 | Effective-dated, immutable-once-published commission parameters. |
| `consent_records` | customers | audit | 8 | 2 | Append-only consent grants and withdrawals against a specific legal document version. |
| `countries` | catalogue | master | 9 | 0 | ISO 3166 countries (India-first). |
| `credit_note_items` | billing | historical | 8 | 2 | Credit note lines. |
| `credit_notes` | billing | transactional | 19 | 6 | Credit notes against an issued invoice. Immutable once issued. |
| `customer_addresses` | customers | master | 19 | 1 | Saved customer addresses with validated coordinates. |
| `customer_preferences` | customers | configuration | 7 | 1 | Language and privacy preferences. Notification channel preferences live in notification_preferences. |
| `customer_profiles` | customers | master | 12 | 2 | Customer domain profile linked 1:1 to a centralised user. No credentials stored here. |
| `customer_status_history` | customers | historical | 7 | 2 | Append-only history of customer account status changes. |
| `device_tokens` | notifications | master | 16 | 2 | Registered push device tokens; revoked rather than deleted. |
| `dispatch_attempts` | trips | historical | 8 | 4 | Append-only log of offers/attempts made while dispatching. |
| `dispatch_requests` | trips | transactional | 10 | 1 | Work item asking operations to assign a driver and vehicle to a confirmed booking. |
| `document_types` | fleet | configuration | 11 | 0 | Document type catalogue (registration, insurance, licence ...). Seeded reference data. |
| `document_verifications` | fleet | audit | 8 | 4 | Append-only review trail for vehicle, driver and partner documents (explicit FKs, no polymorphism). |
| `driver_availability` | fleet | configuration | 10 | 1 | Recurring weekly working windows in local (Asia/Kolkata) time. Overnight windows are split. |
| `driver_documents` | fleet | master | 15 | 4 | Driver documents (licence, ID, police verification ...). |
| `driver_earnings` | billing | transactional | 20 | 6 | Per-trip driver earning snapshot; unique per (driver, trip, bill version) so repeated completion cannot duplicate earnings. |
| `driver_location_latest` | trips | transactional | 13 | 4 | Latest accepted location per driver while a tracking session is active (upserted in event order, deleted when the session ends). Supports nearest-driver spatial queries. |
| `driver_locations` | trips | event | 17 | 4 | High-volume location history, range-partitioned monthly by recorded_at. Every point names its tracking session, trip, driver, assignment and vehicle; retention is a separate, not yet approved, operation. |
| `driver_profiles` | fleet | master | 22 | 4 | Driver domain profile. Approval/eligibility is independent of authentication status. |
| `driver_status_history` | fleet | historical | 8 | 2 | Append-only driver approval/eligibility transitions. |
| `driver_vehicle_assignments` | fleet | association | 10 | 3 | Standing driver-to-vehicle assignments. No overlapping active assignment per driver or vehicle. |
| `email_change_requests` | identity | transactional | 8 | 1 | Pending email address changes: hashed single-use token bound to the account, its current address and the requested address. The account email changes only when the token is confirmed. |
| `email_verification_tokens` | identity | transactional | 7 | 1 | Hashed single-use email verification tokens. |
| `emergency_contacts` | support | master | 9 | 1 | Emergency contacts of any platform user (customers and drivers share this single table). |
| `enquiries` | administration | transactional | 18 | 3 | Public travel enquiries captured from website/app/phone. |
| `enquiry_status_history` | administration | historical | 8 | 2 | Append-only follow-up and status history of an enquiry. |
| `file_access_records` | administration | audit | 7 | 2 | Append-only log of access to stored files (no public paths are ever issued). |
| `financial_exceptions` | payments | transactional | 19 | 4 | Financial exceptions: blocked operations (missing policy or configuration) and reconciliation discrepancies. Resolved only through an authorised, audited action; records are never silently corrected. |
| `financial_journals` | billing | audit | 15 | 2 | Journal headers of the financial ledger: one row per atomic posting, with its source, idempotency reference and optional reversal link. Lines are financial_ledger_entries. |
| `financial_ledger_entries` | billing | audit | 17 | 6 | Append-only single-entry sub-ledger with explicit debit/credit and journal grouping. Each journal must balance at commit (deferred trigger). |
| `financial_reconciliation_runs` | payments | transactional | 9 | 1 | Read-only financial reconciliation runs. A run records what was checked and which exceptions it raised; it never changes financial records. |
| `fleet_partner_addresses` | fleet | master | 14 | 1 | Registered / operating / billing addresses of a partner. |
| `fleet_partner_documents` | fleet | master | 15 | 4 | Partner KYC / business documents. |
| `fleet_partner_earnings` | billing | transactional | 19 | 6 | Per-trip fleet partner earning snapshot. |
| `fleet_partner_users` | fleet | association | 7 | 2 | Membership of platform users in a fleet partner organisation. |
| `fleet_partners` | fleet | master | 19 | 1 | Fleet operators (individual or business). Self-service portal is a future phase. |
| `idempotency_records` | platform | integration | 13 | 1 | Scoped idempotency keys with request fingerprints. Same key + different fingerprint = conflict. |
| `inventory_holds` | inventory | transactional | 15 | 4 | Temporary category-capacity holds placed at checkout; expire automatically. |
| `inventory_pools` | inventory | configuration | 7 | 2 | Sellable category capacity per service area. The row lock on a pool serialises category-level allocation. |
| `inventory_reservations` | inventory | transactional | 16 | 6 | Confirmed category reservations, optionally bound to a concrete vehicle (availability block). |
| `invoice_items` | billing | historical | 11 | 1 | Invoice line items (immutable). |
| `invoice_sequences` | billing | configuration | 7 | 0 | Gap-free per-series, per-financial-year counters. Allocate with fn_next_invoice_number (row lock). |
| `invoice_tax_components` | billing | historical | 8 | 2 | Tax breakdown (CGST/SGST/IGST/cess) per invoice or item. |
| `invoices` | billing | transactional | 26 | 9 | Issued tax documents. Immutable once issued; corrections go through credit notes. |
| `legal_documents` | customers | master | 14 | 1 | Versioned legal texts (terms, privacy, cancellation policy, consents). Reused by CMS policy pages. |
| `licence_vehicle_class_rules` | fleet | configuration | 13 | 1 | Approved driving-licence class to vehicle class compatibility rules (Phase 11.18, D-30). No official mapping is seeded; no rule means incompatible. |
| `mfa_recovery_codes` | identity | master | 5 | 1 | Hashed single-use MFA recovery codes. |
| `mfa_reset_events` | identity | audit | 5 | 2 | Append-only history of MFA resets. |
| `notification_delivery_attempts` | notifications | transactional | 12 | 1 | Per-attempt delivery results and provider references (safe retries). |
| `notification_event_ledger` | notifications | transactional | 10 | 1 | One row per outbox event handled by the notification orchestrator (idempotent processing marker, retry state for poison events). |
| `notification_events` | notifications | event | 5 | 1 | Append-only lifecycle events of a notification (queued, delivered, opened ...). |
| `notification_orchestrator_state` | notifications | configuration | 5 | 0 | Single-row activation boundary and scan window of the notification orchestrator (no historical replay). |
| `notification_preferences` | notifications | configuration | 7 | 1 | Per-user channel preferences by event category. |
| `notification_template_versions` | notifications | configuration | 13 | 3 | Localised, versioned template bodies. At most one published version per template and language. |
| `notification_templates` | notifications | configuration | 8 | 0 | Template definitions per event and channel. Seeded definitions; content lives in versions. |
| `notifications` | notifications | transactional | 28 | 5 | Notification instances per recipient and channel. dedupe_key prevents duplicate sends. |
| `outbox_events` | platform | infrastructure | 11 | 0 | Transactional outbox (pre-existing infrastructure) |
| `package_exclusions` | catalogue | master | 6 | 1 | What a package excludes. |
| `package_inclusions` | catalogue | master | 6 | 1 | What a package includes. |
| `package_routes` | catalogue | association | 4 | 2 | Routes included in a package. |
| `password_reset_tokens` | identity | transactional | 7 | 1 | Hashed single-use password reset tokens. |
| `payment_allocations` | payments | transactional | 7 | 2 | Allocation of a captured payment to a booking. One allocation per transaction makes duplicate callbacks harmless (AC-05). |
| `payment_attempts` | payments | transactional | 15 | 1 | Individual attempts to pay an order (retries, method switches). |
| `payment_exceptions` | payments | transactional | 18 | 5 | Phase 14: cases for money that could not be applied normally (late, excess, duplicate, mismatched or unsettled captures). Never deleted; closing needs a reason. |
| `payment_orders` | payments | transactional | 15 | 3 | Provider-agnostic payment intent for a booking (or change request). |
| `payment_reconciliations` | payments | transactional | 11 | 1 | Reconciliation runs against provider settlement reports. |
| `payment_status_history` | payments | historical | 8 | 2 | Append-only payment order status transitions. |
| `payment_transactions` | payments | transactional | 15 | 2 | Money movements with explicit direction. Never deleted. |
| `payout_accounts` | billing | master | 19 | 3 | Beneficiary accounts. Account numbers / UPI IDs are encrypted and excluded from default selection. |
| `payout_items` | billing | association | 7 | 3 | Earnings included in a payout. An earning can be in at most one included payout. |
| `payout_provider_events` | billing | integration | 8 | 1 | Replay protection and audit of payout provider callbacks/status polls: one row per provider event id. Only a hash of the payload is kept. |
| `payout_status_history` | billing | historical | 7 | 2 | Append-only payout status transitions. |
| `payout_transactions` | billing | transactional | 13 | 1 | Provider payout executions (outbound money movement). |
| `payouts` | billing | transactional | 27 | 6 | Payout requests with maker-checker approval. |
| `permissions` | identity | configuration | 7 | 0 | Granular permission definitions in resource:action form. |
| `places` | catalogue | master | 12 | 1 | Airports, railway stations, hotels, landmarks and other pick-up / drop-off locations. |
| `policy_definitions` | pricing | configuration | 7 | 0 | Policy families (cancellation, rescheduling, no-show). |
| `policy_versions` | pricing | configuration | 13 | 2 | Immutable-once-published policy versions. Bookings snapshot the version accepted. |
| `pricing_components` | pricing | configuration | 9 | 0 | Catalogue of fare component types (base fare, distance, night, toll, tax, discount ...). Seeded reference data. |
| `promotion_redemptions` | pricing | transactional | 9 | 3 | Redemption of a promotion by a user for a booking (one per booking). |
| `promotion_rules` | pricing | configuration | 8 | 5 | Eligibility rules; exactly one explicit target FK per row (no polymorphism). |
| `promotions` | pricing | configuration | 17 | 0 | Promo codes with validity and redemption limits. |
| `quote_fare_components` | quotations | transactional | 15 | 4 | Itemised fare lines of a quote (discounts negative). Sum is verified against quote totals at commit. |
| `quote_items` | quotations | transactional | 9 | 1 | Trip legs / days priced inside a quote. |
| `quote_stops` | quotations | transactional | 9 | 2 | Pick-up, intermediate, drop and return stops frozen with the quote. |
| `quotes` | quotations | transactional | 33 | 11 | Immutable priced offer. Reproducible from tariff/policy versions and the pricing snapshot. |
| `reconciliation_items` | payments | transactional | 14 | 4 | Per-reference reconciliation outcomes. |
| `refresh_tokens` | identity | transactional | 12 | 3 | Rotating refresh tokens (SHA-256 hash only). Reuse of a rotated token is detected via used_at. |
| `refund_status_history` | payments | historical | 8 | 2 | Append-only refund status transitions. |
| `refund_transactions` | payments | transactional | 14 | 1 | Provider-side refund executions (outbound). |
| `refunds` | payments | transactional | 16 | 6 | Refund requests against a captured transaction; over-refund is blocked by a locking trigger. |
| `rescheduling_policy_rules` | pricing | configuration | 12 | 1 | Time-before-pickup tiers for rescheduling: allowed flag, fee, max reschedules. |
| `review_moderation_history` | support | historical | 7 | 2 | Append-only review moderation trail. |
| `review_responses` | support | transactional | 5 | 2 | Staff/driver responses to reviews. |
| `reviews` | support | transactional | 13 | 4 | Ratings/reviews tied to a completed booking. One review per booking, reviewer and target. |
| `role_permissions` | identity | association | 3 | 2 | Role to permission grants. |
| `roles` | identity | configuration | 9 | 0 | RBAC roles. System roles are seeded and immutable by convention. |
| `route_stops` | catalogue | association | 8 | 2 | Ordered intermediate stops on a route. |
| `routes` | catalogue | master | 14 | 3 | Priced/available place-to-place route legs with distance and duration. |
| `safety_incident_events` | support | historical | 6 | 2 | Append-only event timeline of a safety incident. |
| `safety_incidents` | support | transactional | 16 | 5 | Safety incidents (always highest operational priority). |
| `schema_migrations` | platform | infrastructure | 3 | 0 | TypeORM migration history |
| `search_request_stops` | quotations | transactional | 7 | 2 | Intermediate stops of a search request. |
| `search_requests` | quotations | transactional | 20 | 6 | Search parameters submitted by a customer (retention-limited). |
| `search_sessions` | quotations | transactional | 6 | 1 | A customer (or anonymous device) search session. |
| `service_areas` | catalogue | master | 16 | 1 | Operating zones with PostGIS boundaries and operational lead/buffer settings. |
| `service_types` | catalogue | master | 11 | 0 | Travel service types (local, airport transfer, outstation, ...). Seeded reference data. |
| `setting_versions` | administration | historical | 10 | 2 | Append-only effective-dated values of a setting. Non-overlapping validity per setting. |
| `settlement_items` | billing | association | 7 | 3 | Earnings included in a settlement. An earning can be in at most one ACTIVE settlement (partial unique indexes). |
| `settlements` | billing | transactional | 15 | 4 | A settlement groups the available earnings of ONE beneficiary that are proposed for payment. Approval is maker-checker and freezes the amount. |
| `sos_alerts` | support | event | 12 | 5 | SOS triggers with location snapshot. Response workflow is operational, not guaranteed emergency response. |
| `states` | catalogue | master | 8 | 1 | States / union territories. |
| `stored_files` | administration | master | 25 | 1 | Metadata for files held in private storage. Binary content is never stored in PostgreSQL. |
| `support_categories` | support | configuration | 9 | 0 | Support ticket categories. Seeded reference data. |
| `support_ticket_assignments` | support | historical | 6 | 3 | Assignment history of tickets; at most one active assignment. |
| `support_ticket_attachments` | support | association | 6 | 4 | Files attached to a ticket (explicit FKs, no polymorphism). |
| `support_ticket_messages` | support | historical | 6 | 2 | Append-only ticket conversation including internal notes. |
| `support_ticket_status_history` | support | historical | 7 | 2 | Append-only ticket status transitions. |
| `support_tickets` | support | transactional | 21 | 6 | Support tickets for customers, drivers and partners, optionally linked to booking/payment/trip. |
| `surcharge_rules` | pricing | configuration | 18 | 4 | Cross-tariff surcharges (airport fee, peak periods, permits) with scope and effective dating. |
| `system_settings` | administration | configuration | 9 | 1 | Typed configuration keys and feature flags. Application secrets are rejected by CHECK. |
| `tariff_plans` | pricing | configuration | 13 | 5 | Applicability envelope of a tariff (service type x area x category x route x package). |
| `tariff_rules` | pricing | configuration | 16 | 2 | Conditional adjustments attached to a tariff version (peak, time-of-day, date-range, slabs). |
| `tariff_versions` | pricing | configuration | 32 | 2 | Immutable-once-published tariff parameters. Quotes/bookings keep the version they accepted. |
| `tax_policy_versions` | billing | configuration | 15 | 3 | Effective-dated, immutable-once-published tax presentation policy for invoices. No rates live here: tax amounts come from the booking's frozen quote; the policy only says how they are split into components and rounded. No version is seeded. |
| `tax_rates` | pricing | configuration | 12 | 0 | Configurable tax rates with effective dating. No rates are seeded (tax treatment requires accounting confirmation). |
| `tracking_sessions` | trips | transactional | 20 | 9 | Defined period during which a driver shares location for one trip, bound to the driver, trip, accepted assignment, vehicle and the consent evidence (Phase 16). |
| `travel_packages` | catalogue | master | 17 | 3 | Configurable travel packages (e.g. hourly rental, multi-day). No price: pricing lives in tariffs. |
| `trip_completion_records` | trips | historical | 13 | 2 | Final trip outcome. Unique per trip; completion idempotency key prevents duplicate completion. |
| `trip_events` | trips | event | 10 | 2 | Append-only trip event log. (driver_id, client_event_id) dedupes offline replays. |
| `trip_expenses` | trips | transactional | 13 | 4 | Additional charges recorded during a trip (tolls, parking, permits, waiting ...). |
| `trip_status_history` | trips | historical | 8 | 2 | Append-only trip status transitions. |
| `trip_stops` | trips | transactional | 11 | 2 | Actual stop execution (arrival / departure / waiting) per planned booking stop. |
| `trips` | trips | transactional | 25 | 2 | Trip execution aggregate, independent of booking and payment state. One per booking. |
| `user_credentials` | identity | master | 9 | 1 | Argon2id password hash per user. Absent for Google-only accounts. |
| `user_mfa` | identity | master | 9 | 1 | TOTP enrolment. Secret is stored encrypted with a versioned key; never plaintext. |
| `user_roles` | identity | association | 9 | 5 | Role assignments. Partner-scoped roles carry partner_id (FK added in cross-domain migration). |
| `user_sessions` | identity | transactional | 17 | 1 | Device sessions. device_id is client-asserted metadata, NOT cryptographic device binding. |
| `users` | identity | master | 17 | 1 | Centralised identity root for customers, drivers, staff and partner users. Holds claimed contact data only; credentials live elsewhere. |
| `vehicle_categories` | catalogue | master | 18 | 1 | Configurable vehicle categories (1-16 passengers, driver or rider excluded). Carries no pricing. |
| `vehicle_category_features` | catalogue | association | 7 | 1 | Amenities / features offered by a vehicle category. |
| `vehicle_document_policies` | fleet | configuration | 17 | 5 | Vehicle document requirement policies (Phase 11.10, D-31). Override document_types.is_required per scope; most specific active policy wins. No statutory content is seeded. |
| `vehicle_documents` | fleet | master | 15 | 4 | Vehicle compliance documents (registration, insurance, fitness, permit). |
| `vehicle_maintenance_records` | fleet | transactional | 13 | 2 | Maintenance work; scheduled windows are mirrored as availability_blocks (kind=maintenance). |
| `vehicle_photos` | fleet | association | 7 | 2 | Vehicle photo gallery (Phase 11.9). AUTHORITATIVE primary-photo state: vehicles.primary_photo_file_id is a mirror written only by the sync trigger. |
| `vehicle_status_history` | fleet | historical | 7 | 2 | Append-only vehicle status transitions. |
| `vehicles` | fleet | master | 18 | 4 | Concrete vehicles. Document validity is derived from approved vehicle_documents. |
| `webhook_events` | payments | integration | 13 | 0 | Inbound provider webhook events. (provider, event_id) uniqueness blocks duplicate processing. |
