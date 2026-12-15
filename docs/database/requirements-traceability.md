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
| DRV-01 registration, verification, approval | `driver_profiles`, `driver_documents`, `document_verifications`, `driver_status_history`, `payout_accounts`; **Phase 11.12-11.15 API** `/driver/*` onboarding and `/admin/drivers/*` review; `fn_driver_eligibility_blockers`; payout accounts remain Phase 14 | **API built (11.13-11.15)** |
| DRV-02 assigned trips, contact methods | `booking_assignments`, `trips`, `booking_contacts` | Schema |
| DRV-03 availability, response window | `driver_availability` (no-overlap), `booking_assignments.respond_by`; **Phase 11.19** `GET/PUT /driver/availability` (online/offline + weekly windows, gated by live eligibility); response window is Phase 15 | **Availability built (11.19)**; response window pending |
| DRV-04 trip actions, receipts, cash | `trip_events`, `trip_status_history`, `trip_expenses`, `financial_ledger_entries (cash_collected)` | Schema |
| DRV-05 location sharing, stale detection | `tracking_sessions`, `driver_locations` (monthly partitions), `driver_location_latest` | Schema |
| DRV-06 offline sync without duplicates | client-supplied dedupe keys: `financial_ledger_entries.dedupe_key`, `idempotency_records`, trip events | Schema; sync logic Phase 9+ |
| DRV-07 earnings, payouts | `driver_earnings`, `fleet_partner_earnings`, `payouts`, `payout_items`, `payout_transactions`, `financial_ledger_entries` | Schema; **payout schedule is a business decision** |
| VEH-01 categories (1-16 passengers; nine launch categories incl. Bike and Scooty, SRS amendment) | `vehicle_categories` (min/max passengers, driver or rider excluded; classes incl. `motorcycle`, `scooter`) seeded: 9 launch drafts + 7 `SEATER_*` placeholders; managed through `/v1/admin/vehicle-categories` (Phase 11.3); two-wheeler regulatory eligibility open (D-29 to D-31) | Tested (API, seed, constraints); activation pending business/compliance |
| VEH-03 vehicle photos and documents | `vehicle_photos`, `vehicle_document_policies`, `vehicle_documents`; `/admin/vehicles/{id}/photos`, `/documents`, `/compliance`, `/admin/vehicle-document-policies` (Phase 11.9/11.10); see `docs/fleet/vehicle-compliance.md` |
| VEH-02 vehicle attributes | `vehicles`, `vehicle_category_features`, `vehicle_status_history`; admin registry and lifecycle `/admin/vehicles` (Phase 11.7/11.8), seats validated against the category range (1-16, driver or rider excluded) | Tested (targeted); comprehensive in Phase 20 |
| VEH-03 documents, expiry, restrict assignment | `document_types` (seeded), `vehicle_documents`, `driver_documents`, `vehicle_document_policies`, `fn_vehicle_*`, `fn_check_assignment_eligibility` (partner and category aware, Phase 11.11) | Tested |
| SEC identifier protection (PAN, document and licence numbers) | `pan_encrypted`, `document_number_encrypted`, `licence_number_encrypted` + keyed `licence_number_hash`; `src/infrastructure/sensitive/`; `docs/fleet/sensitive-data-encryption.md` | Tested (Phase 11.12) |
| VEH-04 availability calendar, no overlaps | `availability_blocks` with exclusion constraint, `vehicle_maintenance_records` | Tested incl. concurrency |
| VEH-05 suitable categories, guarantee type | `bookings.guarantee_type`, `vehicle_categories.passenger_capacity`, capacity trigger | Schema |
| ADM-01/02 website and public pages | `cms_pages`, `cms_page_versions`, `enquiries`, `enquiry_status_history`, `legal_documents` | Schema; **no legal text seeded** |
| ADM-03 dashboards, ADM-07 reports | read models over existing tables (no dedicated tables by design) | Deferred |
| ADM-04 manage entities | `service_areas`, `fleet_partners`, `promotions`, maintenance records | Schema; **fleet partners: Phase 11.1 API** `/admin/partners` (`docs/fleet/admin-partner-management.md`) |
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
| Phase 11.18 standing driver-vehicle assignment, same-owner rule, licence-class compatibility (D-30) | `driver_vehicle_assignments`, `licence_vehicle_class_rules`, `fn_assignment_pair_blockers`; `/admin/drivers/{id}/vehicle-assignments`, `/admin/licence-class-rules` | **Built; rules unseeded (business input)** |
| Phase 11.20-11.21 availability blocks, calendars, maintenance (ADM-04) | `availability_blocks`, `vehicle_maintenance_records`; `/admin/availability-blocks`, `/admin/{vehicles,drivers}/{id}/calendar`, `/admin/maintenance/*` | **Built** |
| Phase 11.16-11.17 document review queue and expiry watch (VEH-03, DRV-01) | `GET /admin/documents`, `DocumentExpiryService` (disabled by default) | **Built** |
| Phase 12 CUS-02/CUS-03 trip types, locations, passengers, luggage | `GET /v1/catalogue/service-types`, `/catalogue/places`, `/catalogue/packages`; `/admin/service-types`, `/admin/service-areas`, `/admin/places`, `/admin/routes`, `/admin/packages` (`docs/commercial/commercial-architecture.md`) | **Built**; no city/route/package seeded |
| Phase 12 CUS-05 eligible categories (D-41, quote time) | `GET /v1/catalogue/vehicle-categories`, `POST /v1/search`; `trg_quotes_offerable` | **Built**; booking-time enforcement is Phase 13 |
| Phase 12 CUS-06 itemised quote, policy, expiry | `POST/GET /v1/quotes`, `POST /v1/quotes/estimate`; `quotes`, `quote_fare_components`, `quote_stops`, `quote_items` | **Built**; needs a published cancellation policy (no admin API yet) and `QUOTE_VALIDITY_MINUTES` |
| Phase 12 PAY-01/PAY-02 tariffs, components, tax | `/admin/tariff-plans`, `/admin/tariff-versions`, `/admin/tax-rates`; `src/modules/commercial/pricing/pricing-engine.ts` | **Built**; no rates seeded; `tariff_rules`/`surcharge_rules` not evaluated; tax is configuration only |
| Phase 12 PAY-03 preserve the accepted quote | immutable `quotes` + `price_hash` + frozen tariff/policy versions | **Built and tested** |
| Phase 12 PAY-08 promotions | `/admin/promotions`; quote-time validation only (no redemption consumed) | **Built**; redemption is Phase 13 |
| Phase 13 BKG-01 explicit booking states and controlled transitions | `bookings.booking_status`; terminal states final (`fn_check_booking_terminal`); `src/modules/booking-engine/bookings/*`; `docs/bookings/booking-architecture.md` | **Built and tested**; `completed`/`no_show` set by Phase 15/16 |
| Phase 13 BKG-02 unique reference, history with actor | `booking_number` DB default; `booking_status_history` written by every transition | **Built and tested** |
| Phase 13 BKG-03 inventory hold, atomic confirmation, no double booking | `InventoryService`, `fn_allocate_inventory_hold`, `HoldExpiryService`; internal `BookingConfirmationService`; parallel tests | **Built and tested**; **hold duration and pool sizes awaiting business**; payment trigger is Phase 14 |
| Phase 13 CUS-06 Book Now from a quotation, price copied | `POST /v1/bookings`; quote consumed; `trg_bookings_match_quote` | **Built and tested**; `features.book_now_enabled` flag left as configured |
| Phase 13 CUS-07 booking reference and status | `GET /v1/bookings`, `/bookings/:id`; assigned driver/vehicle are Phase 15 | **Built** (reference and status); assignment display Phase 15 |
| Phase 13 CUS-08 cancellation and rescheduling with policy | `/v1/bookings/:id/cancel`, `/reschedule`, previews; `/v1/admin/policies`; `docs/bookings/cancellation-rescheduling.md` | **Built and tested**; **policy values awaiting business**; refunds Phase 14 |
| Phase 13 CUS-10 deactivation vs open obligations | pending booking changes now block deactivation | **Built and tested** |
| Phase 13 PAY-08 promotion reservation and limits | `fn_check_promotion_redemption`; reservation at booking, release on expiry/cancel, finalisation on confirmation | **Built and tested** (DB parallel); API exhaustion test deferred |
| Phase 13 PAY-05 advance payment amount | `PAYMENT_ADVANCE_MODE` applied on the quotation; payment collection is Phase 14 | **Built (policy)**; **value awaiting business** |
| Phase 14 PAY-04 gateway payments, advance or full | `POST /v1/payments/orders`, `/verify`, webhook `POST /v1/webhooks/razorpay`; `src/modules/payment-engine/*`; `docs/payments/payment-architecture.md` | **Built and tested against the deterministic provider**; **real provider unverified; provider choice awaiting business** |
| Phase 14 PAY-05 verified callbacks, idempotent, reconciled | HMAC raw-body webhook, `webhook_events` dedupe, `Idempotency-Key`, `uq_payment_orders_one_open_per_obligation`, `/v1/admin/reconciliation/*` | **Built and tested**; live provider run Phase 20 |
| Phase 14 PAY-06 refund states, limits, approval | `/v1/refunds`, `/v1/admin/refunds/*`; `fn_check_refund_limit`, refund transition guards | **Built and tested incl. concurrency and fault injection**; thresholds awaiting business |
| Phase 14 late/excess/mismatched payments | `payment_exceptions` (migration 40/41), `/v1/admin/payment-exceptions/*` | **Built and tested** |
| Phase 14 BKG-03 payment-triggered confirmation | `PaymentSettlementService` -> `BookingConfirmationService.confirmAfterPayment` | **Built and tested** (capture-vs-expiry race) |
| Phase 14 reschedule fee payment | purpose `change` -> `BookingChangeService.applyChange` | **Built and tested** |
| Phase 15 dispatch queue, readiness blockers (booking-level) | `GET /v1/admin/dispatch/queue`, `/dispatch/bookings/{id}`; `DispatchReadinessService`; `docs/dispatch/dispatch-architecture.md` | **Built and tested**; manual only, no auto-dispatch |
| Phase 15 driver and vehicle matching, deterministic and explained | `GET /v1/admin/dispatch/bookings/{id}/candidates`; `DispatchMatchingService`; reuses `fn_assignment_pair_blockers` | **Built and tested**; **licence-class mappings awaiting business**; no GPS ranking (Phase 16) |
| Phase 15 manual assign, atomic reassign, withdraw, history | `/v1/admin/dispatch/bookings/{id}/assignments`, `/admin/assignments/{id}/reassign|cancel`; exclusion constraints; `fn_check_assignment_transition` (migration 42) | **Built and tested incl. real concurrency** |
| Phase 15 driver accept / reject, configurable deadline | `/v1/driver/assignments/*`; `AssignmentExpiryWorker` | **Built and tested**; **acceptance window awaiting business** (no default; worker off) |
| Phase 15 trip lifecycle, server-owned state | `/v1/driver/trips/*`, `/admin/trips/*`; `fn_check_trip_transition`, `fn_check_trip_assignment` | **Built and tested**; no-show and extra-charge rules awaiting business |
| Phase 15 pickup verification (OTP) | `PickupCodeService`, `PICKUP_OTP_KEY`; `docs/dispatch/pickup-verification-security.md` | **Built and tested**; TTL and attempt limits awaiting business; **no SMS/WhatsApp delivery** |
| Phase 15 trip completion evidence | `trip_completion_records`; `POST /v1/driver/trips/{id}/complete` | **Built and tested**; no fare, invoice, ledger or payout (Phase 18) |
| Phase 15 CUS-07 assigned driver and vehicle shown to the customer | `GET /v1/trips/booking/{bookingId}` | **Built and tested** |
| Phase 15 support (customer and driver tickets, internal notes) | `/v1/support/*`, `/v1/admin/support/*` | **Built and tested**; attachments deferred; SLA awaiting business |
| Phase 15 safety (SOS, incidents, emergency contacts) | `/v1/safety/*`, `/v1/admin/safety/*`; `uq_sos_alerts_one_open_per_user_trip` | **Built and tested**; an internal queue only, **no emergency-service contact**; escalation procedure awaiting business |
