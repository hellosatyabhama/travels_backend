import { Inject, Injectable, Logger } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { DataSource } from 'typeorm';
import { STORAGE_PROVIDER } from '../../infrastructure/storage/interfaces/storage-provider.interface';
import type { StorageProvider } from '../../infrastructure/storage/interfaces/storage-provider.interface';
import { blocked, notFound } from '../finance/finance-support';

type Doc = 'invoice' | 'credit_note';
export interface PdfContent {
  title: string; number: string; issuedAt: Date; currency: string; supplier: Record<string, any>; buyer: Record<string, any>; reference: string;
  lines: { n: number; description: string; amount: string }[]; taxes: { type: string; rateBps: number; taxable: string; tax: string }[];
  subtotal: string; discount: string | null; tax: string; total: string; note: string | null;
}

const rupees = (minor: string, cur: string) => { const n = BigInt(minor); const neg = n < 0n; const a = neg ? -n : n; return `${neg ? '-' : ''}${cur} ${a / 100n}.${String(a % 100n).padStart(2, '0')}`; };
const addr = (p: Record<string, any>) => [p.address_line1, p.address_line2, [p.city, p.state_code, p.postal_code].filter(Boolean).join(' ')].filter(Boolean).join(', ');

/** Pure renderer: the bytes depend only on the snapshot (metadata dates come from the document, not the clock), so a retry produces an identical file and checksum. */
export function renderPdf(c: PdfContent): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const d = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `${c.title} ${c.number}`, Producer: 'SB Travels', Creator: 'SB Travels', CreationDate: c.issuedAt, ModDate: c.issuedAt }, compress: false });
    const chunks: Buffer[] = [];
    d.on('data', (b: Buffer) => chunks.push(b)); d.on('end', () => resolve(Buffer.concat(chunks))); d.on('error', reject);
    d.fontSize(18).text(c.title, { align: 'left' }).moveDown(0.3);
    d.fontSize(10).text(`Number: ${c.number}`).text(`Date: ${c.issuedAt.toISOString().slice(0, 10)}`).text(`Reference: ${c.reference}`).moveDown();
    d.fontSize(11).text('Supplier', { underline: true }).fontSize(10).text(String(c.supplier.legal_name ?? '')).text(addr(c.supplier));
    if (c.supplier.gstin) d.text(`GSTIN: ${c.supplier.gstin}`);
    d.moveDown().fontSize(11).text('Billed to', { underline: true }).fontSize(10).text(String(c.buyer.legal_name ?? ''));
    if (c.buyer.address_line1) d.text(addr(c.buyer));
    if (c.buyer.gstin) d.text(`GSTIN: ${c.buyer.gstin}`);
    d.moveDown().fontSize(11).text('Items', { underline: true }).fontSize(10);
    for (const l of c.lines) d.text(`${l.n}. ${l.description}  -  ${rupees(l.amount, c.currency)}`);
    d.moveDown().text(`Subtotal: ${rupees(c.subtotal, c.currency)}`);
    if (c.discount && BigInt(c.discount) !== 0n) d.text(`Discount: -${rupees(c.discount, c.currency)}`);
    for (const t of c.taxes) d.text(`${t.type} @ ${(t.rateBps / 100).toFixed(2)}% on ${rupees(t.taxable, c.currency)}: ${rupees(t.tax, c.currency)}`);
    d.text(`Tax total: ${rupees(c.tax, c.currency)}`).fontSize(12).text(`Total: ${rupees(c.total, c.currency)}`, { underline: true });
    if (c.note) d.moveDown().fontSize(9).text(c.note);
    d.moveDown().fontSize(8).text('This document is generated from an immutable snapshot taken when it was issued. It carries no statutory declaration that has not been approved by SB Travels.');
    d.end();
  });
}

/**
 * Generates and stores the PDF of an ISSUED invoice or credit note from its immutable snapshot. Retry-safe: the row is locked, an existing file is returned as it is,
 * the object is written to storage first, the database link is made in the same transaction as the stored_files row, and the object is deleted again if that fails.
 * The file is reachable only through an authorised endpoint: no public or permanent URL, and no storage key is ever returned.
 */
@Injectable()
export class InvoicePdfService {
  private readonly log = new Logger(InvoicePdfService.name);
  constructor(private readonly ds: DataSource, @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider) {}

  async ensure(kind: Doc, id: string, actor: string | null): Promise<{ fileId: string; created: boolean }> {
    let storedKey: string | null = null;
    try {
      return await this.ds.transaction(async (m) => {
        const table = kind === 'invoice' ? 'invoices' : 'credit_notes';
        const row = (await m.query(`SELECT * FROM ${table} WHERE id = $1 FOR UPDATE`, [id]))[0];
        if (!row) throw notFound(kind === 'invoice' ? 'invoice' : 'credit note');
        if (row.status !== 'issued') throw blocked('DOCUMENT_NOT_ISSUED', 'a PDF is generated for an issued document only');
        if (row.pdf_file_id) return { fileId: row.pdf_file_id as string, created: false };
        let content: PdfContent;
        if (kind === 'invoice') {
          const items = await m.query(`SELECT line_number, description, taxable_amount_minor::text AS a FROM invoice_items WHERE invoice_id = $1 ORDER BY line_number`, [id]);
          const taxes = await m.query(`SELECT tax_type, rate_bps, taxable_minor::text AS tx, tax_minor::text AS t FROM invoice_tax_components WHERE invoice_id = $1 ORDER BY tax_type`, [id]);
          const bn = (await m.query(`SELECT booking_number FROM bookings WHERE id = $1`, [row.booking_id]))[0]?.booking_number ?? '';
          content = { title: 'Tax invoice', number: row.invoice_number, issuedAt: new Date(row.issued_at), currency: row.currency, supplier: row.issuer_snapshot, buyer: row.buyer_snapshot, reference: `Booking ${bn}`,
            lines: items.map((i: any) => ({ n: i.line_number, description: i.description, amount: i.a })), taxes: taxes.map((t: any) => ({ type: t.tax_type, rateBps: t.rate_bps, taxable: t.tx, tax: t.t })),
            subtotal: String(row.subtotal_minor), discount: String(row.discount_minor), tax: String(row.tax_minor), total: String(row.total_minor), note: null };
        } else {
          const inv = (await m.query(`SELECT invoice_number, issuer_snapshot, buyer_snapshot FROM invoices WHERE id = $1`, [row.invoice_id]))[0];
          const items = await m.query(`SELECT line_number, description, taxable_amount_minor::text AS a FROM credit_note_items WHERE credit_note_id = $1 ORDER BY line_number`, [id]);
          content = { title: 'Credit note', number: row.credit_note_number, issuedAt: new Date(row.issued_at), currency: row.currency, supplier: inv.issuer_snapshot, buyer: inv.buyer_snapshot, reference: `Against invoice ${inv.invoice_number}`,
            lines: items.map((i: any) => ({ n: i.line_number, description: i.description, amount: i.a })), taxes: [], subtotal: String(row.subtotal_minor), discount: null, tax: String(row.tax_minor), total: String(row.total_minor),
            note: 'A credit note adjusts an invoice. It is not evidence that a refund has been paid.' };
        }
        const buf = await renderPdf(content);
        const stored = await this.storage.store({ category: 'invoices', originalName: `${kind}-${content.number.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`, mimeType: 'application/pdf', buffer: buf });
        storedKey = stored.key;
        const f = (await m.query(
          `INSERT INTO stored_files (storage_provider, storage_key, original_filename, mime_type, size_bytes, sha256, category, uploaded_by, scan_status, metadata)
           VALUES ('local', $1, $2, 'application/pdf', $3, $4, 'invoice_pdf', $5, 'skipped', $6::jsonb) RETURNING id`,
          [stored.key, `${kind}.pdf`, stored.size, stored.checksum, actor, JSON.stringify({ generated: true, source: kind, documentId: id })]))[0];
        await m.query(`UPDATE ${table} SET pdf_file_id = $2 WHERE id = $1`, [id, f.id]);
        storedKey = null; // committed together with the link
        return { fileId: f.id as string, created: true };
      });
    } catch (e) {
      if (storedKey) await this.storage.delete(storedKey).catch(() => this.log.warn('compensating delete of an unlinked PDF object failed; storage orphan maintenance will reap it'));
      throw e;
    }
  }

  /** Unlinks a PDF whose object is missing (only if it is still the linked file, under the document row lock) and retires its file row. Concurrent callers converge on one new file. */
  private async retire(kind: Doc, id: string, fileId: string): Promise<void> {
    const table = kind === 'invoice' ? 'invoices' : 'credit_notes';
    await this.ds.transaction(async (m) => {
      const row = (await m.query(`SELECT pdf_file_id FROM ${table} WHERE id = $1 AND status = 'issued' FOR UPDATE`, [id]))[0];
      if (!row || row.pdf_file_id !== fileId) return; // another caller already replaced it
      await m.query(`UPDATE ${table} SET pdf_file_id = NULL WHERE id = $1`, [id]);
      await m.query(`UPDATE stored_files SET deleted_at = now() WHERE id = $1`, [fileId]);
    });
  }

  /** Reads the PDF of a document the caller may see (the caller already authorised the document id). */
  async read(kind: Doc, id: string): Promise<{ data: Buffer; filename: string }> {
    let { fileId } = await this.ensure(kind, id, null);
    let f = (await this.ds.query(`SELECT storage_key, sha256, original_filename FROM stored_files WHERE id = $1 AND deleted_at IS NULL`, [fileId]))[0];
    // the PDF is a derived artefact of the immutable issued snapshot: when its stored OBJECT is gone it is regenerated (the old file row is retired, never reused). A checksum
    // mismatch is different: that is evidence of tampering or corruption and is never papered over (DOCUMENT_INTEGRITY_FAILED below).
    if (!f || !(await this.storage.exists(f.storage_key))) {
      await this.retire(kind, id, fileId);
      fileId = (await this.ensure(kind, id, null)).fileId;
      f = (await this.ds.query(`SELECT storage_key, sha256, original_filename FROM stored_files WHERE id = $1 AND deleted_at IS NULL`, [fileId]))[0];
      if (!f) throw notFound('document file');
    }
    const data = await this.storage.read(f.storage_key);
    const { createHash } = await import('node:crypto');
    if (createHash('sha256').update(data).digest('hex') !== f.sha256) throw blocked('DOCUMENT_INTEGRITY_FAILED', 'the stored document does not match its recorded checksum');
    return { data, filename: f.original_filename };
  }
}
