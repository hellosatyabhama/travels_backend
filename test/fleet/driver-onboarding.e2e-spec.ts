import { Writable } from 'node:stream';
import { Client, TestCtx, createAuthApp, registerCustomer, registerDriver } from '../support/auth-app';
import { multipart } from '../customers/support';
import { AppLoggerService } from '../../src/infrastructure/logger/app-logger.service';
import { SensitiveDataService } from '../../src/infrastructure/sensitive/sensitive-data.service';
import { DocumentEngineService } from '../../src/modules/documents/engine/document-engine.service';
import { staffToken, eventsOf } from './support';

const pdf = (tag = '') => Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${tag} ${Math.random()}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1');
const LICENCE = 'KA01 2020-0012345';           // as typed (separators and case are not significant)
const LICENCE_NORMALISED = 'KA0120200012345';
const future = (years: number) => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() + years); return d.toISOString().slice(0, 10); };
const past = (years: number) => future(-years);

describe('driver self-service onboarding (Phase 11.13)', () => {
  let ctx: TestCtx;
  const lines: string[] = [];
  const sink = new Writable({ write(chunk, _e, cb) { lines.push(chunk.toString()); cb(); } });

  beforeAll(async () => {
    AppLoggerService.destination = sink; // the REAL logger writes here, so emitted output can be inspected
    ctx = await createAuthApp();
  });
  afterAll(async () => { await ctx.close(); AppLoggerService.destination = undefined; });

  async function newDriver() {
    const c = new Client(ctx);
    const d = await registerDriver(c);
    expect(d.r.status).toBe(201);
    const profile = (await ctx.ds.query(`SELECT id FROM driver_profiles WHERE user_id = $1`, [d.userId]))[0];
    return { c, ...d, driverId: profile.id as string };
  }
  type D = Awaited<ReturnType<typeof newDriver>>;

  async function uploadDoc(d: D, code: string, fields: Record<string, string> = {}, data = pdf(code)) {
    const parts: Parameters<typeof multipart>[0] = [{ name: 'documentTypeCode', data: code }, ...Object.entries(fields).map(([name, v]) => ({ name, data: v })), { name: 'file', filename: 'doc.pdf', type: 'application/pdf', data }];
    const m = multipart(parts);
    const res = await ctx.app.inject({ method: 'POST', url: '/v1/driver/documents', headers: { authorization: `Bearer ${d.access}`, 'content-type': m.contentType, 'x-forwarded-for': d.c.ip }, payload: m.body });
    let body: any; try { body = res.json(); } catch { body = res.body; }
    return { status: res.statusCode, body, data: body?.data };
  }
  const get = (d: D, url: string) => d.c.get(`/driver${url}`, d.access);
  const licence = (d: D, over: Record<string, unknown> = {}) =>
    d.c.call('PUT', '/driver/licence', { token: d.access, body: { licenceNumber: LICENCE, licenceClass: 'lmv', issuedOn: past(3), validUntil: future(5), ...over } });
  async function completeOnboarding(d: D, lic = LICENCE) {
    expect((await licence(d, { licenceNumber: lic })).status).toBe(200);
    expect((await uploadDoc(d, 'DRIVER_LICENCE', { expiresOn: future(5), issuedOn: past(3) })).status).toBe(201);
    expect((await uploadDoc(d, 'DRIVER_IDENTITY')).status).toBe(201);
  }

  it('a new driver is authenticated but not approved or eligible; progress is derived and starts at missing_licence', async () => {
    const d = await newDriver();
    const r = await get(d, '/me');
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ approvalStatus: 'pending_documents', eligibilityStatus: 'ineligible', availabilityStatus: 'offline', licence: { present: false, numberMasked: null, expired: false } });
    expect(r.data.onboarding).toMatchObject({ state: 'missing_licence', profileComplete: true, canSubmit: false });
    expect(r.data.onboarding.missingDocuments).toEqual(expect.arrayContaining(['DRIVER_LICENCE', 'DRIVER_IDENTITY']));
    expect(JSON.stringify(r.body)).not.toMatch(/passwordHash|licence_number|encrypted|blind/i);
    expect((await get(d, '/onboarding')).data.state).toBe('missing_licence');
  });

  it('only a driver may use driver routes: unauthenticated 401, customer 403, staff 403', async () => {
    expect((await new Client(ctx).get('/driver/me')).status).toBe(401);
    const cust = await registerCustomer(new Client(ctx));
    expect((await new Client(ctx).get('/driver/me', cust.access)).status).toBe(403);
    const staff = await staffToken(ctx, 'ADMIN');
    expect((await new Client(ctx).get('/driver/me', staff.access)).status).toBe(403);
    expect((await new Client(ctx).get('/driver/documents', cust.access)).status).toBe(403);
  });

  describe('profile', () => {
    it('updates only the allow-listed fields and rejects protected ones', async () => {
      const d = await newDriver();
      const ok = await d.c.call('PATCH', '/driver/me', { token: d.access, body: { displayName: '  Ravi   Kumar ', dateOfBirth: '1990-05-17' } });
      expect(ok.status).toBe(200);
      expect(ok.data).toMatchObject({ displayName: 'Ravi Kumar', dateOfBirth: '1990-05-17' });
      for (const body of [{ approvalStatus: 'approved' }, { eligibilityStatus: 'eligible' }, { fleetPartnerId: '00000000-0000-4000-8000-000000000001' }, { availabilityStatus: 'online' }, { defaultVehicleId: '00000000-0000-4000-8000-000000000001' }, { userId: d.userId }]) {
        const r = await d.c.call('PATCH', '/driver/me', { token: d.access, body });
        expect(r.status).toBe(400);
      }
      const row = (await ctx.ds.query(`SELECT approval_status, eligibility_status, fleet_partner_id FROM driver_profiles WHERE id = $1`, [d.driverId]))[0];
      expect(row).toMatchObject({ approval_status: 'pending_documents', eligibility_status: 'ineligible', fleet_partner_id: null });
      expect((await d.c.call('PATCH', '/driver/me', { token: d.access, body: {} })).status).toBe(422);
      expect((await d.c.call('PATCH', '/driver/me', { token: d.access, body: { dateOfBirth: '2999-01-01' } })).status).toBe(422);
      expect((await d.c.call('PATCH', '/driver/me', { token: d.access, body: { dateOfBirth: '2026-02-30' } })).status).toBe(422);
    });

    it('is locked for rejected and suspended profiles', async () => {
      const d = await newDriver();
      await ctx.ds.query(`UPDATE driver_profiles SET approval_status = 'rejected' WHERE id = $1`, [d.driverId]);
      const r = await d.c.call('PATCH', '/driver/me', { token: d.access, body: { displayName: 'Someone Else' } });
      expect(r.status).toBe(409);
      expect(r.body.code ?? r.body.error?.code).toBe('DRIVER_PROFILE_LOCKED');
    });
  });

  describe('licence', () => {
    it('stores the licence encrypted with a blind index, answers masked, and leaves no plaintext anywhere', async () => {
      const d = await newDriver();
      const r = await licence(d);
      expect(r.status).toBe(200);
      expect(r.data.licence).toMatchObject({ present: true, numberMasked: '********2345', licenceClass: 'LMV', expired: false });
      const row = (await ctx.ds.query(`SELECT * FROM driver_profiles WHERE id = $1`, [d.driverId]))[0];
      expect(row.licence_number_encrypted).toMatch(/^sb1\.\d+\./);
      expect(row.licence_number_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.licence_number_last4).toBe('2345');
      expect(JSON.stringify(row)).not.toContain(LICENCE_NORMALISED);
      expect(JSON.stringify(r.body)).not.toMatch(new RegExp(`${LICENCE_NORMALISED}|sb1\\.|${row.licence_number_hash}`));
      const audit = JSON.stringify(await ctx.ds.query(`SELECT before_values, after_values, reason FROM audit_logs WHERE entity_id = $1`, [d.driverId]));
      expect(audit).toContain('licenceNumber');
      expect(audit).not.toMatch(new RegExp(`${LICENCE_NORMALISED}|2345|sb1\\.|${row.licence_number_hash}`));
      const events = JSON.stringify(await ctx.ds.query(`SELECT payload FROM outbox_events WHERE aggregate_id = $1`, [d.driverId]));
      expect(events).not.toMatch(new RegExp(`${LICENCE_NORMALISED}|sb1\\.|${row.licence_number_hash}`));
      expect((await get(d, '/me')).data.onboarding.state).toBe('missing_documents');
    });

    it('binds the ciphertext to the record: it decrypts only for its own driver id', async () => {
      const d = await newDriver();
      await licence(d, { licenceNumber: 'MH0220210099887' });
      const row = (await ctx.ds.query(`SELECT licence_number_encrypted AS c FROM driver_profiles WHERE id = $1`, [d.driverId]))[0];
      const sensitive = ctx.app.get(SensitiveDataService);
      expect(sensitive.reveal('driver_profile.licence_number', d.driverId, row.c)).toBe('MH0220210099887');
      expect(() => sensitive.reveal('driver_profile.licence_number', '00000000-0000-4000-8000-000000000009', row.c)).toThrow();
    });

    it('rejects a duplicate licence (any separators or case) without revealing the other driver, even when submitted concurrently', async () => {
      const a = await newDriver(); const b = await newDriver(); const c = await newDriver();
      expect((await licence(a, { licenceNumber: 'DL0320190055667' })).status).toBe(200);
      const dup = await licence(b, { licenceNumber: 'dl03-2019 0055667' });
      expect(dup.status).toBe(409);
      expect(dup.body.code ?? dup.body.error?.code).toBe('LICENCE_UNAVAILABLE');
      expect(JSON.stringify(dup.body)).not.toMatch(/DL03|0055667|driver_profiles|uq_/i);
      // two drivers racing for one new number: exactly one wins
      const [x, y] = await Promise.all([licence(b, { licenceNumber: 'TN0920180011223' }), licence(c, { licenceNumber: 'tn09 2018 0011223' })]);
      expect([x.status, y.status].sort()).toEqual([200, 409]);
    });

    it('validates input and dates', async () => {
      const d = await newDriver();
      expect((await licence(d, { licenceNumber: 'SHORT1' })).status).toBe(400);
      expect([400, 422]).toContain((await licence(d, { licenceNumber: 'ABC!@#$%^&*()DEF123' })).status);
      expect((await licence(d, { validUntil: past(1) })).status).toBe(422);
      expect((await licence(d, { issuedOn: future(1) })).status).toBe(422);
      expect((await licence(d, { issuedOn: future(2), validUntil: future(1) })).status).toBe(422);
      expect((await licence(d, { licenceClass: 'bad;class<script>' })).status).toBe(400);
      expect((await licence(d, { approvalStatus: 'approved' })).status).toBe(400);
      expect((await get(d, '/me')).data.licence.present).toBe(false);
    });
  });

  describe('documents and onboarding submission', () => {
    it('lists requirements and exposes only the driver-safe document view', async () => {
      const d = await newDriver();
      const reqs = (await get(d, '/document-requirements')).data.items as Array<{ code: string; required: boolean; latestStatus: string | null }>;
      expect(reqs.find((r) => r.code === 'DRIVER_LICENCE')).toMatchObject({ required: true, latestStatus: null });
      const up = await uploadDoc(d, 'DRIVER_LICENCE', { expiresOn: future(5) });
      expect(up.status).toBe(201);
      expect(up.data).toMatchObject({ documentType: 'DRIVER_LICENCE', status: 'uploaded', checking: true, rejectionReason: null });
      expect(Object.keys(up.data).sort()).toEqual(['checking', 'documentType', 'expiresOn', 'id', 'issuedOn', 'rejectionReason', 'status', 'uploadedAt']);
      const list = (await get(d, '/documents')).data.items;
      expect(list).toHaveLength(1);
      expect((await get(d, '/document-requirements')).data.items.find((r: any) => r.code === 'DRIVER_LICENCE').latestStatus).toBe('uploaded');
      expect((await uploadDoc(d, 'NOT_A_TYPE')).status).toBe(422);
      expect((await uploadDoc(d, 'DRIVER_LICENCE')).status).toBe(422); // expiry required for this type
      expect((await uploadDoc(d, 'PARTNER_PAN')).status).toBe(422);    // another owner's type
    });

    it("never shows or touches another driver's documents", async () => {
      const a = await newDriver(); const b = await newDriver();
      const up = await uploadDoc(a, 'DRIVER_IDENTITY');
      expect((await get(b, `/documents/${up.data.id}`)).status).toBe(404);
      expect((await get(b, '/documents')).data.items).toHaveLength(0);
      expect((await get(a, `/documents/${up.data.id}`)).status).toBe(200);
    });

    it('refuses to submit until the profile, licence and every required document are in, listing what is missing', async () => {
      const d = await newDriver();
      const early = await d.c.post('/driver/onboarding/submit', {}, d.access);
      expect(early.status).toBe(422);
      expect(early.body.code ?? early.body.error?.code).toBe('ONBOARDING_INCOMPLETE');
      await licence(d, { licenceNumber: 'GJ0120170044556' });
      await uploadDoc(d, 'DRIVER_LICENCE', { expiresOn: future(5) });
      const stillMissing = await d.c.post('/driver/onboarding/submit', {}, d.access);
      expect(stillMissing.status).toBe(422);
      expect((await get(d, '/onboarding')).data).toMatchObject({ state: 'missing_documents', missingDocuments: ['DRIVER_IDENTITY'], canSubmit: false });
    });

    it('submits for review exactly once: pending_documents -> under_review, with history, audit and an event; it neither approves nor makes the driver eligible', async () => {
      const d = await newDriver();
      await completeOnboarding(d, 'RJ1420160077889');
      expect((await get(d, '/onboarding')).data).toMatchObject({ state: 'ready_to_submit', canSubmit: true });
      const r = await d.c.post('/driver/onboarding/submit', {}, d.access);
      expect(r.status).toBe(200);
      expect(r.data).toMatchObject({ approvalStatus: 'under_review', eligibilityStatus: 'ineligible', onboarding: { state: 'pending_review', canSubmit: false } });
      const h = await ctx.ds.query(`SELECT from_status, to_status FROM driver_status_history WHERE driver_id = $1 ORDER BY occurred_at, id`, [d.driverId]);
      expect(h.map((x: any) => `${x.from_status}>${x.to_status}`)).toEqual(['null>pending_documents', 'pending_documents>under_review']);
      expect((await eventsOf(ctx, d.driverId)).map((e: any) => e.event_type)).toContain('fleet.driver.onboarding_submitted');
      expect((await ctx.ds.query(`SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'fleet.driver.onboarding_submitted'`, [d.driverId])).length).toBe(1);
      const again = await d.c.post('/driver/onboarding/submit', {}, d.access);
      expect(again.status).toBe(409);
      // licence edits are closed while under review
      expect((await licence(d, { licenceNumber: 'RJ1420160077890' })).status).toBe(409);
    });

    it('serialises a concurrent double submit to a single transition', async () => {
      const d = await newDriver();
      await completeOnboarding(d, 'PB1020150033221');
      const [x, y] = await Promise.all([d.c.post('/driver/onboarding/submit', {}, d.access), d.c.post('/driver/onboarding/submit', {}, d.access)]);
      expect([x.status, y.status].sort()).toEqual([200, 409]);
      const h = await ctx.ds.query(`SELECT 1 FROM driver_status_history WHERE driver_id = $1 AND to_status = 'under_review'`, [d.driverId]);
      expect(h).toHaveLength(1);
    });

    it('supports the changes_requested resubmission loop with rejection reasons visible to the driver', async () => {
      const d = await newDriver();
      await completeOnboarding(d, 'WB2420140099001');
      await d.c.post('/driver/onboarding/submit', {}, d.access);
      const identity = (await get(d, '/documents')).data.items.find((x: any) => x.documentType === 'DRIVER_IDENTITY');
      const staff = await staffToken(ctx, 'ADMIN');
      const engine = ctx.app.get(DocumentEngineService);
      await engine.reject('driver', d.driverId, identity.id, 'Photo is blurry', { userId: staff.staff.userId } as never, {} as never);
      await ctx.ds.query(`UPDATE driver_profiles SET approval_status = 'changes_requested' WHERE id = $1`, [d.driverId]);
      const me = (await get(d, '/me')).data;
      expect(me.onboarding).toMatchObject({ state: 'documents_rejected', rejectedDocuments: ['DRIVER_IDENTITY'], canSubmit: false });
      expect((await get(d, `/documents/${identity.id}`)).data).toMatchObject({ status: 'rejected', rejectionReason: 'Photo is blurry' });
      expect((await d.c.post('/driver/onboarding/submit', {}, d.access)).status).toBe(422);
      expect((await uploadDoc(d, 'DRIVER_IDENTITY')).status).toBe(201); // resubmission
      expect((await get(d, '/onboarding')).data.state).toBe('ready_to_submit');
      expect((await d.c.post('/driver/onboarding/submit', {}, d.access)).data.approvalStatus).toBe('under_review');
    });

    it('refuses new documents for rejected or suspended profiles', async () => {
      const d = await newDriver();
      await ctx.ds.query(`UPDATE driver_profiles SET approval_status = 'suspended' WHERE id = $1`, [d.driverId]);
      const r = await uploadDoc(d, 'DRIVER_IDENTITY');
      expect(r.status).toBe(409);
      expect(r.body.code ?? r.body.error?.code).toBe('DRIVER_NOT_ACCEPTING_DOCUMENTS');
    });
  });

  describe('emitted log output (real logger, captured)', () => {
    it('never contains a licence number, ciphertext or blind index, even when the logger is handed them', async () => {
      const d = await newDriver();
      await licence(d, { licenceNumber: 'AP3120130012345' });
      await licence(d, { licenceNumber: 'bad' }); // an error path
      const row = (await ctx.ds.query(`SELECT licence_number_encrypted AS c, licence_number_hash AS h FROM driver_profiles WHERE id = $1`, [d.driverId]))[0];
      const logger = ctx.app.get(AppLoggerService) as unknown as { logger: { info: (o: object, m: string) => void } };
      logger.logger.info({ licenceNumber: 'AP3120130012345', driver: { licence_number: 'AP3120130012345', licence_number_encrypted: row.c, licence_number_hash: row.h }, pan: 'ABCDE1234F', documentNumber: 'DOC123456789' }, 'probe');
      await new Promise((r) => setImmediate(r));
      const out = lines.join('\n');
      expect(out.length).toBeGreaterThan(0);
      expect(out).toContain('probe');
      expect(out).toContain('[REDACTED]');
      for (const secret of ['AP3120130012345', 'AP31', row.c, row.h, 'ABCDE1234F', 'DOC123456789', 'sb1.']) {
        expect(out).not.toContain(secret);
      }
    });
  });
});
