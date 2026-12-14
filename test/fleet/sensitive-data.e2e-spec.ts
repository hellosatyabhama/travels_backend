import { DbFactory } from '../../src/database/factories/db-factory';
import { SensitiveDataService } from '../../src/infrastructure/sensitive/sensitive-data.service';
import { Client, TestCtx, createAuthApp } from '../support/auth-app';
import { auditRows, eventsOf, partnerBody, staffToken } from './support';

const PAN = 'ABCDE1234F';
const DOC_NO = 'POLICY-9876-5432';

/** Removes values that are random by construction (UUIDs, ISO timestamps) before looking for the last four digits of a document number. */
const stripIdentifiers = (json: string): string =>
  json.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '').replace(/\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})?/g, '');
const exposesLast4 = (v: unknown, last4: string): string | null => {
  const s = JSON.stringify(v);
  const key = s.match(/"[A-Za-z_]*(last4|last_4|lastFour|blind|cipher|encrypted)[A-Za-z_]*"\s*:/i);
  if (key) return `field ${key[0]}`;
  const at = stripIdentifiers(s).indexOf(last4);
  return at >= 0 ? `value near ...${stripIdentifiers(s).slice(Math.max(0, at - 30), at + 10)}` : null;
};

/** Phase 11.12: encrypted identifiers never reach an API response, an audit row or an outbox event in the clear. */
describe('sensitive identifiers over the API (Phase 11.12)', () => {
  let ctx: TestCtx;
  let admin: Awaited<ReturnType<typeof staffToken>>;
  let sensitive: SensitiveDataService;
  let f: DbFactory;

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN');
    sensitive = ctx.app.get(SensitiveDataService);
    f = new DbFactory(ctx.ds.manager);
  });
  afterAll(async () => { await ctx.close(); });

  const api = (method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown) => new Client(ctx).call(method, url, { token: admin.access, body });
  const leaks = (v: unknown, extra: string[] = []) => {
    const s = JSON.stringify(v);
    for (const bad of [PAN, DOC_NO, 'sb1.', 'pan_encrypted', 'document_number_encrypted', 'licence_number', ...extra]) expect(s).not.toContain(bad);
  };

  it('the keyring is configured for the test application and is isolated from the other secrets', () => {
    expect(sensitive.configured).toBe(true);
    expect(process.env.SENSITIVE_DATA_KEY).not.toBe(process.env.MFA_ENCRYPTION_KEY);
  });

  it('partner PAN is masked in list and detail; ciphertext, blind data and plaintext never appear; audit and outbox stay clean', async () => {
    const created = await api('POST', '/admin/partners', partnerBody());
    expect(created.status).toBe(201);
    const id = created.data.id as string;
    const p = sensitive.protect('fleet_partner.pan', id, PAN);
    await ctx.ds.query(`UPDATE fleet_partners SET pan_encrypted = $2, pan_last4 = $3 WHERE id = $1`, [id, p.encrypted, p.last4]);

    const detail = await api('GET', `/admin/partners/${id}`);
    expect(detail.data.panMasked).toBe('******234F');
    leaks(detail.body);
    const list = await api('GET', `/admin/partners?q=${encodeURIComponent(created.data.legalName)}`);
    expect(list.data.items?.[0]?.panMasked ?? list.data[0]?.panMasked).toBe('******234F');
    leaks(list.body);

    const upd = await api('PATCH', `/admin/partners/${id}`, { contactName: 'Asha Example Jr' });
    expect(upd.status).toBe(200);
    leaks(upd.body);
    leaks(await auditRows(ctx, id));
    leaks(await eventsOf(ctx, id));
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM audit_logs WHERE entity_id = $1`, [id]))[0].n).toBeGreaterThan(0);
  });

  it('a partner without a PAN shows null; PAN cannot be supplied through the API and the error does not echo it', async () => {
    const created = await api('POST', '/admin/partners', partnerBody());
    expect((await api('GET', `/admin/partners/${created.data.id}`)).data.panMasked).toBeNull();
    const bad = await api('POST', '/admin/partners', partnerBody({ pan: PAN }));
    expect([400, 422]).toContain(bad.status);
    leaks(bad.body);
    const bad2 = await api('PATCH', `/admin/partners/${created.data.id}`, { pan: PAN });
    expect([400, 422]).toContain(bad2.status);
    leaks(bad2.body);
  });

  it('vehicle document and compliance responses never carry the document number or ciphertext', async () => {
    const vehicleId = await f.vehicle();
    await f.approveRequiredDocuments({ vehicleId });
    const doc = (await ctx.ds.query(`SELECT id FROM vehicle_documents WHERE vehicle_id = $1 LIMIT 1`, [vehicleId]))[0].id;
    const p = sensitive.protect('vehicle_document.document_number', doc, DOC_NO);
    await ctx.ds.query(`UPDATE vehicle_documents SET document_number_encrypted = $2, document_number_last4 = $3 WHERE id = $1`, [doc, p.encrypted, p.last4]);
    for (const url of [`/admin/vehicles/${vehicleId}/documents`, `/admin/vehicles/${vehicleId}/documents/${doc}`, `/admin/vehicles/${vehicleId}/compliance`, `/admin/vehicles/${vehicleId}`]) {
      const r = await api('GET', url);
      expect(r.status).toBe(200);
      leaks(r.body);
      expect(exposesLast4(r.body, '5432')).toBeNull();
    }
  });

  it('the last-four check ignores random identifiers but still catches a masked or labelled exposure', () => {
    expect(exposesLast4({ id: '0a15432b-1111-4222-8333-444455556666', at: '2026-12-13T15:43:21.543Z' }, '5432')).toBeNull();
    expect(exposesLast4({ documentNumber: '****5432' }, '5432')).not.toBeNull();
    expect(exposesLast4({ documentNumberLast4: 'x' }, '5432')).not.toBeNull();
    expect(exposesLast4({ note: 'ref 5432' }, '5432')).not.toBeNull();
  });

  it('the application exposes no encrypt, decrypt or reveal route', async () => {
    for (const [m, url] of [['POST', '/admin/sensitive/decrypt'], ['POST', '/admin/sensitive/reveal'], ['GET', '/admin/sensitive'], ['POST', '/sensitive/encrypt']] as const) {
      expect([401, 403, 404]).toContain((await api(m as any, url, {})).status);
    }
  });
});
