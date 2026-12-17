# Notification preferences and consent

## 1. Data

`notification_preferences(user_id, event_category, channel, is_enabled)` unique per `(user, category, channel)`. Category `*` is the channel-wide switch. Categories come from the registry: `account, booking, dispatch, fleet, payment, refund, safety, support, trip`. Channels: `in_app, push, email, sms, whatsapp`. Classifications: `transactional, operational, security, safety, marketing`.

## 2. Evaluation order (`core/eligibility.ts`, pure and unit-tested)

1. user not active → deny (`user_inactive`)
2. classification `marketing` → deny always (no marketing consent or campaign exists)
3. provider for the channel disabled → deny (`provider_disabled`)
4. contact not verified / no eligible device → deny (`contact_unverified`, `no_eligible_device`)
5. explicit opt-out: denies every external channel (all classifications) and in-app except security/safety (`opted_out`)
6. in-app → allow (default on)
7. external channel with an explicit opt-in (category row, else `*` row) → allow
8. otherwise `NOTIFICATION_EXTERNAL_DEFAULT_ALLOW` (default **false**) → deny (`no_consent`)

A classification never creates a legal basis by itself. Whether mandatory transactional or safety messages may bypass an opt-out is **not approved**, so the platform fails closed: nothing external is sent without an explicit opt-in (D-NOTIF-07/08). Security and safety **in-app** notices cannot be switched off (`PREFERENCE_LOCKED`, 422) because the inbox is the account's own screen.

The same function runs at orchestration and again immediately before the provider call, so an opt-out after queueing suppresses the message (`suppressed`, `suppressed_reason`).

## 3. API

`GET /notifications/preferences` (explicit choice or `enabled: null`; `locked` flag), `PUT /notifications/preferences` with `{ changes: [{category, channel, enabled}] }` — atomic (all or nothing), idempotent, own account only, audited (`notification.preferences.updated`). `userId` or any unknown field is rejected (400). `*` on `in_app` → 422 `PREFERENCE_NOT_SUPPORTED`; unknown category → 422 `PREFERENCE_CATEGORY_UNKNOWN`.

No consent records, legal documents or marketing opt-ins are created by Phase 17.
