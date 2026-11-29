# Database security

## Controls in the schema

| Control | Implementation |
|---|---|
| Credential storage | Argon2id-only check; hashes never selected by default |
| Token storage | Refresh, verification and reset tokens stored as SHA-256 hashes with format checks |
| Sensitive fields | Driver licence number stored encrypted (`*_encrypted`) with hash and last four digits; MFA secret encrypted with key version |
| Privilege separation | Role/account-type trigger; staff accounts only admin-provisioned |
| Tamper resistance | Append-only triggers on authentication events, audit logs, ledger/allocations, status histories; delete guards on financial tables; locked invoices |
| Integrity under concurrency | Exclusion constraints, `FOR UPDATE` serialisation in refund, allocation, inventory and invoice number functions |
| Money safety | `bigint` minor units, non-negative checks, currency format checks, ORM transformer returns native `bigint` and throws rather than silently rounding |
| Test isolation | Destructive helpers refuse non-`_test` databases and non-local hosts |

## Application-level duties (not enforceable in the database)

- Field-level masking by role (ADM-08) and logging redaction.
- Encryption key custody. Keys come from environment configuration and are never committed; a KMS is recommended for production.
- Row-level tenant filtering for fleet partners. Roles and `partner_id` provide the data; every partner-facing query must filter on it.

## Database roles: production strategy (mandatory before production)

**This is a mandatory pre-production task.** The local setup uses one admin user that owns everything and can do anything. That is acceptable only for development and must not be copied. Nothing in the schema depends on the runtime role being the owner, so the roles below can be introduced by a forward migration or provisioning script without changing application code.

| Role | Purpose | Key privileges | Must not have |
|---|---|---|---|
| `sb_owner` | Owns all schema objects (tables, functions, triggers, types). Nobody logs in as it day to day | ownership, `CREATE` on schema | login from application hosts |
| `sb_migrator` | Runs migrations in CI/CD; member of `sb_owner` (or runs `SET ROLE sb_owner`) | DDL via the owner | being used by the running app |
| `sb_app` | The runtime role used by the Nest application | `USAGE` on schema; `SELECT`, `INSERT`, `UPDATE` (and `DELETE` only where the table has no delete guard) on the tables it needs; `USAGE` on sequences; `EXECUTE` on `fn_*` | owning any table or function; `TRUNCATE`; `CREATE`/DDL; `TRIGGER`; `REFERENCES`; `CREATEROLE`; `CREATEDB`; `SUPERUSER`; `BYPASSRLS`; ability to `ALTER FUNCTION` or disable triggers |
| `sb_readonly` | Reporting and analytics | `SELECT` on approved tables or views (no secret columns) | any write privilege |
| `sb_ops` | Backup, restore, partition maintenance | read access for `pg_dump`; partition DDL through the owner role or a controlled function | application data writes |

### How append-only and locked tables are protected

Defence in depth, without a trigger per `TRUNCATE`:

1. **`UPDATE`/`DELETE`:** the existing row-level triggers (`fn_forbid_mutation`, `fn_forbid_locked_change`, delete guards) raise for every writer. They are the guard against application bugs.
2. **`TRUNCATE`:** row triggers do not fire for `TRUNCATE`. It is prevented by **privileges**: `sb_app` is not the owner and is not granted `TRUNCATE`. Because the runtime role never has it, no `TRUNCATE` triggers are added (one per protected table would be dozens of triggers and still bypassable by an owner).
3. **Disabling or replacing triggers:** needs table ownership or `TRIGGER` privilege; `sb_app` has neither, and cannot `CREATE OR REPLACE` functions it does not own.
4. **Privileged paths:** the owner and migrator are the only roles that can bypass the guards; their use should be logged (`pgaudit` or equivalent) and approved.

Verify after provisioning with a test that connects as `sb_app` and asserts that `TRUNCATE`, `DROP`, `ALTER TABLE`, `DISABLE TRIGGER` and `CREATE FUNCTION` each fail with `42501`, and that `UPDATE financial_ledger_entries` fails with the append-only error. This test does not exist yet because the roles do not.

### Other database security properties (verified in this review)

- No `SECURITY DEFINER` function exists (0 of 25), so no function silently runs with owner rights.
- Every `fn_*` function has `search_path = public, pg_temp` pinned (0 unpinned of 25), so a role that can create objects in another schema cannot hijack name resolution.
- Every column holding a hash, encrypted value or token is `select: false` in the ORM (password hash, refresh, verification and reset token hashes, MFA secret and recovery codes, licence number encrypted and hash, device token, payout account numbers, PAN, document numbers, storage keys, trip start-PIN hash). The remaining columns matching secret-like names are non-secret metadata (for example the `price_hash` integrity fingerprint and token-chain ids).
- No plaintext password, refresh token, recovery code, reset token, verification token or MFA secret column exists; token columns carry a SHA-256 hex format check and the password column an `argon2id` prefix check.
- No admin credentials are hardcoded; the SUPER_ADMIN is provisioned by a Phase 9 bootstrap. `.env`, `.env.*` (except `.env.example`) and `/storage/` are git-ignored; no `.env`, key or private upload data is tracked.
- Financial tables carry delete guards, `ON DELETE RESTRICT` is the dominant foreign key action, and audit tables are append-only.

## Other recommendations

TLS to the database, encrypted volumes and backups, secrets in a manager, `pg_audit` or equivalent for privileged access, and a restore drill before launch.
