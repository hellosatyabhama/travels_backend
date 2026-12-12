# Preferences and privacy

## Preferences (`/me/preferences`)
Supported by the schema (`customer_preferences`): `language` (`en`, `hi`, `en-IN` pattern) and `defaultTripType` (`one_way|round_trip|hourly_rental|multi_day|airport_transfer`, nullable). Defaults when no row exists: `en`, `null` (the row is created lazily). `language` is mirrored to `users.preferred_language`, which messaging uses. Anything else (e.g. `vehicleCategory`, free JSON) is rejected: preferred vehicle category, accessibility and communication-channel preferences have no schema or requirement and would otherwise create a business concept silently (channels belong to `notification_preferences`, Phase 17). A trip-type preference guarantees neither availability nor price.

## Privacy (`/me/privacy`)
`marketingOptIn` (derived from consent), `analyticsOptIn`, `locationSharingOptIn`, and a note that transactional/security messages are unaffected. `PATCH` accepts analytics/location booleans and `marketingOptIn: false` (immediate opt-out that appends a `withdrawn` consent record). `marketingOptIn: true` is refused with `MARKETING_CONSENT_REQUIRED`: opting in requires granting the published marketing consent document, so consent cannot be fabricated by a flag flip. No security-critical message has an opt-out flag.

Not a legal claim: no statement of compliance with any specific privacy law is made. Open decisions are listed in `phase-10-final-review.md`.
