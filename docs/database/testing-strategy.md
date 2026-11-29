# Testing strategy

## Layers

| Layer | Command | Database | Purpose |
|---|---|---|---|
| Unit | `npm test` | none | pure logic: money arithmetic, env validation |
| API e2e | `npm run test:e2e` | dev containers | existing application behaviour |
| Database integration | `npm run test:db` | isolated `sb_travels_test` | constraints, triggers, functions, concurrency, migrations, seeds |

## Isolation

`test/database/support/global-setup.ts` drops and recreates `sb_travels_test` (never the development database), runs every migration, then applies the reference seed. `assertDisposable` refuses to touch any database whose name does not end in `_test…` or any host other than localhost. Run `npm run db:test:reset` to rebuild manually.

Tests that only need to observe a rejection run inside a transaction that is always rolled back (`inTx`), with `SAVEPOINT`s so one expected error does not poison later assertions. Tests that need real commits and parallel sessions (concurrency) commit uniquely keyed rows and tolerate leftovers, because the database is rebuilt every run.

## Suites

| File | Covers |
|---|---|
| `schema.db-spec.ts` | no pending migrations; every entity maps to an existing table with matching column name, type, nullability, primary key; FK existence and delete behaviour; no orphan tables; naming conventions; money is `bigint`, instants are `timestamptz`; every FK column is indexed; exclusion constraints present; **migration rollback and reapply on a disposable database with the outbox row preserved** |
| `identity.db-spec.ts` | case-insensitive unique email and E.164 mobile among live users; staff can only be admin-provisioned; several auth methods per user without auto-merge; Argon2id-only hashes; `select:false` on secrets; role/account-type guard; partner scope; refresh-token rotation, one live token, hash format, reuse detection; MFA secret hidden, recovery codes hashed and unique; append-only authentication events |
| `bookings-inventory.db-spec.ts` | unique references; immutable commercial snapshots; one booking per quote; capacity check; overlap prevention for vehicle blocks including adjacency; exact category capacity incl. partial overlaps; expiry, reclaim and single conversion of holds; **concurrent holds never oversell**; **concurrent vehicle claims allow exactly one** |
| `payments-billing.db-spec.ts` | bigint round trip above 2^53; positive amounts; unique provider transaction ids; allocation limits and append-only; cumulative refund limit; refund source rules; **concurrent refunds cannot exceed the capture**; deferred ledger balance; ledger dedupe; **25-way concurrent invoice numbering unique and gap-free**; number rolled back with an aborted transaction |
| `fleet-seeds-outbox.db-spec.ts` | assignment eligibility (documents, driver eligibility, vehicle status); driver and vehicle double-booking; seed idempotency over repeated runs; seed content rules (no business amounts, no credentials, feature flags off, no secret-looking settings); outbox table and entity intact; outbox write atomic with domain rows; outbox foreign keys use `SET NULL` |

## Not covered here

HTTP-level behaviour (Phase 9), provider webhooks, load or soak testing, and restore drills. Recommended follow-ups are listed in [phase-8-progress.md](phase-8-progress.md).
