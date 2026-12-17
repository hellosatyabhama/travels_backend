# Phase 17 deferred test scenarios (Phase 20 and later)

Essential Phase 17 invariants (ownership, authorisation, idempotency, transactional consistency, fail-closed behaviour) are **tested now** (`phase-17-test-results.md`). The scenarios below need real providers, devices, scale or approved policy and are not executed.

| ID | Scenario | Needs |
|---|---|---|
| DT-01 | Real Android push delivery (FCM), including token invalidation response | D-NOTIF-01, device |
| DT-02 | Real iOS push delivery via APNs through Firebase | D-NOTIF-01/02, iPhone |
| DT-03 | APNs integration, background/locked-screen display of the generic payload | D-NOTIF-02 |
| DT-04 | Real SMTP delivery: TLS, rejected recipient, greylisting, bounce handling, SPF/DKIM | D-NOTIF-19 |
| DT-05 | Real SMS delivery and provider rate limits | D-NOTIF-03 |
| DT-06 | DLT compliance (entity, sender id, template match) | D-NOTIF-04 |
| DT-07 | Real WhatsApp template delivery, language codes, parameter order | D-NOTIF-05/06 |
| DT-08 | Provider webhook verification: signature, replay window, out-of-order status, duplicate events | a chosen provider |
| DT-09 | Provider rate limiting (429 / retry-after) end to end | providers |
| DT-10 | Provider outage and recovery (circuit of retries, recovery sweep) | providers |
| DT-11 | High-volume processing (throughput, queue depth, DB growth) | load environment |
| DT-12 | Reminder scheduler (if approved) | D-NOTIF-11 |
| DT-13 | Multi-instance workers (several orchestrators/recovery workers/delivery workers on one database) | ≥2 instances |
| DT-14 | Multi-instance WebSocket delivery (shared bus) and sticky sessions | D-NOTIF-16 |
| DT-15 | Long-running queue stability (days), Redis memory, completed/failed job retention | soak environment |
| DT-16 | Notification/device-token/delivery-attempt retention execution and database growth | D-NOTIF-09/10 |
| DT-17 | Provider delivery ambiguity in the real world (accepted-but-timed-out), duplicate rates after manual retry | providers, D-NOTIF-20 |
| DT-18 | Preference/consent race conditions under real concurrency (opt-out while a send is in flight) and legal review of the precedence | D-NOTIF-07/08 |
| DT-19 | Quiet hours / frequency limits (if approved) | D-NOTIF-17 |
| DT-20 | Wording review: lock-screen safety of every approved template, per language | D-NOTIF-18 |
| DT-21 | Safety escalation notifications to authorised staff (if approved) | D-NOTIF-14 |
| DT-22 | Tracking privacy notices (if approved) | D-NOTIF-15 |
| DT-23 | Fleet-partner notices (if a contact model is approved) | D-NOTIF-12 |
| DT-24 | Role review of read/publish/retry permissions | D-NOTIF-13 |
| DT-25 | Real-device account switching (logout/login of two users on one phone) and offline behaviour | devices |
| DT-26 | Reconnect and unread-count consistency on mobile networks | devices |
| DT-27 | Disaster recovery: restore with in-flight `processing`/`delivery_unknown` rows; Redis loss | DR environment |
| DT-28 | Security penetration testing of notification APIs and the socket | Phase 20 |
| DT-29 | Comprehensive cross-module business workflow regression | Phase 20 |
| DT-30 | Behaviour behind HTTPS/WSS and a reverse proxy | Phase 21 |
| DT-31 | Activation gap policy: stop/start of the orchestrator, late notification of post-activation events | Phase 20 |
| DT-32 | Outbox scan cursor and ledger query plans at production-scale data; long-transaction outbox rows beyond the scan lag | Phase 20 |
| DT-33 | Per-device push partial-failure retry (deferred enhancement) | Phase 20 |

Carried forward unchanged from earlier phases (not resolved here): the P0 booking inventory concurrency deadlock, previously exposed test-session token revocation, HTTPS/WSS, authenticated tracking workflow validation, tracking consent notice/legal basis/retention, dispatcher policy, tracking resume authority, real-device GPS, tracking multi-instance/load, raw-SQL tracking termination race, tracking partition worker, payment provider and document scanner configuration, Dockerfile/dockerignore synchronisation, off-server backups, full disaster recovery, Phase 20 and Phase 21 work.
