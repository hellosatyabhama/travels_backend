# Document processing architecture (Phase 11.2)

Foundation for partner, vehicle and driver documents. Phase 11.2 ships the engine and its **partner** admin endpoints; vehicle and driver documents reuse `DocumentEngineService` with their own owner kind in their own batches. Phase 11 is admin-managed (D-01): there are no partner or driver self-service document endpoints.

## Reused infrastructure
| Need | Reused | Notes |
|---|---|---|
| Private storage | `STORAGE_PROVIDER` / `LocalStorageProvider`, category `documents` | extension, MIME and signature are re-checked by the provider; random UUID keys; path-traversal safe; object-store compatible interface |
| File metadata | `stored_files`, `file_access_records` | no new table; 8 scan-evidence columns added (forward migration `DocumentEngine`) |
| Document tables | `fleet_partner_documents`, `vehicle_documents`, `driver_documents`, `document_types`, `document_verifications` | unchanged structure; unique file index and guard triggers added |
| Image validation | `sanitizeProfileImage` structural gate and sharp decode (Phase 10) | used for **validation only**; its output is discarded, official images are stored byte for byte |
| Queue and events | transactional outbox, `OutboxConsumerRegistry`, existing BullMQ queue of the outbox router | no new queue; the reserved name `document-processing` is not needed |
| Audit | `FleetAuditService` (audit_logs + outbox) | ids, codes and states only |
| Authorization | existing permissions `fleet:manage`, `documents:review`, `uploads:read`, step-up | no new permission, no seed change |
| Locking pattern | advisory-lock sweeps (as in the Phase 10 picture cleanup) | scan sweep, orphan sweep |

## Components
```
AdminPartnerDocumentsController ──► DocumentEngineService ──► DocumentFileValidator (type gate, PDF heuristics, image decode)
        (HTTP, permissions)              │                         StorageProvider (private objects)
                                         │                         FleetAuditService (audit + outbox events)
                                         └──► DocumentScanService ──► MalwareScanner (clamav | none | test)
OutboxRouter ──(fleet.document.scan_requested)──► DocumentScanService.handle()
DocumentScanService.sweep() (advisory lock)  re-requests due / lost scans
DocumentOrphanService (advisory lock)        reports (default) untracked objects
```

## Upload (what happens, in order)
1. Permission `fleet:manage`; owner exists and accepts documents (a rejected partner does not).
2. Document type must be active and belong to the owner kind; dates validated (expiry required when the type requires it; not in the past).
3. `DocumentFileValidator.inspect` (nothing is written before this passes).
4. Duplicate check (same owner, type and SHA-256 among non-rejected documents).
5. Object written to private storage with a random key. No database transaction is open during file I/O.
6. **One transaction:** advisory lock per owner+type and duplicate re-check; `stored_files` row (`scan_status = pending`, category by owner kind, optional `retention_until`); document row (`uploaded`); `document_verifications` row `submitted`; access record; audit; events `fleet.document.submitted` and `fleet.document.scan_requested`.
7. Transaction failed: the object just written is deleted (compensation). A crash between 5 and 6 can only leave an *unreferenced object*, which the orphan service reports.

## Lifecycle and state mapping (no new enum values)
The conceptual stages map to two independent existing columns:

| Conceptual stage | Stored as |
|---|---|
| Uploaded | document `status = uploaded` |
| Quarantined / pending scan | `stored_files.scan_status = pending` (and every non-clean state) ; API field `quarantined = true` |
| Clean | `scan_status = clean`, `scanned_sha256 = sha256`, `scan_engine`, `scanned_at` |
| Infected | `scan_status = infected` (final) |
| Scan failed | `scan_status = failed` + `scan_failure_code`; `scan_next_attempt_at` set when it will retry on its own, NULL when an operator must requeue |
| Administrative verification pending | document `status = uploaded` (clean) or `under_review` |
| Verified | document `status = approved` (+ `stored_files.verification_status = verified`, which the database allows only for clean files) |
| Rejected | document `status = rejected` with reason (+ file `verification_status = rejected`); allowed in any scan state |
| (later) expired / superseded | document `status = expired` / `superseded` (a newer approval supersedes the previous one of the same type) |

```
scan:    pending ──► clean (final)        failed ──► pending (operator requeue) / retry by sweep
                 └─► infected (final)       ▲
                 └─► failed ────────────────┘
review:  uploaded ──► under_review ──► approved ──► superseded / expired
              └──────────┴──────────► rejected
review requires scan = clean (service checks; database triggers enforce). Scan never changes review state.
```

## API (all under `/v1`, admin-managed)
| Method and path | Permission | Step-up | Purpose |
|---|---|---|---|
| `POST /admin/partners/{partnerId}/documents` | `fleet:manage` | no | multipart upload (`file`, `documentTypeCode`, `issuedOn?`, `expiresOn?`) |
| `GET /admin/partners/{partnerId}/documents` | `documents:review` | no | metadata list |
| `GET /admin/partners/{partnerId}/documents/{id}` | `documents:review` | no | metadata |
| `GET /admin/partners/{partnerId}/documents/{id}/file` | `documents:review` | no | download a **clean** document (audited, attachment) |
| `POST .../{id}/start-review` | `documents:review` | yes | `uploaded -> under_review` |
| `POST .../{id}/approve` | `documents:review` | yes | `under_review -> approved` |
| `POST .../{id}/reject` | `documents:review` | yes | reason mandatory |
| `POST .../{id}/rescan` | `fleet:manage` | no | requeue a failed scan |
| `GET /admin/documents/scanner/status` | `uploads:read` | no | provider, availability, queue depth |

Responses never contain a storage key or path. Error codes: `FILE_TOO_LARGE`, `INVALID_EXTENSION`, `INVALID_FILENAME`, `MIME_MISMATCH`, `INVALID_SIGNATURE`, `PDF_TRUNCATED`, `PDF_ENCRYPTED`, `PDF_ACTIVE_CONTENT`, `INVALID_IMAGE`, `IMAGE_TOO_LARGE`, `IMAGE_TOO_SMALL`, `DOCUMENT_TYPE_INVALID`, `EXPIRY_REQUIRED`, `DOCUMENT_EXPIRED`, `DOCUMENT_ALREADY_SUBMITTED`, `PARTNER_REJECTED`, `DOCUMENT_QUARANTINED`, `DOCUMENT_NOT_SCANNED`, `DOCUMENT_INFECTED`, `DOCUMENT_INTEGRITY`, `DOCUMENT_INVALID_TRANSITION`, `SCAN_NOT_REQUEUEABLE`.

## Events (outbox, versioned, ids only)
`fleet.document.submitted`, `fleet.document.scan_requested` (consumed here), `fleet.document.scan_completed`, `fleet.document.review_started`, `fleet.document.approved`, `fleet.document.rejected`. Payloads carry document, file and owner ids, owner kind, document type **code**, scan outcome and failure code. No file names, numbers, paths or content. Events without a consumer stay `pending` (see Phase 10 outbox rules); the consumers for the review events are future phases (notifications, eligibility).

## Deliberately not in 11.2
`document_number` (sensitive; needs the encryption batch, not accepted by the API), vehicle and driver document endpoints, expiry job (status updates and reminders, batch 11.17), partner self-service, re-scan of a final verdict on new signatures, automatic deletion of any official document.
