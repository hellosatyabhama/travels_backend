import './env';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { call, completedTrip, flag, newCustomer, q, staffToken, moneyViolations } from './support';

const codeOf = (r: { body: any }) => String(r.body?.error?.message ?? r.body?.message ?? JSON.stringify(r.body));

/** Phase 18: invoices, numbering, PDF, credit notes. Real database; the quote lines are the factory's fictional 100000 + 5000 tax. */
describe('billing, invoices and credit notes (Phase 18)', () => {
  let ctx: TestCtx; let fin: Awaited<ReturnType<typeof staffToken>>; let dispatcher: Awaited<ReturnType<typeof staffToken>>; let support: Awaited<ReturnType<typeof staffToken>>;
  let supplier: string; let issuedInv: { id: string; cust: { access: string }; total: string } | null = null;
  const A = (m: 'GET' | 'POST', u: string, b?: unknown, t = fin.access) => call(ctx, t, m, u, b);

  beforeAll(async () => {
    ctx = await createAuthApp();
    fin = await staffToken(ctx, 'FINANCE'); dispatcher = await staffToken(ctx, 'DISPATCHER'); support = await staffToken(ctx, 'SUPPORT');
    await q(ctx, `UPDATE tax_policy_versions SET status = 'retired' WHERE status = 'published'`);
  }, 120_000);
  afterAll(async () => { await ctx.close(); });

  it('blocks drafting while no tax policy is published, and raises nothing silently', async () => {
    const t = await completedTrip(ctx, dispatcher);
    const r = await A('POST', `/admin/finance/bookings/${t.bookingId}/invoice-draft`);
    expect(r.status).toBe(422); expect(codeOf(r)).toMatch(/TAX_POLICY_MISSING/);
    expect(await q(ctx, `SELECT 1 FROM invoices WHERE booking_id = $1`, [t.bookingId])).toHaveLength(0);
  }, 120_000);

  it('end to end: policy -> draft -> issue (needs a sequence) -> ownership -> PDF', async () => {
    const sp = await A('POST', '/admin/finance/supplier-profiles', { legalName: 'Test Supplier Pvt Ltd', addressLine1: '1 Test Road', city: 'Testville', stateCode: '29' });
    expect(sp.status).toBe(201); supplier = sp.data.id;
    const bad = await A('POST', '/admin/finance/tax-policies', { supplierBillingProfileId: supplier, taxMode: 'split_booking_tax', components: [{ type: 'cgst', shareBps: 6000, rateBps: 250 }], roundingMode: 'half_up', effectiveFrom: '2020-01-01T00:00:00Z' });
    expect(bad.status).toBe(422); expect(codeOf(bad)).toMatch(/TAX_SHARES_INVALID/);
    const pol = await A('POST', '/admin/finance/tax-policies', { supplierBillingProfileId: supplier, taxMode: 'split_booking_tax', components: [{ type: 'cgst', shareBps: 5000, rateBps: 250 }, { type: 'sgst', shareBps: 5000, rateBps: 250 }], roundingMode: 'half_up', effectiveFrom: '2020-01-01T00:00:00Z' });
    expect(pol.status).toBe(201);
    expect((await A('POST', `/admin/finance/tax-policies/${pol.data.id}/publish`)).status).toBe(200);
    const dup = await A('POST', '/admin/finance/tax-policies', { supplierBillingProfileId: supplier, taxMode: 'no_tax_approved', roundingMode: 'floor', effectiveFrom: '2021-01-01T00:00:00Z' });
    expect((await A('POST', `/admin/finance/tax-policies/${dup.data.id}/publish`)).status).toBe(409); // overlaps the published one
    await expect(q(ctx, `UPDATE tax_policy_versions SET rounding_mode = 'ceil' WHERE id = $1`, [pol.data.id])).rejects.toThrow(/cannot be modified|immutable|locked/i);

    const t = await completedTrip(ctx, dispatcher);
    const d = await A('POST', `/admin/finance/bookings/${t.bookingId}/invoice-draft`);
    expect(d.status).toBe(201); const id = d.data.id;
    expect((await A('POST', `/admin/finance/bookings/${t.bookingId}/invoice-draft`)).status).toBe(409); // one draft per bill version
    const tax = await q(ctx, `SELECT tax_type, tax_minor::text AS t FROM invoice_tax_components WHERE invoice_id = $1 ORDER BY tax_type`, [id]);
    expect(tax.map((x: any) => x.t)).toEqual(['2500', '2500']);

    // tax is shown at invoice level only (no per-line allocation): a taxed invoice cannot be issued until that presentation is accepted
    flag(ctx, 'FINANCE_INVOICE_LEVEL_TAX_ACCEPTED', 'false');
    const noAccept = await A('POST', `/admin/finance/invoices/${id}/issue`, { seriesCode: 'TESTSER' });
    expect(noAccept.status).toBe(422); expect(codeOf(noAccept)).toMatch(/PER_LINE_TAX_NOT_SUPPORTED/);
    expect((await q(ctx, `SELECT status FROM invoices WHERE id = $1`, [id]))[0].status).toBe('draft');
    flag(ctx, 'FINANCE_INVOICE_LEVEL_TAX_ACCEPTED', 'true');

    // no numbering series configured: blocked, a financial exception is raised, the draft stays a draft
    const noSeq = await A('POST', `/admin/finance/invoices/${id}/issue`, { seriesCode: 'TESTSER' });
    expect(noSeq.status).toBe(422); expect(codeOf(noSeq)).toMatch(/INVOICE_SEQUENCE_UNCONFIGURED/);
    expect((await q(ctx, `SELECT status FROM invoices WHERE id = $1`, [id]))[0].status).toBe('draft');
    expect(await q(ctx, `SELECT 1 FROM financial_exceptions WHERE exception_type = 'missing_invoice_sequence' AND source_id = $1`, [id])).toHaveLength(1);

    const fy = (await q(ctx, `SELECT CASE WHEN extract(month FROM (now() AT TIME ZONE 'Asia/Kolkata')) >= 4 THEN extract(year FROM (now() AT TIME ZONE 'Asia/Kolkata'))::int ELSE extract(year FROM (now() AT TIME ZONE 'Asia/Kolkata'))::int - 1 END AS y`))[0].y as number;
    const year = `${fy}-${String((fy + 1) % 100).padStart(2, '0')}`;
    expect((await A('POST', '/admin/finance/invoice-sequences', { seriesCode: 'TESTSER', financialYear: year, prefix: 'TST' })).status).toBe(201);
    const issued = await A('POST', `/admin/finance/invoices/${id}/issue`, { seriesCode: 'TESTSER' });
    expect(issued.status).toBe(200); expect(issued.data.invoiceNumber).toBe(`TST/${year}/000001`);
    expect(codeOf(await A('POST', `/admin/finance/invoices/${id}/issue`, { seriesCode: 'TESTSER' }))).toMatch(/INVOICE_ALREADY_ISSUED/);
    await expect(q(ctx, `UPDATE invoices SET total_minor = 1 WHERE id = $1`, [id])).rejects.toThrow();
    await expect(q(ctx, `INSERT INTO invoice_items (invoice_id, line_number, description, unit_amount_minor, taxable_amount_minor, tax_minor, total_minor) VALUES ($1, 99, 'x', 1, 1, 0, 1)`, [id])).rejects.toThrow(/draft document/);
    expect(await q(ctx, `SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'invoice.issued'`, [id])).toHaveLength(1);
    expect(await q(ctx, `SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'invoice.issued'`, [id])).toHaveLength(1);

    issuedInv = { id, cust: t.cust, total: '105000' };
    // customer ownership
    const mine = await call(ctx, t.cust.access, 'GET', '/invoices');
    expect(mine.status).toBe(200); expect(mine.data.items.map((i: any) => i.id)).toContain(id);
    const other = await newCustomer(ctx);
    expect((await call(ctx, other.access, 'GET', `/invoices/${id}`)).status).toBe(404);
    expect((await call(ctx, other.access, 'GET', `/invoices/${id}/pdf`)).status).toBe(404);
    expect((await call(ctx, other.access, 'GET', '/invoices')).data.items.map((i: any) => i.id)).not.toContain(id);
    const detail = await call(ctx, t.cust.access, 'GET', `/invoices/${id}`);
    // the wire contract: every amount of the issued document, its list, the customer summary (collected / refunded totals) and the staff views is a JSON integer
    expect(moneyViolations(detail.body)).toEqual([]); expect(moneyViolations(mine.body)).toEqual([]);
    for (const [tok, url] of [[t.cust.access, `/billing/bookings/${t.bookingId}/summary`], [fin.access, `/admin/finance/bookings/${t.bookingId}/summary`], [fin.access, `/admin/finance/invoices/${id}`], [fin.access, '/admin/finance/invoices']] as [string, string][]) {
      const r = await call(ctx, tok, 'GET', url); expect([url, r.status]).toEqual([url, 200]); expect([url, moneyViolations(r.body)]).toEqual([url, []]);
      if (/summary/.test(url)) for (const k of ['quotedAmountMinor', 'confirmedAmountMinor', 'collectedMinor', 'refundedMinor', 'pendingRefundMinor', 'netCollectedMinor', 'outstandingMinor', 'subtotalMinor', 'taxMinor']) expect([url, k, typeof r.data[k]]).toEqual([url, k, 'number']);
    }
    expect(detail.data.totalMinor).toBe(105000); expect(detail.data.taxComponents).toHaveLength(2);
    expect(JSON.stringify(detail.data)).not.toMatch(/storage|pdf_file/i);

    // PDF: generated once from the snapshot, identical on every download, checksum verified
    const p1 = await ctx.app.getHttpAdapter().getInstance().inject({ method: 'GET', url: `/v1/invoices/${id}/pdf`, headers: { authorization: `Bearer ${t.cust.access}` } });
    expect(p1.statusCode).toBe(200); expect(p1.headers['content-type']).toMatch(/application\/pdf/); expect(p1.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect(p1.headers['cache-control']).toMatch(/no-store/);
    const p2 = await ctx.app.getHttpAdapter().getInstance().inject({ method: 'GET', url: `/v1/admin/finance/invoices/${id}/pdf`, headers: { authorization: `Bearer ${fin.access}` } });
    expect(p2.rawPayload.equals(p1.rawPayload)).toBe(true);
    expect(await q(ctx, `SELECT 1 FROM stored_files WHERE category = 'invoice_pdf' AND metadata ->> 'documentId' = $1`, [id])).toHaveLength(1);
  }, 180_000);

  it('credit notes: limited to the invoice, idempotent, concurrency-safe, numbered, never proof of a refund', async () => {
    const inv = issuedInv!; const item = (await q(ctx, `SELECT id, taxable_amount_minor::text AS t FROM invoice_items WHERE invoice_id = $1 ORDER BY line_number LIMIT 1`, [inv.id]))[0];
    const body = (key: string, taxable: number, tax: number) => ({ idempotencyKey: key, reason: 'approved fare adjustment (test)', items: [{ invoiceItemId: item.id, description: 'adjustment', taxableAmountMinor: taxable, taxMinor: tax }] });
    const over = await A('POST', `/admin/finance/invoices/${inv.id}/credit-notes`, body('over-limit-key-1', Number(item.t) + 1, 0));
    expect(over.status).toBe(422); expect(codeOf(over)).toMatch(/CREDIT_EXCEEDS/);
    const a = await A('POST', `/admin/finance/invoices/${inv.id}/credit-notes`, body('credit-key-aaaa-1', 40000, 2000)); expect(a.status).toBe(201);
    const cnDetail = await A('GET', `/admin/finance/credit-notes/${a.data.id}`); expect(cnDetail.status).toBe(200); expect(moneyViolations(cnDetail.body)).toEqual([]); expect(cnDetail.data.totalMinor).toBe(42000);
    const again = await A('POST', `/admin/finance/invoices/${inv.id}/credit-notes`, body('credit-key-aaaa-1', 40000, 2000)); expect(again.data.id).toBe(a.data.id); // idempotent
    // two concurrent notes that together exceed the remaining line: at most one succeeds
    const rest = Number(item.t) - 40000;
    const race = await Promise.all([A('POST', `/admin/finance/invoices/${inv.id}/credit-notes`, body('credit-key-race-1', rest, 0)), A('POST', `/admin/finance/invoices/${inv.id}/credit-notes`, body('credit-key-race-2', rest, 0))]);
    expect(race.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await q(ctx, `SELECT 1 FROM credit_notes WHERE invoice_id = $1 AND status IN ('draft','issued') AND total_minor > 0 HAVING sum(total_minor) > $2::bigint`, [inv.id, inv.total])).toHaveLength(0);
    const refundMismatch = await A('POST', `/admin/finance/invoices/${inv.id}/credit-notes`, { ...body('credit-key-rf-0001', 1, 0), refundId: '00000000-0000-4000-8000-0000000000aa' });
    expect(refundMismatch.status).toBe(422); expect(codeOf(refundMismatch)).toMatch(/REFUND_MISMATCH/);

    const noSeries = await A('POST', `/admin/finance/credit-notes/${a.data.id}/issue`, { seriesCode: 'TESTCN' });
    expect(noSeries.status).toBe(422); expect(codeOf(noSeries)).toMatch(/SEQUENCE_UNCONFIGURED/);
    const fy = (await q(ctx, `SELECT financial_year AS y FROM invoice_sequences WHERE series_code = 'TESTSER'`))[0].y;
    await A('POST', '/admin/finance/invoice-sequences', { seriesCode: 'TESTCN', financialYear: fy, prefix: 'TCN' });
    const ok = await A('POST', `/admin/finance/credit-notes/${a.data.id}/issue`, { seriesCode: 'TESTCN' });
    expect(ok.status).toBe(200); expect(ok.data.creditNoteNumber).toBe(`TCN/${fy}/000001`);
    await expect(q(ctx, `UPDATE credit_notes SET total_minor = 1 WHERE id = $1`, [a.data.id])).rejects.toThrow();
    expect((await q(ctx, `SELECT count(*)::int AS n FROM refunds`)).length).toBe(1); // issuing a credit note moves no money and creates no refund
    // customer sees only their own; another customer cannot
    const mine = await call(ctx, inv.cust.access, 'GET', '/credit-notes'); expect(mine.data.items.map((x: any) => x.id)).toContain(a.data.id);
    const other = await newCustomer(ctx);
    expect((await call(ctx, other.access, 'GET', `/credit-notes/${a.data.id}`)).status).toBe(404);
    expect((await call(ctx, other.access, 'GET', `/credit-notes/${a.data.id}/pdf`)).status).toBe(404);
    const pdf = await ctx.app.getHttpAdapter().getInstance().inject({ method: 'GET', url: `/v1/credit-notes/${a.data.id}/pdf`, headers: { authorization: `Bearer ${inv.cust.access}` } });
    expect(pdf.statusCode).toBe(200); expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
  }, 180_000);

  it('staff without the permission are refused', async () => {
    const id = '00000000-0000-4000-8000-000000000001';
    for (const [m, u] of [['POST', `/admin/finance/invoices/${id}/issue`], ['POST', `/admin/finance/bookings/${id}/invoice-draft`], ['POST', '/admin/finance/tax-policies'], ['POST', '/admin/finance/invoice-sequences']] as const) {
      expect((await call(ctx, support.access, m, u, {})).status).toBe(403);
      expect((await call(ctx, dispatcher.access, m, u, {})).status).toBe(403);
    }
  });
});
