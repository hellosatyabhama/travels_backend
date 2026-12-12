# Customer architecture (Phase 10)

## Responsibilities
| Concern | Owner | Notes |
|---|---|---|
| Login identifiers, credentials, sessions, MFA, verification state | `auth` / `users` (Phase 9) | The customer module reads `users.email`, `mobile_e164`, verification timestamps and `status`; it never writes them except `display_name`, `timezone`, `preferred_language` and the account `status` during deactivation/administration. |
| Customer-specific data | `customers` (`src/modules/customers`) | Profile, preferences, privacy flags, addresses, emergency contacts, consent/acceptance, picture, deactivation, deletion request, admin views. |
| Files | `uploads` tables + `STORAGE_PROVIDER` abstraction | Pictures are `stored_files` (`category = profile_photo`) in private storage. |
| Audit / lifecycle events | `audit_logs` + transactional outbox | Written in the business transaction. |

`CustomersModule` is hand-written (`// @db-gen:manual`). It reaches address, consent, upload and safety tables with SQL scoped by the authenticated customer, so the generated modules and the generator stay untouched.

## Identity versus profile
`users` (account_type `customer`) is the identity; `customer_profiles` is 1:1 (unique `user_id`). Registration (Phase 9) creates both atomically. If a customer account has no profile (inconsistent data), `CustomerContextService` repairs it with `INSERT ... ON CONFLICT (user_id) DO NOTHING`, logs the repair without personal data, and the unique index makes duplicates impossible.

## Ownership model
No self-service route accepts a customer id. `CustomerContextService.customerId(principal)` derives it from the verified access token; every query additionally filters by that id (`... WHERE id = $1 AND customer_id = $2`). A foreign id is indistinguishable from a missing one (404). Non-customers (drivers, staff) receive 403 `CUSTOMER_PROFILE_REQUIRED` on `/me/*`.

## Lifecycle
```
registration -> active ──deactivate (self, step-up)──> disabled/closed ──admin reactivation──> active
                  │                                         ▲
                  └──admin suspend──> suspended/restricted ─┘ (also → disabled)
deletion request: requested ──cancel──> cancelled      (erasure: NOT implemented, awaiting retention rules)
```
`users.status` is the authority for access; `customer_profiles.profile_status` mirrors it (`active|restricted|closed`); `customer_status_history` is append-only.

Four operations are deliberately distinct: **deactivation** (customer ends access), **suspension** (staff restrict access), **deletion request** (a recorded request), **erasure** (not implemented).

## Transactions and locking
* One database transaction per mutation. No transaction is open during file I/O or network calls.
* Per-customer mutex: every mutation first takes `SELECT ... FOR UPDATE` on the `customer_profiles` row. This serialises address/contact/consent/picture changes of one customer (this is what makes default selection race-free) without touching shared rows.
* **Lock order (keep):** `users` → `customer_profiles` → child rows. Deactivation and admin status change take `users` first; all other code takes only the profile row, so no cycle exists. Deadlocks are not claimed impossible; a future booking flow that locks a customer must follow this order.
* Redis caching is not used: account status must never be stale.

## Profile picture consistency (filesystem ≠ database)
Validate → write new object → one DB transaction (insert file row, swap pointer, retire old row, audit) → delete old object. A failed transaction deletes the new object (old picture untouched); a failed old-object delete leaves a soft-deleted row that `ProfilePictureService.reapOrphans()` removes later (only when nothing references it). The profile can never point at a missing file.

## Schema change
Only one: `customer_profiles.profile_photo_file_id` (nullable FK to `stored_files`, `ON DELETE SET NULL`, partial unique index) via forward migration `CustomerPhase10` (spec `m02-m04.ts`, entity regenerated). Everything else uses Phase 8 tables.

## Out of scope / not implemented
Email change (requires a verification-bound workflow; mobile claims already exist under `/auth/identities/mobile`), preferred vehicle category and accessibility preferences (no schema, no requirement), notification channel preferences (`notification_preferences`, Phase 17), SOS, erasure execution, admin processing of deletion requests, bulk export.
