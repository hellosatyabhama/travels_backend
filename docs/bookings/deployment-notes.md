# Phase 13 deployment notes

Do **not** deploy or modify the VPS from this phase. Prerequisites before commercial use:

1. **Migration 39** (`BookingGuards`): three functions and three triggers on `bookings` and `promotion_redemptions`; forward-only, reversible, no data change. Take a database backup first. Verified on a scratch database (migrate, revert, re-apply).
2. **Environment variables** (all optional; defaults fail closed): `BOOKING_HOLD_MINUTES` (no default; booking disabled until set), `PAYMENT_ADVANCE_MODE` (`unconfigured` default → quotations refused), `PAYMENT_ADVANCE_BPS`, `PAYMENT_ADVANCE_FIXED_MINOR`, `BOOKING_HOLD_EXPIRY_ENABLED` (false), `BOOKING_HOLD_EXPIRY_INTERVAL_MINUTES` (5), `BOOKING_HOLD_EXPIRY_BATCH` (100), `IDEMPOTENCY_TTL_HOURS` (24). Documented in `.env.example`. **Existing deployments that already issue quotations will start refusing them until `PAYMENT_ADVANCE_MODE` is set** (Phase 12 behaviour was `amount_due_now = total`; set `full` to keep it).
3. **Business configuration** (see the workbook): publish one cancellation policy and one rescheduling policy through `/admin/policies`; configure inventory pools per category and area; activate categories only after commercial eligibility is verified.
4. Enable `BOOKING_HOLD_EXPIRY_ENABLED=true` on exactly the instances that should run the sweep (an advisory lock already prevents concurrent runs). Verify with real Redis/Postgres in Phase 20.
5. No new dependency, no new infrastructure, no paid service. `package.json` unchanged.
6. Not live-verified: payment confirmation (Phase 14), notifications for expiry/cancellation (outbox events wait for consumers).
