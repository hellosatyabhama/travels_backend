# Identity and access

_Generated: 16 tables. See the [data dictionary](../data-dictionary.md) for every column._

## ERD

```mermaid
erDiagram
  auth_identities {
    uuid id
    uuid user_id
    text provider
    varchar provider_subject
    text status
    timestamptz verified_at
    timestamptz revoked_at
    varchar revoked_reason
  }
  authentication_events {
    uuid id
    uuid user_id
    uuid session_id
    text event_type
    text auth_method
    bpchar identifier_hash
    inet ip_address
    text user_agent
  }
  email_change_requests {
    uuid id
    uuid user_id
    citext current_email
    citext new_email
    bpchar token_hash
    timestamptz expires_at
    timestamptz consumed_at
    timestamptz created_at
  }
  email_verification_tokens {
    uuid id
    uuid user_id
    citext email
    bpchar token_hash
    timestamptz expires_at
    timestamptz consumed_at
    timestamptz created_at
  }
  mfa_recovery_codes {
    uuid id
    uuid user_mfa_id
    bpchar code_hash
    timestamptz consumed_at
    timestamptz created_at
  }
  mfa_reset_events {
    uuid id
    uuid user_id
    uuid reset_by
    text reason
    timestamptz occurred_at
  }
  password_reset_tokens {
    uuid id
    uuid user_id
    bpchar token_hash
    timestamptz expires_at
    timestamptz consumed_at
    inet requested_ip
    timestamptz created_at
  }
  permissions {
    uuid id
    varchar code
    varchar resource
    varchar action
    text description
    timestamptz created_at
    timestamptz updated_at
  }
  refresh_tokens {
    uuid id
    uuid session_id
    bpchar token_hash
    uuid parent_token_id
    uuid replaced_by_token_id
    timestamptz issued_at
    timestamptz expires_at
    timestamptz used_at
  }
  role_permissions {
    uuid role_id
    uuid permission_id
    timestamptz created_at
  }
  roles {
    uuid id
    varchar code
    varchar name
    text description
    text scope
    text account_type
    bool is_system
    timestamptz created_at
  }
  user_credentials {
    uuid user_id
    text password_hash
    varchar password_algorithm
    timestamptz password_changed_at
    bool must_change_password
    int4 failed_attempts
    timestamptz locked_until
    timestamptz created_at
  }
  user_mfa {
    uuid id
    uuid user_id
    text encrypted_secret
    int4 encryption_key_version
    text status
    timestamptz verified_at
    int8 last_accepted_time_step
    timestamptz created_at
  }
  user_roles {
    uuid id
    uuid user_id
    uuid role_id
    uuid partner_id
    uuid granted_by
    timestamptz granted_at
    timestamptz revoked_at
    uuid revoked_by
  }
  user_sessions {
    uuid id
    uuid user_id
    varchar device_id
    varchar device_name
    text platform
    text auth_method
    inet ip_address
    text user_agent
  }
  users {
    uuid id
    text account_type
    text status
    varchar display_name
    citext email
    timestamptz email_verified_at
    varchar mobile_e164
    timestamptz mobile_verified_at
  }
  users ||--o{ auth_identities : "user_id"
  user_sessions ||--o{ authentication_events : "session_id"
  users ||--o{ authentication_events : "user_id"
  users ||--o{ email_change_requests : "user_id"
  users ||--o{ email_verification_tokens : "user_id"
  user_mfa ||--o{ mfa_recovery_codes : "user_mfa_id"
  users ||--o{ mfa_reset_events : "reset_by"
  users ||--o{ mfa_reset_events : "user_id"
  users ||--o{ password_reset_tokens : "user_id"
  refresh_tokens ||--o{ refresh_tokens : "parent_token_id"
  refresh_tokens ||--o{ refresh_tokens : "replaced_by_token_id"
  user_sessions ||--o{ refresh_tokens : "session_id"
  permissions ||--o{ role_permissions : "permission_id"
  roles ||--o{ role_permissions : "role_id"
  users ||--o{ user_credentials : "user_id"
  users ||--o{ user_mfa : "user_id"
  users ||--o{ user_roles : "granted_by"
  users ||--o{ user_roles : "revoked_by"
  roles ||--o{ user_roles : "role_id"
  users ||--o{ user_roles : "user_id"
  users ||--o{ user_sessions : "user_id"
  users ||--o{ users : "provisioned_by"
```

## Tables

| Table | Kind | Purpose |
|---|---|---|
| `auth_identities` | master | Login methods per user (google, email+password, mobile+password). Google uses the immutable provider subject; accounts are never merged on email alone. |
| `authentication_events` | audit | Append-only authentication audit trail (logins, failures, MFA, token reuse). |
| `email_change_requests` | transactional | Pending email address changes: hashed single-use token bound to the account, its current address and the requested address. The account email changes only when the token is confirmed. |
| `email_verification_tokens` | transactional | Hashed single-use email verification tokens. |
| `mfa_recovery_codes` | master | Hashed single-use MFA recovery codes. |
| `mfa_reset_events` | audit | Append-only history of MFA resets. |
| `password_reset_tokens` | transactional | Hashed single-use password reset tokens. |
| `permissions` | configuration | Granular permission definitions in resource:action form. |
| `refresh_tokens` | transactional | Rotating refresh tokens (SHA-256 hash only). Reuse of a rotated token is detected via used_at. |
| `role_permissions` | association | Role to permission grants. |
| `roles` | configuration | RBAC roles. System roles are seeded and immutable by convention. |
| `user_credentials` | master | Argon2id password hash per user. Absent for Google-only accounts. |
| `user_mfa` | master | TOTP enrolment. Secret is stored encrypted with a versioned key; never plaintext. |
| `user_roles` | association | Role assignments. Partner-scoped roles carry partner_id (FK added in cross-domain migration). |
| `user_sessions` | transactional | Device sessions. device_id is client-asserted metadata, NOT cryptographic device binding. |
| `users` | master | Centralised identity root for customers, drivers, staff and partner users. Holds claimed contact data only; credentials live elsewhere. |

## Cross-domain references

- `user_roles` references `fleet_partners`

## Database-enforced invariants

- `auth_identities`: trigger `trg_auth_identities_check`
- `auth_identities`: trigger `trg_auth_identities_immutable`
- `authentication_events`: trigger `trg_authentication_events_append_only`
- `email_verification_tokens`: trigger `trg_email_verification_tokens_check`
- `mfa_reset_events`: trigger `trg_mfa_reset_events_append_only`
- `password_reset_tokens`: trigger `trg_password_reset_tokens_check`
- `user_roles`: trigger `trg_user_roles_check`
- `users`: trigger `trg_users_contact_verification`
