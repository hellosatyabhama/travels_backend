import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { publishDoc, randLang } from './support';

describe('legal documents, consent and legal acceptance', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  it('public endpoints expose only published, current documents and report configuration-required states', async () => {
    const c = new Client(ctx);
    const lang = randLang();
    const empty = await c.get(`/public/legal-documents?language=${lang}`);
    expect(empty.status).toBe(200);
    expect(empty.data.items).toEqual([]);
    expect(empty.data.missingTypes).toEqual(expect.arrayContaining(['terms_and_conditions', 'privacy_policy', 'cancellation_refund_policy']));
    const none = await c.get(`/public/legal-documents/terms_and_conditions?language=${lang}`);
    expect(none.status).toBe(404); expect(none.body.error.code).toBe('LEGAL_DOCUMENT_UNAVAILABLE');
    expect((await c.get('/public/legal-documents/not_a_type')).status).toBe(400);
    await publishDoc(ctx, 'privacy_policy', { language: lang });
    await publishDoc(ctx, 'terms_and_conditions', { language: lang, status: 'draft' });
    await publishDoc(ctx, 'cancellation_refund_policy', { language: lang, status: 'retired', from: new Date(Date.now() - 9 * 864e5).toISOString(), until: new Date(Date.now() - 864e5).toISOString() });
    const list = await c.get(`/public/legal-documents?language=${lang}`);
    expect(list.data.items.map((i: any) => i.docType)).toEqual(['privacy_policy']);
    expect(list.data.items[0]).not.toHaveProperty('content');
    expect(list.data.missingTypes).toEqual(expect.arrayContaining(['terms_and_conditions', 'cancellation_refund_policy']));
    expect((await c.get(`/public/legal-documents/privacy_policy?language=${lang}`)).data.content).toContain('FICTIONAL TEST TEXT');
    expect((await c.get(`/public/legal-documents/terms_and_conditions?language=${lang}`)).status).toBe(404); // drafts never leak
  });

  it('acceptance is explicit, versioned, immutable and idempotent; wrong document kinds are refused', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const terms = await publishDoc(ctx, 'terms_and_conditions'); const mkt = await publishDoc(ctx, 'marketing_consent');
    expect((await c.post('/me/legal-acceptances', { legalDocumentId: terms.id })).status).toBe(401);
    const first = await c.post('/me/legal-acceptances', { legalDocumentId: terms.id }, reg.access);
    expect(first.status).toBe(201);
    expect(first.data).toMatchObject({ documentId: terms.id, state: 'granted', mandatory: true, superseded: false });
    const again = await c.post('/me/legal-acceptances', { legalDocumentId: terms.id }, reg.access);
    expect(again.status).toBe(200); expect(again.data.consentId).toBe(first.data.consentId);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM consent_records WHERE user_id = $1`, [reg.userId]))[0].n).toBe(1);
    expect((await c.post('/me/legal-acceptances', { legalDocumentId: mkt.id }, reg.access)).body.error.code).toBe('LEGAL_DOCUMENT_TYPE_NOT_ALLOWED');
    expect((await c.post('/me/consents', { legalDocumentId: terms.id }, reg.access)).body.error.code).toBe('LEGAL_DOCUMENT_TYPE_NOT_ALLOWED');
    expect((await c.post('/me/legal-acceptances', { legalDocumentId: 'nope' }, reg.access)).status).toBe(400);
    expect((await c.post('/me/legal-acceptances', { legalDocumentId: '00000000-0000-4000-8000-000000000000' }, reg.access)).status).toBe(404);
    expect((await c.post('/me/legal-acceptances', { legalDocumentId: terms.id, userId: reg.userId }, reg.access)).status).toBe(400);
    await expect(ctx.ds.query(`UPDATE consent_records SET action = 'withdrawn' WHERE user_id = $1`, [reg.userId])).rejects.toThrow();
    await expect(ctx.ds.query(`DELETE FROM consent_records WHERE user_id = $1`, [reg.userId])).rejects.toThrow();
    const w = await c.post(`/me/consents/${first.data.consentId}/withdraw`, {}, reg.access);
    expect(w.status).toBe(422); expect(w.body.error.code).toBe('CONSENT_NOT_WITHDRAWABLE');
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM audit_logs WHERE actor_user_id = $1 AND action = 'customer.legal_document.accepted'`, [reg.userId]))[0].n).toBe(1);
  });

  it('rejects unpublished, draft, future and superseded versions', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const lang = randLang();
    const draft = await publishDoc(ctx, 'privacy_policy', { language: lang, status: 'draft', version: 'd1' });
    const v1 = await publishDoc(ctx, 'terms_and_conditions', { language: lang, version: 'v1', from: new Date(Date.now() - 9 * 864e5).toISOString(), until: new Date(Date.now() - 864e5).toISOString() });
    const v2 = await publishDoc(ctx, 'terms_and_conditions', { language: lang, version: 'v2', from: new Date(Date.now() - 864e5).toISOString() });
    const future = await publishDoc(ctx, 'cancellation_refund_policy', { language: lang, from: new Date(Date.now() + 864e5).toISOString() });
    const d = await c.post('/me/legal-acceptances', { legalDocumentId: draft.id }, reg.access);
    expect(d.status).toBe(422); expect(d.body.error.code).toBe('LEGAL_DOCUMENT_NOT_PUBLISHED');
    expect((await c.post('/me/legal-acceptances', { legalDocumentId: future.id }, reg.access)).body.error.code).toBe('LEGAL_DOCUMENT_NOT_PUBLISHED');
    const old = await c.post('/me/legal-acceptances', { legalDocumentId: v1.id }, reg.access);
    expect(old.status).toBe(409); expect(old.body.error.code).toBe('LEGAL_DOCUMENT_SUPERSEDED');
    expect((await c.post('/me/legal-acceptances', { legalDocumentId: v2.id }, reg.access)).status).toBe(201);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM consent_records WHERE user_id = $1`, [reg.userId]))[0].n).toBe(1);
  });

  it('detects a superseded accepted version and lists the new one as pending', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const lang = randLang();
    const v1 = await publishDoc(ctx, 'privacy_policy', { language: lang, version: 'p1' });
    await c.post('/me/legal-acceptances', { legalDocumentId: v1.id }, reg.access);
    await ctx.ds.query(`UPDATE legal_documents SET effective_until = now() - interval '2 minutes' WHERE id = $1`, [v1.id]);
    const v2 = await publishDoc(ctx, 'privacy_policy', { language: lang, version: 'p2', from: new Date(Date.now() - 60_000).toISOString() });
    const r = (await c.get('/me/legal-acceptances', reg.access)).data;
    expect(r.items.find((i: any) => i.documentId === v1.id)).toMatchObject({ state: 'granted', superseded: true });
    expect(r.pending.map((p: any) => p.id)).toContain(v2.id);
  });

  it('optional consent is never automatic; grant, withdraw and re-grant keep full history and drive the marketing flag', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const mkt = await publishDoc(ctx, 'marketing_consent');
    const initial = (await c.get('/me/consents', reg.access)).data;
    expect(initial.items).toEqual([]);
    expect(initial.pending.map((p: any) => p.id)).toContain(mkt.id);
    expect((await c.get('/me/privacy', reg.access)).data.marketingOptIn).toBe(false);
    const g = await c.post('/me/consents', { legalDocumentId: mkt.id }, reg.access);
    expect(g.status).toBe(201); expect(g.data.state).toBe('granted');
    expect((await c.get('/me/privacy', reg.access)).data.marketingOptIn).toBe(true);
    expect((await c.post('/me/consents', { legalDocumentId: mkt.id }, reg.access)).status).toBe(200);
    const other = await registerCustomer(c);
    expect((await c.post(`/me/consents/${g.data.consentId}/withdraw`, {}, other.access)).status).toBe(404);
    const w = await c.post(`/me/consents/${g.data.consentId}/withdraw`, {}, reg.access);
    expect(w.status).toBe(200); expect(w.data.state).toBe('withdrawn');
    expect((await c.post(`/me/consents/${g.data.consentId}/withdraw`, {}, reg.access)).data.state).toBe('withdrawn');
    expect((await c.get('/me/privacy', reg.access)).data.marketingOptIn).toBe(false);
    const re = await c.post('/me/consents', { legalDocumentId: mkt.id }, reg.access);
    expect(re.status).toBe(201); expect(re.data.consentId).not.toBe(g.data.consentId);
    const actions = async () => (await ctx.ds.query(`SELECT action FROM consent_records WHERE user_id = $1 ORDER BY occurred_at, id`, [reg.userId])).map((r: any) => r.action);
    expect(await actions()).toEqual(['granted', 'withdrawn', 'granted']);
    expect((await c.call('PATCH', '/me/privacy', { token: reg.access, body: { marketingOptIn: false } })).data.marketingOptIn).toBe(false);
    expect(await actions()).toEqual(['granted', 'withdrawn', 'granted', 'withdrawn']);
    expect((await c.get('/me/consents', reg.access)).data.items[0].state).toBe('withdrawn');
  });

  it('security messages are not gated by marketing consent', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const p = (await c.get('/me/privacy', reg.access)).data;
    expect(p.transactionalMessagesNote).toMatch(/security/i);
    expect(Object.keys(p)).not.toContain('securityMessages');
  });
});
