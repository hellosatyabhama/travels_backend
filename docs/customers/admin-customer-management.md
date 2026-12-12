# Administrative customer management

| Route | Permission | Extra |
|---|---|---|
| `GET /admin/customers` | `customers:read` | masked contact data, rate limit 120/60s |
| `GET /admin/customers/:customerId` | `customers:read` | full contact data; writes `customer.viewed` audit |
| `PATCH /admin/customers/:customerId/status` | `customers:update` | recent step-up, reason 5–500 chars, 20/60s |

Seeded grants (unchanged): `customers:read` – SUPER_ADMIN, ADMIN, OPERATIONS, SUPPORT, FINANCE; `customers:update` – SUPER_ADMIN, ADMIN. DISPATCHER and customers have none (403). No new permission was needed; `customers:export` stays unused (no export).

**Search.** `q`: contains `@` → email prefix (case-insensitive, LIKE metacharacters escaped); phone-like → exact normalised E.164; otherwise name contains (min 3 chars, `ILIKE`, escaped). Filters: `status`, `emailVerified`, `mobileVerified`, `createdFrom/createdTo`. Sort `createdAt|displayName|status|lastLoginAt` (allow-listed map, never interpolated from input) with `NULLS LAST` and `cp.id` as tie-breaker, so paging is stable. Parameterised throughout; count + page = two queries, one join, no N+1. `limit` ≤ 100.

**Indexes.** Existing indexes are reused: unique `users.email`/`mobile_e164` (live), `type_status`, `customer_profiles.user_id`, `ix_customer_profiles_status`. No index was added: name search is a bounded sequential scan, acceptable until volumes justify a trigram index (requires `pg_trgm`, not installed). Add one only after measuring a real query plan.

**Boundaries.** The API selects no credential, MFA, token or role data; it cannot set verification flags, change roles or touch contact data. Status transitions: active→suspended|disabled, suspended→active|disabled, disabled→active; others 409. Suspension/disable revokes sessions in the same transaction. Staff deletion-request processing is not implemented.
