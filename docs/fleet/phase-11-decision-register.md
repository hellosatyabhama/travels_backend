# Phase 11 decision register (D-01 to D-40)

Status values: **approved** (decided by you), **default** (recommended default being used for planning, not yet confirmed), **open** (must be decided before the batch that depends on it), **proposed** (engineering proposal awaiting confirmation). Nothing marked default, open or proposed is treated as business policy.

| ID | Decision | Status | Resolution or default | Needed before |
|---|---|---|---|---|
| D-01 | Partner portal scope | **approved** | Phase 11 is admin-managed. Partner self-service and driver invitations are deferred to a later release. Partner-scoped authorization and ownership boundaries are preserved. No unfinished partner endpoints, no invitation tables. `self_service_enabled` is read-only (always false) | closed. Batches 11.23 and 11.24 of the original plan are **withdrawn** |
| D-02 | Approval authority | **approved** | Authorised operations staff and administrators approve drivers, vehicles and partners. Existing permissions are reused. Seed change for partners applied in 11.1: `OPERATIONS` gains `fleet:approve` (idempotent). `drivers:approve` and `vehicles:approve` are added to `OPERATIONS` in the batches that introduce those endpoints | partners done; drivers 11.15; vehicles 11.8 |
| D-03 | Required document set and which types block assignment | default | keep the seeded flags (placeholders), confirm with operations | 11.5, 11.10, 11.13 |
| D-04 | Vehicle category launch catalogue | **approved (proposed configurable)** | Hatchback 4, Sedan 4, Compact SUV 4-5, SUV 6-7, MPV 6-7, Traveller 8-12, Mini Bus 13-16 passengers, driver excluded. These are configurable categories, not universal specifications. The seven seeded categories are inspected and any difference from the existing codes/data is documented before 11.3 changes anything; nothing is overwritten silently | 11.3 |
| D-05 | Vehicle seating rule | **approved (rule), details default** | validate vehicle seating capacity against the selected category's `passenger_capacity` (category capacity semantics are reviewed in 11.7 before coding; no new rule invented). Default: seats >= category capacity | 11.7 |
| D-06 | Registration number | default | normalise only (uppercase, strip spaces and hyphens), no state-format regex | 11.7 |
| D-07 | Vehicle photos | **approved** | multiple photos with primary selection; a forward migration is approved if the schema cannot support it (it cannot: `vehicle_photos`). Reuse Phase 10 image pipeline | 11.9 |
| D-08 | Amenities per vehicle or per category | default | per category (existing `vehicle_category_features`) | 11.9 |
| D-09 | Driver-vehicle association across partners | **approved** | no cross-partner association unless an explicitly approved workflow permits it; safe under concurrency (exclusion constraints already guard overlap; the same-partner rule is added and tested) | 11.18 |
| D-10 | Maintenance coupling to vehicle status | default | calendar block only; `maintenance` status set manually | 11.21 |
| D-11 | Driver approval criteria, re-approval triggers, four-eyes | default | licence or licence-expiry change returns the driver to review | 11.14, 11.15 |
| D-12 | Documents: types, scanning, retention | **approved** | accept PDF, JPEG, PNG; validate extension, MIME, signature and size; reuse private storage; reusable malware-scanning abstraction (ClamAV preferred, self-hosted, **not installed or deployed yet**, subject to resource assessment on the 2 vCPU / 8 GB VPS); documents stay quarantined until a scan succeeds; scanner failure never marks a document clean; scanning and administrative verification are separate; no external scanning services; PDF parsing dependency to be proposed (purpose, security, maintenance, resources) before installing; retention configurable, no arbitrary statutory period, no automatic permanent deletion | 11.2 |
| D-13 | Licence class versus vehicle class | default | not enforced, recorded only (regulatory) | 11.15 |
| D-14 | Sensitive fields (PAN, licence, identity document numbers) | **approved (principles)** | treated as sensitive; masked in lists; full-value access only through explicitly authorised, audited workflows; never in logs, outbox events or errors; an encryption migration strategy is to be proposed for existing plaintext columns (see below). In 11.1 PAN is neither accepted nor returned in full | 11.12 |
| D-15 | Partner suspension cascade | default | suspended partner is unavailable for new assignments; existing bookings go to operations review; no automatic cancellation. 11.1 records the status only, consumers must check `operational_status = 'active'` | 11.18, Phase 15 |
| D-16 | Offboarding and retirement with future bookings | default | blocked while future active assignments exist | 11.8, 11.15 |
| D-17 | Expiry grace and reminders | default | no grace, reminders per `reminder_days_before_expiry` | 11.17 |
| D-18 | Driver payout details during onboarding | default | reported as an open onboarding item; belongs to Phase 14 | Phase 14 |
| D-19 | Partner lifecycle | **approved (principles)** | approved principles: approval and operational activation are separate; rejected partners stay rejected during Phase 11 (reapplication deferred); rejection, suspension and deactivation require a reason; suspended and inactive partners are ineligible for new bookings and assignments; existing confirmed bookings are never cancelled automatically; history stays available to authorised staff. Review of `partner-transitions.ts` against these (11.2): all hold, with two notes below. Implemented table: approve/reject from pending, activate/deactivate while approved, suspend from approved, reinstate from suspended (returns to approved but operationally inactive). A rejected partner is terminal (no re-open); partner type is not editable; no delete endpoint. Confirm or amend | before production use |

## Additional approved architecture decisions

1. **Driver eligibility** is derived by a centralised service from driver status, approval status, document verification and expiry, licence validity and operational restrictions. It does not rely only on the stored flag. Database dispatch protections (`fn_check_assignment_eligibility`) stay. Batch 11.14.
2. **Vehicle capacity** is validated against the category; the category capacity semantics are reviewed before coding (11.7).
3. **Driver-vehicle association**: same partner only (see D-09), concurrency-safe.
4. **Document file reuse**: a file may be linked to one document record only; review of ownership, upload purpose, file lifecycle and constraints decides whether a forward migration is needed (11.2).
5. **Vehicle photo gallery**: forward migration approved (11.9).
6. **Sensitive information**: see D-14.

## Sensitive column inventory and encryption strategy (proposal for D-14)

| Column | Today | Risk | Proposed strategy |
|---|---|---|---|
| `fleet_partners.pan` | plaintext `varchar(10)` with format CHECK | PAN exposed to anyone with database or backup access | add `pan_ciphertext`, `pan_hash` (keyed HMAC for uniqueness and lookup), `pan_last4`; backfill if any rows exist; then drop `pan` and its CHECK in a second forward migration; format validation moves to the service. Same AES-GCM key service as the licence number. Sequenced with 11.12 (licence encryption) because both need the new key purpose and HMAC key. **Until then PAN is not accepted by any API** |
| `driver_profiles.licence_number_*` | already modelled as encrypted + hash + last4 | none; hash must be a keyed HMAC, not plain SHA-256 | implement in 11.12 |
| `*_documents.document_number` | plaintext `varchar(100)` | registration, policy and identity numbers readable in the database | same pattern (ciphertext, keyed hash, last4) applied through a forward migration in the document engine batch (11.5), decided with the document types |
| `driver_profiles.date_of_birth` | plaintext `date` | personal data | restrict reads, never log; encryption decision with 11.12 |
| `fleet_partners.contact_email`, `contact_phone` | plaintext | business contact data | masked in lists, full in the audited detail view; no encryption proposed |

Full-value reads: no endpoint returns a full PAN or licence number. If a workflow ever needs it, it must be a dedicated endpoint with `step-up`, an explicit permission, an audit row (`...revealed`) and rate limiting. None is planned.

## Phase 11.2 review of D-19 against the implementation
| Principle | Implementation | Result |
|---|---|---|
| Approval and activation separate | `approve` leaves the partner `inactive`; `activate` is a second action | matches |
| Rejected stays rejected | `rejected` has no outgoing action; no re-open | matches |
| Reason for rejection, suspension, deactivation | enforced (400 `REASON_REQUIRED`) | matches |
| Reason for **reinstate** | also mandatory | **approved: a reason is required** (confirmed after 11.2) |
| Suspended and inactive partners ineligible for new bookings and assignments | the status is stored and evented, but **the database assignment guard `fn_check_assignment_eligibility` does not look at the partner's status** | **gap, not fixed in 11.2** (no unnecessary migration): enforce in the assignment batch (11.18) and in the booking/dispatch phases, either by extending that function in a forward migration or by an eligibility service |
| Confirmed bookings not auto-cancelled | nothing in the partner module touches bookings | matches |
| History available to authorised staff | no delete endpoint; soft-deleted rows are only hidden from lists | matches |
OPERATIONS permission split (read and decide, no create/edit) is approved and unchanged.

## New decisions opened in 11.2
| ID | Question | Status | Needed before |
|---|---|---|---|
| D-20 | PDF structural validation | **approved: qpdf** | `qpdf --check` is the preferred validator, run isolated (generated private paths, never shell-built from file names; timeout, memory limit, bounded concurrency). Success is not proof of safety or authenticity; encrypted PDFs never bypass scanning. Not installed; real qpdf and hostile-document testing recorded for Phase 20 | production document uploads |
| D-21 | ClamAV | **approved: trial in Phase 20** | not installed now; fail-closed kept; scanner `test` stays prohibited in production; default stays `none`. Real memory, CPU, startup, signature update, throughput, latency and BullMQ/outbox delivery measurements are **pending**. No production document-processing readiness is claimed | Phase 20 |
| D-22 | Document image metadata | **approved** | official documents keep their original bytes and metadata (evidentiary integrity); access is restricted and metadata is never exposed in ordinary responses, logs, audit values or events. Non-evidentiary images (vehicle gallery, profile pictures) are stripped through the existing image pipeline. Originals are never modified | now |
| D-23 | Document retention | **approved (principle)** | periods stay configurable, no statutory period invented, no automatic deletion of official documents, verification and audit history preserved; final retention and deletion policy approved separately | production |
| D-24 | Orphan cleanup | **approved: report-only** | automatic deletion stays disabled; conservative age and reference checks kept; attached or in-process files are never deleted; real-volume testing deferred to Phase 20 | Phase 20 |

## Phase 11.3 decisions
| ID | Decision | Status | Notes |
|---|---|---|---|
| D-19 follow-up | **BLOCKING for Phase 11 completion:** `fn_check_assignment_eligibility` must also reject partner-owned vehicles/drivers whose partner is suspended, inactive or otherwise ineligible | **approved requirement, not yet implemented** | implement in the driver-vehicle association / eligibility batch (11.18 or the eligibility service) with a forward migration; new assignments only. Existing confirmed bookings, trips and history are preserved; nothing is cancelled automatically. Tracked in `phase-11-progress.md` as a gate for 11.26 |
| D-04 | Launch catalogue: Hatchback 4, Sedan 4, Compact SUV 4-5, SUV 6-7, MPV 6-7, Traveller 8-12, Mini Bus 13-16 (driver excluded) | approved (configurable) | the category management API is built; creation of these rows is D-25 |
| D-25 | Launch catalogue and the seeded placeholders | **approved (revised)** | nine categories (BIKE, SCOOTY, HATCHBACK, SEDAN, COMPACT_SUV, SUV, MPV, TRAVELLER, MINI_BUS; min/max 1/1, 1/1, 4/4, 4/4, 4/5, 6/7, 6/7, 8/12, 13/16) are seeded as `draft` and activated by staff; the seven `SEATER_*` placeholders are preserved unchanged; 16 categories seeded. Implemented in migration `TwoWheelerCatalogue` and the idempotent seed | done (11.3 revision) |
| D-26 | Passenger capacity semantics | **approved (revised)** | capacity excludes the driver or rider; supported range 1-16; Bike and Scooty are exactly one bookable passenger under the chauffeur-driven model; `vehicles.seating_capacity` uses the same unit; seating-vs-category validation is the 11.8 contract |
| D-27 | Category images and the public catalogue | deferred | image through the Phase 10 pipeline when built; public read API is Phase 12 |
| D-28 | Luggage and air conditioning | **approved** | zero luggage is permitted and air conditioning is never mandatory (two-wheelers); the activation gate is a specific vehicle class and a name only |

## Phase 11.3 revision: two-wheelers (open business and compliance decisions)
| ID | Question | Status | Needed before |
|---|---|---|---|
| D-29 | Regulatory eligibility of commercial two-wheeler passenger service: legality per state/city, permits, licence endorsement, insurance cover, age limits, helmet and safety rules, passenger and rider requirements | **open (business and compliance); nothing assumed** | activating BIKE/SCOOTY for customers |
| D-30 | Driver licence class required for two-wheeler riders (`driver_profiles.licence_class` is free text; no mapping to vehicle class exists) | open (compliance) | driver onboarding batches (11.12-11.15) |
| D-31 | Vehicle documents for two-wheelers (are registration, insurance, fitness, permit and PUC required, different, or additional?) | open (compliance) | vehicle document batch (11.10) |
| D-32 | Self-drive rental, on-demand bike-taxi workflow and automatic dispatch | **not approved, not built** | explicit approval required |
| D-33 | Bike/Scooty pricing, service-type availability and service areas | open (business, Phase 12-14) | pricing |

## Decisions approved after Phase 11.3 (checkpoint 11.8)
| ID | Subject | Status | Decision and effect |
|---|---|---|---|
| D-29 | Commercial two-wheeler eligibility | **approved (principle)** | Bike and Scooty are driver-operated, scheduled, whole-vehicle, manual-dispatch services. Category ACTIVATION is separate from COMMERCIAL OPERATING ELIGIBILITY: new column `vehicle_categories.operating_eligibility` (`eligible` \| `compliance_pending`, migration `CategoryOperatingEligibility1796002700000`). Motorcycle/scooter classes start `compliance_pending` (seed and create) and a category moved into those classes is forced back to it. Vehicles and drivers can be prepared administratively; a category is offerable only when `status = active AND operating_eligibility = eligible` (`categoryOfferable()`; Phase 12 search/booking and the 11.18 assignment guard must use it). Changing it needs `vehicle_categories:manage`, step-up and a reason; audited. Jurisdiction-specific compliance verification remains a production launch requirement; no statute is asserted |
| D-30 | Licence class compatibility | **approved (design to follow)** | configurable licence-class to vehicle-class compatibility, not free text, multiple authorised classes, no invented official mapping, operational eligibility blocked when compatibility cannot be established. Designed in the driver licence batch (11.12) and enforced by the eligibility engine (11.14) |
| D-31 | Vehicle document requirements | **approved (design to follow)** | configurable requirements by vehicle class and operating jurisdiction on the existing document-type and verification infrastructure. TODAY `document_types` is global, so the 11.8 activation gate uses the same global required set for every class (known limitation); the class/jurisdiction applicability mapping is the 11.10 migration |
| D-32 | Booking model | **confirmed** | self-drive, on-demand ride-hailing, automatic dispatch and per-seat booking stay out of MVP |
| D-33 | Two-wheeler pricing and service areas | **deferred to Phase 12**; nothing seeded |
| D-19 | Partner eligibility in `fn_check_assignment_eligibility` | **blocking for Phase 11 completion**, scheduled for 11.18 (the vehicle batches up to 11.8 do not create assignments) |
| D-34 | Vehicle activation authority | **approved (applies D-02)** | `OPERATIONS` gains `vehicles:approve` (idempotent seed, 317 role-permission mappings). Activation is a separate endpoint (`POST /admin/vehicles/{id}/activate`, `vehicles:approve` + step-up); the generic status endpoint cannot target `active` |
| D-35 | Vehicle lifecycle | **engineering proposal, confirm** | table in `vehicle-rules.ts`; reason mandatory for inactive/maintenance/suspended/retired; `retired` is final; retirement refused while future booking assignments or active standing assignments exist (D-16); other non-active moves report the commitments and cancel nothing |
| D-36 | Partner addresses | **built (11.6)** | admin-managed only; one live primary per type; soft delete; a rejected partner accepts no address changes; no coordinates verification |

| D-35 | Vehicle lifecycle | **approved**; reviewed against the table in `vehicle-rules.ts`: no material difference (retired terminal; reasons for inactive/maintenance/suspended/retired; retirement blocked by commitments; maintenance/suspension return goes through the full activation gate). Added: a rejected or suspended partner blocks activation |
| D-37 | Rejected partners | **approved**: operationally read-only (history readable). Enforced now: addresses, vehicle registration/activation, photos, documents. Future: drivers (11.12+), bookings and assignments (11.18, Phase 13) |
| D-38 | Photo primary state | `vehicle_photos.is_primary` authoritative; `vehicles.primary_photo_file_id` is a trigger-written mirror |
| D-39 | Document requirement policies | baseline = document type flags; active approved policy replaces it; precedence category > class > city > state; exclusion constraint prevents ambiguity; nothing seeded; the DB assignment guard still reads the baseline (align in 11.11/11.18) |
| D-40 | Gallery defaults | 12 photos, 5 MB, 200-6000 px, 24 MP: engineering defaults, configurable |

## Phase 11.11 update
| D-19 | Partner operational eligibility in the assignment guard | **implemented and verified (application and database)** in 11.11: `fn_check_assignment_eligibility` requires an approved and active partner; reinstatement restores `approved + inactive` until activated. Comprehensive integration verification remains an item of 11.18. |
| D-35 | Vehicle lifecycle | **approved** (confirmed) |
| D-37 | Rejected partners read-only | **approved** (confirmed) |
| D-41 | Catalogue visibility vs assignment | category `status` is not an assignment condition (existing bookings stay fulfillable); `operating_eligibility` is (engineering decision, flagged for review) |

## Phase 11.12 update
| D-41 (revised) | Catalogue visibility vs assignment | **approved rules:** draft categories are unpublished and cannot be quoted or booked; active categories are offered only when every commercial/operating condition passes; inactive categories cannot be offered for new quotations or bookings; an existing confirmed booking may still be fulfilled after its category turns inactive if current vehicle, driver, partner, document and operating eligibility pass; draft categories are not unrestricted assignment candidates; existing assignments stay accessible and closable; catalogue changes never cancel bookings or trips; D-29 operating eligibility always applies. **Implementation gap:** today's guard ignores catalogue status entirely (it does not distinguish a confirmed booking from a new assignment). `booking_assignments.booking_id` -> `bookings.status` makes the distinction possible, but bookings are not implemented; scheduled for 11.18 and the booking/dispatch phases. |
| D-42 | Encryption at rest for identifiers | **implemented:** AES-256-GCM envelope `sb1`, dedicated keyring (data key + separate blind-index key), AAD = entity/record/field, key versions with rotation utility; PAN and document numbers encrypted; licence number encrypted with keyed blind index; GSTIN, registration number, hashes and UUIDs intentionally unchanged (`sensitive-data-encryption.md`) |
| D-43 | Production keys | **required at startup in production**; absent keys fail closed elsewhere; operator generates keys locally |
| D-44 | Legacy plaintext columns | kept, write-blocked (`NOT VALID` checks); dropped only by a later approved migration after `sensitive:backfill` reports 0 remaining |
| D-45 | Licence number format | 8-40 letters/digits after removing separators: engineering default, **awaiting business confirmation** |
| D-46 | Cross-partner assignment rule | still mandatory for 11.18 (no rule exists in the database) |


## Phase 11.13 - 11.26 update
| D-47 | Driver profile complete | display name of at least 2 characters; **engineering default** |
| D-48 | Driver document requirement | the evaluator requires EVERY active required driver document type (no per-jurisdiction policy yet, D-31 pending) |
| D-49 | Pair evaluation | one SQL function (`fn_assignment_pair_blockers`) used by both guards and the API; the stored eligibility flag is a cache only |
| D-50 | Same-owner rule (D-46) | **implemented**: driver and vehicle must belong to the same partner or both be platform-owned |
| D-51 | Licence-class rules (D-30) | **architecture implemented, nothing seeded, fail closed**: no assignment is possible until the business approves and activates rules (production prerequisite) |
| D-52 | Availability blocks | block never overrides a live commitment; the booking guard refuses new assignments over active blocks; maintenance records mirror a block and never change vehicle status |
| D-41 | Catalogue status vs assignment | **enforced in the booking guard** (draft never, inactive only for a confirmed booking, closed bookings refused); quote/booking-creation checks belong to Phases 12/13 |
| D-19 | Partner eligibility | **implemented and verified end to end** in 11.11 and 11.18 |
| D-29, D-31 | Two-wheeler commercial approval, jurisdiction document policies | **pending business input**; nothing seeded |
