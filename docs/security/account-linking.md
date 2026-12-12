# Account linking

- Sign-in methods live in `auth_identities` (`google`, `email_password`, `mobile_password`). Uniqueness among non-revoked identities is enforced by the database; identity user/provider/subject are immutable.
- **Never automatic.** A Google sign-in whose email matches another account returns 409; nothing is created or linked. The user signs in with the existing method, performs step-up and calls `POST /auth/identities/google/link` with a Google ID token (verified server-side).
- Conflicts: a subject linked to another user → 409 without revealing whose; a user with Google already linked → 409; staff/partners → 403.
- Unlink (`DELETE /auth/identities/google`) requires step-up and is refused if no other usable method (password) would remain. `POST /auth/identities/password/set` (Google-only accounts) requires a fresh *Google* step-up so a stolen access token cannot add a password.
- All changes are transactional (`FOR UPDATE` on the user row) and audited (`account_linked`, `identity_unlinked`/`password_set`).
