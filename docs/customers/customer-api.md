# Customer API (Phase 10)

Base path `/v1`. All responses use the standard envelope `{ success, data, meta: { requestId, timestamp } }` / `{ success: false, error: { code, message, details? }, meta }`. Swagger: `/docs`.

Self-service routes need a bearer access token of a **customer** and permission `profile:manage` (granted to the CUSTOMER role). Admin routes need staff permissions. Per-route rate limits (`limit/window`) are shown.

| Method & path | Purpose | Notes |
|---|---|---|
| GET `/me` 120/60s | Profile | email/mobile + verification flags, status, picture reference, language |
| PATCH `/me` 30/60s | Update profile | allow-list: `displayName`, `dateOfBirth`, `alternateContactName`, `alternateContactPhone`, `timezone` |
| POST `/me/profile-picture` 10/300s | Upload/replace | multipart field `file`; JPEG/PNG; see profile-picture-management |
| GET `/me/profile-picture` | Download | owner only; `nosniff`, `no-store` |
| DELETE `/me/profile-picture` | Remove | idempotent |
| GET/POST `/me/addresses` | List / create | max 20 |
| GET/PATCH/DELETE `/me/addresses/:addressId` | One address | foreign id → 404 |
| PATCH `/me/addresses/:addressId/default` | Make default | idempotent |
| GET/PATCH `/me/preferences` | `language`, `defaultTripType` | |
| GET/PATCH `/me/privacy` | analytics / location flags; marketing opt-**out** | opt-in via consent |
| GET/POST `/me/emergency-contacts`, PATCH/DELETE `/me/emergency-contacts/:contactId` | Emergency contacts | max 5 |
| GET `/me/consents`, POST `/me/consents`, POST `/me/consents/:consentId/withdraw` | Optional consent | marketing, location |
| GET/POST `/me/legal-acceptances` | Terms/privacy/cancellation acceptance | immutable, idempotent |
| GET `/public/legal-documents`, GET `/public/legal-documents/:type` | Published documents | public, 60/60s |
| POST `/me/deactivate` 5/3600s | Deactivate account | step-up + `{"confirmation":"DEACTIVATE"}` |
| POST/GET/DELETE `/me/deletion-request` | Deletion request record | step-up to create |
| GET `/admin/customers` | Search | `customers:read`, masked |
| GET `/admin/customers/:customerId` | Detail | `customers:read`, audited |
| PATCH `/admin/customers/:customerId/status` 20/60s | Suspend/disable/reactivate | `customers:update` + step-up + reason |

## Error codes (in addition to the standard ones)
`CUSTOMER_PROFILE_REQUIRED` 403 · `STEP_UP_REQUIRED` 403 · `ACCOUNT_DEACTIVATION_BLOCKED` 409 · `ACCOUNT_NOT_ACTIVE` 409 · `INVALID_STATUS_TRANSITION` 409 · `ADDRESS_DUPLICATE` 409 · `ADDRESS_LIMIT_REACHED` 422 · `INVALID_COORDINATES` 422 · `CUSTOM_LABEL_REQUIRED` 422 · `EMERGENCY_CONTACT_DUPLICATE` 409 · `EMERGENCY_CONTACT_LIMIT_REACHED` 422 · `PRIMARY_CONTACT_REQUIRED` 422 · `MARKETING_CONSENT_REQUIRED` 422 · `LEGAL_DOCUMENT_UNAVAILABLE` 404 · `LEGAL_DOCUMENT_NOT_FOUND` 404 · `LEGAL_DOCUMENT_NOT_PUBLISHED` 422 · `LEGAL_DOCUMENT_SUPERSEDED` 409 · `LEGAL_DOCUMENT_TYPE_NOT_ALLOWED` 422 · `CONSENT_NOT_FOUND` 404 · `CONSENT_NOT_WITHDRAWABLE` 422 · `DELETION_REQUEST_NOT_FOUND` 404 · image errors 422 `INVALID_IMAGE|INVALID_SIGNATURE|MIME_MISMATCH|EXTENSION_MISMATCH|INVALID_EXTENSION|INVALID_FILENAME|IMAGE_TOO_LARGE|IMAGE_TOO_SMALL|EMPTY_FILE`, 413 `FILE_TOO_LARGE`, 400 `FILE_REQUIRED`, 415 `UNSUPPORTED_MEDIA_TYPE` · `PROFILE_PICTURE_NOT_FOUND` 404.

## Examples (fictional data)
```http
PATCH /v1/me
{ "displayName": "Asha Verma", "dateOfBirth": "1990-04-21", "timezone": "Asia/Kolkata" }
→ 200 { "success": true, "data": { "customerId": "…", "displayName": "Asha Verma", "email": "asha.verma@example.test", "emailVerified": false, "mobileVerified": false, "accountStatus": "active", "profilePicture": { "available": false }, … } }

PATCH /v1/me   { "email": "x@example.test", "roles": ["ADMIN"] }
→ 400 { "error": { "code": "VALIDATION_ERROR", "details": ["property email should not exist", "property roles should not exist"] } }

POST /v1/me/addresses
{ "label": "home", "line1": "12 MG Road", "city": "Bengaluru", "postalCode": "560001", "latitude": 12.9716, "longitude": 77.5946 }
→ 201 { "data": { "id": "…", "isDefault": true, "latitude": 12.9716, "longitude": 77.5946, "coordinatesVerified": false, … } }

POST /v1/me/deactivate  { "confirmation": "DEACTIVATE", "reason": "Moving abroad" }
→ 409 { "error": { "code": "ACCOUNT_DEACTIVATION_BLOCKED", "message": "The account cannot be deactivated while it has active bookings. Resolve or complete them first; nothing was cancelled." } }
```

## Pagination
Admin list uses `page` (≥1) and `limit` (1–100, default 20; `ADMIN_LIST_MAX_PAGE_SIZE` can lower the ceiling). Response `data = { items, pagination: { page, limit, total, totalPages, hasNextPage, hasPreviousPage } }`.

## Account status behaviour
Only `active` accounts pass the global status guard. Suspended or disabled accounts get 403/401 on every route; their sessions are revoked on the transition.
