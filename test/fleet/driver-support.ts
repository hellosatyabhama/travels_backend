import { Client, TestCtx, registerDriver } from '../support/auth-app';
import { multipart } from '../customers/support';
import { DocumentScanService } from '../../src/modules/documents/scanning/document-scan.service';

export const pdf = (tag = '') => Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${tag} ${Math.random()}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1');
export const future = (years: number) => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() + years); return d.toISOString().slice(0, 10); };
export const past = (years: number) => future(-years);
let seq = 0;
/** A unique, fictional, valid-looking licence number (letters + digits only). */
export const licenceNo = () => `ZZ${String(Date.now()).slice(-8)}${String(++seq).padStart(4, '0')}`;

export interface DriverKit { c: Client; access: string; userId: string; driverId: string; email: string }

export async function newDriver(ctx: TestCtx): Promise<DriverKit> {
  const c = new Client(ctx);
  const d = await registerDriver(c);
  if (d.r.status !== 201) throw new Error(`driver registration failed: ${d.r.status}`);
  const profile = (await ctx.ds.query(`SELECT id FROM driver_profiles WHERE user_id = $1`, [d.userId]))[0];
  return { c, access: d.access, userId: d.userId, driverId: profile.id, email: d.email };
}

export async function uploadDriverDoc(ctx: TestCtx, d: DriverKit, code: string, fields: Record<string, string> = {}, data = pdf(code)) {
  const parts: Parameters<typeof multipart>[0] = [{ name: 'documentTypeCode', data: code }, ...Object.entries(fields).map(([name, v]) => ({ name, data: v })), { name: 'file', filename: 'doc.pdf', type: 'application/pdf', data }];
  const m = multipart(parts);
  const res = await ctx.app.inject({ method: 'POST', url: '/v1/driver/documents', headers: { authorization: `Bearer ${d.access}`, 'content-type': m.contentType, 'x-forwarded-for': d.c.ip }, payload: m.body });
  let body: any; try { body = res.json(); } catch { body = res.body; }
  return { status: res.statusCode, body, data: body?.data };
}

export const submitLicence = (d: DriverKit, over: Record<string, unknown> = {}) =>
  d.c.call('PUT', '/driver/licence', { token: d.access, body: { licenceNumber: licenceNo(), licenceClass: 'LMV', issuedOn: past(3), validUntil: future(5), ...over } });

/** Licence + both required documents uploaded + submitted for review. Returns the document ids by type. */
export async function submitForReview(ctx: TestCtx, d: DriverKit, opts: { licence?: Record<string, unknown> } = {}) {
  const l = await submitLicence(d, opts.licence);
  if (l.status !== 200) throw new Error(`licence failed ${l.status} ${JSON.stringify(l.body)}`);
  const lic = await uploadDriverDoc(ctx, d, 'DRIVER_LICENCE', { expiresOn: future(5), issuedOn: past(3) });
  const idn = await uploadDriverDoc(ctx, d, 'DRIVER_IDENTITY');
  if (lic.status !== 201 || idn.status !== 201) throw new Error('document upload failed');
  const s = await d.c.post('/driver/onboarding/submit', {}, d.access);
  if (s.status !== 200) throw new Error(`submit failed ${s.status} ${JSON.stringify(s.body)}`);
  return { licenceDocId: lic.data.id as string, identityDocId: idn.data.id as string };
}

export async function cleanScanDriverDoc(ctx: TestCtx, docId: string) {
  const f = (await ctx.ds.query(`SELECT file_id FROM driver_documents WHERE id = $1`, [docId]))[0];
  await ctx.app.get(DocumentScanService).scanFile(f.file_id);
}

/** Staff review of a driver document through the real admin routes: scan clean, start review, approve. */
export async function approveDocViaAdmin(ctx: TestCtx, staff: { access: string }, driverId: string, docId: string) {
  await cleanScanDriverDoc(ctx, docId);
  const c = new Client(ctx);
  const a = await c.call('POST', `/admin/drivers/${driverId}/documents/${docId}/start-review`, { token: staff.access, body: {} });
  if (a.status !== 200) throw new Error(`start-review ${a.status} ${JSON.stringify(a.body)}`);
  const b = await c.call('POST', `/admin/drivers/${driverId}/documents/${docId}/approve`, { token: staff.access, body: {} });
  if (b.status !== 200) throw new Error(`approve ${b.status} ${JSON.stringify(b.body)}`);
}

/** A driver submitted for review with both documents approved by staff, not yet approved as a driver. */
export async function reviewedDriver(ctx: TestCtx, staff: { access: string }) {
  const d = await newDriver(ctx);
  const docs = await submitForReview(ctx, d);
  await approveDocViaAdmin(ctx, staff, d.driverId, docs.licenceDocId);
  await approveDocViaAdmin(ctx, staff, d.driverId, docs.identityDocId);
  return { d, docs };
}
