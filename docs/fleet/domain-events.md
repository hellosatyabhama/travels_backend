# Fleet domain events (Phase 11.25)

All events are written to `outbox_events` in the **same transaction** as the change (`FleetAuditService.publish`), carry `version: 1` and ids/state only. They never contain document numbers, licence numbers, PAN, file paths, hashes, reasons' free text beyond what the audit row holds, or customer data. Event ids are unique per row, so consumers deduplicate on the outbox id.

| Aggregate | Event types | Likely consumer |
|---|---|---|
| fleet_partner | `fleet.partner.created`, `.updated`, `.status_changed`, `.address_changed` | Phase 12 (service areas), 17 (notifications) |
| vehicle_category | `fleet.category.created`, `.updated`, `.status_changed`, `.operating_eligibility_changed` | Phase 12 (catalogue, pricing) |
| vehicle | `vehicle.registered`, `vehicle.updated`, `vehicle.status_changed`, `vehicle.photos_changed`, `vehicle.document_policy_changed` | Phase 13 (inventory), 15 (dispatch) |
| document (partner, vehicle, driver) | `fleet.document.submitted`, `.scan_requested`, `.review_started`, `.approved`, `.rejected`, `.superseded`, `.expired`, `.expiring` | scanner worker (11.2), Phase 17 (reminders) |
| driver | `fleet.driver.approved`, `.rejected`, `.changes_requested`, `.suspended`, `.reinstated`, `.onboarding_submitted`, `.eligibility_changed`, `.partner_changed`, `.availability_changed` | Phase 15 (dispatch), 17 |
| driver_vehicle | `fleet.driver_vehicle.assigned`, `.ended` | Phase 15 |
| availability_block | `fleet.availability_block.created`, `.released` | Phase 13, 15 |
| maintenance | `fleet.maintenance.scheduled`, `.updated`, `.completed`, `.cancelled` | Phase 15, 17 |

Operating notes:

- **Retention and replay:** events stay `pending` until a consumer is registered (see the outbox documentation from Phase 10.19); nothing is discarded. Replay means re-marking rows pending; consumers must be idempotent.
- **Naming:** new code uses `fleet.<aggregate>.<verb>`; the four `vehicle.*` names predate that convention (11.8-11.11) and are kept for compatibility. Renaming is a future, versioned change.
- **No consumers exist yet** in this phase by design; unconsumed events are not an error.
