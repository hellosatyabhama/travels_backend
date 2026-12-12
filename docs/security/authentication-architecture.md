# Authentication architecture (data model and Phase 9 implementation)

Phase 8 supplies the storage and database guarantees; Phase 9 implements the APIs on top of them. See [authentication-flows.md](authentication-flows.md), [authentication-api.md](authentication-api.md) and [phase-9-final-review.md](phase-9-final-review.md).

## Principles

- **A user is not a login method.** `users` holds claimed contact data; `auth_identities` holds the ways to sign in. One user may have Google, email+password and mobile+password at once.
- **No automatic account merging.** A Google email that matches an existing user's email is not linked automatically. Linking is an explicit, authenticated action. Identifiers are unique among non-revoked identities, and revoking an identity releases it.
- **Staff cannot self-register.** `provisioning_source` must be `admin_provisioned` or `system_bootstrap` for `account_type = 'staff'` (check constraint). A trigger blocks granting staff roles to customer or driver accounts and customer roles to staff.
- **Claimed versus verified.** `email`/`mobile_e164` are claims; `*_verified_at` records proof. Verification and reset tokens are stored hashed with expiry (`email_verification_tokens`, `password_reset_tokens`).

## Methods and flags

| Flag | Default | Meaning |
|---|---|---|
| `AUTH_MOBILE_PASSWORD_ENABLED` | true | Launch method for customers and drivers |
| `AUTH_EMAIL_PASSWORD_ENABLED` | true | |
| `AUTH_EMAIL_VERIFICATION_ENABLED` | true | |
| `AUTH_GOOGLE_ENABLED` | false | Config validation refuses `true` without a Google client id |
| `AUTH_SMS_OTP_ENABLED` | false | Pending a confirmed SMS provider and template registration |
| `AUTH_TOTP_ENABLED` | true | |
| `AUTH_STAFF_MFA_REQUIRED` | true | |

In production, `MFA_ENCRYPTION_KEY` (32+ characters) is required when TOTP is enabled. No values for Google client ids, SMTP or keys are committed; `.env.example` lists empty placeholders.

## Passwords

`user_credentials.password_hash` has a check requiring the `$argon2id$` prefix and the column is `select: false` in the entity. Google-only users simply have no credential row. Hashing parameters and breached-password checks are Phase 9 decisions.

## Sessions and refresh tokens

`user_sessions` carries device, platform, auth method, expiry, revocation (reason required with time) and a `refresh_token_family_id`. `refresh_tokens` stores only a SHA-256 hash (format enforced), a parent link and `replaced_by_token_id` for rotation, `used_at`, and `reuse_detected_at/ip`. A partial unique index allows exactly one live token per session. On replay of a used token the service records detection and revokes the session or family; the data model makes the evidence permanent.

## MFA

`user_mfa.encrypted_secret` is stored with `encryption_key_version` for rotation, hidden by default, and `enabled` status requires `verified_at`. `last_accepted_time_step` (bigint) prevents TOTP replay within the same step. Recovery codes are hashed and unique. `mfa_reset_events` and `authentication_events` are append-only, and staff MFA resets record who did it and why.

## Authorisation

Roles carry `account_type` and `scope` (`platform` or `partner`). Partner-scoped assignments require `partner_id`, with a foreign key to `fleet_partners`. `permissions` are `resource:action`. See [seed data](../database/seed-data.md) for the matrix. Policy evaluation belongs to the application layer.

## Open items

Google token verification library, SMS OTP provider, rate limits per route, lockout policy, password policy, session lifetimes, and the SUPER_ADMIN bootstrap procedure.

## Pre-Phase-9 readiness review (migration `AuthReadiness`)

Everything below is **persistence**; no sign-in endpoint exists. Evidence is in `test/database/auth-readiness.db-spec.ts` and `identity.db-spec.ts`.

### Google (customers and drivers only)

- A Google identity is `(provider = 'google', provider_subject = <Google sub>)`. The subject is the only key. The identity table has **no email column**, so a matching email can never link or merge accounts.
- `trg_auth_identities_immutable` forbids changing `user_id`, `provider` or `provider_subject` after insert. To move a login, revoke the identity and create a new one.
- Uniqueness of `(provider, subject)` among non-revoked identities (`uq_auth_identities_subject_active`) stops one Google account from belonging to two users.
- `fn_check_auth_identity` rejects Google identities for `staff` and `fleet_partner` accounts. Google creates no driver profile and no role: a Google-created driver still needs document approval, and a Google login can never grant staff privileges.
- Linking a Google identity to an existing account must be an explicit action by an already authenticated session ([APP]). The database cannot tell an authenticated link from an unauthenticated one.

### Email and mobile

- `users.email` is `citext` (case-insensitive unique among live accounts). For `email_password` identities the subject must equal the account email, and for `mobile_password` it must equal the account's E.164 mobile (`fn_check_auth_identity`). The identity therefore cannot drift from the claim.
- `users.mobile_verification_method` (`sms_otp` or `admin_verified`) is required exactly when `mobile_verified_at` is set. With SMS OTP disabled, the only way a mobile becomes verified is `admin_verified`.
- `fn_check_contact_verification`: a verified email or mobile cannot be changed in place; the verification must be cleared in the same statement. A new address must be verified afresh.
- `contact_required` is a new user status for an account that lost its only contact claim (see squatting below). `ck_users_contact_present` allows no contact only for `contact_required` and `deleted`.

### Mobile ownership, squatting and takeover

**An unverified mobile number is a claim, not proof.** The model:

| Risk | Analysis | Control |
|---|---|---|
| Squatting: someone registers a victim's number first | Possible while SMS OTP is off, because the number is only claimed. It blocks the victim from registering that number | Unique live mobile (`uq_users_mobile_live`). The victim's registration fails with a conflict and is routed to **support-assisted resolution** (below) |
| Account takeover through the number | An unverified number is **never** used for password recovery (`fn_check_credential_token` requires a verified *email* for reset tokens) and is not an authentication factor beyond the password the claimant set | Recovery is email-only; mobile-only accounts have no self-service recovery until a verified email is added |
| Verified owner displaces a squatter | Needed so squatting is not permanent | Allowed **only** against an unverified claim: revoke the squatter's `mobile_password` identity, clear `mobile_e164`, set `status = 'contact_required'` (or keep another contact), record `contact_claim_released`, then the verified owner can claim the number. Tested |
| Displacing a **verified** claim | Would be a takeover | Not supported by any automatic path; requires an admin decision with evidence and its own audit entry |

The conflict-resolution procedure is service-level ([APP], Phase 9, admin-assisted at launch): confirm ownership out of band, mark the claimant's mobile `admin_verified`, then run the displacement transaction above. When SMS OTP is enabled later, `sms_otp` verification replaces the manual step and uses the same displacement rules.

### Credentials, sessions, MFA

Unchanged from the sections above and verified: Argon2id-only check, hashed opaque refresh tokens with parent and `replaced_by` chains for rotation, session `refresh_token_family_id` and `reuse_detected_at` for reuse detection and family revocation, `user_mfa` with an encrypted secret, key version and replay step, single-use hashed recovery codes (`consumed_at`), append-only `authentication_events`. No identity table has a plaintext secret column (tested).

### Fleet partner identity: `fleet_partner_users` versus `user_roles.partner_id`

The two tables answer different questions and would otherwise be able to disagree.

| Table | Question it answers |
|---|---|
| `fleet_partner_users` | **Who belongs to which partner**, with a membership role (`owner`, `manager`, `staff`) and an active flag. This is the **single authoritative relationship** for partner scope |
| `user_roles.partner_id` | **What permission set** the member holds for that partner (a role with `scope = 'partner'`) |

Consistency invariants, now enforced by the database:

1. A partner-scoped role can be granted only to a user with an **active membership** in that same partner (`fn_check_user_role_assignment`).
2. A membership cannot be deactivated or deleted while an unrevoked partner-scoped role for that partner exists (`fn_check_partner_membership`); revoke the roles first.
3. Only `fleet_partner` accounts can be members.

**Phase 9 requirement:** a single `PartnerAccessService` owns every partner-scoped identity and authorization operation: invite, add member, grant role, revoke role, end membership, and resolving "which partner may this user act for". Granting is membership then role; ending is revoke roles then membership, each in one transaction. No other code writes either table, and every partner-facing query filters by the partner resolved from the active membership. The database triggers are the backstop if a second writer ever appears.

### Still for Phase 9 (not blockers)

Hashing parameters, breached-password check, rate limits and lockout, session lifetimes, Google token verification library, the SUPER_ADMIN bootstrap, and the admin-assisted mobile conflict workflow.
