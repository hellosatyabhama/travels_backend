import { createHash } from 'node:crypto';
import { writeFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { corruptMiddle, makeJpeg, makeRealPng, multipart, EXIF_MARKER } from '../customers/support';
import { STORAGE_PROVIDER } from '../../src/infrastructure/storage/interfaces/storage-provider.interface';
import type { StorageProvider } from '../../src/infrastructure/storage/interfaces/storage-provider.interface';
import { OutboxConsumerRegistry } from '../../src/infrastructure/outbox/outbox-consumers';
import { FleetAuditService } from '../../src/modules/fleet/fleet-audit.service';
import { DocumentConfig } from '../../src/modules/documents/document.config';
import { DocumentScanService } from '../../src/modules/documents/scanning/document-scan.service';
import { MALWARE_SCANNER } from '../../src/modules/documents/scanning/malware-scanner';
import { TEST_SCANNER_MARKERS, TestScanner, UnconfiguredScanner } from '../../src/modules/documents/scanning/test-and-unconfigured-scanners';
import { DocumentOrphanService } from '../../src/modules/documents/engine/document-orphan.service';
import { auditRows, eventsOf, partnerBody, staffToken } from './support';

const pdf = (extra = '') => Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${extra} ${Math.random()}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1');
const PDF = 'application/pdf';

describe('document engine (Phase 11.2) via admin partner documents', () => {
  let ctx: TestCtx;
  let admin: Awaited<ReturnType<typeof staffToken>>;
  let ops: Awaited<ReturnType<typeof staffToken>>;
  let dispatcher: Awaited<ReturnType<typeof staffToken>>;
  let storage: StorageProvider;
  let scans: DocumentScanService;
  let scanner: TestScanner;
  let partnerId: string;

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN');
    ops = await staffToken(ctx, 'OPERATIONS');
    dispatcher = await staffToken(ctx, 'DISPATCHER');
    storage = ctx.app.get(STORAGE_PROVIDER);
    scans = ctx.app.get(DocumentScanService);
    scanner = ctx.app.get(MALWARE_SCANNER) as TestScanner;
    partnerId = await newPartner();
  });
  afterAll(async () => { await ctx.close(); });
  beforeEach(() => { scanner.available = true; scanner.calls = 0; });

  const call = (who: { access: string }, method: 'GET' | 'POST', url: string, body?: unknown) => new Client(ctx).call(method, url, { token: who.access, body });
  async function newPartner(): Promise<string> {
    const r = await call(admin, 'POST', '/admin/partners', partnerBody());
    expect(r.status).toBe(201);
    return r.data.id;
  }
  async function upload(who: { access: string }, pid: string, file: { data: Buffer; filename?: string; type?: string } | null, fields: Record<string, string> = { documentTypeCode: 'PARTNER_PAN' }) {
    const parts: Parameters<typeof multipart>[0] = Object.entries(fields).map(([name, data]) => ({ name, data }));
    if (file) parts.push({ name: 'file', filename: file.filename ?? 'doc.pdf', type: file.type ?? PDF, data: file.data });
    const m = multipart(parts);
    const res = await ctx.app.inject({ method: 'POST', url: `/v1/admin/partners/${pid}/documents`, headers: { authorization: `Bearer ${who.access}`, 'content-type': m.contentType, 'x-forwarded-for': new Client(ctx).ip }, payload: m.body });
    let body: any; try { body = res.json(); } catch { body = res.body; }
    return { status: res.statusCode, body, data: body?.data };
  }
  const submit = async (data = pdf(), pid = partnerId, fields?: Record<string, string>) => {
    const r = await upload(admin, pid, { data }, fields);
    expect(r.status).toBe(201);
    return r.data as { id: string; file: { sha256: string } };
  };
  const fileOf = async (docId: string) => (await ctx.ds.query(`SELECT sf.* FROM fleet_partner_documents d JOIN stored_files sf ON sf.id = d.file_id WHERE d.id = $1`, [docId]))[0];
  const scanned = async (docId: string) => { const f = await fileOf(docId); return scans.scanFile(f.id); };
  const doc = (who: { access: string }, id: string, action: string, body: unknown = {}, pid = partnerId) => call(who, 'POST', `/admin/partners/${pid}/documents/${id}/${action}`, body);
  const detail = async (id: string, pid = partnerId) => (await call(admin, 'GET', `/admin/partners/${pid}/documents/${id}`)).data;

  describe('upload and quarantine', () => {
    it('stores the file privately byte for byte, quarantined and pending; requests a scan through the outbox; leaks no storage detail', async () => {
      const data = pdf('bytes-must-survive');
      const r = await upload(admin, partnerId, { data, filename: 'Registration 2026.pdf' }, { documentTypeCode: 'PARTNER_PAN', issuedOn: '2026-01-31' });
      expect(r.status).toBe(201);
      expect(r.data).toMatchObject({ ownerKind: 'partner', ownerId: partnerId, status: 'uploaded', quarantined: true, issuedOn: '2026-01-31', expiresOn: null,
        scan: { status: 'pending', engine: null, scannedAt: null, failureCode: null }, file: { fileName: 'Registration 2026.pdf', mimeType: PDF, sizeBytes: data.length, sha256: createHash('sha256').update(data).digest('hex') } });
      expect(r.data.allowedActions).toEqual(['reject']);
      const f = await fileOf(r.data.id);
      expect(f).toMatchObject({ category: 'partner_document', scan_status: 'pending', uploaded_by: admin.staff.userId, sha256: r.data.file.sha256 });
      expect(f.storage_key).toMatch(/^documents\/[0-9a-f-]{36}\.pdf$/);
      expect((await storage.read(f.storage_key)).equals(data)).toBe(true);
      const dump = JSON.stringify(r.body);
      expect(dump).not.toContain(f.storage_key);
      expect(dump).not.toMatch(/storage|\/documents\//i);
      // scan request is in the same transaction as the document, carries ids only
      const ev = await eventsOf(ctx, f.id);
      expect(ev.map((e: any) => e.event_type)).toEqual(['fleet.document.scan_requested']);
      expect(Object.keys(ev[0].payload).sort()).toEqual(['aggregateId', 'fileId', 'occurredAt', 'version']);
      const sub = await eventsOf(ctx, r.data.id);
      expect(sub.map((e: any) => e.event_type)).toEqual(['fleet.document.submitted']);
      expect(JSON.stringify(sub)).not.toMatch(/Registration 2026|\.pdf|documents\//);
      expect((await auditRows(ctx, r.data.id)).map((a: any) => a.action)).toEqual(['fleet.document.submitted']);
      expect((await ctx.ds.query(`SELECT action FROM document_verifications WHERE partner_document_id = $1`, [r.data.id])).map((x: any) => x.action)).toEqual(['submitted']);
      expect((await ctx.ds.query(`SELECT access_type FROM file_access_records WHERE file_id = $1`, [f.id])).map((x: any) => x.access_type)).toEqual(['upload']);
    });

    it('keeps embedded image metadata untouched (evidence is not re-encoded) and accepts JPEG and PNG', async () => {
      const jpg = await makeJpeg(160, 160, { exif: true });
      const png = await makeRealPng(160, 160, { exif: true });
      const a = await upload(admin, partnerId, { data: jpg, filename: 'licence.jpg', type: 'image/jpeg' });
      const b = await upload(admin, partnerId, { data: png, filename: 'licence.png', type: 'image/png' }, { documentTypeCode: 'PARTNER_BUSINESS_REGISTRATION' });
      expect(a.status).toBe(201); expect(b.status).toBe(201);
      const stored = await storage.read((await fileOf(a.data.id)).storage_key);
      expect(stored.equals(jpg)).toBe(true);
      expect(stored.includes(Buffer.from(EXIF_MARKER))).toBe(true);
      expect(a.data.file).toMatchObject({ mimeType: 'image/jpeg' });
      expect(b.data.file).toMatchObject({ mimeType: 'image/png' });
    });

    it('a quarantined document cannot be downloaded or reviewed, only rejected', async () => {
      const d = await submit();
      const dl = await call(admin, 'GET', `/admin/partners/${partnerId}/documents/${d.id}/file`);
      expect(dl.status).toBe(409); expect(dl.body.error.code).toBe('DOCUMENT_QUARANTINED');
      const st = await doc(ops, d.id, 'start-review');
      expect(st.status).toBe(409); expect(st.body.error.code).toBe('DOCUMENT_NOT_SCANNED');
      expect((await doc(ops, d.id, 'approve')).status).toBe(409);
    });

    it('rejects hostile or invalid uploads without storing anything', async () => {
      const before = (await ctx.ds.query(`SELECT count(*)::int n FROM stored_files`))[0].n;
      const cases: [string, Awaited<ReturnType<typeof upload>>][] = [
        ['extension', await upload(admin, partnerId, { data: pdf(), filename: 'doc.exe', type: PDF })],
        ['svg', await upload(admin, partnerId, { data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), filename: 'doc.svg', type: 'image/svg+xml' })],
        ['mime', await upload(admin, partnerId, { data: pdf(), filename: 'doc.pdf', type: 'image/png' })],
        ['signature', await upload(admin, partnerId, { data: Buffer.from('MZ\x90\x00 not a pdf at all'), filename: 'doc.pdf' })],
        ['traversal', await upload(admin, partnerId, { data: pdf(), filename: '../../etc/doc.pdf' })],
        ['double extension', await upload(admin, partnerId, { data: pdf(), filename: 'doc.php.pdf' })],
        ['pdf script', await upload(admin, partnerId, { data: pdf('<< /JavaScript (x) >>'), filename: 'doc.pdf' })],
        ['truncated pdf', await upload(admin, partnerId, { data: pdf().subarray(0, 30), filename: 'doc.pdf' })],
        ['corrupt jpeg', await upload(admin, partnerId, { data: corruptMiddle(await makeJpeg(200, 200, { noise: true })), filename: 'doc.jpg', type: 'image/jpeg' })],
        ['empty', await upload(admin, partnerId, { data: Buffer.alloc(0), filename: 'doc.pdf' })],
      ];
      for (const [name, r] of cases) expect([name, r.status >= 400 && r.status < 500]).toEqual([name, true]);
      expect(cases.find(([n]) => n === 'pdf script')![1].body.error.code).toBe('PDF_ACTIVE_CONTENT');
      expect(cases.find(([n]) => n === 'traversal')![1].body.error.code).toBe('INVALID_FILENAME');
      expect((await ctx.ds.query(`SELECT count(*)::int n FROM stored_files`))[0].n).toBe(before);
    });

    it('rejects oversized files, bad fields, unknown types, past expiry, missing expiry and non-multipart bodies', async () => {
      const max = ctx.app.get(DocumentConfig).maxBytes;
      expect([413, 422]).toContain((await upload(admin, partnerId, { data: Buffer.concat([pdf(), Buffer.alloc(max)]) })).status);
      expect((await upload(admin, partnerId, null)).status).toBe(400);
      expect((await upload(admin, partnerId, { data: pdf() }, {})).status).toBe(400);
      expect((await upload(admin, partnerId, { data: pdf() }, { documentTypeCode: 'drop table' })).status).toBe(400);
      expect((await upload(admin, partnerId, { data: pdf() }, { documentTypeCode: 'PARTNER_PAN', status: 'approved' })).status).toBe(400);
      expect((await upload(admin, partnerId, { data: pdf() }, { documentTypeCode: 'PARTNER_PAN', documentNumber: 'ABCDE1234F' })).status).toBe(400);
      const unknown = await upload(admin, partnerId, { data: pdf() }, { documentTypeCode: 'NO_SUCH_TYPE' });
      expect(unknown.status).toBe(422); expect(unknown.body.error.code).toBe('DOCUMENT_TYPE_INVALID');
      const driverType = await upload(admin, partnerId, { data: pdf() }, { documentTypeCode: 'DRIVING_LICENCE' });
      expect(driverType.status).toBe(422); // a driver document type cannot be attached to a partner
      expect((await upload(admin, partnerId, { data: pdf() }, { documentTypeCode: 'PARTNER_PAN', expiresOn: '2000-01-01' })).body.error.code).toBe('DOCUMENT_EXPIRED');
      expect((await upload(admin, partnerId, { data: pdf() }, { documentTypeCode: 'PARTNER_PAN', issuedOn: '2026-05-01', expiresOn: '2026-04-01' })).status).toBe(422);
      expect((await upload(admin, partnerId, { data: pdf() }, { documentTypeCode: 'PARTNER_PAN', issuedOn: 'last week' })).status).toBe(400);
      const json = await new Client(ctx).call('POST', `/admin/partners/${partnerId}/documents`, { token: admin.access, body: { documentTypeCode: 'PARTNER_PAN' } });
      expect(json.status).toBe(415);
      const exp = (await ctx.ds.query(`SELECT code FROM document_types WHERE owner_type = 'fleet_partner' AND requires_expiry`))[0];
      if (exp) expect((await upload(admin, partnerId, { data: pdf() }, { documentTypeCode: exp.code })).body.error.code).toBe('EXPIRY_REQUIRED');
    });

    it('refuses an identical file twice (also under concurrency), unknown and rejected partners', async () => {
      const data = pdf('same');
      const rs = await Promise.all([1, 2, 3].map(() => upload(admin, partnerId, { data }, { documentTypeCode: 'PARTNER_BUSINESS_REGISTRATION' })));
      expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
      expect(rs.filter((r) => r.status === 409).every((r) => r.body.error.code === 'DOCUMENT_ALREADY_SUBMITTED')).toBe(true);
      expect((await upload(admin, '00000000-0000-4000-8000-000000000000', { data: pdf() })).status).toBe(404);
      const rejected = await newPartner();
      await call(ops, 'POST', `/admin/partners/${rejected}/reject`, { reason: 'Not eligible at this time' });
      const r = await upload(admin, rejected, { data: pdf() });
      expect(r.status).toBe(409); expect(r.body.error.code).toBe('PARTNER_REJECTED');
    });

    it('a failed transaction leaves no database rows and removes the object it wrote', async () => {
      const before = (await storage.list('documents', { limit: 10_000 })).items.length;
      const rows = (await ctx.ds.query(`SELECT count(*)::int n FROM stored_files`))[0].n;
      const spy = jest.spyOn(ctx.app.get(FleetAuditService), 'publish').mockRejectedValueOnce(new Error('outbox down'));
      expect((await upload(admin, partnerId, { data: pdf('rollback') })).status).toBe(500);
      spy.mockRestore();
      expect((await storage.list('documents', { limit: 10_000 })).items.length).toBe(before);
      expect((await ctx.ds.query(`SELECT count(*)::int n FROM stored_files`))[0].n).toBe(rows);
    });
  });

  describe('malware scanning', () => {
    it('clean: the verdict is bound to the exact content hash; the document becomes downloadable (audited, attachment, no-store)', async () => {
      const data = pdf('clean-content');
      const d = await submit(data);
      expect(await scanned(d.id)).toBe('clean');
      const f = await fileOf(d.id);
      expect(f).toMatchObject({ scan_status: 'clean', scanned_sha256: f.sha256, scan_engine: 'test-scanner', scan_attempts: 1, scan_failure_code: null, scan_lease_until: null, scan_next_attempt_at: null });
      const v = await detail(d.id);
      expect(v).toMatchObject({ quarantined: false, scan: { status: 'clean', engine: 'test-scanner' } });
      expect(v.allowedActions).toEqual(expect.arrayContaining(['start_review', 'reject', 'download']));
      const dl = await ctx.app.inject({ method: 'GET', url: `/v1/admin/partners/${partnerId}/documents/${d.id}/file`, headers: { authorization: `Bearer ${ops.access}`, 'x-forwarded-for': new Client(ctx).ip } });
      expect(dl.statusCode).toBe(200);
      expect(dl.rawPayload.equals(data)).toBe(true);
      expect(dl.headers).toMatchObject({ 'content-type': PDF, 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' });
      expect(String(dl.headers['content-disposition'])).toMatch(/^attachment;/);
      expect((await ctx.ds.query(`SELECT access_type, accessed_by FROM file_access_records WHERE file_id = $1 AND access_type = 'download'`, [f.id]))).toEqual([{ access_type: 'download', accessed_by: ops.staff.userId }]);
      expect((await auditRows(ctx, d.id)).map((a: any) => a.action)).toEqual(expect.arrayContaining(['fleet.document.scan_completed', 'fleet.document.downloaded']));
      expect(await scanned(d.id)).toBe('skipped'); // a final verdict is never re-scanned
      expect(scanner.calls).toBe(1);
    });

    it('infected: stays quarantined forever, can only be rejected, object is retained (no automatic deletion)', async () => {
      const d = await submit(pdf(TEST_SCANNER_MARKERS.infected));
      expect(await scanned(d.id)).toBe('infected');
      const f = await fileOf(d.id);
      expect(f).toMatchObject({ scan_status: 'infected', scanned_sha256: f.sha256 });
      expect(await detail(d.id)).toMatchObject({ quarantined: true, allowedActions: ['reject'] });
      expect((await call(admin, 'GET', `/admin/partners/${partnerId}/documents/${d.id}/file`)).body.error.code).toBe('DOCUMENT_QUARANTINED');
      const st = await doc(ops, d.id, 'start-review');
      expect(st.status).toBe(409); expect(st.body.error.code).toBe('DOCUMENT_INFECTED');
      expect(await storage.exists(f.storage_key)).toBe(true);
      const rj = await doc(ops, d.id, 'reject', { reason: 'Malware detected in upload' });
      expect(rj.status).toBe(200); expect(rj.data.status).toBe('rejected');
      expect(await storage.exists(f.storage_key)).toBe(true);
      const ev = (await eventsOf(ctx, d.id)).find((e: any) => e.event_type === 'fleet.document.scan_completed');
      expect(ev.payload).toMatchObject({ outcome: 'infected', ownerKind: 'partner' });
      expect(JSON.stringify(ev.payload)).not.toMatch(/Test\.Marker|SB-TEST/);
    });

    it('transient failure: failed with a retry time, never clean; non-retryable failure waits for an operator; requeue restarts it', async () => {
      const t = await submit(pdf(TEST_SCANNER_MARKERS.transientFailure));
      expect(await scanned(t.id)).toBe('failed');
      let f = await fileOf(t.id);
      expect(f).toMatchObject({ scan_status: 'failed', scan_failure_code: 'SCANNER_ERROR', scan_attempts: 1, scanned_at: null, scanned_sha256: null });
      expect(new Date(f.scan_next_attempt_at).getTime()).toBeGreaterThan(Date.now());
      expect(await scanned(t.id)).toBe('skipped'); // backoff respected
      expect(await detail(t.id)).toMatchObject({ quarantined: true });

      const x = await submit(pdf(TEST_SCANNER_MARKERS.fatalFailure));
      expect(await scanned(x.id)).toBe('failed');
      f = await fileOf(x.id);
      expect(f).toMatchObject({ scan_failure_code: 'SCANNER_PROTOCOL_ERROR', scan_next_attempt_at: null });
      expect(await scanned(x.id)).toBe('skipped'); // needs an operator
      expect((await detail(x.id)).allowedActions).toContain('requeue_scan');
      expect((await doc(dispatcher, x.id, 'rescan')).status).toBe(403);
      const rq = await doc(admin, x.id, 'rescan');
      expect(rq.status).toBe(200); expect(rq.data.scan).toMatchObject({ status: 'pending', failureCode: null, attempts: 0 });
      expect((await doc(admin, x.id, 'rescan')).body.error.code).toBe('SCAN_NOT_REQUEUEABLE'); // pending cannot be requeued again
    });

    it('a scan that exceeds the timeout is a retryable failure, never clean', async () => {
      const d = await submit(pdf(TEST_SCANNER_MARKERS.timeout));
      expect(await scanned(d.id)).toBe('failed');
      expect(await fileOf(d.id)).toMatchObject({ scan_status: 'failed', scan_failure_code: 'SCAN_TIMEOUT', scanned_sha256: null });
    });

    it('scanner unavailable: safe failure state, no attempt consumed, recovers once the scanner is back', async () => {
      const d = await submit();
      scanner.available = false;
      expect(await scanned(d.id)).toBe('deferred');
      let f = await fileOf(d.id);
      expect(f).toMatchObject({ scan_status: 'failed', scan_failure_code: 'SCANNER_UNAVAILABLE', scan_attempts: 0, scanned_sha256: null });
      expect((await call(admin, 'GET', `/admin/partners/${partnerId}/documents/${d.id}/file`)).status).toBe(409);
      scanner.available = true;
      await ctx.ds.query(`UPDATE stored_files SET scan_next_attempt_at = now() - interval '1 second' WHERE id = $1`, [f.id]);
      expect(await scans.scanFile(f.id)).toBe('clean');
      f = await fileOf(d.id);
      expect(f).toMatchObject({ scan_status: 'clean', scan_attempts: 1, scan_failure_code: null });
    });

    it('with no scanner configured nothing can ever become clean', async () => {
      const d = await submit();
      const none = new DocumentScanService(ctx.ds, ctx.app.get(DocumentConfig), ctx.app.get(FleetAuditService), ctx.app.get(OutboxConsumerRegistry), new UnconfiguredScanner(), storage);
      expect(await none.scanFile((await fileOf(d.id)).id)).toBe('deferred');
      expect(await fileOf(d.id)).toMatchObject({ scan_status: 'failed', scan_failure_code: 'SCANNER_NOT_CONFIGURED', scanned_sha256: null });
      expect(await none.scannerStatus()).toEqual({ provider: 'none', available: false, version: null });
      expect((await doc(ops, d.id, 'start-review')).status).toBe(409);
    });

    it('detects tampering: a changed object is never scanned clean (INTEGRITY_MISMATCH), a missing object is FILE_MISSING', async () => {
      const a = await submit(pdf('tamper-me'));
      const fa = await fileOf(a.id);
      const root = resolve(ctx.app.get(ConfigService).get<string>('STORAGE_PATH', './storage'));
      await writeFile(resolve(root, fa.storage_key), pdf('different bytes'));
      expect(await scans.scanFile(fa.id)).toBe('failed');
      expect(await fileOf(a.id)).toMatchObject({ scan_status: 'failed', scan_failure_code: 'INTEGRITY_MISMATCH', scan_next_attempt_at: null, scanned_sha256: null });
      const b = await submit(pdf('vanish'));
      const fb = await fileOf(b.id);
      await unlink(resolve(root, fb.storage_key));
      expect(await scans.scanFile(fb.id)).toBe('failed');
      expect(await fileOf(b.id)).toMatchObject({ scan_failure_code: 'FILE_MISSING' });
    });

    it('a clean document whose object is altered afterwards is refused at download (integrity re-verified every read)', async () => {
      const d = await submit(pdf('later-tamper'));
      await scanned(d.id);
      const f = await fileOf(d.id);
      const root = resolve(ctx.app.get(ConfigService).get<string>('STORAGE_PATH', './storage'));
      await writeFile(resolve(root, f.storage_key), pdf('swapped after scan'));
      const dl = await call(admin, 'GET', `/admin/partners/${partnerId}/documents/${d.id}/file`);
      expect(dl.status).toBe(409); expect(dl.body.error.code).toBe('DOCUMENT_INTEGRITY');
    });

    it('concurrent scans of one file run the scanner once (lease + fencing); duplicate and malformed requests are harmless', async () => {
      const d = await submit(pdf('race'));
      const f = await fileOf(d.id);
      const rs = await Promise.all([1, 2, 3, 4].map(() => scans.scanFile(f.id)));
      expect(rs.filter((r) => r === 'clean')).toHaveLength(1);
      expect(rs.filter((r) => r === 'skipped')).toHaveLength(3);
      expect(scanner.calls).toBe(1);
      await expect(scans.handle({ eventId: 'x', eventType: 'fleet.document.scan_requested', aggregateType: 'stored_file', aggregateId: 'x', payload: { fileId: 'not-a-uuid' } })).resolves.toBeUndefined();
      await expect(scans.handle({ eventId: 'x', eventType: 'fleet.document.scan_requested', aggregateType: 'stored_file', aggregateId: f.id, payload: { fileId: f.id } })).resolves.toBeUndefined();
      expect(scanner.calls).toBe(1);
    });

    it('registers its outbox consumer (so scan requests are routed, not left pending) and the sweep re-requests lost work without piling up duplicates', async () => {
      expect(ctx.app.get(OutboxConsumerRegistry).routedTypes()).toContain('fleet.document.scan_requested');
      const d = await submit(pdf('sweep-me'));
      const f = await fileOf(d.id);
      await ctx.ds.query(`UPDATE stored_files SET created_at = now() - interval '5 minutes' WHERE id = $1`, [f.id]);
      const countEvents = async () => (await eventsOf(ctx, f.id)).filter((e: any) => e.event_type === 'fleet.document.scan_requested').length;
      expect(await countEvents()).toBe(1);
      expect(await scans.sweep()).toBeGreaterThanOrEqual(1);
      expect(await countEvents()).toBe(2);
      await scans.sweep();
      expect(await countEvents()).toBe(2); // throttled until the lease period passes
      expect((await fileOf(d.id)).scan_status).toBe('pending'); // sweeping only requests; it never decides
    });

    it('scanner status endpoint: permission protected, honest about availability', async () => {
      const ok = await call(ops, 'GET', '/admin/documents/scanner/status');
      expect(ok.status).toBe(200);
      expect(ok.data).toMatchObject({ provider: 'test-scanner', available: true });
      expect(typeof ok.data.pendingFiles).toBe('number');
      scanner.available = false;
      expect((await call(ops, 'GET', '/admin/documents/scanner/status')).data.available).toBe(false);
      expect((await call(dispatcher, 'GET', '/admin/documents/scanner/status')).status).toBe(403);
    });
  });

  describe('administrative verification (independent of scanning)', () => {
    it('start review -> approve: needs a clean scan, records the trail, and a clean scan alone never approves', async () => {
      const d = await submit(pdf('approve-flow'));
      await scanned(d.id);
      expect((await detail(d.id)).status).toBe('uploaded'); // clean scan did not change the review state
      expect((await doc(ops, d.id, 'approve')).body.error.code).toBe('DOCUMENT_INVALID_TRANSITION'); // must be under review first
      const s = await doc(ops, d.id, 'start-review');
      expect(s.status).toBe(200); expect(s.data.status).toBe('under_review');
      const a = await doc(ops, d.id, 'approve');
      expect(a.status).toBe(200);
      expect(a.data).toMatchObject({ status: 'approved' });
      const row = (await ctx.ds.query(`SELECT reviewed_by, reviewed_at FROM fleet_partner_documents WHERE id = $1`, [d.id]))[0];
      expect(row.reviewed_by).toBe(ops.staff.userId); expect(row.reviewed_at).not.toBeNull();
      expect((await fileOf(d.id)).verification_status).toBe('verified');
      expect((await ctx.ds.query(`SELECT action FROM document_verifications WHERE partner_document_id = $1 ORDER BY occurred_at, id`, [d.id])).map((x: any) => x.action)).toEqual(['submitted', 'review_started', 'approved']);
      expect((await auditRows(ctx, d.id)).map((x: any) => x.action)).toEqual(expect.arrayContaining(['fleet.document.review_started', 'fleet.document.approved']));
      expect((await eventsOf(ctx, d.id)).map((e: any) => e.event_type)).toEqual(expect.arrayContaining(['fleet.document.approved']));
      expect((await doc(ops, d.id, 'approve')).status).toBe(409);
    });

    it('approving a newer document of the same type supersedes the previous approved one', async () => {
      const mk = async (tag: string) => { const d = await submit(pdf(tag), partnerId, { documentTypeCode: 'PARTNER_BUSINESS_REGISTRATION' }); await scanned(d.id); await doc(ops, d.id, 'start-review'); return d; };
      const first = await mk('v1'); await doc(ops, first.id, 'approve');
      const second = await mk('v2');
      expect((await doc(ops, second.id, 'approve')).status).toBe(200);
      expect((await detail(first.id)).status).toBe('superseded');
      expect((await detail(second.id)).status).toBe('approved');
      expect((await ctx.ds.query(`SELECT action FROM document_verifications WHERE partner_document_id = $1 ORDER BY occurred_at, id`, [first.id])).map((x: any) => x.action)).toContain('superseded');
    });

    it('rejection needs a reason; rejected stays rejected; concurrent approvals have one winner', async () => {
      const d = await submit(pdf('reject-me'));
      expect((await doc(ops, d.id, 'reject', {})).status).toBe(400);
      expect((await doc(ops, d.id, 'reject', { reason: 'bad' })).status).toBe(400);
      const r = await doc(ops, d.id, 'reject', { reason: 'Illegible scan, please resubmit' });
      expect(r.status).toBe(200);
      expect(r.data).toMatchObject({ status: 'rejected', rejectionReason: 'Illegible scan, please resubmit' });
      expect((await doc(ops, d.id, 'start-review')).status).toBe(409);
      const e = await submit(pdf('race-approve'));
      await scanned(e.id); await doc(ops, e.id, 'start-review');
      const rs = await Promise.all([ops, admin, ops, admin].map((w) => doc(w, e.id, 'approve')));
      expect(rs.filter((x) => x.status === 200)).toHaveLength(1);
      expect(rs.filter((x) => x.status === 409)).toHaveLength(3);
      expect((await auditRows(ctx, e.id)).filter((a: any) => a.action === 'fleet.document.approved')).toHaveLength(1);
    });

    it('review actions need a recent step-up', async () => {
      const d = await submit(pdf('stepup'));
      await scanned(d.id);
      await ctx.ds.query(`UPDATE user_sessions SET step_up_verified_at = NULL, created_at = now() - interval '3 hours' WHERE user_id = $1`, [ops.staff.userId]);
      const r = await doc(ops, d.id, 'start-review');
      expect(r.status).toBe(403); expect(r.body.error.code).toBe('STEP_UP_REQUIRED');
      expect((await detail(d.id)).status).toBe('uploaded');
      await ctx.ds.query(`UPDATE user_sessions SET step_up_verified_at = now() WHERE user_id = $1`, [ops.staff.userId]);
    });
  });

  describe('ownership, authorization and file reuse', () => {
    it('possession of ids grants nothing: wrong partner, wrong role, customers and anonymous callers are refused', async () => {
      const d = await submit(pdf('authz'));
      await scanned(d.id);
      const other = await newPartner();
      expect((await call(admin, 'GET', `/admin/partners/${other}/documents/${d.id}`)).status).toBe(404);
      expect((await call(admin, 'GET', `/admin/partners/${other}/documents/${d.id}/file`)).status).toBe(404);
      expect((await doc(ops, d.id, 'start-review', {}, other)).status).toBe(404);
      expect((await call(admin, 'GET', `/admin/partners/${other}/documents`)).data.items).toEqual([]);
      expect((await call(dispatcher, 'GET', `/admin/partners/${partnerId}/documents`)).status).toBe(403);
      expect((await call(dispatcher, 'GET', `/admin/partners/${partnerId}/documents/${d.id}/file`)).status).toBe(403);
      expect((await upload(dispatcher, partnerId, { data: pdf() })).status).toBe(403);
      expect((await upload(ops, partnerId, { data: pdf() })).status).toBe(403); // OPERATIONS reviews but has no fleet:manage
      expect((await call(ops, 'GET', `/admin/partners/${partnerId}/documents`)).status).toBe(200);
      const cust = await registerCustomer(new Client(ctx));
      expect((await call({ access: cust.access }, 'GET', `/admin/partners/${partnerId}/documents/${d.id}`)).status).toBe(403);
      expect((await upload({ access: cust.access }, partnerId, { data: pdf() })).status).toBe(403);
      expect((await new Client(ctx).get(`/admin/partners/${partnerId}/documents/${d.id}/file`)).status).toBe(401);
      expect((await call(admin, 'GET', `/admin/partners/${partnerId}/documents/not-a-uuid`)).status).toBe(400);
    });

    it('same-file reuse is refused on its own: one file can back only one document, across document tables', async () => {
      const a = await submit(pdf('reuse-only'));
      const fa = await fileOf(a.id);
      const ptype = (await ctx.ds.query(`SELECT id FROM document_types WHERE code = 'PARTNER_PAN'`))[0].id;
      const code = (e: any) => e.code;
      await expect(ctx.ds.query(`INSERT INTO fleet_partner_documents (partner_id, document_type_id, file_id) VALUES ($1,$2,$3)`, [partnerId, ptype, fa.id]).catch((e) => { throw { code: code(e) }; })).rejects.toEqual({ code: '23505' });
      const veh = await ctx.ds.query(`SELECT id FROM vehicles LIMIT 1`);
      if (veh.length) {
        const vtype = (await ctx.ds.query(`SELECT id FROM document_types WHERE code = 'VEHICLE_INSURANCE'`))[0].id;
        await expect(ctx.ds.query(`INSERT INTO vehicle_documents (vehicle_id, document_type_id, file_id, status, expires_on) VALUES ($1,$2,$3,'uploaded', CURRENT_DATE + 30)`, [veh[0].id, vtype, fa.id]).catch((e) => { throw { code: code(e) }; })).rejects.toBeDefined();
      }
    });

    it('wrong file category is refused on its own: a file of another category cannot back a document', async () => {
      const wrong = (await ctx.ds.query(`INSERT INTO stored_files (storage_provider, storage_key, original_filename, mime_type, size_bytes, sha256, category, scan_status) VALUES ('local', $1, 'x.pdf', 'application/pdf', 5, $2, 'support_attachment', 'pending') RETURNING id`, [`documents/${Math.random().toString(36).slice(2)}.pdf`, createHash('sha256').update(String(Math.random())).digest('hex')]))[0];
      const ptype = (await ctx.ds.query(`SELECT id FROM document_types WHERE code = 'PARTNER_PAN'`))[0].id;
      await expect(ctx.ds.query(`INSERT INTO fleet_partner_documents (partner_id, document_type_id, file_id) VALUES ($1,$2,$3)`, [partnerId, ptype, wrong.id])).rejects.toMatchObject({ code: '23514' });
    });

    it('the database refuses file reuse, replacement, wrong categories and unscanned review states even when the service is bypassed', async () => {
      const a = await submit(pdf('guard-a'));
      const b = await submit(pdf('guard-b'));
      const fa = await fileOf(a.id); const fb = await fileOf(b.id);
      const type = (await ctx.ds.query(`SELECT id FROM document_types WHERE code = 'PARTNER_PAN'`))[0].id;
      const fails = async (sql: string, p: unknown[] = []) => ctx.ds.query(sql, p).then(() => 'ok', (e: any) => e.code ?? e.message);
      // one file, one document (same and different document tables)
      expect(await fails(`INSERT INTO fleet_partner_documents (partner_id, document_type_id, file_id) VALUES ($1,$2,$3)`, [partnerId, type, fa.id])).toBe('23505');
      // replacing the file of an existing document is forbidden
      expect(await fails(`UPDATE fleet_partner_documents SET file_id = $2 WHERE id = $1`, [a.id, fb.id])).toBe('23514');
      // a file of the wrong category cannot back a partner document
      const wrong = (await ctx.ds.query(`INSERT INTO stored_files (storage_provider, storage_key, original_filename, mime_type, size_bytes, sha256, category, scan_status) VALUES ('local', $1, 'x.pdf', 'application/pdf', 5, $2, 'vehicle_document', 'pending') RETURNING id`, [`documents/${'0'.repeat(8)}-0000-4000-8000-${Date.now().toString().padStart(12, '0')}.pdf`, 'a'.repeat(64)]))[0];
      expect(await fails(`INSERT INTO fleet_partner_documents (partner_id, document_type_id, file_id) VALUES ($1,$2,$3)`, [partnerId, type, wrong.id])).toBe('23514');
      // under_review / approved need a clean, hash-bound scan
      expect(await fails(`UPDATE fleet_partner_documents SET status = 'under_review' WHERE id = $1`, [a.id])).toBe('23514');
      expect(await fails(`UPDATE fleet_partner_documents SET status = 'approved', reviewed_by = $2, reviewed_at = now() WHERE id = $1`, [a.id, admin.staff.userId])).toBe('23514');
      // 'clean' without evidence, bound to a different hash, or for documents marked 'skipped' is impossible
      expect(await fails(`UPDATE stored_files SET scan_status = 'clean' WHERE id = $1`, [fa.id])).toBe('23514');
      expect(await fails(`UPDATE stored_files SET scan_status = 'clean', scanned_at = now(), scanned_sha256 = $2, scan_engine = 'x' WHERE id = $1`, [fa.id, 'b'.repeat(64)])).toBe('23514');
      expect(await fails(`UPDATE stored_files SET scan_status = 'skipped' WHERE id = $1`, [fa.id])).toBe('23514');
      // identity is immutable
      expect(await fails(`UPDATE stored_files SET sha256 = $2 WHERE id = $1`, [fa.id, 'c'.repeat(64)])).toBe('23514');
      expect(await fails(`UPDATE stored_files SET storage_key = 'documents/other.pdf' WHERE id = $1`, [fa.id])).toBe('23514');
      expect(await fails(`UPDATE stored_files SET category = 'driver_document' WHERE id = $1`, [fa.id])).toBe('23514');
      // verdicts are final: clean/infected cannot be rewritten
      await scanned(a.id);
      expect(await fails(`UPDATE stored_files SET scan_status = 'pending' WHERE id = $1`, [fa.id])).toBe('23514');
      expect(await fails(`UPDATE stored_files SET scan_status = 'infected' WHERE id = $1`, [fa.id])).toBe('23514');
      expect(await fails(`UPDATE stored_files SET scanned_at = now() WHERE id = $1`, [fa.id])).toBe('23514');
      // verified needs a clean scan
      expect(await fails(`UPDATE stored_files SET verification_status = 'verified' WHERE id = $1`, [fb.id])).toBe('23514');
      expect(await fails(`UPDATE stored_files SET verification_status = 'verified' WHERE id = $1`, [fa.id])).toBe('ok');
      // after a clean scan the DB allows review
      expect(await fails(`UPDATE fleet_partner_documents SET status = 'under_review' WHERE id = $1`, [a.id])).toBe('ok');
      // a vehicle/driver table cannot adopt a partner file
      const vtype = (await ctx.ds.query(`SELECT id FROM document_types WHERE owner_type = 'vehicle' LIMIT 1`))[0].id;
      const veh = (await ctx.ds.query(`SELECT id FROM vehicles LIMIT 1`))[0];
      if (veh) expect(await fails(`INSERT INTO vehicle_documents (vehicle_id, document_type_id, file_id) VALUES ($1,$2,$3)`, [veh.id, vtype, fa.id])).toBe('23514'); // wrong file category is refused first (the guard checks category before reuse); this branch only runs once vehicles exist
    });

    it('the profile-picture files of Phase 10 keep working (skipped scans remain allowed for non-document categories)', async () => {
      const r = await ctx.ds.query(`INSERT INTO stored_files (storage_provider, storage_key, original_filename, mime_type, size_bytes, sha256, category, scan_status) VALUES ('local', $1, 'p.jpg', 'image/jpeg', 5, $2, 'profile_photo', 'skipped') RETURNING id`, [`customers/${Date.now()}-guard.jpg`, 'd'.repeat(64)]);
      expect(r).toHaveLength(1);
      await expect(ctx.ds.query(`UPDATE stored_files SET deleted_at = now() WHERE id = $1`, [r[0].id])).resolves.toBeDefined();
    });
  });

  describe('orphan handling', () => {
    const fakeStorage = (keys: { key: string; ageMin: number }[], deleted: string[]) => ({
      list: async () => ({ items: keys.map((k) => ({ key: k.key, size: 1, modifiedAt: new Date(Date.now() - k.ageMin * 60_000) })), nextCursor: null }),
      exists: async () => true,
      delete: async (k: string) => { deleted.push(k); },
    } as unknown as StorageProvider);

    it('reports untracked objects by default and deletes only untracked, old ones when explicitly told to; tracked files are never touched', async () => {
      const d = await submit(pdf('tracked'));
      const tracked = (await fileOf(d.id)).storage_key;
      const keys = [
        { key: tracked, ageMin: 100_000 },
        { key: 'documents/00000000-0000-4000-8000-0000000000aa.pdf', ageMin: 100_000 },
        { key: 'documents/00000000-0000-4000-8000-0000000000bb.pdf', ageMin: 5 },
      ];
      const del: string[] = [];
      const svc = new DocumentOrphanService(ctx.ds, ctx.app.get(DocumentConfig), fakeStorage(keys, del));
      expect(await svc.runOnce()).toMatchObject({ scanned: 3, untracked: 1, removed: 0 });
      expect(del).toEqual([]); // default mode reports only
      const svc2 = new DocumentOrphanService(ctx.ds, ctx.app.get(DocumentConfig), fakeStorage(keys, del));
      expect(await svc2.runOnce({ mode: 'delete' })).toMatchObject({ untracked: 1, removed: 1 });
      expect(del).toEqual(['documents/00000000-0000-4000-8000-0000000000aa.pdf']); // not the tracked file, not the fresh one
      expect(await svc2.runOnce({ mode: 'delete' })).toMatchObject({ removed: 1 }); // idempotent: repeating is safe
    });

    it('retired and rejected document files are tracked rows, so they are never orphan candidates', async () => {
      const d = await submit(pdf('retired'));
      await doc(ops, d.id, 'reject', { reason: 'Superseded by paper copy' });
      const key = (await fileOf(d.id)).storage_key;
      await ctx.ds.query(`UPDATE stored_files SET deleted_at = now() WHERE storage_key = $1`, [key]);
      const del: string[] = [];
      const svc = new DocumentOrphanService(ctx.ds, ctx.app.get(DocumentConfig), fakeStorage([{ key, ageMin: 100_000 }], del));
      expect(await svc.runOnce({ mode: 'delete' })).toMatchObject({ untracked: 0, removed: 0 });
      expect(del).toEqual([]);
    });
  });
});
