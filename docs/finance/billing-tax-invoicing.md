# Billing, tax, invoices, PDF and credit notes

## Billing summary
`GET /billing/bookings/{id}/summary` (customer, own booking) and `GET /admin/finance/bookings/{id}/summary` (staff). Returns, as JSON integers of minor units: quoted, confirmed, final-bill, collected, refunded, pending-refund, net collected and outstanding amounts, the frozen fare lines and the invoices. Nothing is repriced; driver-entered expenses are never billed (trip completion records extra charges as 0).

## Tax policy (infrastructure only)
* `tax_policy_versions`: versioned, effective-dated, **immutable once published** (trigger), no overlapping published periods (exclusion constraint), linked to a supplier billing profile.
* Mode `split_booking_tax`: the booking's **already frozen** tax amount is split over 1–6 components by basis-point *shares* that must add to 10000; `rateBps` is only printed. Mode `no_tax_approved`: an explicit decision of "no tax lines".
* Component labels are limited to the invoice schema vocabulary (`cgst, sgst, igst, cess, tcs, other`) — labels, not rules. The system contains **no rate, no applicability rule, no SAC/HSN, no GSTIN, no TDS/TCS logic**. Per-line tax allocation is deferred: tax is shown at invoice level.
* No published policy ⇒ `TAX_POLICY_MISSING` (422) and no invoice. A policy change never alters an issued document (snapshots).

## Invoice lifecycle
`draft → issued` (or `draft → cancelled`). Payment status is not part of the document lifecycle.
* **Draft** (`FINANCE_INVOICING_ENABLED`): requires a completed booking, final bill = booking total (else `amount_mismatch` exception + 422), an effective tax policy; builds lines from the frozen quote, buyer and issuer snapshots. One draft and one issued invoice per (booking, type, bill version).
* **Issue** (step-up): allocates the number **inside the same transaction** with `fn_next_invoice_number` (row lock on the series; never `MAX()+1`). Missing series ⇒ `INVOICE_SEQUENCE_UNCONFIGURED`, a financial exception, the draft stays a draft. Numbering is per series code + financial year + approved prefix, unique in the database; no number is burned on failure because allocation is rolled back with the transaction. **Gaplessness is not promised** as a legal property (D-FIN-09).
* Issued rows, their items and tax components are immutable (triggers). Corrections are credit notes.
* Events: `invoice.issued` (ids only).

## PDF
`pdfkit` (already installed; no new dependency). Rendered from the issued snapshot only (supplier/buyer/lines/tax/payment summary), deterministic metadata, stored through the storage abstraction (`invoices` category, `stored_files` row `invoice_pdf`, SHA-256 checksum, `scan_status=skipped`). Generated on first request under a row lock (retry-safe, one artefact, compensating delete if the database link fails), verified against the checksum on every download, `Cache-Control: no-store`. No public or permanent URL, no storage path in any response. Customers get their own documents only (404 otherwise). No invoice e-mail/WhatsApp is sent. Statutory declarations and branding wording are not invented (D-FIN-02/-08).

## Credit notes
Draft → issued, per issued invoice. Enforced under the invoice row lock: per-line limit, total limit and tax limit counting drafts *and* issued notes; idempotency key (replay returns the same draft); optional link to a Phase 14 refund of the **same booking**, one credit note per refund (unique). Own numbering series (same function). Database trigger repeats the limit and immutability. **Issuing a credit note moves no money and creates no refund**; refund completion remains the Phase 14 record.
