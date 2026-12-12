# Administrator provisioning

```
npm run admin:create -- --email ops@example.com --name "Ops Lead" --role SUPER_ADMIN
```
- Roles: SUPER_ADMIN, ADMIN, OPERATIONS, DISPATCHER, FINANCE, SUPPORT (default SUPER_ADMIN).
- The password is **never** an argument (`--password*` flags are rejected). It is read from a hidden TTY prompt (twice), or from the first line of stdin with `--password-stdin` for automation (pipe from a secret manager; do not echo it in shell history).
- Policy and hashing identical to the API (Argon2id, 15+ chars, common passwords rejected). No default or hard-coded credentials exist.
- Creates in one transaction: staff user (`system_bootstrap` for the first staff account, otherwise `admin_provisioned`), `email_password` identity, credential, role, `account_provisioned` audit event (CLI user agent). A duplicate email changes nothing.
- Email: by default a verification mail is queued (the account cannot sign in until verified). `--email-attested` records operator attestation (audited) for bootstrap before SMTP exists.
- First sign-in forces TOTP enrolment (restricted enrolment token, no session before MFA).
- No public admin registration or unrestricted role endpoint exists; later role changes go through the guarded admin API ([rbac.md](rbac.md)).
