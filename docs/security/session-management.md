# Session management

- One `user_sessions` row per sign-in: device id (optional, ≤200 chars of `[A-Za-z0-9._:@/+=-]`, otherwise 400), device name (≤150 chars, control characters stripped before storage), platform (`android|ios|web|other`), auth method, IP, user agent, `created_at`, `last_activity_at`, `expires_at` (absolute 30 days), revocation time and reason.
- **Device identifiers are informational.** They are client supplied and are *not* device binding or proof of device ownership; nothing in the system claims otherwise.
- `GET /auth/sessions` lists only the caller's live sessions (`current` flag); `GET /auth/sessions/current`; `DELETE /auth/sessions/:id` (404 for ids not owned - same response as nonexistent) and `DELETE /auth/sessions/others`. Revocation sets `revoked_at/revoked_reason` and revokes all refresh tokens in the same transaction.
- **Revocation policy:** immediate. Every request validates the session; see [token-management.md](token-management.md).
- **Activity updates:** `last_activity_at` is refreshed at most every `AUTH_SESSION_ACTIVITY_INTERVAL_SECONDS` (300 s) and on refresh; requests in between cause no writes.
- **Logout** (`/auth/logout`, `/auth/logout-all`) is server-side, idempotent and audited once per effective revocation.
- Revocation triggers: logout, user revoke, password change (other sessions), password reset (all), MFA reset (all), reuse detection (that session), admin actions, suspension (rejected per request).
