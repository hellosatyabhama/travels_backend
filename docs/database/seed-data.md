# Seed data

`npm run seed` runs `src/database/seeds/reference.seed.ts` in one transaction. Every statement is `INSERT … ON CONFLICT`, so it is safe to run repeatedly and in every environment. A second run changes nothing (asserted by tests; `rolePermissions: 0` on re-run).

## What is seeded

| Data | Count | Notes |
|---|---|---|
| Roles | 9 | SUPER_ADMIN, ADMIN, OPERATIONS, DISPATCHER, FINANCE, SUPPORT (staff); CUSTOMER; DRIVER; FLEET_PARTNER (partner scope). Each role has an `account_type`, which a trigger uses to stop staff roles reaching public accounts |
| Permissions | 110 | `resource:action`, for example `refunds:approve` |
| Role–permission links | 324 (Phase 16: `tracking:history` and `tracking:manage` → SUPER_ADMIN, ADMIN, OPERATIONS) | SUPER_ADMIN holds every permission. ADMIN lacks `roles:manage`, `users:assign_roles` and `payouts:approve` |
| Service types | 5 | local hourly, airport transfer, outstation one-way, round trip, multi-day |
| Vehicle categories | 16 | 9 launch categories (BIKE, SCOOTY, HATCHBACK, SEDAN, COMPACT_SUV, SUV, MPV, TRAVELLER, MINI_BUS; 1-16 passengers, driver or rider excluded) plus 7 `SEATER_*` placeholders (4, 6, 7, 8, 10, 12, 16 seats); all `draft` |
| Document types | 11 | vehicle, driver and partner documents with expiry and assignment-blocking flags |
| Support categories | 12 | |
| Pricing components | 16 | base fare, distance, hourly, extra km/hour, allowances, tolls, parking, permits, surcharge, platform fee, tax, discount, adjustment |
| Notification template definitions | 30 | 10 events × in-app, email, push. Definitions only: no message copy |
| Settings | 6 | currency INR, timezone Asia/Kolkata, language en, three feature flags all `false` |
| Countries | 1 | India |

Seeds never overwrite operator edits: operational columns use `ON CONFLICT DO NOTHING`; only role name, description, scope and account type are refreshed.

## Deliberately not seeded

These are business decisions and are never fabricated:

- tariffs, base rates, per-km or per-hour prices, surcharges
- cancellation fees, refund percentages, rescheduling rules
- commissions, platform fees, GST rates and treatment
- payout schedules and thresholds
- service coverage (areas, cities, routes) and inventory pool sizes
- legal documents and policy text
- notification copy and translations
- administrator accounts, passwords, MFA secrets, API keys

The first SUPER_ADMIN is provisioned out of band (Phase 9 bootstrap command). Nothing in the repository contains a credential.

## Development fixtures

`npm run seed:dev` adds one clearly labelled state, city and draft service area (names end in `(DEV FIXTURE)`). It refuses to run when `NODE_ENV=production`.

## Settings versioning

`system_settings` holds the key and `setting_versions` holds values with a validity range protected by an exclusion constraint. The seed writes version 1 only; later changes add versions and never rewrite history.
