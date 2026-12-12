# Password security

- Argon2id (`argon2`), parameters from `ARGON2_MEMORY_KIB` (default 65536), `ARGON2_TIME_COST` (3), `ARGON2_PARALLELISM` (1); random salt per hash. `needsRehash` upgrades hashes transparently at successful login.
- DoS protection: at most `ARGON2_MAX_CONCURRENCY` hashes at once, queue limited by `ARGON2_MAX_QUEUE` (overflow → 503 rather than unbounded memory), request password field capped at 1024 chars, policy maximum 128 characters.
- Unknown accounts run a dummy verify so response time does not reveal existence. Hash comparison is performed by Argon2 (constant time).
- Policy (NIST 800-63B style): minimum **15** characters (`AUTH_PASSWORD_MIN_LENGTH` cannot be set lower), maximum 128, NFKC normalisation then counted in code points, spaces and Unicode allowed, **no composition rules, no periodic expiry**, no truncation. Rejected: bundled common-password list (local, nothing leaves the server), very low character variety, passwords containing the email local part, display name or mobile digits.
- Never stored/logged/returned: plaintext, hashes (entity column is `select:false`, DTOs never include it). TypeORM query logging is replaced by `SafeTypeOrmLogger` which omits bound parameters.
- Change: needs the current password, rejects reuse of the same password, revokes other sessions. Reset: see [authentication-flows.md](authentication-flows.md).
