# Phase 14 deferred test scenarios (Phase 20)

Automated Phase 14 tests use the deterministic provider. These need real infrastructure or time and are **not done**:

1. Live provider (test mode): order, checkout, verify, webhook delivery and signature format, refund end to end, listing used by reconciliation; confirm the unverified items in `provider-setup-guide.md`.
2. Webhook delivery under provider retry storms; 5-second response budget under load; duplicate and out-of-order delivery from the real provider.
3. Provider outage and slow-response behaviour with real timeouts; circuit breaking.
4. Payment worker and scheduled reconciliation under multiple application instances; real scheduling.
5. Load: concurrent payments on one booking, concurrent refunds, high-volume reconciliation pages.
6. Reconciliation against a real day of provider data (truncation, pagination limits).
7. Real outbox/BullMQ delivery of `payment.*` / `refund.*` events.
8. Backup/restore of payment data; encryption of backups.
9. Penetration test of the webhook route and the verify route.
10. Currency and rounding review with the business's real tax/fee configuration.
11. Migration 40/41 on a copy of production data.

## Added at closure (2026-12-14)

- Live Razorpay verification (test mode, then live): order creation and receipt lookup, checkout signature, webhook signature on the real raw body, `X-Razorpay-Event-Id` replay behaviour, refund idempotency (`X-Refund-Idempotency` and receipt), 409 handling, refund status progression, and the `GET /orders?receipt` filter semantics.
- Log-capture test proving no key secret, webhook secret, signature or provider payload appears in application logs.
- Real Redis and BullMQ worker verification under the `QUEUE_PREFIX` namespace.
- Fixtures that use the database date: re-check any new date-based suite in the 18:30-24:00 UTC window.
