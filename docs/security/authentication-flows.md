# Authentication flows (Batch 9.0)

All endpoints are under `/v1`. Responses use the standard envelope `{ success, data, meta: { requestId, timestamp } }`; errors `{ success:false, error:{ code, message, details }, meta }`.

## Lifecycles

| Lifecycle | States and rules |
|---|---|
| Identity | `users.status`: pending → active → suspended / disabled / contact_required → deleted. Only `active` can authenticate (checked at login, refresh and on every request). |
| Registration | One transaction creates user, `auth_identities` rows, `user_credentials`, role, profile (+ driver status history), consents, audit events and the verification mail (notification row + outbox event). Any failure rolls everything back. |
| Session | Created at login/registration/MFA completion with an absolute 30 day expiry. Ends by logout, revocation (user, password change/reset, admin, MFA reset), reuse detection or expiry. |
| Refresh token | issued → used (rotated) → (reuse detected → session revoked). One live token per session (partial unique index). |
| Email verification | token issued (hash stored, previous superseded) → consumed once, bound to the email it was issued for. |
| Password recovery | verified email only; token issued → consumed once atomically with the password change; all sessions revoked. |
| MFA enrolment (staff) | not_enrolled → pending (secret encrypted, expires) → enabled (valid code + recovery codes issued once) → disabled (admin reset). |
| Account linking | authenticated + recent step-up; subject uniqueness; never by email match. |
| Suspension | enforced per request (`AccountStatusGuard`), at refresh and at login; no wait for token expiry. |
| Driver eligibility | independent of authentication. `driver_profiles.approval_status/eligibility_status`; an ineligible driver is limited to `documents:upload_own`, `profile:manage`, `support:create`. |
| Partner scope | membership (`fleet_partner_users`) + role scoped to that partner (`user_roles.partner_id`), resolved from the route, never from the client. |

## Sequence diagrams

### Customer registration
```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant DB as PostgreSQL
  participant O as Outbox/BullMQ
  participant M as SMTP
  C->>A: POST /auth/customer/register
  A->>A: validate, normalise email/E.164, password policy (Argon2id outside tx)
  A->>DB: BEGIN; users, identities, credential, CUSTOMER role, profile, consents
  A->>DB: verification token (hash), notification, outbox event (token encrypted), audit
  A->>DB: session + refresh token; COMMIT
  A-->>C: 201 { user, tokens }
  O->>M: send verification mail (async)
```

### Driver registration
Same as customer, with `DRIVER` role, `driver_profiles(pending_documents, ineligible)` and a `driver_status_history` row. No operational permission is granted; `/auth/me` reports `driver.eligible=false`.

### Password login
```mermaid
sequenceDiagram
  C->>A: POST /auth/login {identifier, password, device}
  A->>Redis: rate limits (ip, identifier+ip, identifier) - fail closed
  A->>DB: find identity by normalised email/E.164 (trusted records decide account type)
  alt unknown account
    A->>A: dummy Argon2 verify (timing equalisation)
    A-->>C: 401 Invalid credentials
  else known
    A->>A: verify (+ rehash if params outdated)
    A->>A: status, identity status, email verification (staff) checks
    alt staff
      A-->>C: 200 mfa_required | mfa_enrollment_required (restricted token, no session)
    else customer/driver
      A->>DB: session + refresh token + audit
      A-->>C: 200 authenticated {tokens}
    end
  end
```

### Google Sign-In
```mermaid
sequenceDiagram
  C->>A: POST /auth/google {idToken}
  A->>G: google-auth-library verifyIdToken (signature, iss, aud in {web,android,ios}, exp)
  alt subject known
    A->>DB: load user (customer/driver only), status checks, session
  else new subject, email not in use, email_verified
    A->>DB: create user + google identity (+profile/role), session
  else email belongs to another account
    A-->>C: 409 sign in and link Google from settings (never merged)
  end
```

### Refresh rotation and reuse detection
```mermaid
sequenceDiagram
  C->>A: POST /auth/refresh {refreshToken | cookie}
  A->>DB: BEGIN; SELECT token FOR UPDATE; SELECT session/user FOR UPDATE
  alt token unused, session live
    A->>DB: mark used, insert successor (parent link), COMMIT
    A->>Redis: encrypted grace entry (old hash -> successor, 10s)
    A-->>C: new pair
  else token already used
    alt within grace and entry exists (network retry / concurrent)
      A-->>C: same successor
    else confirmed reuse
      A->>DB: revoke session + all tokens, reuse_detected_at/ip, audit refresh_reuse_detected
      A-->>C: 401
    end
  end
```

### Email verification
```mermaid
sequenceDiagram
  C->>A: POST /auth/email/verification/request {email}
  A-->>C: 202 generic (always)
  A->>DB: supersede old token, store hash, outbox event
  O->>M: mail with link
  C->>A: POST /auth/email/verification/confirm {token}
  A->>DB: BEGIN; UPDATE token SET consumed WHERE hash AND unconsumed AND unexpired (atomic); verify user.email matches binding; set email_verified_at; COMMIT
```

### Password reset
```mermaid
sequenceDiagram
  C->>A: POST /auth/password/forgot {email}
  A-->>C: 202 generic
  Note over A: only if email verified AND a password exists
  A->>DB: supersede tokens, store hash, outbox
  C->>A: POST /auth/password/reset {token, newPassword}
  A->>DB: BEGIN; consume token; replace hash; revoke ALL sessions; audit; COMMIT
  A-->>C: 200 (no session - staff MFA is not bypassed)
```

### TOTP enrolment (staff)
```mermaid
sequenceDiagram
  C->>A: POST /auth/login (staff, no TOTP)
  A-->>C: mfa_enrollment_required + enrollmentToken (purpose mfa_enrollment)
  C->>A: POST /auth/mfa/totp/setup (enrollmentToken)
  A->>DB: pending user_mfa (AES-256-GCM secret, key version)
  A-->>C: secret, otpauth URI, QR (once)
  C->>A: POST /auth/mfa/totp/confirm {code}
  A->>DB: valid code -> enabled, replay step stored, recovery codes (hashed), session (mfa_verified_at)
  A-->>C: tokens + 10 recovery codes (once)
```

### Staff MFA login
```mermaid
sequenceDiagram
  C->>A: POST /auth/login
  A-->>C: mfa_required + challengeToken (purpose mfa_challenge, 5 min, Redis context)
  C->>A: POST /auth/mfa/challenge/verify {challengeToken, code | recoveryCode}
  A->>Redis: attempts (max 5/challenge), rate limits
  A->>DB: TOTP compare-and-set last_accepted_time_step (or consume recovery code)
  A->>Redis: GETDEL challenge context (single use)
  A->>DB: session (mfa_verified_at) + audit
  A-->>C: tokens
```

### Logout
`POST /auth/logout` (access token or refresh token) revokes the session and its refresh tokens in one transaction, always answers 200 (idempotent), clears the web cookie. `POST /auth/logout-all` revokes every session of the user.

### Session revocation
`DELETE /auth/sessions/:id` and `/auth/sessions/others` update `user_sessions.revoked_at` and `refresh_tokens.revoked_at` together. Because every request validates the session row, the next call with the old access token is a 401.

## Authentication response structure

```json
{ "success": true,
  "data": {
    "status": "authenticated",
    "user": { "id": "uuid", "accountType": "customer", "displayName": "Asha", "email": "asha@example.com", "emailVerified": false, "mobile": null, "mobileVerified": false, "roles": ["CUSTOMER"] },
    "tokens": { "tokenType": "Bearer", "accessToken": "<jwt>", "accessTokenExpiresIn": 900, "refreshToken": "<opaque>", "refreshTokenExpiresAt": "2027-01-11T00:00:00.000Z" }
  },
  "meta": { "requestId": "uuid", "timestamp": "..." } }
```
Web clients (`device.platform = "web"`) do not receive `refreshToken` in the body; it is set as an HttpOnly cookie. Staff login returns `status: "mfa_required"` (`challengeToken`, `challengeExpiresIn`) or `"mfa_enrollment_required"` (`enrollmentToken`) with no `tokens`.
