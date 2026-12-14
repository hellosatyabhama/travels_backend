# Sensitive identifier encryption (Phase 11.12)

Application-level authenticated encryption for sensitive identification numbers, shared by the fleet, vehicle and driver modules. Code: `src/infrastructure/sensitive/`. This is **not** password storage (passwords stay Argon2id) and it does **not** encrypt document files.

## 1. Field inventory

| Table.column | Class | Populated today | API exposure | Lookup / uniqueness | Decision | Mask |
|---|---|---|---|---|---|---|
| `fleet_partners.pan` (legacy plaintext) | sensitive personal/tax id | no (0 rows; the API never accepted it) | `panMasked` only | none | **replaced** by `pan_encrypted` + `pan_last4`; plaintext writes blocked | `******` + last 4 |
| `vehicle_documents.document_number` | sensitive document id | no | none | none | **replaced** by `document_number_encrypted` + `_last4`; plaintext blocked | `********` + last 4 (only if >= 8 chars) |
| `fleet_partner_documents.document_number` | same | no | none | none | same | same |
| `driver_documents.document_number` | same | no | none | none | same | same |
| `driver_profiles.licence_number_encrypted/_hash/_last4` | sensitive personal id | no (no driver onboarding yet) | none | **live uniqueness** (`uq_driver_profiles_licence_hash_live`) | columns already existed: now holds an `sb1` envelope; `_hash` is a **keyed HMAC blind index** (was an unkeyed-SHA-256-shaped column) | `********` + last 4 |
| `billing_profiles.pan` | customer billing tax id | no | none | none | **reported, deferred to the billing phase** (not collected; a column pair will be added with that module) | n/a |
| `fleet_partners.gstin`, `billing_profiles.gstin` | public business identifier | yes | returned | live uniqueness on GSTIN | **not encrypted** (public tax registration number, needed for search and uniqueness) | none |
| `vehicles.registration_number` | operational identifier | yes | returned | unique, search, dispatch-visible | **not encrypted**; changing its storage would break search/dispatch and needs a separate approval | none |
| `stored_files.sha256`, `scanned_sha256` | file integrity hash | yes | not returned to clients | integrity binding | not encrypted (not an identifier; keyed hashing would break the scan binding) | none |
| UUIDs, document type codes, `password_hash` | internal / authentication | yes | per module | n/a | out of scope (passwords: Argon2id) | none |
| Aadhaar | - | **no such field exists** | - | - | not introduced. No collection, storage or verification is enabled; it needs an approved legal and business requirement first | - |

No new personal data is collected by this phase: no endpoint accepts a PAN, document number or licence number yet. The columns, service, masking and procedures are ready for driver onboarding and document metadata.

## 2. Envelope and algorithm

`sb1.<keyVersion>.<iv>.<ciphertext>.<tag>` (base64url parts, one `text` column).

- AES-256-GCM, random 96-bit IV per encryption (the same value never encrypts the same twice), 128-bit tag. Node `crypto` only; no new dependency.
- `sb1` is the envelope format version; unknown formats are rejected.
- Per key version subkey = HKDF-SHA256(master key, salt `sb-travels`, info `sensitive-data/v<keyVersion>`).
- Failures are indistinguishable on purpose (wrong key, tampered ciphertext or tag, wrong record or field all give `SENSITIVE_DATA_INTEGRITY`, HTTP 500, no detail). An absent historical key is `SENSITIVE_KEY_UNAVAILABLE` (503). No configuration is `SENSITIVE_DATA_UNAVAILABLE` (503). **There is no plaintext fallback and no ephemeral key.**

## 3. Associated data

`sb-sensitive|f1|<entity>|<recordId>|<column>` where `f1` is the AAD layout version, `entity`/`column` are the stable names in `sensitive-fields.ts`, and `recordId` is the immutable row UUID. Because every component is immutable, ordinary updates and key rotation do not change it; ciphertext copied to another row, another field or another table fails authentication. The registry names must never be changed for a field that holds data (that would be a re-encryption migration).

## 4. Keys

| Variable | Purpose |
|---|---|
| `SENSITIVE_DATA_KEY`, `SENSITIVE_DATA_KEY_VERSION` | active encryption key (32 random bytes, base64/base64url) and its version |
| `SENSITIVE_DATA_PREVIOUS_KEYS` | JSON `{"1":"<old key>"}` of historical keys kept for decryption |
| `SENSITIVE_BLIND_INDEX_KEY` | separate HMAC key for blind indexes |

Startup validation (never prints key material): 32 bytes exactly, valid encoding, no key equal to another key, **no reuse of `JWT_SECRET` or `MFA_ENCRYPTION_KEY`**, historical versions must differ from the active one, previous keys need an active key, and in **production both the data key and the blind-index key are required** (the process refuses to start). Outside production the keyring is optional; without it every sensitive write fails closed. Keys are never stored in the database, migrations, seeds, tests (tests generate random per-process keys) or documentation. `.env.example` carries empty placeholders.

Generate locally: `npm run sensitive:keygen` (prints to your terminal only). Do not generate or edit production secrets on the VPS from this repository.

**Losing the keys makes the encrypted values permanently unrecoverable.** Back the keys up in your secret store, separately from (but with the same retention as) database backups. A backup restored without its keys is useless for these fields; a leaked key plus a leaked database exposes them.

## 5. Normalization and masking

Normalization is applied before encryption and before any blind index: NFKC, control characters rejected.

- PAN: trim, upper case, must match the shape the database already enforced (`^[A-Z]{5}[0-9]{4}[A-Z]$`).
- Document number: trim, collapse whitespace, upper case, 1-100 characters. No official format is invented.
- Licence number: upper case, separators (space, `-`, `/`, `.`) removed, 8-40 letters/digits. **Engineering default, pending business approval; not an official format rule.**

The tail (last 4) is stored beside the ciphertext so lists mask without decrypting, and only when the value has at least 8 characters (PAN: 10), otherwise `********`. APIs return only the mask: never plaintext, ciphertext, last-4 columns raw, or blind indexes. There is no generic encrypt/decrypt/reveal endpoint, and none may be added without a separate approval.

## 6. Blind index and uniqueness

Only the driving licence needs equality matching (duplicate licences are rejected by `uq_driver_profiles_licence_hash_live`). `licence_number_hash = HMAC-SHA256(blindKey, "driver_profile.licence_number|<normalized>")`, hex, which fits the existing `^[0-9a-f]{64}$` check, so no schema change was needed. Field-scoped, so equal numbers in different fields do not correlate. PAN and document numbers have no lookup or uniqueness requirement and therefore **no** blind index (randomized encryption only).

Leakage: anyone with the database can see which rows share a licence number, and (with the blind key) can test guesses; they cannot read numbers without the encryption key. Rotating the blind key requires recomputing every index from decrypted values (a controlled one-off job, not implemented yet because nothing is stored).

## 7. Schema (migration `SensitiveIdentifierColumns1796003300000`)

Adds `pan_encrypted`, `pan_last4` and `document_number_encrypted`, `document_number_last4` (x3). The legacy plaintext columns are **kept** and each gets a `CHECK (col IS NULL) NOT VALID`: existing rows (none in development) are not touched, every new write of plaintext fails. Dropping the legacy columns is a separate, later migration that needs approval after the backfill below reports `remaining = 0`. The migration needs no keys. Down-migration drops the new columns (ciphertext is discarded; acceptable only before data exists).

## 8. Backfill and rotation (never automatic)

`npm run sensitive:backfill` / `npm run sensitive:rotate`: **dry-run unless `--apply`**, `--batch N` (default 100, max 1000), `--field <id>`. One short transaction per row, `FOR UPDATE SKIP LOCKED` (never blocks or overwrites a concurrent writer), keyset order, idempotent, safe to interrupt. Output is counts and failure codes only.

- Backfill: encrypts the legacy plaintext, reads the ciphertext back and decrypts it to the identical normalized value, and only then clears the plaintext in the same transaction. A failed verification rolls back and the plaintext stays. Without keys it changes nothing.
- Rotation: for rows whose envelope key version differs from the active one, decrypts with the original key and re-encrypts with the active key. A missing historical key fails that row with `SENSITIVE_KEY_UNAVAILABLE` and leaves it untouched. Only the encrypted column is written.

Rotation procedure: (1) `npm run sensitive:keygen`; (2) set the new key as `SENSITIVE_DATA_KEY` with `SENSITIVE_DATA_KEY_VERSION` + 1 and move the old key into `SENSITIVE_DATA_PREVIOUS_KEYS`; (3) deploy; (4) `npm run sensitive:rotate` (dry-run), then `--apply`; (5) repeat until `remaining = 0`; (6) remove an old key only after that **and** after every backup that could be restored has been retired or its keys archived. Automated scheduling and an external KMS are deferred.

Run against production only with the production environment loaded by the operator; nothing in this repository runs them.

## 9. Audit, logs, outbox

Audit/outbox payloads carry ids and field names only; the sanitizer already drops values keyed `...key/secret/hash...` and no code path puts identifiers into them (verified by test with a seeded PAN and document number). Pino redacts `pan`, `documentNumber`, `licenceNumber`, the snake_case columns, the ciphertext columns and the blind-index column, in addition to `req.body`. Errors carry stable codes, never values.

## 10. Document files are separate

Encrypting document *numbers* does not encrypt the document *files*. Files remain in private storage with SHA-256 integrity, quarantine, scanning, review and audited downloads (see `document-security.md`). File encryption at rest and object storage are not part of this phase.

## 11. Threat model (summary)

| Threat | Mitigation | Residual |
|---|---|---|
| DB dump or SQL read access | ciphertext only, tail for masking | tail (4 chars) visible; blind index equality for licences |
| Ciphertext moved between rows/fields by someone with write access | AAD binding | none for this attack; deletion/replacement of a whole value is still possible |
| Key theft with DB access | separate keys, never in DB/repo | total exposure of that key version's values; rotate and re-encrypt |
| Log/audit/API leakage | masking, redaction, code-only errors | operator error outside these paths |
| Missing/old keys | fail closed, startup check in production | unrecoverable data if keys are lost |
| Host compromise (keys in process memory) | out of scope | application-level encryption does not defend a compromised app host |

## 12. Deployment prerequisites

Before deploying this release: generate and store the two keys (`npm run sensitive:keygen`) in the production environment file; **production will refuse to start without them**; run `npm run migration:run`; keep the keys backed up. Do not run backfill or rotation until the keys are in place and (for backfill) you have a database backup.
