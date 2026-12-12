# Consent and legal acceptance

Tables: `legal_documents` (versioned, `draft|published|retired`, effective window, no overlapping published versions per type+language) and append-only `consent_records` (`granted|withdrawn`, source, IP, user agent, `occurred_at`).

* **No legal text is created by the system.** There are no seeded legal documents. With none published, `GET /public/legal-documents` returns `items: []` plus `missingTypes`, and `GET /public/legal-documents/:type` returns 404 `LEGAL_DOCUMENT_UNAVAILABLE` (a configuration-required state). Legal/business must publish documents.
* **Current document** = `status='published'` and inside `[effective_from, effective_until)`. Only current documents can be accepted/granted. Drafts and future documents → 422 `LEGAL_DOCUMENT_NOT_PUBLISHED`; an older version with a current successor → 409 `LEGAL_DOCUMENT_SUPERSEDED`.
* **Two kinds.** *Mandatory acceptance* (`terms_and_conditions`, `privacy_policy`, `cancellation_refund_policy`) via `POST /me/legal-acceptances`: explicit, immutable, idempotent (201 first time, 200 afterwards, one row), cannot be withdrawn. *Optional consent* (`marketing_consent`, `location_consent`) via `POST /me/consents`; withdraw with `POST /me/consents/:consentId/withdraw`. Using the wrong endpoint for a type → 422 `LEGAL_DOCUMENT_TYPE_NOT_ALLOWED`. `driver_agreement` is not customer-facing.
* **State** is the latest record per (user, document). Grant → withdraw → re-grant is three rows; nothing is overwritten (the table rejects UPDATE/DELETE). No row means “not given”; a missing response is never consent. Nothing is opted in automatically.
* **Marketing flag.** `customer_profiles.marketing_opt_in` is derived: true iff some marketing document's latest record is `granted`.
* **Superseded detection.** `GET /me/consents` / `/me/legal-acceptances` flag `superseded: true` for accepted versions that are no longer current while a current version of that type/language exists, and list unaccepted current documents in `pending`.
* **Records** store source (`web` for web sessions, else `app`), IP and user agent (sanitised). Audit: `customer.consent.granted|withdrawn`, `customer.legal_document.accepted`; outbox: `customer.consent.granted|withdrawn`, `customer.legal.accepted`.
* **Registration (Phase 9)** may already attach consent references; those rows use the same table.
