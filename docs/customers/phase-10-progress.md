# Phase 10 progress

| Batch | Status | Notes |
|---|---|---|
| 10.0 Architecture and contracts | done | `customer-architecture.md`, `customer-api.md` |
| 10.1 Profile retrieval | done | `GET /me`, repair of missing profile |
| 10.2 Profile update | done | allow-list, no contact/verification changes |
| 10.3 Profile picture | done | migration `CustomerPhase10`, no image library |
| 10.4 Addresses | done | PostGIS lon/lat 4326, limits, duplicates |
| 10.5 Default address | done | customer row lock; concurrency test |
| 10.6 Preferences | done | language, default trip type only |
| 10.7 Emergency contacts | done | schema supports it; no notifications/SOS |
| 10.8 Consent | done | append-only history |
| 10.9 Legal acceptance | done | no seeded legal text |
| 10.10 Privacy | done | marketing opt-out only; opt-in via consent |
| 10.11 Deactivation | done | blockers, step-up, deletion request record |
| 10.12 Admin management | done | list, detail (audited), status |
| 10.13 Search | done | no new index (justified in admin doc) |
| 10.14 RBAC | done | no new permissions |
| 10.15 Audit / events | done | `customer-events.md` |
| 10.16 Tests | done | see final review for counts |
| 10.17 Docs / Swagger | done | |
| 10.18 Final verification | done | `phase-10-final-review.md` |
| 10.19 Hardening pass | done | email change, sharp re-encoding, orphan cleanup, deactivation tests, outbox routing; `phase-10-security-hardening.md` |
