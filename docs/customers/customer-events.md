# Customer audit and lifecycle events

Audit rows go to `audit_logs` (entity_type `customer`, entity_id = customer id; sub-resource ids in `entity_id` with `entity_type` e.g. `customer_address` and `customerId` in `after_values`). Fields: actor, actor roles, action, correlation id (request id), IP, user agent, optional reason, sanitised flat before/after. Values are field *names*, flags and ids only: no names, phone numbers, addresses, dates of birth, tokens or storage keys. Written in the business transaction – a rollback leaves no audit row.

| Action | Trigger |
|---|---|
| `customer.profile.updated` / `.repaired` | PATCH /me; missing-profile repair |
| `customer.profile_picture.uploaded/replaced/removed` | picture changes |
| `customer.address.created/updated/removed/default_changed` | addresses |
| `customer.emergency_contact.created/updated/removed` | contacts |
| `customer.preferences.updated`, `customer.privacy.updated` | preferences/privacy |
| `customer.consent.granted/withdrawn`, `customer.legal_document.accepted` | consent |
| `customer.account.deactivated`, `customer.deletion.requested/cancelled` | lifecycle |
| `customer.status.changed` | staff status change (with reason) |
| `customer.viewed` | staff opened a customer detail |

## Lifecycle events (transactional outbox, version 1)
`customer.account.deactivated`, `customer.status.changed`, `customer.deletion.requested`, `customer.deletion.cancelled`, `customer.consent.granted`, `customer.consent.withdrawn`, `customer.legal.accepted`. Payload: `{ version: 1, customerId, occurredAt, … ids and new state }` – no personal data. Aggregate type `customer`. There are no consumers in this phase; jobs wait in the queue until a later phase subscribes. Profile/address/preference changes are audit-only.

## Phase 10.19: contract review, consumers and dispatch behaviour

**Envelope (version 1), on every customer event:** `version` (1), `customerId`, `occurredAt` (ISO-8601). The envelope is written last so event data can never override it. The outbox row supplies `event_type`, `aggregate_type = 'customer'`, `aggregate_id = customerId` and the event id (UUID, also the BullMQ job id, so it is the idempotency key consumers must deduplicate on).

| Event | Extra keys | Future consumer |
|---|---|---|
| `customer.consent.granted` | `documentId`, `docType`, `documentVersion` | Notifications (Phase 17: marketing list), compliance reporting |
| `customer.consent.withdrawn` | `documentId`, `docType` | Notifications (Phase 17: suppress marketing) |
| `customer.legal.accepted` | `documentId`, `docType`, `documentVersion` | Booking (Phase 13: gate on current terms) |
| `customer.account.deactivated` | `userId`, `status` | Notifications, Phase 13 and 14 (stop open holds), support tooling |
| `customer.deletion.requested` / `.cancelled` | `requestId` | Support / compliance workflow (staff review), Phase 14 (retention check) |
| `customer.status.changed` | `userId`, `from`, `to` | Notifications, Phase 13 and 14 (restrict new activity) |

(`version` used to be overwritten by the document version on consent events; that key is now `documentVersion`.) No event carries email, mobile, name, free-text reasons, tokens or file paths. A test (`test/customers/lifecycle-events.e2e-spec.ts`) asserts the exact key set of every event and scans the serialised payloads for personal data.

### Dispatch, accumulation and replay

* **Durable record = PostgreSQL `outbox_events`.** Redis only holds a short-lived copy.
* The scheduled dispatcher (`OUTBOX_DISPATCH_ENABLED=true`) publishes **only event types that a registered consumer declares** (`OutboxConsumerRegistry`). Events with no consumer, including every customer event today, stay `pending`: not published, not counted as attempts, not retried, nothing written to Redis. They are dispatched automatically the moment a consumer for their type is registered, which is the replay mechanism. Before this change enabling the dispatcher would have published them to a queue whose only worker silently completed (discarded) anything it did not recognise.
* The single outbox worker (`OutboxRouter`) hands each job to its declared consumer and **fails visibly** (`UnroutableOutboxEventError`, retried 3 times with backoff, then retained in the failed set) instead of completing a job nobody handled. The auth-mail consumer follows the same rule.
* Redis retention is bounded for every event type: completed jobs 24 h or 1000, failed jobs 7 days or 5000; authentication email jobs 1 h and 24 h.
* New partial index `idx_outbox_pending_type (event_type, created_at) WHERE status = 'pending'` (forward migration `OutboxRoutingIndex`) so polling for routed types does not walk the unrouted backlog.
* **PostgreSQL growth.** Unconsumed `pending` rows are small (identifiers only) but are never removed automatically. **Mandatory before production:** decide retention (suggested: keep `published` rows 30 to 90 days, `pending` until consumed) and add a purge job in the phase that introduces the first consumer. The `failed` status (10 publish attempts) needs an operator replay procedure: set `status='pending', attempts=0` for the chosen ids.
* **Replay requirements for consumers:** at-least-once delivery, so consumers must be idempotent on the event id; ordering is by `created_at` per aggregate only approximately, so consumers must tolerate reordering and use `occurredAt`.
