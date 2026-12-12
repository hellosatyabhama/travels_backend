# Customer testing

Suites (all use isolated databases and fictional data; Google/SMTP are not involved):

| File | Focus |
|---|---|
| `test/customers/profile.e2e-spec.ts` | auth, driver/staff refusal, profile read/update, validation, mass assignment, isolation, suspended account, preferences, privacy |
| `test/customers/profile-picture.e2e-spec.ts` | upload, EXIF/GPS/metadata stripping, 19 hostile-upload cases, replacement, failed replacement compensation, delete, orphan reaper, unique-file constraint |
| `test/customers/addresses-contacts.e2e-spec.ts` | address CRUD, PostGIS order/SRID, validation, duplicates/limit, isolation, default selection + concurrency, booking snapshot preservation, emergency contacts |
| `test/customers/consent.e2e-spec.ts` | public documents, acceptance idempotency, draft/future/superseded, history, marketing flag |
| `test/customers/lifecycle.e2e-spec.ts` | step-up, blockers, deactivation effects, rollback, deletion request |
| `test/customers/admin.e2e-spec.ts` | permissions, search/filter/sort/pagination, SQL injection, detail audit, status transitions, step-up, rollback |
| `test/customers/swagger-security.e2e-spec.ts` | all routes documented and deny-by-default, no secrets in responses, malformed/oversized bodies, rate limiting |
| `src/modules/customers/media/image-validator.spec.ts` | image/filename validation units |
| `test/database/customer-phase10.db-spec.ts` | migration objects, one-file-one-customer, SET NULL, default-address index; migration round trip is covered by `schema.db-spec.ts` |

Not covered: refund-in-progress and outstanding-balance blockers are exercised by the shared SQL but only the active-booking path has a fixture; hidden-concurrency across multiple processes; real malware scanning.

## Phase 10.19 additions
* `test/auth/email-change.e2e-spec.ts` (13): the full email-change flow, tokens, conflicts, concurrency, Google isolation, rollback, sensitive data.
* `test/database/email-change.db-spec.ts` (5): table constraints and extended CHECKs.
* `src/modules/customers/media/image-processor.spec.ts` (13) and `test/customers/profile-picture-decoder.e2e-spec.ts` (8): real decoding, corrupt/truncated rejection, EXIF/GPS removal, orientation, limits, concurrency, storage and database failure.
* `test/customers/profile-picture-cleanup.e2e-spec.ts` (13): orphan passes, grace, referenced-file safety, concurrent runs, repeated runs, missing files, failure and retry.
* `test/customers/deactivation-blockers.e2e-spec.ts` (21): every blocker and non-blocker, multiple blockers, step-up, revocation, deletion request while blocked, history intact, rollback, concurrent requests, booking-vs-deactivation race.
* `test/customers/lifecycle-events.e2e-spec.ts` (8): event contracts, no PII, transactional publication, dispatcher routing (unrouted events stay pending), worker routing, bounded Redis retention.
Fixtures for images are generated with sharp at test time (no binary files committed). Bookings, refunds and payment transactions for blocker tests are created with `DbFactory` plus targeted status updates.
