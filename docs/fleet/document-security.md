# Document security (Phase 11.2)

## Threats addressed
| Threat | Control |
|---|---|
| Executable, script or markup disguised as a document | accept only `.pdf .jpg .jpeg .png`; extension, **declared MIME** and **content signature** must agree; double extensions (`a.php.pdf`), traversal and control characters rejected; SVG/HTML/Office rejected |
| Path traversal, name injection | client name never used for storage: random UUID key; display name sanitised to `[A-Za-z0-9 ._-]`; the storage provider re-validates the key against its root |
| Oversized or bomb files | `DOCUMENT_MAX_FILE_BYTES` (and the global multipart limit); image dimension and pixel limits; PNG inflate is bounded; at most `DOCUMENT_IMAGE_MAX_CONCURRENT` decodes run at once, `DOCUMENT_IMAGE_MAX_QUEUED` wait, the rest get 503 |
| Truncated or corrupt files | JPEG/PNG: structure gate plus a complete libvips decode (`failOn: warning`); PDF: header, version and `%%EOF` trailer checks |
| Active PDF content | PDFs containing `/JavaScript /JS /Launch /EmbeddedFile /OpenAction /AA /RichMedia /XFA /GoToR /SubmitForm` or `/Encrypt` are rejected |
| Malware | documents are **quarantined** until the scanner reports them clean (see `malware-scanning.md`) |
| Tampering after upload or scan | SHA-256 recorded at upload; re-verified before scanning, before every download; database refuses changes to a file's hash, key, size, type and category; `clean` must be bound to the file's own hash |
| Unauthorised access by id | no endpoint is keyed by file id; every route needs a staff permission and the document must belong to the partner in the path (404 otherwise); downloads are audited |
| File reuse | one file backs one document: unique index per table, plus a trigger that locks the file row and checks the other two tables; the file of a document can never be replaced |
| Serving content that executes in a browser | `Content-Disposition: attachment`, `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: private, no-store` |
| Information leakage | no storage key, path, scanner output or file content in responses, logs, audit rows or events; detection names are sanitised before being stored |

## What the validation does and does not prove
- **PDF:** the checks are a signature check plus byte-level heuristics. They are **not** a PDF parser and **not** comprehensive PDF safety validation. Obfuscated names (`/J#53`), object streams and compressed content can hide active content from the heuristic. The real controls are the malware scanner and the fact that documents are only ever served as downloads.
- **Images:** a full decode proves the file is a well-formed JPEG/PNG of acceptable size; it says nothing about the document's authenticity.
- **Official images are stored unmodified.** Phase 10 re-encoded profile pictures and stripped metadata; documents are evidence and must stay byte-for-byte. Consequently EXIF (including GPS) in an uploaded photo remains in the stored file. This is acceptable only because documents are visible solely to authorised staff, are never public and are served as attachments. If metadata must not be retained, the business must choose between evidentiary integrity and stripping.
- **A clean scan is not authenticity.** Verification (`approve`) is a separate human decision.

## Verification versus scanning (kept independent)
Two columns, two owners: the scanner service writes `stored_files.scan_*`; reviewers write the document `status`. Review is impossible until the scan is clean (service check + database triggers), a clean scan never changes review state, and a rejected document may be in any scan state. `stored_files.verification_status = verified` is allowed only for clean files.

## Database enforcement (migration `DocumentEngine`)
- `stored_files`: checks tie `clean` to `scanned_at`, `scan_engine` and `scanned_sha256 = sha256`; `infected` to evidence; `verified` to clean; document categories can never be `skipped`. Trigger `fn_stored_files_guard`: identity columns immutable, `clean/infected/skipped` verdicts final.
- Document tables: unique `file_id`; trigger `fn_document_file_guard`: file must exist, be live and of the matching category, be attached nowhere else, never change, and be clean-and-bound before `under_review` / `approved`.
- Both functions pin `search_path`. The service performs the same checks first for friendly errors; the database is the backstop if the service is bypassed.

## Sensitive data (decision D-14)
No document number, PAN, licence number or identity number is accepted or stored by 11.2. They arrive with the encryption batch (application-level authenticated encryption, a dedicated versioned key that is not the JWT or MFA key, keyed hash for lookups, masked in lists, audited reveal). Existing plaintext columns and the migration plan are in `phase-11-decision-register.md`.

## Retention
`DOCUMENT_RETENTION_DAYS` (unset by default) sets `stored_files.retention_until` as a **minimum-hold marker** at upload. Nothing reads it to delete anything. No statutory period is assumed. Automatic permanent deletion of official documents needs an approved retention policy and is not implemented. The orphan service never touches an object that any `stored_files` row (live, retired, infected, rejected) refers to.

## PDF parsing dependency proposal (not installed)
Purpose: structural validation of PDFs beyond the heuristics (cross-reference table, object count, page tree, reliable detection of active content in obfuscated or compressed form).

| Option | Facts (npm registry, checked now) | Assessment |
|---|---|---|
| `pdf-lib` | MIT, pure JavaScript, version 1.17.1, last published **2022-05-12** | not recommended: unmaintained for years, not a security parser, loads the whole document in memory |
| `pdfjs-dist` | Apache-2.0, Mozilla, version 6.5.438, published 2026-11-01 (actively maintained) | capable parser but rendering-oriented and large; it has had a security advisory class around script execution (font handling) so it would have to be used with evaluation disabled and pinned/audited; heavy memory use on a 2 vCPU / 8 GB host |
| `qpdf --check` (system binary, not an npm package) | Apache-2.0 | strong structural validation, runs as an isolated child process or sidecar; needs a system package in the container image, which is currently owned by the VPS-side Dockerfile |

**Recommendation:** install nothing now. The scanner plus the existing controls are the primary defence; if structural validation is wanted, run `qpdf --check` inside the (isolated) scanner/sidecar container after approval, rather than adding a JavaScript parser to the API process. Awaiting your decision (D-20).
