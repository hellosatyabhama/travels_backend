# Phase 17 / 18 / 19 (and 20, 21) integration boundaries

Phase 16 builds none of these. It only leaves the following seams.

| Phase | Seam provided by Phase 16 | Explicitly not built |
|---|---|---|
| 17 Notifications | Internal event records for: tracking started, privacy stop, session ended (with reason), tracking unavailable. Recorded through the existing outbox pattern (**[Implemented]**: `tracking.session_started`, `tracking.privacy_stopped`; session end is recorded in the audit log with its reason; there is no consumer). | Any SMS, email, WhatsApp or push delivery; templates; "driver is near" alerts |
| 18 Billing / earnings | History is operational evidence only. `trips.gps_distance_km` stays unpopulated (D-T20). | Distance-based fare adjustments, invoices, driver earnings, payouts, waiting-time charges from GPS |
| 19 Admin / reporting | The admin contracts in `admin-integration-guide.md` and `api-inventory.md` | Dashboards, reports, CMS |
| 20 Testing | Deferred scenarios in `phase-16-deferred-test-scenarios.md` (sustained ingestion load, socket concurrency, multi-device, long trips, penetration, failure recovery) | — |
| 21 Production hardening | HTTPS/WSS, monitoring, **approved retention**, capacity planning, backup/restore verification, partition worker enablement, VPS pre-flight queries | — |

Routing and ETA (TRK-01): no provider is approved; a `RoutingProvider` interface may be documented later, nothing is integrated.

## Future contract: SOS and tracking (D-T19, deferred)
Phase 16 does **not** attach any location to a safety incident, and never contacts emergency services. If the business later approves it, the seam is: an explicit, audited action by an authorised responder on one incident that reads the latest position through the same case-gated access rule (acknowledged or in-progress incident, handled by that employee). Retention of any copied point needs the retention policy first.

## Consumers of the Phase 16 events
`tracking.privacy_stopped` and `tracking.session_started` are written to the outbox in the same transaction as the change. Phase 17 may subscribe; payloads carry identifiers only, never coordinates or the privacy-stop reason.
