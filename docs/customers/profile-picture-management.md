# Profile picture management

`POST /v1/me/profile-picture` (multipart, part named `file`), `GET`, `DELETE`.

## Validation (no image library; `media/image-validator.ts`)
| Check | Rule |
|---|---|
| Size | ≤ 5 MiB (`CUSTOMER_LIMITS.profilePicture.maxBytes`); streaming limit → 413 |
| Types | JPEG and PNG only. SVG, GIF, WebP, HEIC, PDF are rejected |
| Agreement | file extension, declared `Content-Type` and magic bytes must all agree |
| File name | never stored or used for a path (storage key is `customers/<uuid>.<ext>`); still rejected if it has separators, `..`, NUL/control characters, >255 chars, no extension, or a script double extension (`shell.php.png`) |
| Dimensions | 32–4096 px per side, ≤ 16,000,000 pixels |
| PNG | CRC of every chunk, IHDR first, contiguous IDAT, IEND last, no trailing bytes; the pixel stream is **inflated with a hard output ceiling** equal to the declared raster size (decompression-bomb guard) and must match it exactly (non-interlaced) |
| JPEG | marker structure walked to EOI, frame header read; entropy data is structure-checked, **not decoded** (no decoder bundled) |
| Metadata | JPEG APP1–APP15 (EXIF/GPS, XMP, ICC) and COM removed; PNG keeps only IHDR/PLTE/tRNS/gAMA/cHRM/sRGB/IDAT/IEND. The pixel data is not re-encoded |

Why no `sharp`: a native dependency adds supply-chain and build surface; structural validation + metadata removal meets the requirements. Re-encoding through an image library is the recommended hardening before production if the client population is untrusted (see final review).

## Storage and serving
Private storage only, behind `StorageProvider` (swap for an object store without touching this module). `stored_files` row: `category=profile_photo`, `original_filename` fixed to `profile-picture.<ext>`, SHA-256, `scan_status='skipped'` (no malware scanner is configured – honest value, not `clean`), metadata `{width,height,metadataStripped}`. `file_access_records` logs upload/download/delete. Download streams through the API for the owner only, re-verifies the SHA-256, and sends `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`, a locked-down CSP. No URL or path is ever returned.

## Replacement, failure and cleanup
See *Profile picture consistency* in `customer-architecture.md`. Orphans: `ProfilePictureService.reapOrphans(olderThanMinutes, limit)` – to be run by a scheduled maintenance job (Phase 17/ops); it never removes an object that any live row or profile references.

## Phase 10.19: image decoding, re-encoding and orphan cleanup

### Sanitising pipeline (replaces the structure-only check as the authority)
`ProfileImageProcessor` (`media/image-processor.ts`) runs on every upload before anything is stored:

1. Cheap structural gate (signature, markers, declared dimensions): rejects obvious junk without spending CPU.
2. **Full decode with sharp** (`failOn: 'warning'`, `limitInputPixels` = pixel cap, `sequentialRead`, single frame). Corrupted or truncated pixel data fails here; JPEG that previously passed on structure alone is now rejected.
3. EXIF orientation is applied (`rotate()`), then the image is **re-encoded in the same format** (JPEG q85 or PNG level 9). All metadata is dropped (EXIF incl. GPS, ICC, XMP, IPTC). Pixel data is written by the encoder, so anything appended to or hidden inside the upload (polyglot payloads) does not survive.
4. The output is re-validated: format, dimensions, no metadata, orientation normal, single frame, a full decode, size cap.
5. Only the sanitised bytes are stored; the original is discarded. `stored_files.metadata` records `{width, height, metadataStripped: true, reencoded: true}`.

Limits: 5 MiB upload, 4096 px per side, 16 Mpx; at most 2 images processed concurrently, 8 waiting, beyond that `503 IMAGE_PROCESSOR_BUSY` (bounded memory, no unbounded queue). sharp's cache is disabled and libvips concurrency is 1.

**Scan status stays `skipped`.** Re-encoding removes active content from the image container but is **not malware scanning** and must not be described as such. Malware scanning for uploaded documents will be reviewed in Phase 11, before driver and vehicle document uploads go to production. No paid scanner is used.

### Dependency: sharp 0.35.6
Apache-2.0; Node >= 20.9 (project runs Node 24); prebuilt libvips binaries installed as `@img/sharp-*` optional packages, no compiler needed. Verified: Windows x64 (development, all tests), Linux glibc (`node:24-slim`) and Linux musl (`node:24-alpine`) encode check. The lockfile contains every platform variant, so `npm ci` works in Docker. When a Dockerfile is added (the repository's is empty), install with `npm ci --omit=dev` on a glibc or musl image matching the target and do not copy `node_modules` across operating systems. `npm audit --omit=dev`: 0 vulnerabilities after adding it. Memory: bounded by the pixel cap and the concurrency limit above (a 16 Mpx RGBA image decodes to about 64 MB; at most 2 at once).

### Scheduled orphan cleanup
`ProfilePictureCleanupService`, disabled unless `PROFILE_PICTURE_CLEANUP_ENABLED=true`.

| Variable | Default | Meaning |
|---|---|---|
| `PROFILE_PICTURE_CLEANUP_ENABLED` | false | turn the timer on |
| `PROFILE_PICTURE_CLEANUP_INTERVAL_MINUTES` | 60 | run frequency (5 to 1440) |
| `PROFILE_PICTURE_CLEANUP_GRACE_MINUTES` | 1440 (24 h) | nothing younger is ever touched. An upload stores the file BEFORE its row commits, so the grace must exceed any upload or replacement duration; 24 h is deliberately conservative. |
| `PROFILE_PICTURE_CLEANUP_BATCH_SIZE` / `_MAX_BATCHES` | 100 / 5 | at most 500 objects per run |
| `PROFILE_PICTURE_CLEANUP_REPAIR_DANGLING` | false | repair, not just report, rows whose file is gone |

Each run takes a PostgreSQL advisory lock (`pg_try_advisory_lock`) on a dedicated connection, so any number of instances can enable it and only one works at a time; the lock releases automatically if the process dies. Three passes:
* **A. Retired rows** (soft-deleted pictures whose file still exists): delete the file, mark `metadata.objectPurgedAt` so the row is not selected again.
* **B. Untracked objects** (files in the `customers` category with no `stored_files` row of any state): deleted only if the name is `<uuid>.(pdf|jpg|jpeg|png)`, older than the grace period, and re-checked against the database immediately before deletion. Other categories, other names, symlinks and young files are never touched. Age alone never deletes a referenced file.
* **C. Dangling live rows** (database row points to a missing file): always counted and logged; with `REPAIR_DANGLING=true` the profile pointer is cleared, the row soft-deleted and a system audit event written (`actor null`, reason `object_missing`).

A failed run backs off exponentially (up to 6 h); shutdown waits for the current run. Logs carry counts only, never paths or names. **Production: enable it** and keep the default grace unless uploads are known to be fast.
