# Vehicle documents (Phase 11.10)

Built on the shared `DocumentEngineService` (kind `vehicle`); no separate pipeline. Routes under `/v1/admin/vehicles/{vehicleId}/documents`.

| Route | Permission |
|---|---|
| `POST /` (multipart: `file`, `documentTypeCode`, optional `issuedOn`, `expiresOn`) | `vehicles:manage` |
| `GET /`, `GET /{id}` | `documents:review` |
| `GET /{id}/file` | `documents:review` (needs a clean, hash-bound scan; audited; nosniff, no-store) |
| `POST /{id}/start-review`, `/approve`, `/reject` | `documents:review` + recent step-up |
| `POST /{id}/rescan` | `vehicles:manage` |
| `GET /admin/vehicles/{id}/compliance` | `vehicles:read` |

Scan state and review state stay independent: a clean scan is not approval; approval needs a clean scan bound to the file hash (database triggers). Infected, failed or unscanned documents cannot enter review. Approving a new document supersedes the previous approved one of that type. Originals are stored unmodified (D-22).

## Changes to the engine for vehicles
- Vehicle owner lookup now ignores soft-deleted vehicles.
- New documents and approvals are refused for a **retired vehicle** (`VEHICLE_RETIRED`) and for a vehicle of a **rejected partner** (`PARTNER_REJECTED`).
- Review actions take the vehicle row `FOR SHARE` before the document and file rows; activation holds it `FOR UPDATE`, so a document decision and an activation cannot interleave.

## Sensitive numbers
No document number is collected or returned here. The approved encryption strategy for numbers (sensitive-information decision) is scheduled for batch 11.12; no plaintext collection is introduced.
