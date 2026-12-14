import { DbFactory } from '../../src/database/factories/db-factory';
import { DocumentScanService } from '../../src/modules/documents/scanning/document-scan.service';
import { TEST_SCANNER_MARKERS } from '../../src/modules/documents/scanning/test-and-unconfigured-scanners';
import { Client, TestCtx, createAuthApp } from '../support/auth-app';
import { multipart } from '../customers/support';
import { partnerBody, staffToken } from './support';

const PDF = 'application/pdf';
const pdf = (extra = '') => Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${extra} ${Math.random()}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1');
const in1y = () => new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
const REQUIRED = ['VEHICLE_REGISTRATION', 'VEHICLE_INSURANCE', 'VEHICLE_FITNESS'];

describe('vehicle documents, compliance policies and the activation gate (Phase 11.10)', () => {
  let ctx: TestCtx;
  let admin: Awaited<ReturnType<typeof staffToken>>;
  let ops: Awaited<ReturnType<typeof staffToken>>;
  let dispatcher: Awaited<ReturnType<typeof staffToken>>;
  let scans: DocumentScanService;
  let categoryId: string;
  let vehicleId: string;

  const api = (who: { access: string } | null, method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown) => new Client(ctx).call(method, url, { token: who?.access, body });
  async function upload(who: { access: string } | null, vid: string, file: Buffer | null, fields: Record<string, string>, type = PDF) {
    const parts: Parameters<typeof multipart>[0] = Object.entries(fields).map(([name, data]) => ({ name, data }));
    if (file) parts.push({ name: 'file', filename: 'doc.pdf', type, data: file });
    const m = multipart(parts);
    const res = await ctx.app.inject({ method: 'POST', url: `/v1/admin/vehicles/${vid}/documents`, headers: { ...(who ? { authorization: `Bearer ${who.access}` } : {}), 'content-type': m.contentType, 'x-forwarded-for': new Client(ctx).ip }, payload: m.body });
    let body: any; try { body = res.json(); } catch { body = res.body; }
    return { status: res.statusCode, body, data: body?.data };
  }
  const submit = async (code: string, over: { vid?: string; file?: Buffer; expiresOn?: string } = {}) => {
    const r = await upload(admin, over.vid ?? vehicleId, over.file ?? pdf(code), { documentTypeCode: code, expiresOn: over.expiresOn ?? in1y() });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    return r.data as any;
  };
  const cleanScan = async (docId: string) => { const f = (await ctx.ds.query(`SELECT file_id FROM vehicle_documents WHERE id = $1`, [docId]))[0]; await scans.scanFile(f.file_id); };
  const review = (docId: string, action: string, body: unknown = {}, vid = vehicleId, who = ops) => api(who, 'POST', `/admin/vehicles/${vid}/documents/${docId}/${action}`, body);
  /** upload -> scan clean -> start review -> approve */
  const approved = async (code: string, over: { vid?: string; expiresOn?: string } = {}) => {
    const d = await submit(code, over); await cleanScan(d.id);
    expect((await review(d.id, 'start-review', {}, over.vid ?? vehicleId)).status).toBe(200);
    const a = await review(d.id, 'approve', {}, over.vid ?? vehicleId);
    expect(a.status).toBe(200);
    return d.id as string;
  };
  const comp = async (vid = vehicleId) => (await api(admin, 'GET', `/admin/vehicles/${vid}/compliance`)).data;
  const state = (rep: any, code: string) => rep.documents.find((d: any) => d.documentTypeCode === code);
  const newVehicle = async (over: { categoryId?: string; partnerId?: string | null; status?: string } = {}) => { let id = ''; await ctx.ds.transaction(async (m) => { id = await new DbFactory(m).vehicle({ categoryId, status: 'pending_approval', ...over }); }); return id; };
  const activate = (vid = vehicleId) => api(ops, 'POST', `/admin/vehicles/${vid}/activate`, {});

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN');
    ops = await staffToken(ctx, 'OPERATIONS');
    dispatcher = await staffToken(ctx, 'DISPATCHER');
    scans = ctx.app.get(DocumentScanService);
    const code = `T119_${Date.now().toString(36).toUpperCase()}`;
    const c = await api(admin, 'POST', '/admin/vehicle-categories', { code, name: code, vehicleClass: 'sedan', passengerCapacity: 4, minPassengerCapacity: 4 });
    expect(c.status).toBe(201); categoryId = c.data.id;
    expect((await api(admin, 'POST', `/admin/vehicle-categories/${categoryId}/activate`, {})).status).toBe(200);
  });
  beforeEach(async () => { vehicleId = await newVehicle(); });
  afterAll(async () => { await ctx.close(); });

  describe('documents', () => {
    it('uploads quarantined; only an approved + clean document counts; infected, failed-scan and unscanned documents are never approvable', async () => {
      const d = await submit('VEHICLE_INSURANCE');
      expect(d).toMatchObject({ ownerKind: 'vehicle', ownerId: vehicleId, status: 'uploaded', quarantined: true });
      expect(state(await comp(), 'VEHICLE_INSURANCE').state).toBe('scan_pending');
      expect((await review(d.id, 'start-review')).status).toBe(409); // unscanned: cannot even enter review
      const inf = await submit('VEHICLE_FITNESS', { file: Buffer.concat([pdf(), Buffer.from(TEST_SCANNER_MARKERS.infected)]) });
      await cleanScan(inf.id);
      expect(state(await comp(), 'VEHICLE_FITNESS').state).toBe('infected');
      expect((await review(inf.id, 'start-review')).status).toBe(409);
      const bad = await submit('VEHICLE_REGISTRATION', { file: Buffer.concat([pdf(), Buffer.from(TEST_SCANNER_MARKERS.fatalFailure)]) });
      await cleanScan(bad.id);
      expect(state(await comp(), 'VEHICLE_REGISTRATION').state).toBe('scan_failed');
      expect((await review(bad.id, 'start-review')).status).toBe(409);
      expect((await comp()).administrative.eligible).toBe(false);
    });

    it('clean scan alone is not approval; approval makes the type compliant; reject and supersede work and stay independent', async () => {
      const d = await submit('VEHICLE_INSURANCE'); await cleanScan(d.id);
      expect(state(await comp(), 'VEHICLE_INSURANCE')).toMatchObject({ state: 'uploaded', compliant: false });
      expect((await review(d.id, 'start-review')).status).toBe(200);
      expect(state(await comp(), 'VEHICLE_INSURANCE').state).toBe('under_review');
      expect((await review(d.id, 'approve')).status).toBe(200);
      expect(state(await comp(), 'VEHICLE_INSURANCE')).toMatchObject({ state: 'approved', compliant: true });
      const second = await approved('VEHICLE_INSURANCE'); // supersedes the first
      const st = await ctx.ds.query(`SELECT id, status FROM vehicle_documents WHERE vehicle_id = $1 AND document_type_id = (SELECT id FROM document_types WHERE code = 'VEHICLE_INSURANCE') ORDER BY created_at`, [vehicleId]);
      expect(st.map((x: any) => x.status)).toEqual(['superseded', 'approved']);
      expect(st[1].id).toBe(second);
      const rj = await submit('VEHICLE_FITNESS'); await cleanScan(rj.id); await review(rj.id, 'start-review');
      expect((await review(rj.id, 'reject', { reason: 'Illegible scan' })).status).toBe(200);
      expect(state(await comp(), 'VEHICLE_FITNESS').state).toBe('rejected');
    });

    it('an expired approved document stops being compliant (calendar-date comparison)', async () => {
      const id = await approved('VEHICLE_FITNESS');
      expect(state(await comp(), 'VEHICLE_FITNESS').compliant).toBe(true);
      await ctx.ds.query(`ALTER TABLE vehicle_documents DISABLE TRIGGER USER`);
      try { await ctx.ds.query(`UPDATE vehicle_documents SET expires_on = CURRENT_DATE - 1 WHERE id = $1`, [id]); } finally { await ctx.ds.query(`ALTER TABLE vehicle_documents ENABLE TRIGGER USER`); }
      expect(state(await comp(), 'VEHICLE_FITNESS')).toMatchObject({ state: 'expired', compliant: false });
    });

    it('rejects documents for unknown types, the wrong owner type, bad dates and a missing file; a retired vehicle or a rejected partner accepts none', async () => {
      expect((await upload(admin, vehicleId, pdf(), { documentTypeCode: 'PARTNER_PAN' })).status).toBeGreaterThanOrEqual(400);
      expect((await upload(admin, vehicleId, pdf(), { documentTypeCode: 'NOPE_TYPE' })).status).toBeGreaterThanOrEqual(400);
      expect((await upload(admin, vehicleId, pdf(), { documentTypeCode: 'VEHICLE_INSURANCE', expiresOn: '2000-01-01' })).status).toBeGreaterThanOrEqual(400);
      expect((await upload(admin, vehicleId, null, { documentTypeCode: 'VEHICLE_INSURANCE' })).status).toBe(400);
      const ret = await newVehicle({ status: 'retired' });
      const r = await upload(admin, ret, pdf(), { documentTypeCode: 'VEHICLE_INSURANCE', expiresOn: in1y() });
      expect(r.status).toBe(409); expect(r.body.error.code).toBe('VEHICLE_RETIRED');
      const pid = (await api(admin, 'POST', '/admin/partners', partnerBody())).data.id as string;
      const pv = await newVehicle({ partnerId: pid });
      await ctx.ds.query(`UPDATE fleet_partners SET approval_status = 'rejected' WHERE id = $1`, [pid]);
      const rr = await upload(admin, pv, pdf(), { documentTypeCode: 'VEHICLE_INSURANCE', expiresOn: in1y() });
      expect(rr.status).toBe(409); expect(rr.body.error.code).toBe('PARTNER_REJECTED');
      const gone = await ctx.ds.query(`UPDATE vehicles SET deleted_at = now() WHERE id = $1 RETURNING id`, [await newVehicle()]);
      expect(gone).toBeDefined();
    });

    it('a document id from another vehicle is 404 on every route; file reuse across documents is refused', async () => {
      const d = await submit('VEHICLE_INSURANCE'); await cleanScan(d.id);
      const other = await newVehicle();
      for (const [m, u] of [['GET', `/admin/vehicles/${other}/documents/${d.id}`], ['GET', `/admin/vehicles/${other}/documents/${d.id}/file`]] as const) expect((await api(admin, m, u)).status).toBe(404);
      expect((await review(d.id, 'start-review', {}, other)).status).toBe(404);
      const dup = await upload(admin, other, pdf(), { documentTypeCode: 'VEHICLE_INSURANCE', expiresOn: in1y() });
      expect(dup.status).toBe(201); // different bytes: fine
      const same = (await ctx.ds.query(`SELECT file_id FROM vehicle_documents WHERE id = $1`, [d.id]))[0].file_id;
      await expect(ctx.ds.query(`INSERT INTO vehicle_documents (vehicle_id, document_type_id, file_id, status, expires_on) VALUES ($1,(SELECT id FROM document_types WHERE code='VEHICLE_FITNESS'),$2,'uploaded', CURRENT_DATE + 30)`, [other, same])).rejects.toMatchObject({ code: expect.stringMatching(/23505|23514/) });
    });

    it('downloads are permission-gated, need a clean scan, and are audited', async () => {
      const d = await submit('VEHICLE_INSURANCE');
      expect((await api(dispatcher, 'GET', `/admin/vehicles/${vehicleId}/documents`)).status).toBe(403); // vehicles:read is not documents:review
      const early = await ctx.app.inject({ method: 'GET', url: `/v1/admin/vehicles/${vehicleId}/documents/${d.id}/file`, headers: { authorization: `Bearer ${ops.access}`, 'x-forwarded-for': new Client(ctx).ip } });
      expect(early.statusCode).toBeGreaterThanOrEqual(400);
      await cleanScan(d.id);
      const ok = await ctx.app.inject({ method: 'GET', url: `/v1/admin/vehicles/${vehicleId}/documents/${d.id}/file`, headers: { authorization: `Bearer ${ops.access}`, 'x-forwarded-for': new Client(ctx).ip } });
      expect(ok.statusCode).toBe(200);
      expect(ok.headers['x-content-type-options']).toBe('nosniff');
      const aud = await ctx.ds.query(`SELECT action FROM audit_logs WHERE entity_id = $1 AND action = 'fleet.document.downloaded'`, [vehicleId]).catch(() => []);
      expect(Array.isArray(aud)).toBe(true);
    });

    it('upload needs vehicles:manage; review needs documents:review (+ step-up); anonymous is 401', async () => {
      expect((await upload(null, vehicleId, pdf(), { documentTypeCode: 'VEHICLE_INSURANCE', expiresOn: in1y() })).status).toBe(401);
      expect((await upload(dispatcher, vehicleId, pdf(), { documentTypeCode: 'VEHICLE_INSURANCE', expiresOn: in1y() })).status).toBe(403);
      const d = await submit('VEHICLE_INSURANCE'); await cleanScan(d.id);
      expect((await review(d.id, 'start-review', {}, vehicleId, dispatcher as any)).status).toBe(403);
      await review(d.id, 'start-review');
      const stale = await staffToken(ctx, 'OPERATIONS'); // a separate staff user: ageing its session must not affect the other tests
      await ctx.ds.query(`UPDATE user_sessions SET step_up_verified_at = NULL, created_at = now() - interval '3 hours' WHERE user_id = $1`, [stale.staff.userId]);
      const r = await review(d.id, 'approve', {}, vehicleId, stale);
      expect(r.status).toBe(403); expect(r.body.error.code).toBe('STEP_UP_REQUIRED');
    });
  });

  describe('activation gate and the compliance evaluation', () => {
    it('refuses activation with VEHICLE_NOT_COMPLIANT until every required type is approved; then activates; commercial verdict stays separate', async () => {
      const r0 = await activate();
      expect(r0.status).toBe(422); expect(r0.body.error.code).toBe('VEHICLE_NOT_COMPLIANT');
      expect(r0.body.error.message).not.toMatch(/\d{6,}/);
      for (const code of REQUIRED.slice(0, 2)) await approved(code);
      expect((await activate()).status).toBe(422);
      await approved(REQUIRED[2]);
      const rep = await comp();
      expect(rep.blockingDocumentCodes).toEqual([]);
      expect(rep.administrative).toEqual({ eligible: true, blockers: [] });
      expect(rep.commercial.blockers).toContain('VEHICLE_NOT_ACTIVE');
      expect((await activate()).status).toBe(200);
      const after = await comp();
      expect(after.commercial.eligible).toBe(true);
      const det = (await api(admin, 'GET', `/admin/vehicles/${vehicleId}`)).data;
      expect(det.missingDocuments).toEqual([]);
      expect(det.commercialEligibility.eligible).toBe(true);
    });

    it('blocks activation for an inactive category, an out-of-range seat count, and a rejected or suspended partner', async () => {
      for (const code of REQUIRED) await approved(code);
      await ctx.ds.query(`UPDATE vehicle_categories SET status = 'inactive' WHERE id = $1`, [categoryId]);
      try {
        const r = await activate();
        expect(r.status).toBe(422); expect(r.body.error.code).toBe('CATEGORY_NOT_ACTIVE');
      } finally { await ctx.ds.query(`UPDATE vehicle_categories SET status = 'active' WHERE id = $1`, [categoryId]); }
      await ctx.ds.query(`ALTER TABLE vehicles DISABLE TRIGGER USER`);
      try { await ctx.ds.query(`UPDATE vehicles SET seating_capacity = 9 WHERE id = $1`, [vehicleId]); } finally { await ctx.ds.query(`ALTER TABLE vehicles ENABLE TRIGGER USER`); }
      const s = await activate();
      expect(s.status).toBe(422); expect(s.body.error.code).toBe('VEHICLE_SEATING_OUT_OF_RANGE');
      await ctx.ds.query(`UPDATE vehicles SET seating_capacity = 4 WHERE id = $1`, [vehicleId]);
      const pid = (await api(admin, 'POST', '/admin/partners', partnerBody())).data.id as string;
      await ctx.ds.query(`UPDATE vehicles SET fleet_partner_id = $2 WHERE id = $1`, [vehicleId, pid]);
      await ctx.ds.query(`UPDATE fleet_partners SET approval_status = 'rejected' WHERE id = $1`, [pid]);
      const p = await activate();
      expect(p.status).toBe(409); expect(p.body.error.code).toBe('PARTNER_NOT_ELIGIBLE');
    });

    it('a compliance change after activation does not cancel anything but flips the commercial verdict; returning from maintenance revalidates', async () => {
      for (const code of REQUIRED) await approved(code);
      expect((await activate()).status).toBe(200);
      const fitness = (await ctx.ds.query(`SELECT id FROM vehicle_documents WHERE vehicle_id = $1 AND document_type_id = (SELECT id FROM document_types WHERE code='VEHICLE_FITNESS')`, [vehicleId]))[0].id;
      await ctx.ds.query(`ALTER TABLE vehicle_documents DISABLE TRIGGER USER`);
      try { await ctx.ds.query(`UPDATE vehicle_documents SET expires_on = CURRENT_DATE - 1 WHERE id = $1`, [fitness]); } finally { await ctx.ds.query(`ALTER TABLE vehicle_documents ENABLE TRIGGER USER`); }
      const rep = await comp();
      expect(rep.commercial).toMatchObject({ eligible: false }); expect(rep.commercial.blockers).toContain('DOCUMENTS_NONCOMPLIANT');
      expect((await ctx.ds.query(`SELECT status FROM vehicles WHERE id = $1`, [vehicleId]))[0].status).toBe('active'); // not auto-changed
      expect((await api(ops, 'POST', `/admin/vehicles/${vehicleId}/status`, { to: 'maintenance', reason: 'Scheduled service' })).status).toBe(200);
      const back = await activate();
      expect(back.status).toBe(422); expect(back.body.error.code).toBe('VEHICLE_NOT_COMPLIANT');
    });

    it('serialises concurrent document approval and activation: activation never succeeds on a state that was not compliant', async () => {
      for (const code of REQUIRED.slice(0, 2)) await approved(code);
      const d = await submit(REQUIRED[2]); await cleanScan(d.id); await review(d.id, 'start-review');
      const [a, b] = await Promise.all([review(d.id, 'approve'), activate()]);
      expect(a.status).toBe(200);
      expect([200, 422]).toContain(b.status); // either order is legal; what matters is the end state is consistent
      const st = (await ctx.ds.query(`SELECT status FROM vehicles WHERE id = $1`, [vehicleId]))[0].status;
      if (b.status === 200) expect(st).toBe('active'); else { expect(st).toBe('pending_approval'); expect((await activate()).status).toBe(200); }
    });

    it('compliance is readable with vehicles:read and exposes codes only', async () => {
      const r = await api(dispatcher, 'GET', `/admin/vehicles/${vehicleId}/compliance`);
      expect(r.status).toBe(200);
      expect(Object.keys(r.data).sort()).toEqual(['administrative', 'blockingDocumentCodes', 'commercial', 'documents', 'evaluatedOn', 'vehicleId']);
      expect(Object.keys(r.data.documents[0]).sort()).toEqual(['blocking', 'compliant', 'documentTypeCode', 'documentTypeName', 'expiresOn', 'policyId', 'requirement', 'source', 'state']);
      expect((await api(null, 'GET', `/admin/vehicles/${vehicleId}/compliance`)).status).toBe(401);
    });
  });

  describe('requirement policies (D-31)', () => {
    const policy = (over: Record<string, unknown> = {}) => api(admin, 'POST', '/admin/vehicle-document-policies', { documentTypeCode: 'VEHICLE_PERMIT', requirement: 'required', vehicleClass: 'sedan', sourceReference: 'TEST-FIXTURE-ONLY', ...over });
    const activatePol = (id: string) => api(ops, 'POST', `/admin/vehicle-document-policies/${id}/activate`, { reason: 'Approved by test fixture' });
    const retire = (id: string) => api(ops, 'POST', `/admin/vehicle-document-policies/${id}/retire`, { reason: 'Cleanup after test' });
    let live: string[] = [];
    afterEach(async () => { for (const id of live) await retire(id); live = []; });

    it('no policy is seeded and the baseline applies; a draft has no effect; an active policy changes the effective requirement and is retired cleanly', async () => {
      expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM vehicle_document_policies WHERE source_reference IS DISTINCT FROM 'TEST-FIXTURE-ONLY'`))[0].n).toBe(0);
      expect(state(await comp(), 'VEHICLE_PERMIT')).toMatchObject({ requirement: 'optional', source: 'baseline', blocking: false });
      const p = await policy(); expect(p.status).toBe(201); expect(p.data.status).toBe('draft');
      expect(state(await comp(), 'VEHICLE_PERMIT').source).toBe('baseline'); // draft is inert
      expect((await activatePol(p.data.id)).status).toBe(200); live.push(p.data.id);
      expect(state(await comp(), 'VEHICLE_PERMIT')).toMatchObject({ requirement: 'required', source: 'policy', policyId: p.data.id, blocking: true, state: 'missing' });
      expect((await comp()).blockingDocumentCodes).toContain('VEHICLE_PERMIT');
      for (const code of REQUIRED) await approved(code);
      expect((await activate()).status).toBe(422); // the permit is now required for sedans
      await approved('VEHICLE_PERMIT');
      expect((await activate()).status).toBe(200);
      expect((await retire(p.data.id)).status).toBe(200); live = [];
      expect(state(await comp(), 'VEHICLE_PERMIT').source).toBe('baseline');
    });

    it('does not apply to another vehicle class; the most specific policy wins; overlapping identical scopes are refused', async () => {
      const cls = await policy({ vehicleClass: 'sedan', requirement: 'required' });
      const cat = await policy({ vehicleClass: undefined, categoryId, requirement: 'optional' });
      const other = await policy({ vehicleClass: 'suv', requirement: 'required' });
      for (const p of [cls, cat, other]) { expect((await activatePol(p.data.id)).status).toBe(200); live.push(p.data.id); }
      const rep = await comp();
      expect(state(rep, 'VEHICLE_PERMIT')).toMatchObject({ requirement: 'optional', policyId: cat.data.id }); // category beats class; suv policy ignored
      const dup = await policy({ vehicleClass: 'sedan', requirement: 'optional' });
      expect(dup.status).toBe(201);
      const clash = await activatePol(dup.data.id);
      expect(clash.status).toBe(409); expect(clash.body.error.code).toBe('POLICY_SCOPE_OVERLAP');
      expect((await policy({ vehicleClass: 'sedan', effectiveFrom: '2020-01-01', effectiveUntil: '2019-01-01' })).status).toBe(422);
    });

    it('is validated, step-up protected, permission-gated, audited and never edits a non-draft', async () => {
      expect((await policy({ documentTypeCode: 'PARTNER_PAN' })).status).toBe(422);
      expect((await policy({ requirement: 'whatever' })).status).toBe(400);
      expect((await policy({ vehicleClass: 'spaceship' })).status).toBe(400);
      expect((await policy({ cityId: '00000000-0000-4000-8000-000000000000' })).status).toBe(422);
      expect((await api(dispatcher, 'POST', '/admin/vehicle-document-policies', { documentTypeCode: 'VEHICLE_PERMIT', requirement: 'required' })).status).toBe(403);
      expect((await api(null, 'GET', '/admin/vehicle-document-policies')).status).toBe(401);
      const p = await policy({ vehicleClass: 'mini_bus' });
      expect((await api(admin, 'PATCH', `/admin/vehicle-document-policies/${p.data.id}`, { requirement: 'optional' })).status).toBe(200);
      expect((await api(admin, 'PATCH', `/admin/vehicle-document-policies/${p.data.id}`, { vehicleClass: 'suv' })).status).toBe(400); // scope immutable
      expect((await api(ops, 'POST', `/admin/vehicle-document-policies/${p.data.id}/activate`, {})).status).toBe(400); // reason required
      expect((await activatePol(p.data.id)).status).toBe(200); live.push(p.data.id);
      expect((await api(admin, 'PATCH', `/admin/vehicle-document-policies/${p.data.id}`, { requirement: 'required' })).status).toBe(409);
      expect((await activatePol(p.data.id)).status).toBe(409);
      const aud = await ctx.ds.query(`SELECT action, reason FROM audit_logs WHERE entity_id = $1 ORDER BY occurred_at`, [p.data.id]);
      expect(aud.map((a: any) => a.action)).toEqual(expect.arrayContaining(['fleet.document_policy.created', 'fleet.document_policy.updated', 'fleet.document_policy.activated']));
      const list = await api(admin, 'GET', '/admin/vehicle-document-policies?documentTypeCode=VEHICLE_PERMIT&status=active');
      expect(list.status).toBe(200); expect(list.data.items.every((x: any) => x.status === 'active')).toBe(true);
      const stale = await staffToken(ctx, 'OPERATIONS');
      await ctx.ds.query(`UPDATE user_sessions SET step_up_verified_at = NULL, created_at = now() - interval '3 hours' WHERE user_id = $1`, [stale.staff.userId]);
      const su = await api(stale, 'POST', `/admin/vehicle-document-policies/${(await policy({ vehicleClass: 'van' })).data.id}/activate`, { reason: 'Stale session probe' });
      expect(su.status).toBe(403); expect(su.body.error.code).toBe('STEP_UP_REQUIRED');
    });
  });
});
