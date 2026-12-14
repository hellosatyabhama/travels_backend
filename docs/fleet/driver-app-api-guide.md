# Driver mobile app: API integration guide (Phase 11)

Labels: **implemented** (works now), **admin-only** (not for the app), **deferred** (not built; do not call). All examples use fictional data. Base path `/v1`. Success responses are wrapped `{ "success": true, "data": ... }`; errors `{ "success": false, "error": { "code", "message" } }` with the stable code at the start of `message` (`CODE: explanation`).

## Sign-in and navigation

1. **implemented** `POST /auth/driver/register`, `POST /auth/login`, token refresh and logout (Phase 9). The driver is identified by the session; no id appears in any path.
2. **implemented** `GET /driver/onboarding` returns `state`. Drive navigation from it:

| state | Screen |
|---|---|
| `incomplete_profile` | Profile form |
| `missing_licence` | Licence form |
| `missing_documents` / `documents_rejected` | Document upload list |
| `ready_to_submit` | Submit button |
| `pending_review` | Waiting screen |
| `approved_ineligible` | Explain blockers (`blockingDocuments`) |
| `approved_eligible` | Home / availability |
| `suspended`, `rejected` | Contact support |

## Onboarding (implemented)

- `GET /driver/me`, `PATCH /driver/me` `{ "displayName": "Asha Rao" }`
- `PUT /driver/licence` `{ "licenceNumber": "XX0000000000", "licenceClass": "LMV", "issuedOn": "2020-01-10", "validUntil": "2030-01-09" }` (allowed only while `pending_documents` or `changes_requested`; the response shows the last four characters only). Errors: 409 `LICENCE_UNAVAILABLE`, 422 `LICENCE_EXPIRED`.
- `GET /driver/document-requirements`, `GET /driver/documents`, `GET /driver/documents/{id}`, `POST /driver/documents` (multipart upload; see the Swagger schema for the exact field names). PDF, JPEG, PNG. A new document is **quarantined** until scanned; the app shows `scanStatus`/`reviewStatus` simplified states. The app never receives hashes, scan internals or storage paths.
- `POST /driver/onboarding/submit`. Errors: 422 `ONBOARDING_INCOMPLETE: <codes>`.

## After approval (implemented)

- `GET /driver/vehicle`: the standing assigned vehicle (null if none) and `currentlyAssignable`.
- `GET /driver/availability`, `PUT /driver/availability` `{ "status": "online", "windows": [{ "dayOfWeek": 1, "startTime": "08:00", "endTime": "18:00" }] }`. Going online can fail with 409 `DRIVER_NOT_APPROVED`, `DOCUMENT_EXPIRED: DRIVER_LICENCE`, `DRIVER_NOT_ELIGIBLE: <codes>`. Going offline always works. The server switches a driver offline when eligibility is lost and does **not** switch back on.

## Not available to the app

- **admin-only:** every `/admin/...` route (review, approval, assignments, blocks, maintenance, calendars, licence rules).
- **deferred:** viewing assigned bookings/trips and accepting or declining them (Phase 15), trip execution and location (Phases 15-16), earnings (Phase 14), push notifications (Phase 17), partner/owner portal and driver invitations (D-01).
- A driver cannot be paired with a vehicle until the business approves licence-class rules (D-30); `currentlyAssignable` stays false until then.
