# Data retention

The schema supports retention but **does not decide durations**. Retention periods, legal holds and deletion obligations (including India's Digital Personal Data Protection Act, tax record keeping and RBI payment rules) are legal and business decisions that must be confirmed before production. Nothing below sets a number of days or years.

## Mechanisms already in the schema

| Concern | Mechanism |
|---|---|
| Financial records | Payments, refunds, ledger, invoices and payout rows are append-only or non-deletable by trigger; corrections are new rows (reversals, credit notes) |
| Invoices | Gap-free numbering; issued invoices lock (`fn_forbid_locked_change`) |
| Audit | Append-only audit and authentication event tables |
| Personal data | Users and customer profiles use `deleted_at`; unique identifiers apply only to live rows so a person can re-register after erasure. Consent history is retained as evidence |
| Sensitive fields | Licence numbers and MFA secrets are stored encrypted with a key version, plus a one-way hash or last four digits for lookup and display |
| Files | `stored_files` records metadata and access; deletion of the object and the row are separate steps so access history survives |
| Sessions and tokens | Expiry and revocation columns; refresh-token hashes only |
| Location history | `driver_locations` is range-partitioned monthly so old partitions can be detached or dropped cheaply once a period is agreed (mechanism and plan in [partition-management.md](partition-management.md); the period itself awaits business approval) |
| Outbox | Existing outbox cleanup unaffected; notification references to outbox rows use `ON DELETE SET NULL` |

## Decisions required before production

1. Retention per category: bookings and invoices, payment data, KYC and driver documents, location traces, support tickets, SOS records, notifications, audit logs.
2. Erasure versus legal-hold rules for customers with invoices; anonymise-in-place versus delete.
3. Backup retention and how erasure propagates to backups.
4. Who may execute purges and how they are audited.
