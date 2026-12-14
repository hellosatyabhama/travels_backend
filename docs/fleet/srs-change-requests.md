# SRS change requests (Phase 11.3 revision)

The original requirements documents (`docs/Travel_Booking_Platform_Requirements.docx`, the API specification PDF and the mobile flow documents) are **binary files owned by the business and were not edited by this change**. The amendments below must be applied to them by their owner; the repository documents (traceability, decision register, plan, seed documentation) already reflect them.

| Ref | Original statement (VEH-01 / SRS vehicle categories) | Amendment | Decision |
|---|---|---|---|
| CR-1 | Vehicle categories carry 4-16 passengers (examples: 4, 6, 7, 8, 10, 12, 16 seats) | Launch catalogue of nine configurable categories: Bike 1, Scooty 1, Hatchback 4, Sedan 4, Compact SUV 4-5, SUV 6-7, MPV 6-7, Traveller 8-12, Mini Bus 13-16; supported range 1-16 passengers | D-25 |
| CR-2 | Capacity wording ("seats") | Capacity counts bookable passengers and excludes the driver or rider operating the vehicle | D-26 |
| CR-3 | Categories imply a car-like vehicle with air conditioning and luggage | Two-wheeler categories (Bike, Scooty) are chauffeur-driven with one passenger; zero luggage is permitted; air conditioning is optional | D-28 |
| CR-4 | (none) | Regulatory eligibility of commercial two-wheeler passenger service is a separate business/compliance decision; the platform makes no legal claim | D-29 to D-31 |
| CR-5 | Booking model | Unchanged: scheduled, chauffeur-driven, whole-vehicle. Self-drive rental, on-demand bike-taxi and automatic dispatch are **not** introduced | D-32 |
| CR-6 | (none) | Category activation and commercial operating eligibility are separate controls (`operating_eligibility`); a category must be both active and eligible before customers can book it | D-29 |
| CR-7 | Vehicle approval | Vehicle registration (administrative) and approval/activation (documents verified, `vehicles:approve`) are separate steps; a vehicle is `pending_approval` until approved | D-34 |
| CR-8 | Vehicle images | A vehicle has a gallery with one primary photo; images are re-encoded and stripped of metadata | D-38 |
| CR-9 | Vehicle documents | Required documents are configurable by vehicle class, category and jurisdiction through approved policies; nothing is assumed statutory | D-39 |
| CR-10 | Assignment eligibility | New operational assignments require an operationally eligible partner (approved and active), a commercially eligible category and effective document policies; existing commitments are never auto-cancelled | D-19, D-41 |
| CR-11 | Sensitive identifiers | PAN, document numbers and driving licence numbers are stored encrypted and shown masked; equality matching only through a keyed blind index; no Aadhaar collection | D-42 to D-45 |
| CR-12 | Catalogue visibility | Draft/inactive categories cannot be offered; existing confirmed bookings remain fulfillable; operating eligibility always applies | D-41 |


## Phase 11.13 - 11.26 change requests
- **CR: driver availability windows** are weekly windows within one day (no overnight window); the SRS availability toggle is implemented as `online/offline` plus optional weekly windows.
- **CR: maintenance** is a scheduling record that blocks new assignments; it does not change the vehicle status automatically.
- **CR: partner read/write APIs (11.23/11.24)** withdrawn with the partner portal (D-01); admin-managed only.
- **CR: licence-class compatibility** is configurable, fail closed and unseeded (D-30); the SRS lists no mapping.

## Phase 12 change requests
- **CR: quotation requires a published cancellation policy version** (schema constraint). No policy administration API exists yet, so quotations stay disabled (fail closed) until one is published; a Phase 13 dependency.
- **CR: tax is configuration only.** The platform ships no GST rate or treatment; `PRICING_TAX_MODE` must be set to `none` or `exclusive` (with active rates) by the business before anything is priced.
- **CR: configured route distance is the only billable distance.** No routing provider; a missing route makes the trip unavailable. A reverse route is configured explicitly.
- **CR: search and estimate are stateless**; persisted search sessions are deferred.
- **CR: `tariff_rules` (peak/slab) and `surcharge_rules` are not evaluated**; night, allowance, waiting, toll and parking come from the tariff version.


## Phase 13 change requests
- **CR: customer cancellation and rescheduling use `booking_changes:request`**; the SRS names no permission, and customers hold no `bookings:cancel` (a staff permission). No seed change.
- **CR: advance-payment policy is configuration** (`PAYMENT_ADVANCE_MODE`: `unconfigured|full|percent|fixed`), fixed on the quotation; the SRS states no percentage. Default fails closed.
- **CR: inventory is promised per category and service area** with an operator-set pool ceiling; the SRS implies availability but fixes no model. No pool is seeded.
- **CR: a reschedule keeps the original price and journey duration** and charges only the policy fee; repricing for a different date is not implemented (open business decision).
- **CR: refund execution, payment capture and driver assignment are not part of booking cancellation**; cancellation records refund eligibility only.
- **CR: a quotation is consumed by its first booking**, including when that booking is later cancelled or expires; a new quotation is required.
- **CR: policy publication refuses overlapping published versions of the same policy type** (stricter than the per-definition schema constraint) so that quotations can never face two policies in force.

## Phase 14 (payments, refunds, reconciliation)

- **CR: the payable amount is always derived by the server from the booking** (advance/full/balance/reschedule fee); no API accepts an amount.
- **CR: captured money that cannot be applied is held in a `payment_exceptions` case**, never silently refunded, confirmed or discarded; closing needs evidence and a reason.
- **CR: refunds need a different approver than the requester** and succeed only on payment-provider evidence; the SRS states no approval rule. Thresholds are an open business decision.
- **CR: the balance of a confirmed booking has no due date** (none specified); it can be paid at any time and does not block dispatch.
- **CR: reconciliation compares one Asia/Kolkata business day with the provider**; it records differences and never edits payment history. Accounting/settlement reconciliation is Phase 18.
- **CR: PAYMENT_PROVIDER defaults to `none`; Razorpay is proposed, not selected.**
