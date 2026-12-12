# Customer profile

**Read** (`GET /me`): one query joins `customer_profiles`, `users`, `customer_preferences` and the picture's file metadata. Returned: ids, `displayName`, `email`/`emailVerified`, `mobile`/`mobileVerified`, `accountStatus`, `profileStatus`, `dateOfBirth`, alternate contact, `timezone`, `profilePicture` (metadata + route, never a path), `language`, `defaultTripType`, timestamps. Never returned: credentials, hashes, sessions, roles, admin notes, storage keys, deletion internals.

**Update** (`PATCH /me`): allow-list enforced twice – the DTO (`whitelist` + `forbidNonWhitelisted`, so unknown properties are a 400) and an explicit field map in `CustomerProfileService.update`. `displayName`/`timezone` are written to `users`, the rest to `customer_profiles`. Text is NFC-normalised, control characters stripped, whitespace collapsed; phones are normalised to E.164; `dateOfBirth` must be a real past date within 120 years; `timezone` must be an IANA zone. Only changed fields are written; an update with no effective change writes nothing and no audit row. `null` clears nullable fields; `displayName: null` is rejected.

**Contact identifiers.** `email`, `mobile` and every verification field are not editable here. A mobile number is claimed through `/auth/identities/mobile` (Phase 9, unverified by design). An email-change workflow does not exist yet (needs verification bound to the new address); it is deferred, see the final review.

**Audit.** `customer.profile.updated` with `changedFields` (names only – no names, numbers or dates).

## Email address change (Phase 10.19)

The customer module still never edits email. It is changed only through the Phase 9 identity flow: `POST /v1/auth/email/change/request` (authenticated, recent step-up) and `POST /v1/auth/email/change/confirm` (public; the emailed token proves control of the new mailbox). Details: `docs/security/authentication-api.md` ("Email change"). The profile `PATCH /v1/me` continues to reject `email`.
