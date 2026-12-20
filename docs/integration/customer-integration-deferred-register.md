# Customer integration correction: deferred requirements register

Nothing below is resolved by the customer integration correction (service areas, places filter, OpenAPI contract). Each item stays open until the owner shown closes it.

| # | Item | Status | Carried to |
|---|---|---|---|
| 1 | Hourly package search: runtime validation, and a non-empty `/catalogue/packages` response | Not tested (no package fixture); request shape derived from DTO rules | Phase 20 |
| 2 | Return and multi-day journey search/quotation: runtime validation | Not tested (only the one-way refusal of `returnAt` is tested) | Phase 20 |
| 3 | Reschedule: runtime validation (documented only) | Not tested (needs a confirmed booking) | Phase 20 |
| 4 | Quote expiry: runtime validation of `QUOTE_EXPIRED` | Not tested (the expiry column is immutable; code taken from the source) | Phase 20 |
| 5 | Places coverage filter: query performance at volume | Not measured | Phase 20 |
| 6 | Service-area listing: pagination, truncation indicator and scalability | Bounded to 500; no pagination, no indicator (accepted temporarily) | Phase 20 |
| 7 | Wider API response-envelope consistency (admin, finance and other module groups document no envelope or error shapes) | Open; only the customer commercial and booking contracts were corrected | Phase 20 |
| 8 | Wider nullable-schema corrections (auth and billing DTOs use untyped `nullable`) | Open | Phase 20 |
| 9 | Administrative tariff and other historical money fields documented as `number`, not `integer/int64` | Open (the Phase 12 contract allows `number`) | Phase 20 |
| 10 | Guest (logged-out) catalogue access | Deferred decision | Product decision |
| 11 | Book Now / instant booking (`bookNowEnabled` is stored but not exposed and not honoured) | Not activated | Product decision |
| 12 | P0 booking-inventory concurrency deadlock | **Unresolved; production blocker** | Phase 20 |
| 13 | Financial and provider activation restrictions of Phase 18 (28 business decisions, live payout provider, clawback policy, tax and accounting review, production-scale testing) | All still in force; all finance features and providers remain disabled | Business decisions / Phase 20 |
| 14 | Placeholder controller and module cleanup (`catalogue`, `searches`, `service-areas`, `quotes`, `bookings`) | Deferred | Separate cleanup pass |
| 15 | Deployed environment business configuration | Not inspected; see `docs/commercial/customer-journey-readiness.md` | Operations |
