import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { BillingService, splitTax, TaxComponentDef } from '../billing/billing.service';
import { auditFinance, blocked, conflict, FINANCE_EVENTS, FinanceEvents, FinanceExceptions, minorIn, notFound, returnedRows } from '../finance/finance-support';
import { FinanceConfig } from '../finance/finance.config';
import { financialYearOf, minorStr, sumMinor } from '../finance/money';

type Scope = { customerId?: string };
const INVOICE_COLS = `i.id, i.invoice_number AS "invoiceNumber", i.booking_id AS "bookingId", i.invoice_type AS "invoiceType", i.status, i.final_bill_version AS "billVersion", i.currency,
  i.subtotal_minor::text AS "subtotalMinor", i.discount_minor::text AS "discountMinor", i.tax_minor::text AS "taxMinor", i.total_minor::text AS "totalMinor", i.issued_at AS "issuedAt", i.created_at AS "createdAt",
  (i.pdf_file_id IS NOT NULL) AS "pdfAvailable"`;

/**
 * Invoice lifecycle: draft -> issued (immutable, numbered) or draft -> cancelled (never numbered). Payment status is NOT an invoice state: it is read from the
 * payment records. Nothing here decides WHEN an invoice is legally due (D-FIN-08); issuing is an explicit authorised staff action behind FINANCE_INVOICING_ENABLED.
 * An invoice is built only from the booking's frozen quote lines and only when the completed-trip bill agrees with the booking total: there is no repricing.
 */
@Injectable()
export class InvoicesService {
  constructor(private readonly ds: DataSource, private readonly cfg: FinanceConfig, private readonly billing: BillingService, private readonly events: FinanceEvents, private readonly exceptions: FinanceExceptions) {}

  // ---------------------------------------------------------------- reads
  async list(scope: Scope, q: { page: number; limit: number; bookingId?: string; status?: string }) {
    const w: string[] = ['1=1']; const a: unknown[] = [];
    if (scope.customerId) { a.push(scope.customerId); w.push(`i.customer_id = $${a.length}`); w.push(`i.status = 'issued'`); } // a customer never sees drafts or cancelled drafts
    if (q.bookingId) { a.push(q.bookingId); w.push(`i.booking_id = $${a.length}`); }
    if (q.status && !scope.customerId) { a.push(q.status); w.push(`i.status = $${a.length}`); }
    const where = w.join(' AND ');
    const total = Number((await this.ds.query(`SELECT count(*)::int n FROM invoices i WHERE ${where}`, a))[0].n);
    const items = await this.ds.query(`SELECT ${INVOICE_COLS} FROM invoices i WHERE ${where} ORDER BY i.created_at DESC, i.id LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`, a);
    return { total, items };
  }
  async detail(id: string, scope: Scope) {
    const i = (await this.ds.query(`SELECT ${INVOICE_COLS}, i.buyer_snapshot AS "buyer", i.issuer_snapshot AS "issuer", i.place_of_supply_state_code AS "placeOfSupplyStateCode" FROM invoices i WHERE i.id = $1 ${scope.customerId ? `AND i.customer_id = $2 AND i.status = 'issued'` : ''}`, scope.customerId ? [id, scope.customerId] : [id]))[0];
    if (!i) throw notFound('invoice');
    const items = await this.ds.query(`SELECT line_number AS "lineNumber", description, hsn_sac_code AS "hsnSac", quantity, unit_amount_minor::text AS "unitAmountMinor", taxable_amount_minor::text AS "taxableAmountMinor", tax_minor::text AS "taxMinor", total_minor::text AS "totalMinor" FROM invoice_items WHERE invoice_id = $1 ORDER BY line_number`, [id]);
    const taxes = await this.ds.query(`SELECT tax_type AS "taxType", rate_bps AS "rateBps", taxable_minor::text AS "taxableMinor", tax_minor::text AS "taxMinor" FROM invoice_tax_components WHERE invoice_id = $1 ORDER BY tax_type`, [id]);
    const credit = await this.ds.query(`SELECT id, credit_note_number AS "creditNoteNumber", status, total_minor::text AS "totalMinor", issued_at AS "issuedAt" FROM credit_notes WHERE invoice_id = $1 ${scope.customerId ? `AND status = 'issued'` : ''} ORDER BY created_at`, [id]);
    return { ...i, items, taxComponents: taxes, creditNotes: credit };
  }

  // ---------------------------------------------------------------- draft
  async createDraft(actor: string, bookingId: string, requestId: string | null) {
    if (!this.cfg.invoicingEnabled) throw blocked('FINANCE_INVOICING_DISABLED', 'invoicing is not enabled (FINANCE_INVOICING_ENABLED)');
    const built = await this.ds.transaction(async (m) => {
      const b = (await m.query(`SELECT id, customer_id, booking_status, currency, subtotal_minor, discount_minor, tax_minor, total_minor, quote_id FROM bookings WHERE id = $1 FOR KEY SHARE`, [bookingId]))[0];
      if (!b) throw notFound('booking');
      if (b.booking_status !== 'completed') throw blocked('BOOKING_NOT_COMPLETED', `the booking is ${b.booking_status}; an invoice is drafted for a completed booking only`);
      const comp = (await m.query(`SELECT c.final_fare_minor, c.extra_charges_minor, c.bill_version, c.trip_id FROM trip_completion_records c JOIN trips t ON t.id = c.trip_id WHERE t.booking_id = $1 ORDER BY c.bill_version DESC LIMIT 1`, [bookingId]))[0];
      if (!comp) throw blocked('TRIP_NOT_COMPLETED', 'no completed-trip bill exists for this booking');
      const bill = BigInt(comp.final_fare_minor) + BigInt(comp.extra_charges_minor); const total = BigInt(b.total_minor);
      if (bill !== total) return { mismatch: { bookingId, tripId: comp.trip_id as string, details: { bookingTotalMinor: minorStr(total), finalBillMinor: minorStr(bill), billVersion: comp.bill_version } } };
      const existing = (await m.query(`SELECT id FROM invoices WHERE booking_id = $1 AND invoice_type = 'invoice' AND final_bill_version = $2 AND status IN ('draft','issued')`, [bookingId, comp.bill_version]))[0];
      if (existing) throw conflict('INVOICE_EXISTS', 'an invoice for this booking and bill version already exists');
      const lines: any[] = await m.query(`SELECT line_kind, description, quantity, unit_amount_minor, amount_minor, tax_rate_bps FROM quote_fare_components WHERE quote_id = $1 AND counts_toward_total ORDER BY line_order`, [b.quote_id]);
      const charges = lines.filter((l) => l.line_kind === 'charge'); const disc = lines.filter((l) => l.line_kind === 'discount'); const tax = lines.filter((l) => l.line_kind === 'tax');
      const sCharge = sumMinor(charges.map((l) => BigInt(l.amount_minor))); const sDisc = -sumMinor(disc.map((l) => BigInt(l.amount_minor))); const sTax = sumMinor(tax.map((l) => BigInt(l.amount_minor)));
      if (sCharge !== BigInt(b.subtotal_minor) || sDisc !== BigInt(b.discount_minor) || sTax !== BigInt(b.tax_minor)) {
        return { mismatch: { bookingId, tripId: comp.trip_id as string, details: { reason: 'quote lines do not add up to the booking totals' } } };
      }
      const policy = await this.billing.effectiveTaxPolicy(new Date(), m);
      if (!policy) throw blocked('TAX_POLICY_MISSING', 'no published tax policy is effective now (D-FIN-03)');
      const comps = policy.components as TaxComponentDef[];
      if (policy.tax_mode === 'no_tax_approved' && BigInt(b.tax_minor) !== 0n) return { mismatch: { bookingId, tripId: comp.trip_id as string, details: { reason: 'the booking carries tax but the effective policy says no tax' } } };
      const parts = policy.tax_mode === 'split_booking_tax' ? splitTax(BigInt(b.tax_minor), sCharge - sDisc, comps) : [];
      const supplier = (await m.query(`SELECT id, legal_name, gstin, pan, address_line1, address_line2, city, state_code, postal_code, country_code FROM billing_profiles WHERE id = $1`, [policy.supplier_billing_profile_id]))[0];
      const buyerProfile = (await m.query(`SELECT id, legal_name, gstin, address_line1, address_line2, city, state_code, postal_code, country_code FROM billing_profiles WHERE customer_id = $1 AND deleted_at IS NULL ORDER BY is_default DESC, created_at LIMIT 1`, [b.customer_id]))[0];
      const buyer = buyerProfile ?? { legal_name: (await m.query(`SELECT display_name FROM users u JOIN customer_profiles c ON c.user_id = u.id WHERE c.id = $1`, [b.customer_id]))[0]?.display_name ?? 'Customer', source: 'account' };
      const inv = (await m.query(
        `INSERT INTO invoices (booking_id, customer_id, buyer_billing_profile_id, issuer_billing_profile_id, invoice_type, status, final_bill_version, currency, subtotal_minor, discount_minor, tax_minor, total_minor, buyer_snapshot, issuer_snapshot, tax_policy_version_id, created_by)
         VALUES ($1,$2,$3,$4,'invoice','draft',$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14) RETURNING id`,
        [bookingId, b.customer_id, buyerProfile?.id ?? null, supplier.id, comp.bill_version, b.currency, sCharge.toString(), sDisc.toString(), sTax.toString(), total.toString(), JSON.stringify(buyer), JSON.stringify(supplier), policy.id, actor]))[0];
      let n = 1;
      for (const l of charges) {
        await m.query(`INSERT INTO invoice_items (invoice_id, line_number, description, quantity, unit_amount_minor, taxable_amount_minor, tax_minor, total_minor) VALUES ($1,$2,$3,$4,$5,$6,0,$6)`,
          [inv.id, n++, String(l.description).slice(0, 500), l.quantity ?? 1, l.unit_amount_minor ?? l.amount_minor, l.amount_minor]);
      }
      for (const p of parts) await m.query(`INSERT INTO invoice_tax_components (invoice_id, tax_type, rate_bps, taxable_minor, tax_minor) VALUES ($1,$2,$3,$4,$5)`, [inv.id, p.type, p.rateBps, p.taxableMinor.toString(), p.taxMinor.toString()]);
      await auditFinance(m, { actorUserId: actor, action: 'invoice.draft_created', entityType: 'invoice', entityId: inv.id, after: { status: 'draft', totalMinor: minorStr(total) }, requestId });
      return { id: inv.id as string };
    });
    if ('mismatch' in built && built.mismatch) {
      const x = await this.exceptions.raise({ type: 'amount_mismatch', dedupeKey: `invoice-draft:${bookingId}`, summary: 'The booking, its quote lines and the completed-trip bill do not agree; no invoice was drafted.', bookingId, tripId: built.mismatch.tripId, sourceType: 'booking', sourceId: bookingId, details: built.mismatch.details });
      throw blocked('BILL_MISMATCH', `the booking and the completed-trip bill disagree (financial exception ${x.id})`);
    }
    return { id: (built as { id: string }).id, status: 'draft' };
  }

  async cancelDraft(actor: string, id: string, reason: string, requestId: string | null) {
    return this.ds.transaction(async (m) => {
      const r = returnedRows<{ id: string }>(await m.query(`UPDATE invoices SET status = 'cancelled' WHERE id = $1 AND status = 'draft' RETURNING id`, [id]));
      if (!r.length) { if (!(await m.query(`SELECT 1 FROM invoices WHERE id = $1`, [id])).length) throw notFound('invoice'); throw conflict('INVOICE_NOT_DRAFT', 'only a draft can be cancelled; an issued invoice is corrected with a credit note'); }
      await auditFinance(m, { actorUserId: actor, action: 'invoice.draft_cancelled', entityType: 'invoice', entityId: id, before: { status: 'draft' }, after: { status: 'cancelled' }, reason, requestId });
      return { id, status: 'cancelled' };
    });
  }

  // ---------------------------------------------------------------- issue
  /** Allocates the number INSIDE this transaction (row-locked counter, rolled back with it), so a failure burns no number. Series and financial year come from configuration. */
  async issue(actor: string, id: string, seriesCode: string, requestId: string | null) {
    if (!this.cfg.invoicingEnabled) throw blocked('FINANCE_INVOICING_DISABLED', 'invoicing is not enabled (FINANCE_INVOICING_ENABLED)');
    let missingSeq = false;
    try {
      const out = await this.ds.transaction(async (m) => {
        const inv = (await m.query(`SELECT id, status, booking_id, tax_policy_version_id, total_minor, tax_minor, customer_id FROM invoices WHERE id = $1 FOR UPDATE`, [id]))[0];
        if (!inv) throw notFound('invoice');
        if (inv.status === 'issued') throw conflict('INVOICE_ALREADY_ISSUED', 'the invoice is already issued');
        if (inv.status !== 'draft') throw conflict('INVOICE_NOT_DRAFT', `the invoice is ${inv.status}`);
        if (BigInt(inv.tax_minor) > 0n && !this.cfg.invoiceLevelTaxAccepted) throw blocked('PER_LINE_TAX_NOT_SUPPORTED', 'this invoice carries tax but tax is not allocated per line; a taxed invoice cannot be issued until the presentation is accepted (FINANCE_INVOICE_LEVEL_TAX_ACCEPTED, D-FIN-03)');
        const policy = await this.billing.effectiveTaxPolicy(new Date(), m);
        if (!policy) throw blocked('TAX_POLICY_MISSING', 'no published tax policy is effective now (D-FIN-03)');
        if (policy.id !== inv.tax_policy_version_id) throw conflict('TAX_POLICY_CHANGED', 'the effective tax policy changed since the draft; cancel it and draft again');
        const at = new Date();
        let num: { sequence_id: string; sequence_value: string; formatted_number: string };
        try { num = (await m.query(`SELECT * FROM fn_next_invoice_number($1, $2)`, [seriesCode, financialYearOf(at)]))[0]; }
        catch (e: any) { if (e?.code === 'SB005' || /not configured/.test(String(e?.message))) { missingSeq = true; } throw e; }
        await m.query(`UPDATE invoices SET status = 'issued', invoice_number = $2, invoice_sequence_id = $3, sequence_value = $4, issued_at = $5, issued_by = $6 WHERE id = $1`, [id, num.formatted_number, num.sequence_id, num.sequence_value, at, actor]);
        await auditFinance(m, { actorUserId: actor, action: 'invoice.issued', entityType: 'invoice', entityId: id, before: { status: 'draft' }, after: { status: 'issued', invoiceNumber: num.formatted_number }, requestId });
        await this.events.publish(m, FINANCE_EVENTS.invoiceIssued, 'invoice', id, { status: 'issued' });
        return { id, status: 'issued', invoiceNumber: num.formatted_number as string };
      });
      return out;
    } catch (e) {
      if (missingSeq) {
        await this.exceptions.raise({ type: 'missing_invoice_sequence', dedupeKey: `invoice-sequence:${seriesCode}:${financialYearOf(new Date())}`, summary: `No invoice sequence "${seriesCode}" is configured for the current financial year.`, sourceType: 'invoice', sourceId: id });
        throw blocked('INVOICE_SEQUENCE_UNCONFIGURED', 'the invoice number series is not configured for this financial year (D-FIN-09)');
      }
      throw e;
    }
  }

  // ---------------------------------------------------------------- numbering configuration
  async listSequences() { return this.ds.query(`SELECT id, series_code AS "seriesCode", financial_year AS "financialYear", prefix, next_value::text AS "nextValue" FROM invoice_sequences ORDER BY financial_year DESC, series_code LIMIT 200`); }
  async createSequence(actor: string, d: { seriesCode: string; financialYear: string; prefix: string }, requestId: string | null) {
    return this.ds.transaction(async (m) => {
      const r = returnedRows<{ id: string }>(await m.query(`INSERT INTO invoice_sequences (series_code, financial_year, prefix) VALUES ($1,$2,$3) ON CONFLICT (series_code, financial_year) DO NOTHING RETURNING id`, [d.seriesCode, d.financialYear, d.prefix]));
      if (!r.length) throw conflict('SEQUENCE_EXISTS', 'the series already exists for that financial year; a counter is never reset or edited');
      await auditFinance(m, { actorUserId: actor, action: 'invoice.sequence_created', entityType: 'invoice_sequence', entityId: r[0].id, after: { seriesCode: d.seriesCode, financialYear: d.financialYear }, requestId });
      return { id: r[0].id };
    });
  }

  // ---------------------------------------------------------------- credit notes
  async listCreditNotes(scope: Scope, q: { page: number; limit: number; invoiceId?: string }) {
    const w = ['1=1']; const a: unknown[] = [];
    if (scope.customerId) { a.push(scope.customerId); w.push(`i.customer_id = $${a.length}`); w.push(`c.status = 'issued'`); }
    if (q.invoiceId) { a.push(q.invoiceId); w.push(`c.invoice_id = $${a.length}`); }
    const where = w.join(' AND ');
    const total = Number((await this.ds.query(`SELECT count(*)::int n FROM credit_notes c JOIN invoices i ON i.id = c.invoice_id WHERE ${where}`, a))[0].n);
    const items = await this.ds.query(`SELECT c.id, c.credit_note_number AS "creditNoteNumber", c.invoice_id AS "invoiceId", c.status, c.reason, c.currency, c.subtotal_minor::text AS "subtotalMinor", c.tax_minor::text AS "taxMinor", c.total_minor::text AS "totalMinor", c.issued_at AS "issuedAt", (c.pdf_file_id IS NOT NULL) AS "pdfAvailable" FROM credit_notes c JOIN invoices i ON i.id = c.invoice_id WHERE ${where} ORDER BY c.created_at DESC, c.id LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`, a);
    return { total, items };
  }
  async creditNoteDetail(id: string, scope: Scope) {
    const c = (await this.ds.query(`SELECT c.id, c.credit_note_number AS "creditNoteNumber", c.invoice_id AS "invoiceId", c.status, c.reason, c.currency, c.refund_id AS "refundId", c.subtotal_minor::text AS "subtotalMinor", c.tax_minor::text AS "taxMinor", c.total_minor::text AS "totalMinor", c.issued_at AS "issuedAt" FROM credit_notes c JOIN invoices i ON i.id = c.invoice_id WHERE c.id = $1 ${scope.customerId ? `AND i.customer_id = $2 AND c.status = 'issued'` : ''}`, scope.customerId ? [id, scope.customerId] : [id]))[0];
    if (!c) throw notFound('credit note');
    const items = await this.ds.query(`SELECT line_number AS "lineNumber", description, invoice_item_id AS "invoiceItemId", taxable_amount_minor::text AS "taxableAmountMinor", tax_minor::text AS "taxMinor" FROM credit_note_items WHERE credit_note_id = $1 ORDER BY line_number`, [id]);
    return { ...c, items };
  }

  /** Draft credit note. Idempotent on idempotencyKey. Limits (per line and per invoice) are checked here for a clear error and ENFORCED again by the database when the note is issued. */
  async createCreditNote(actor: string, invoiceId: string, d: { idempotencyKey: string; reason: string; refundId?: string | null; items: { invoiceItemId?: string | null; description: string; taxableAmountMinor: number; taxMinor: number }[] }, requestId: string | null) {
    return this.ds.transaction(async (m) => {
      const inv = (await m.query(`SELECT id, status, currency, booking_id, subtotal_minor, tax_minor, total_minor FROM invoices WHERE id = $1 FOR UPDATE`, [invoiceId]))[0];
      if (!inv) throw notFound('invoice');
      const prior = (await m.query(`SELECT id, invoice_id FROM credit_notes WHERE idempotency_key = $1`, [d.idempotencyKey]))[0];
      if (prior) { if (prior.invoice_id !== invoiceId) throw conflict('IDEMPOTENCY_KEY_REUSED', 'the key belongs to another invoice'); return { id: prior.id as string, status: 'draft', replayed: true }; }
      if (inv.status !== 'issued') throw blocked('INVOICE_NOT_ISSUED', 'a credit note needs an issued invoice');
      if (d.refundId) {
        const rf = (await m.query(`SELECT booking_id FROM refunds WHERE id = $1`, [d.refundId]))[0];
        if (!rf || rf.booking_id !== inv.booking_id) throw blocked('REFUND_MISMATCH', 'the refund does not belong to the invoice\'s booking');
      }
      const tx = d.items.map((i) => minorIn(i.taxableAmountMinor)); const tt = d.items.map((i) => minorIn(i.taxMinor));
      if (tx.some((v) => v < 0n) || tt.some((v) => v < 0n) || tx.every((v, i) => v + tt[i] === 0n)) throw blocked('CREDIT_AMOUNT_INVALID', 'every line needs non-negative amounts and the note must credit something');
      const sub = sumMinor(tx); const tax = sumMinor(tt); const tot = sub + tax;
      const used = (await m.query(`SELECT COALESCE(sum(total_minor),0)::text AS s FROM credit_notes WHERE invoice_id = $1 AND status IN ('draft','issued')`, [invoiceId]))[0].s;
      if (BigInt(used) + tot > BigInt(inv.total_minor)) throw blocked('CREDIT_EXCEEDS_INVOICE', 'credit notes (including drafts) would exceed the invoice total');
      for (const [idx, it] of d.items.entries()) {
        if (!it.invoiceItemId) continue;
        const line = (await m.query(`SELECT taxable_amount_minor, tax_minor FROM invoice_items WHERE id = $1 AND invoice_id = $2`, [it.invoiceItemId, invoiceId]))[0];
        if (!line) throw blocked('CREDIT_LINE_UNKNOWN', `line ${idx + 1} does not belong to the invoice`);
        const credited = (await m.query(`SELECT COALESCE(sum(i.taxable_amount_minor),0)::text AS s FROM credit_note_items i JOIN credit_notes c ON c.id = i.credit_note_id WHERE i.invoice_item_id = $1 AND c.status IN ('draft','issued')`, [it.invoiceItemId]))[0].s;
        if (BigInt(credited) + tx[idx] > BigInt(line.taxable_amount_minor)) throw blocked('CREDIT_EXCEEDS_LINE', `line ${idx + 1} would be credited beyond the invoiced amount`);
      }
      const usedTax = (await m.query(`SELECT COALESCE(sum(tax_minor),0)::text AS s FROM credit_notes WHERE invoice_id = $1 AND status IN ('draft','issued')`, [invoiceId]))[0].s;
      if (BigInt(usedTax) + tax > BigInt(inv.tax_minor)) throw blocked('CREDIT_EXCEEDS_TAX', 'the tax credited would exceed the tax invoiced');
      let cn: { id: string };
      try {
        cn = (await m.query(`INSERT INTO credit_notes (invoice_id, reason, status, currency, subtotal_minor, tax_minor, total_minor, refund_id, idempotency_key, created_by) VALUES ($1,$2,'draft',$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [invoiceId, d.reason, inv.currency, sub.toString(), tax.toString(), tot.toString(), d.refundId ?? null, d.idempotencyKey, actor]))[0];
      } catch (e: any) { if (/uq_credit_notes_one_per_refund/.test(String(e?.message))) throw conflict('REFUND_ALREADY_CREDITED', 'a credit note already references this refund'); throw e; }
      for (const [idx, it] of d.items.entries()) {
        await m.query(`INSERT INTO credit_note_items (credit_note_id, invoice_item_id, line_number, description, taxable_amount_minor, tax_minor) VALUES ($1,$2,$3,$4,$5,$6)`, [cn.id, it.invoiceItemId ?? null, idx + 1, it.description.slice(0, 500), tx[idx].toString(), tt[idx].toString()]);
      }
      await auditFinance(m, { actorUserId: actor, action: 'credit_note.draft_created', entityType: 'credit_note', entityId: cn.id, after: { totalMinor: minorStr(tot), invoiceId }, reason: d.reason, requestId });
      return { id: cn.id, status: 'draft', replayed: false };
    });
  }

  async issueCreditNote(actor: string, id: string, seriesCode: string, requestId: string | null) {
    if (!this.cfg.invoicingEnabled) throw blocked('FINANCE_INVOICING_DISABLED', 'invoicing is not enabled (FINANCE_INVOICING_ENABLED)');
    let missingSeq = false;
    try {
      return await this.ds.transaction(async (m) => {
        const c = (await m.query(`SELECT id, status, invoice_id FROM credit_notes WHERE id = $1 FOR UPDATE`, [id]))[0];
        if (!c) throw notFound('credit note');
        if (c.status !== 'draft') throw conflict('CREDIT_NOTE_NOT_DRAFT', `the credit note is ${c.status}`);
        const at = new Date(); let num: any;
        try { num = (await m.query(`SELECT * FROM fn_next_invoice_number($1, $2)`, [seriesCode, financialYearOf(at)]))[0]; }
        catch (e: any) { if (e?.code === 'SB005' || /not configured/.test(String(e?.message))) missingSeq = true; throw e; }
        try {
          await m.query(`UPDATE credit_notes SET status = 'issued', credit_note_number = $2, invoice_sequence_id = $3, sequence_value = $4, issued_at = $5, issued_by = $6 WHERE id = $1`, [id, num.formatted_number, num.sequence_id, num.sequence_value, at, actor]);
        } catch (e: any) { if (/would exceed the invoice total/.test(String(e?.message))) throw blocked('CREDIT_EXCEEDS_INVOICE', 'issued credit notes would exceed the invoice total'); throw e; }
        await auditFinance(m, { actorUserId: actor, action: 'credit_note.issued', entityType: 'credit_note', entityId: id, before: { status: 'draft' }, after: { status: 'issued', creditNoteNumber: num.formatted_number }, requestId });
        await this.events.publish(m, FINANCE_EVENTS.creditNoteIssued, 'credit_note', id, { status: 'issued' });
        return { id, status: 'issued', creditNoteNumber: num.formatted_number as string };
      });
    } catch (e) {
      if (missingSeq) {
        await this.exceptions.raise({ type: 'missing_invoice_sequence', dedupeKey: `invoice-sequence:${seriesCode}:${financialYearOf(new Date())}`, summary: `No invoice sequence "${seriesCode}" is configured for the current financial year.`, sourceType: 'credit_note', sourceId: id });
        throw blocked('INVOICE_SEQUENCE_UNCONFIGURED', 'the number series is not configured for this financial year (D-FIN-09)');
      }
      throw e;
    }
  }
}
export type { EntityManager };
