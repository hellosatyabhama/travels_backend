# API inventory and database changes

## 1. API inventory (generated OpenAPI, measured)

| Metric | Phase 16 baseline | Phase 17 | Difference |
|---|---:|---:|---:|
| Swagger paths | 295 | **316** | +21 |
| API operations | 365 | **388** | +23 |
| Notification operations | 0 (empty controller) | 23 | +23 |

(`GET` and `POST` share some paths, hence +21 paths for +23 operations. The existing OpenAPI contract assertion in `test/tracking/swagger-contract.e2e-spec.ts` was updated from `352 + 13` to `352 + 13 + 23`.) No existing operation was modified or removed.

**Self-service (11)** — authenticated, own data only: `GET /notifications`, `GET /notifications/unread-count`, `POST /notifications/read-all`, `GET|PUT /notifications/preferences`, `GET|POST /notifications/devices`, `PUT /notifications/devices/{id}/token`, `DELETE /notifications/devices/{id}`, `GET /notifications/{id}`, `POST /notifications/{id}/read`.

**Administration (12)** under `/admin/notifications`:

| Operation | Permission | Step-up |
|---|---|---|
| `GET /` (filters: `status`, `channel`, `eventType`, `userId`, `attention=true`; paginated) | `notifications:read` | |
| `GET /summary` | `notifications:read` | |
| `GET /providers` | `notifications:providers_read` | |
| `GET /templates`, `GET /templates/{id}` | `notifications:read` | |
| `POST /templates/{id}/preview` | `notifications:manage_templates` | |
| `POST /templates/{id}/versions`, `PATCH /template-versions/{versionId}` | `notifications:manage_templates` | |
| `POST /template-versions/{versionId}/publish`, `/retire` | `notifications:publish_templates` | yes |
| `GET /{id}` | `notifications:read` | |
| `POST /{id}/retry` | `notifications:retry` | yes |

Every operation documents request/response schemas, bearer security, 401 (and 403 where a permission applies), permission and step-up (`x-required-permission`, `x-step-up`), pagination, and error codes (e.g. `NOTIFICATION_NOT_RETRYABLE`, `RETRY_LIMIT_REACHED`, `DUPLICATE_RISK_NOT_ACKNOWLEDGED`, `TEMPLATE_INVALID`, `PREFERENCE_LOCKED`, `DEVICE_PROVIDER_MISMATCH`). Admin list/detail returns metadata only: **no message text, recipient address or token**. Disabled-feature behaviour: the inbox and preferences work with every provider disabled; admin retry of an externally disabled channel ends `failed/PROVIDER_DISABLED`; the socket answers `NOTIFICATIONS_DISABLED`.

## 2. Database changes — migration 44 `1796004400000-NotificationPlatform`

Forward-only; migrations 1–43 untouched (lock file only gained the new hash).

| Object | Change |
|---|---|
| `notifications` | + `managed, classification, category, locale, attempt_count, manual_retry_count, next_attempt_at, locked_until, last_error_code, suppressed_reason`; status CHECK widened to 11 states; CHECKs: classification set, counters ≥ 0, `read_at` only for in-app, `retry_scheduled` needs `next_attempt_at`, managed rows need classification+category+dedupe_key; indexes `ix_notifications_inbox_category`, `_delivery_due`, `_processing_lease`, `_attention`; trigger `trg_notifications_transition` / function `fn_check_notification_transition` (search_path pinned) |
| `notification_delivery_attempts` | status CHECK + `accepted`, `unknown` |
| `notification_template_versions` | + `provider_template_ref, created_by, published_by` (+ FKs SET NULL, FK indexes) |
| `device_tokens` | existing active plaintext rows revoked (`migrated_plaintext`); + `token_encrypted, token_last4, token_hash, provider, auth_session_id`; `token` nullable; old length CHECK and plaintext unique index dropped; CHECKs `provider`, `protected`, `no_plaintext_for_new`; unique `uq_device_tokens_hash_active`, `uq_device_tokens_user_device_active`; `ix_device_tokens_auth_session` |
| `notification_event_ledger` (new) | PK = `outbox_event_id` (FK CASCADE), outcome `processed|skipped|retry|failed`, counters, `next_attempt_at`, `last_error_code`; two partial indexes |
| `outbox_events` | + `ix_outbox_events_type_created` (orchestrator poll) |
| Seeds | + 4 permissions, + 11 role-permission mappings, + 30 template definitions (14 new purposes); no wording |

Idempotency, concurrency and ownership are database-enforced: unique `dedupe_key`, ledger PK, unique active token hash, unique `(user, device)`, set-once `read_at`, transition trigger.

`down()` **refuses** when managed notifications, ledger rows or hashed device tokens exist (recovery = restore the pre-migration backup); with none it reverts cleanly and legacy data survives. Reverting after real use is intentionally unsupported because it would destroy delivery history and tokens.

Generator specification (`scripts/db-gen/spec/m14-m16.ts`) and the generated entities were updated to the final schema (`npm run db:generate:check` passes; the generated `NotificationEventLedger` entity was added).

Inventory (measured):

| Metric | Phase 16 baseline (brief) | Phase 17 | Difference |
|---|---:|---:|---:|
| Migrations | 43 | **44** | +1 |
| Documented tables (`docs/database/schema-stats.json`, repository method) | 170 committed (brief says 171 logical) | **171** | **+1** |
| Physical base tables (`information_schema`, migrated disposable DB, includes `spatial_ref_sys`, partitions) | 177 (brief) | **178** | **+1** (asserted by the upgrade test: exactly one new table on 43 → 44) |
| Roles | 9 | 9 | 0 |
| Permissions | 110 | 114 | +4 |
| Role-permission mappings | 324 | 335 | +11 |
| Template definitions (freshly seeded) | 30 | 60 | +30 |

The absolute table counts in the brief (171 / 177) could not be reproduced with the repository's own counting method (its committed stats said 170 at Phase 16); the **+1** difference is the verified fact. Generated database documentation (`docs/database`) was regenerated with `db:docs` against a migrated *disposable* database (the development database was deliberately not migrated, so `db:docs` against it would have produced stale output).

The ordinary development database `sb_travels` was **not** migrated (still at migration 42 locally) and was never modified.
