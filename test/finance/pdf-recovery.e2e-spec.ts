import './env';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { completedTrip, q, staffToken } from './support';
import { InvoicePdfService } from '../../src/modules/invoices/invoice-pdf.service';
import { STORAGE_PROVIDER, StorageProvider } from '../../src/infrastructure/storage/interfaces/storage-provider.interface';

/**
 * Phase 18 closure (C07): PDF generation failure recovery with deterministic failure injection. The documents are issued through SQL (the issuance workflow is covered
 * by invoices.e2e); here only the PDF artefact and the integrity of the issued invoice are under test.
 */
describe('invoice PDF failure recovery (C07)', () => {
  let ctx: TestCtx; let pdf: InvoicePdfService; let storage: StorageProvider; let dispatcher: Awaited<ReturnType<typeof staffToken>>;
  const stored = async () => (await storage.list('invoices', { limit: 1000 })).items.map((i) => i.key);
  const snapshot = async (id: string) => (await q(ctx, `SELECT md5(concat_ws(',', invoice_number, status, subtotal_minor, tax_minor, total_minor, buyer_snapshot::text, issuer_snapshot::text, issued_at)) AS h FROM invoices WHERE id = $1`, [id]))[0].h as string;

  /** an ISSUED invoice with items, written the way the issuance workflow leaves it */
  async function issuedInvoice(): Promise<string> {
    const t = await completedTrip(ctx, dispatcher);
    const issuer = (await q(ctx, `INSERT INTO billing_profiles (profile_type, legal_name, address_line1, city, state_code) VALUES ('platform','PDF Test Supplier','1 Test Road','Testville','29') RETURNING id`))[0].id;
    const customerId = (await q(ctx, `SELECT customer_id FROM bookings WHERE id = $1`, [t.bookingId]))[0].customer_id;
    const seq = (await q(ctx, `INSERT INTO invoice_sequences (series_code, financial_year, prefix, next_value) VALUES ($1,'2025-26',$2,2) RETURNING id`, [`P${Date.now() % 100000}`, `PDF${Date.now() % 100000}/`]))[0].id;
    const inv = (await q(ctx, `INSERT INTO invoices (invoice_sequence_id, sequence_value, booking_id, customer_id, issuer_billing_profile_id, invoice_type, status, subtotal_minor, discount_minor, tax_minor, total_minor, buyer_snapshot, issuer_snapshot)
      VALUES ($1,1,$2,$3,$4,'invoice','draft',100000,0,5000,105000,'{"name":"PDF Buyer"}','{"name":"PDF Test Supplier"}') RETURNING id`, [seq, t.bookingId, customerId, issuer]))[0].id as string;
    await q(ctx, `INSERT INTO invoice_items (invoice_id, line_number, description, unit_amount_minor, taxable_amount_minor, tax_minor, total_minor) VALUES ($1,1,'PDF test trip',100000,100000,5000,105000)`, [inv]);
    await q(ctx, `UPDATE invoices SET status = 'issued', invoice_number = $2, issued_at = now() WHERE id = $1`, [inv, `PDF/${inv.slice(0, 8)}`]);
    return inv;
  }

  beforeAll(async () => { ctx = await createAuthApp(); pdf = ctx.app.get(InvoicePdfService); storage = ctx.app.get<StorageProvider>(STORAGE_PROVIDER); dispatcher = await staffToken(ctx, 'DISPATCHER'); }, 120_000);
  afterAll(async () => { await q(ctx, `DROP TRIGGER IF EXISTS trg_test_fail_pdf ON stored_files`); await q(ctx, `DROP FUNCTION IF EXISTS fn_test_fail_pdf()`); await ctx.close(); });

  it('storage succeeded, database persistence failed: the object is removed again, the invoice is untouched, and a retry produces exactly one file', async () => {
    const inv = await issuedInvoice(); const h0 = await snapshot(inv); const keys0 = await stored();
    await q(ctx, `CREATE OR REPLACE FUNCTION fn_test_fail_pdf() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.category = 'invoice_pdf' THEN RAISE EXCEPTION 'injected persistence failure'; END IF; RETURN NEW; END $$`);
    await q(ctx, `CREATE TRIGGER trg_test_fail_pdf BEFORE INSERT ON stored_files FOR EACH ROW EXECUTE FUNCTION fn_test_fail_pdf()`);
    try { await expect(pdf.ensure('invoice', inv, null)).rejects.toThrow(/injected persistence failure/); } finally { await q(ctx, `DROP TRIGGER trg_test_fail_pdf ON stored_files`); }
    expect(await stored()).toEqual(keys0); // compensating delete removed the unlinked object
    expect((await q(ctx, `SELECT pdf_file_id, status FROM invoices WHERE id = $1`, [inv]))[0]).toEqual({ pdf_file_id: null, status: 'issued' });
    expect(await q(ctx, `SELECT 1 FROM stored_files WHERE metadata ->> 'documentId' = $1`, [inv])).toHaveLength(0);
    expect(await snapshot(inv)).toBe(h0);
    const again = await pdf.ensure('invoice', inv, null); expect(again.created).toBe(true);
    expect((await pdf.ensure('invoice', inv, null)).created).toBe(false); // retry is idempotent
    expect(await q(ctx, `SELECT 1 FROM stored_files WHERE metadata ->> 'documentId' = $1`, [inv])).toHaveLength(1);
    expect((await stored()).length).toBe(keys0.length + 1); expect(await snapshot(inv)).toBe(h0);
  }, 180_000);

  it('the compensating delete also fails: an unreferenced object remains (detectable by listing), the invoice is untouched, and the retry still succeeds', async () => {
    const inv = await issuedInvoice(); const h0 = await snapshot(inv); const keys0 = await stored();
    const realDelete = storage.delete.bind(storage);
    await q(ctx, `CREATE OR REPLACE FUNCTION fn_test_fail_pdf() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.category = 'invoice_pdf' THEN RAISE EXCEPTION 'injected persistence failure'; END IF; RETURN NEW; END $$`);
    await q(ctx, `CREATE TRIGGER trg_test_fail_pdf BEFORE INSERT ON stored_files FOR EACH ROW EXECUTE FUNCTION fn_test_fail_pdf()`);
    (storage as any).delete = async () => { throw new Error('injected storage delete failure'); };
    try { await expect(pdf.ensure('invoice', inv, null)).rejects.toThrow(/injected persistence failure/); } finally { (storage as any).delete = realDelete; await q(ctx, `DROP TRIGGER trg_test_fail_pdf ON stored_files`); }
    const orphans = (await stored()).filter((k) => !keys0.includes(k));
    expect(orphans).toHaveLength(1); // the orphan: in storage, referenced by no stored_files row
    expect(await q(ctx, `SELECT 1 FROM stored_files WHERE storage_key = $1`, [orphans[0]])).toHaveLength(0);
    expect((await q(ctx, `SELECT pdf_file_id FROM invoices WHERE id = $1`, [inv]))[0].pdf_file_id).toBeNull();
    expect((await pdf.ensure('invoice', inv, null)).created).toBe(true); expect(await snapshot(inv)).toBe(h0);
    await storage.delete(orphans[0]); // what the storage orphan maintenance does
  }, 180_000);

  it('concurrent generation: six parallel requests create one file and one object', async () => {
    const inv = await issuedInvoice(); const keys0 = await stored();
    const r = await Promise.all(Array.from({ length: 6 }, () => pdf.ensure('invoice', inv, null)));
    expect(r.filter((x) => x.created)).toHaveLength(1); expect(new Set(r.map((x) => x.fileId)).size).toBe(1);
    expect(await q(ctx, `SELECT 1 FROM stored_files WHERE metadata ->> 'documentId' = $1`, [inv])).toHaveLength(1);
    expect((await stored()).length).toBe(keys0.length + 1);
  }, 180_000);

  it('missing stored object: the PDF is regenerated from the immutable snapshot (old file row retired, one live file), concurrent readers converge, the invoice is unchanged', async () => {
    const inv = await issuedInvoice(); const h0 = await snapshot(inv);
    const first = await pdf.ensure('invoice', inv, null);
    const key = (await q(ctx, `SELECT storage_key FROM stored_files WHERE id = $1`, [first.fileId]))[0].storage_key as string;
    await storage.delete(key); expect(await storage.exists(key)).toBe(false);
    const reads = await Promise.all(Array.from({ length: 4 }, () => pdf.read('invoice', inv)));
    for (const x of reads) expect(x.data.subarray(0, 5).toString()).toBe('%PDF-');
    const live = await q(ctx, `SELECT id, storage_key FROM stored_files WHERE metadata ->> 'documentId' = $1 AND deleted_at IS NULL`, [inv]);
    expect(live).toHaveLength(1); expect(live[0].id).not.toBe(first.fileId);
    expect((await q(ctx, `SELECT deleted_at IS NOT NULL AS d FROM stored_files WHERE id = $1`, [first.fileId]))[0].d).toBe(true); // history kept, never reused
    expect((await q(ctx, `SELECT pdf_file_id FROM invoices WHERE id = $1`, [inv]))[0].pdf_file_id).toBe(live[0].id);
    expect(await snapshot(inv)).toBe(h0);
    expect((await q(ctx, `SELECT status FROM invoices WHERE id = $1`, [inv]))[0].status).toBe('issued');
  }, 180_000);

  it('a stored object that no longer matches its checksum is an integrity failure: it is reported, never silently replaced', async () => {
    const inv = await issuedInvoice(); const f = await pdf.ensure('invoice', inv, null);
    const key = (await q(ctx, `SELECT storage_key FROM stored_files WHERE id = $1`, [f.fileId]))[0].storage_key as string;
    await expect(q(ctx, `UPDATE stored_files SET storage_key = 'other' WHERE id = $1`, [f.fileId])).rejects.toThrow(/immutable/); // the file identity cannot be repointed
    const realRead = storage.read.bind(storage); (storage as any).read = async () => Buffer.from('%PDF-corrupted'); // the object's bytes no longer match the recorded sha256
    try { await expect(pdf.read('invoice', inv)).rejects.toThrow(/DOCUMENT_INTEGRITY_FAILED/); } finally { (storage as any).read = realRead; }
    expect(await storage.exists(key)).toBe(true);
    expect((await q(ctx, `SELECT pdf_file_id FROM invoices WHERE id = $1`, [inv]))[0].pdf_file_id).toBe(f.fileId); // not unlinked
  }, 180_000);

  it('a document that is not issued gets no PDF', async () => {
    const t = await completedTrip(ctx, dispatcher);
    const issuer = (await q(ctx, `INSERT INTO billing_profiles (profile_type, legal_name, address_line1, city) VALUES ('platform','X','1 Rd','T') RETURNING id`))[0].id;
    const customerId = (await q(ctx, `SELECT customer_id FROM bookings WHERE id = $1`, [t.bookingId]))[0].customer_id;
    const seq = (await q(ctx, `INSERT INTO invoice_sequences (series_code, financial_year, prefix, next_value) VALUES ($1,'2025-26',$2,2) RETURNING id`, [`D${Date.now() % 100000}`, `D${Date.now() % 100000}/`]))[0].id;
    const d = (await q(ctx, `INSERT INTO invoices (invoice_sequence_id, sequence_value, booking_id, customer_id, issuer_billing_profile_id, invoice_type, status, subtotal_minor, discount_minor, tax_minor, total_minor) VALUES ($1,1,$2,$3,$4,'invoice','draft',1,0,0,1) RETURNING id`, [seq, t.bookingId, customerId, issuer]))[0].id;
    await expect(pdf.ensure('invoice', d, null)).rejects.toThrow(/DOCUMENT_NOT_ISSUED/);
  }, 120_000);
});
