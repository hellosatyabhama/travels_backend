# Google Sign-In

- Disabled unless `AUTH_GOOGLE_ENABLED=true` **and** at least one of `GOOGLE_CLIENT_ID_WEB|ANDROID|IOS` is set (startup validation fails otherwise). Disabled endpoints answer 404.
- The backend verifies the **ID token** with `google-auth-library`: signature (Google certs), issuer (`accounts.google.com`), audience ∈ configured client IDs, expiry, and `azp` when present. Access tokens and unverified decoded payloads are never trusted. The token is not stored or logged.
- Identity key = immutable `sub` stored in `auth_identities(provider='google')`; email is only a claim. The `email_verified` claim is required to create an account.
- Never merged by email: an existing account with the same email gets 409 ("sign in and link from settings"). Linking requires an authenticated session and step-up (`POST /auth/identities/google/link`); a subject already linked elsewhere returns 409.
- Customers and drivers only; the database also refuses Google identities for staff and fleet partners. New Google drivers are `pending_documents` / `ineligible`.
- Removing Google is refused when it would remove the last usable sign-in method. A Google-only user may add a password after a fresh Google step-up.
- Tests use a fake `GoogleIdentityVerifier`; **no live Google credentials have been exercised**.
