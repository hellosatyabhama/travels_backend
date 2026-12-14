# Phase 14 deployment notes (not performed)

* **Migrations 40 (`PaymentsIntegrity`) and 41 (`PaymentExceptionCurrencyCheck`)** are forward-only and additive (new table, new column, new guards, one new unique index, one check constraint). Before applying to a database that already holds payments, verify no booking has two open orders for one obligation (the unique index would fail): `SELECT booking_id, purpose, count(*) FROM payment_orders WHERE status IN ('created','pending') GROUP BY 1,2 HAVING count(*) > 1`. Take a backup first. Rollback: `migration:revert` twice.
* No seed change; role-permission mappings unchanged (318).
* New environment variables are listed in `.env.example` and `provider-setup-guide.md`. With none set, payments stay off and the application starts normally.
* **Reverse proxy:** forward the request body unmodified to `/v1/webhooks/razorpay` (the signature covers the raw bytes); do not let a proxy rewrite or re-encode JSON; allow up to `PAYMENT_WEBHOOK_MAX_BYTES`.
* **Secrets** only in the server environment or a secrets manager; rotate the webhook secret in the dashboard and the environment together.
* **VPS Dockerfile / .dockerignore** were not touched; no new dependency was added (the adapter uses the built-in `fetch`).
* Turn on `PAYMENT_WORKER_ENABLED` for production so stranded captures, orders and refunds are finished automatically; it is single-instance safe.
