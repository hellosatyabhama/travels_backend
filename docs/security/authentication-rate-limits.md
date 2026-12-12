# Authentication rate limits

Layering: global `RateLimitGuard` (per IP + route, existing) → route `@RateLimit` → per-policy limits in `AuthRateLimiter` (Redis fixed window, key = keyed HMAC of normalised identifier(s), so raw emails/mobiles/IPs are not stored in Redis keys). Any Redis error → 503 (**fail closed**). Excess → 429 with `Retry-After`.

No permanent lockouts: counters expire, limits are per identifier **and IP** (`login.identifier_ip`) plus a looser per-identifier ceiling, so an attacker cannot lock a victim out from other networks, and a distributed attack is still capped by the identifier ceiling.

| Policy | Default (limit/window s) | Rationale |
|---|---|---|
| `register.ip` / `register.identifier` | 10/3600, 5/3600 | Signup abuse |
| `login.ip` | 60/900 | Credential stuffing from one IP |
| `login.identifier_ip` | 10/900 | Online guessing of one account from one IP |
| `login.identifier` | 60/3600 | Distributed guessing ceiling, above normal use |
| `google.ip` / `google.subject` | 30/900, 20/900 | |
| `refresh.ip` / `refresh.session` | 120/900, 30/300 | Mobile retries; theft probing |
| `email_verify_request.ip/.identifier` | 10/3600, 3/3600 | Mail bombing |
| `email_verify_confirm.ip` | 30/900 | Token guessing |
| `forgot.ip/.identifier` | 10/3600, 3/3600 | Mail bombing |
| `reset.ip/.token` | 20/900, 10/900 | |
| `email_change_request.user/.ip` | 3/3600, 10/3600 | Mail bombing of third-party addresses; per-account cap is the main control |
| `email_change_confirm.ip/.token` | 30/900, 10/900 | Token guessing |
| `change_password.user`, `step_up.user` | 10/900 | |
| `mfa_verify.ip/.challenge/.user` | 60/900, 5/300, 20/900 | TOTP space is 10^6 |
| `recovery.user` | 10/3600 | |
| `identity.user`, `enrollment.user` | 20/900, 10/900 | |

Defaults are conservative starting points, not measured values. Override with `AUTH_RATE_LIMITS='{"login.identifier_ip":[10,900]}'` (validated at startup; unknown policy names fail in production). Route-level limits are in the controllers.

**Proxy trust:** `TRUST_PROXY` defaults to *off* (X-Forwarded-For ignored; `request.ip` is the socket peer), accepts a hop count or proxy CIDR list, and rejects `true`. Behind a load balancer set the exact hop count, otherwise all clients share the proxy IP. Tested: rotating the header cannot bypass limits when untrusted.
