# Token management

## Access tokens
- RS256 JWT, **15 minutes**. Algorithm pinned on verification (no `none`, no HS*, no algorithm substitution); `kid` header selects the key.
- Claims: `sub`, `sid` (session), `iss`, `aud`, `iat`, `exp`, `jti`, `purpose`, `amr`, `mfa`. No roles, permissions, email or name.
- Purposes are distinct and audience-separated: `access` → `JWT_AUDIENCE`; `mfa_challenge` → `<aud>:mfa-challenge`; `mfa_enrollment` → `<aud>:mfa-enrollment`. A guard rejects a token whose purpose does not match the route.
- **Revocation boundary:** every request loads `user_sessions` (+ `users.status`) with one indexed query. Logout, session revocation, suspension, password reset and reuse detection therefore take effect on the *next request* (0 s, not 15 min). Role and permission changes are also effective immediately because permissions are read from the database per request. Staff access tokens are refused when the session has no `mfa_verified_at`.
- Session `last_activity_at` is written at most once per `AUTH_SESSION_ACTIVITY_INTERVAL_SECONDS` (default 300 s) to avoid a write per request.

## Keys
```
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out jwt-private.pem
openssl rsa -pubout -in jwt-private.pem -out jwt-public.pem
```
Set `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY` (PEM, or base64 of the PEM) and `JWT_KEY_ID` (e.g. `2026-12`). Never commit them; do not print them. Outside production an ephemeral pair is generated (tokens die on restart). Production refuses to start without them.
**Rotation:** generate a new pair with a new `kid`; put the old public key in `JWT_PREVIOUS_PUBLIC_KEYS` as `{"<old kid>":"<pem>"}`; deploy; after 15 minutes (access TTL) remove the old key. Refresh tokens are opaque and unaffected.

## Refresh tokens
- 256-bit random, base64url; only the SHA-256 hash is stored (`refresh_tokens.token_hash`).
- **Absolute** 30 day lifetime = `user_sessions.expires_at`; rotation never extends it (a stolen token cannot keep a session alive forever; users re-authenticate monthly). Successor expiry is `min(now+30d, session.expires_at)`.
- Rotation: `SELECT … FOR UPDATE` on token then session; mark used, insert successor with `parent_token_id`, set `replaced_by_token_id`; the partial unique index guarantees one live token per session.
- **Retry/concurrency:** a used token presented within `AUTH_REFRESH_REUSE_GRACE_SECONDS` (10 s) receives the *same* successor (AES-GCM encrypted entry in Redis, AAD = session). Outside the window, or without an entry (including Redis failure), it is treated as theft: session and all its tokens revoked, `reuse_detected_at/ip` recorded, `refresh_reuse_detected` audited. Other sessions of the user are unaffected.
- Refresh tokens are never accepted as access tokens and vice-versa (format and signature differ; tests cover both directions).
