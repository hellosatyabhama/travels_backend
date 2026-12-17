# Notification architecture, delivery lifecycle, queue, retry and recovery

## 1. Flow

```
Business module ──(same DB transaction)──▶ outbox_events
                                              │   (read directly, FOR UPDATE SKIP LOCKED, one event per transaction)
                                              ▼
                            Orchestrator (NOTIFICATION_ORCHESTRATOR_ENABLED)
        registry rule → recipient resolution → eligibility → template (published version, user locale or en) → render
                                              │
                    one transaction: notifications rows (+ dedupe_key) + notification_event_ledger row
                                              │ after commit only
                  ┌───────────────────────────┴───────────────────────────┐
         in_app: status delivered                           external: status pending → BullMQ job (id only)
         realtime signal (best effort)                      notifications-push|email|sms|whatsapp
                                                                          │
                                       DeliveryService.deliver: atomic claim → re-check eligibility → provider
                                                                          │
                                       sent | retry_scheduled | failed | delivery_unknown | suppressed
```

Business modules never call a provider and never depend on this module. A provider failure cannot roll back a booking, payment, dispatch, trip or support transaction because delivery happens after, from durable rows.

**Why the orchestrator reads `outbox_events` itself:** the shared outbox dispatcher only publishes event types some registered consumer declares and is gated by `OUTBOX_DISPATCH_ENABLED` (off). Registering a consumer would change what the global dispatcher publishes for every module, and would make notifications depend on Redis for their *creation*. Reading the table directly leaves global outbox semantics, existing consumers and the authentication mail consumer untouched, and works with the dispatcher off. Events older than `NOTIFICATION_EVENTS_SINCE` are never processed, so enabling the orchestrator never replays history.

## 2. Components

| Concern | File |
|---|---|
| Event/purpose registry | `core/registry.ts` |
| Rendering and template validation | `core/renderer.ts` |
| Eligibility (pure) | `core/eligibility.ts` |
| Idempotency key | `core/idempotency.ts` |
| Orchestration | `orchestrator.service.ts` |
| Recipient resolution / facts | `recipient-resolver.service.ts`, `notification-facts.service.ts` |
| Delivery | `delivery/delivery.service.ts`, `delivery/delivery-queue.service.ts`, `delivery/recovery.service.ts` |
| Providers | `delivery/provider.contract.ts`, `providers.ts` (none, mock), `smtp-email.provider.ts`, `provider-registry.ts` |
| Self-service | `inbox.service.ts`, `preferences.service.ts`, `devices.service.ts`, `notifications.gateway.ts`, `realtime.bus.ts` |
| Admin | `templates.service.ts`, `notification-admin.service.ts`, `notification-audit.ts` |

## 3. Guarantees (stated precisely)

* **Logical creation is exactly-once per (event, purpose, user, channel):** `dedupe_key = n1:<outboxEventId>:<purpose>:<userId>:<channel>` under the existing unique index, plus the ledger primary key. The template version is deliberately not in the key, so republishing a template cannot cause a second notification for the same event.
* **Atomic:** the notification rows and the ledger marker commit together or not at all. An orchestration error rolls everything back and records a retry with backoff in the ledger (outcome `retry`, then `failed` after `NOTIFICATION_EVENT_MAX_ATTEMPTS`).
* **Multi-worker safe:** `FOR UPDATE SKIP LOCKED` on the outbox row; the delivery claim is one atomic UPDATE.
* **External delivery is at-most-once per attempt and never claimed exactly-once.** A provider can accept a message and the answer can be lost. That case is recorded as `delivery_unknown` and is **not** retried automatically.
* **Provider acceptance ≠ delivery.** `sent` means the provider accepted it. `delivered` is used only for in-app rows (the app creates them); no provider callbacks exist yet, so push/email never reach `delivered`.
* **Redis/BullMQ is transport, never the record.** Lose Redis and the rows are still `pending`/`retry_scheduled`; the recovery sweep re-publishes them.

## 4. Delivery lifecycle

Statuses: `pending, scheduled, queued, processing, sent, delivered, retry_scheduled, failed, delivery_unknown, suppressed, cancelled`. Existing states were reused; added: `queued, processing, retry_scheduled, delivery_unknown, suppressed`.

```
pending ─▶ queued ─▶ processing ─▶ sent ─▶ delivered*          (* in-app only; sent→failed allowed for late bounces)
   │          │            ├─▶ retry_scheduled ─▶ pending/queued/processing
   │          │            ├─▶ failed ─(controlled retry)─▶ pending
   │          │            ├─▶ delivery_unknown ─(controlled retry + acknowledgement)─▶ pending
   │          │            └─▶ suppressed (eligibility changed) / cancelled
   └──────────┴─▶ suppressed / cancelled
```

A database trigger (`fn_check_notification_transition`, managed rows only) enforces the allowed transitions, makes rendered content immutable (title, body, data, channel, recipient, dedupe key, template version) and lets `read_at` be set once. Unmanaged authentication rows keep their Phase 9 behaviour.

## 5. Queue, retry and recovery

* **Claim:** `pending|queued|retry_scheduled` → `processing`, `attempt_count+1`, `locked_until = now()+NOTIFICATION_LEASE_SECONDS`, one UPDATE. Duplicate, stale or replayed jobs find nothing to claim and do nothing. Job id is `n_<id>_a<attempt>`.
* **Eligibility is re-evaluated after the claim**, immediately before the provider call: user status, contact verification, device/session, provider enabled, preference and consent. An opt-out after queueing suppresses the message (`suppressed_reason`).
* **Recipient address/token are resolved server-side at send time**; they are never in the queue payload or in the notification row.
* **Outcomes:** `accepted` → `sent`; `retryable` → `retry_scheduled` (exponential backoff `NOTIFICATION_BACKOFF_BASE_MS`·2ⁿ capped at `…_MAX_MS`, ±20% jitter, up to `NOTIFICATION_MAX_ATTEMPTS`, then `failed` with `<CODE>_EXHAUSTED`); `permanent` → `failed`; `invalid_recipient` (e.g. invalid device token) → token revoked (`invalid_token`) and `failed`; `unknown` or provider timeout → `delivery_unknown`.
* **Rationale for defaults** (technical, not business policy): 5 attempts and 30 s → 1 h backoff bound the duplicate/abuse surface while riding out provider incidents; 120 s lease exceeds the 15 s provider timeout plus DB work; ±20% jitter prevents synchronised retries.
* **Recovery sweep** (`NOTIFICATION_RECOVERY_WORKER_ENABLED`): re-publishes due `pending/queued/retry_scheduled` rows (covers commit-then-publish failure, flushed Redis, crash between scheduling and the delayed job) and moves `processing` rows whose lease expired to `delivery_unknown/LEASE_EXPIRED`. Publishing is idempotent, so concurrent sweeps cannot double-send.
* **Controlled retry** (`POST /admin/notifications/:id/retry`): only `failed` or `delivery_unknown`, bounded by `NOTIFICATION_ADMIN_RETRY_MAX` (409 `RETRY_LIMIT_REACHED`), reason required, recent authentication required, `acknowledgeDuplicateRisk` required for `delivery_unknown` (422), audited, and the send re-runs every eligibility check so a retry cannot override an opt-out. Sent/delivered rows are not retryable.
* **Dead-letter visibility:** `failed` and `delivery_unknown` rows are listed by `GET /admin/notifications?attention=true` (partial index `ix_notifications_attention`); there is no destructive purge.

Known limitations: completed jobs are kept for 1 h by BullMQ, which can delay re-publishing of the *same* attempt id (the recovery sweep covers it); a push to several devices with partial acceptance is not retried per device.

## 6. Workers (all off by default)

`NOTIFICATION_ORCHESTRATOR_ENABLED`, `NOTIFICATION_PUSH|EMAIL|SMS|WHATSAPP_WORKER_ENABLED`, `NOTIFICATION_RECOVERY_WORKER_ENABLED`. No scheduled-reminder worker exists (reminder timing is undecided, D-NOTIF-11). Enabling the notification workers does **not** enable `OUTBOX_DISPATCH_ENABLED`.
