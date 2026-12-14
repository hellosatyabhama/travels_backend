# Vehicle photo gallery (Phase 11.9)

Admin-managed only (D-01). Routes under `/v1/admin/vehicles/{vehicleId}/photos`.

| Route | Permission | Purpose |
|---|---|---|
| `GET /` | `vehicles:read` | Ordered gallery, `maxPhotos` |
| `POST /` (multipart, part `file`) | `vehicles:manage` | Upload (JPEG/PNG). First photo becomes primary |
| `GET /{photoId}` | `vehicles:read` | Metadata (no storage path, no file id) |
| `GET /{photoId}/file` | `vehicles:read` | Sanitised image; integrity re-checked; access recorded |
| `POST /{photoId}/primary` | `vehicles:manage` | Make primary (atomic, idempotent) |
| `PUT /order` | `vehicles:manage` | Reorder; body lists every photo id once |
| `DELETE /{photoId}` | `vehicles:manage` | Remove; next photo becomes primary when needed |

## Single source of truth for "primary"
`vehicle_photos.is_primary` is authoritative (partial unique index: at most one per vehicle). `vehicles.primary_photo_file_id` is a **mirror written only by the trigger** `trg_vehicle_photos_sync_primary`; the service never writes it, so the two cannot drift. `file_id` is unique (one file, one photo); a guard trigger requires a live `vehicle_photo` file and forbids replacing the file or moving the photo to another vehicle.

## Concurrency and consistency
Every mutation locks the vehicle row `FOR UPDATE`, so uploads, primary changes, reorders and removals of one vehicle serialise: the limit, the single primary and the dense 1..n order always hold. Primary change demotes before promoting. Order is `(position, created_at, id)` with no unique constraint on position, renumbered in the same transaction.

## Image security (shared Phase 10 pipeline)
One `ImageProcessingModule` exports a single `ProfileImageProcessor`; customers and vehicles share its bounded semaphore (2 concurrent decodes, 8 queued, then 503). Each image is fully decoded, orientation applied, **all metadata (EXIF, GPS, XMP, ICC) dropped**, re-encoded and re-validated; only the sanitised bytes are stored, under a random key, with a SHA-256. Client file names are never stored; traversal-style names are rejected (`INVALID_FILENAME`). SVG and other formats are refused. Files are `vehicle_photo`, scan status `skipped`. **Re-encoding is not malware scanning.**

## Filesystem/database compensation
Object is stored first, then one transaction; on failure the object is deleted. A crash in between leaves only an unreferenced object, which the orphan report lists (never auto-deleted). Removal soft-deletes the file row (only when nothing else references it), then deletes the object after commit; a failed delete stays reportable. No transaction is held open during image work or storage I/O.

## Lifecycle rules
A retired vehicle (`VEHICLE_RETIRED`) and a vehicle of a rejected partner (`PARTNER_REJECTED`) accept no gallery changes; reads stay available. Unknown vehicle or a photo of another vehicle is 404.

## Configuration (engineering defaults, not business requirements)
`VEHICLE_PHOTO_MAX_PER_VEHICLE=12` (1-50), `VEHICLE_PHOTO_MAX_BYTES=5242880`, `VEHICLE_PHOTO_MIN_SIDE=200`, `VEHICLE_PHOTO_MAX_SIDE=6000`, `VEHICLE_PHOTO_MAX_PIXELS=24000000`. Decode concurrency is fixed in code (shared with profile pictures).

## Audit and events
`fleet.vehicle_photo.uploaded|primary_changed|reordered|removed`; event `vehicle.photos_changed` (v1) carrying ids and counts only: no content, names, hashes or paths. No consumer yet (events stay `pending`).
