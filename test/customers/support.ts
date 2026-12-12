import { randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { DbFactory } from '../../src/database/factories/db-factory';
import { Client, TestCtx, createStaff, registerCustomer, staffLogin } from '../support/auth-app';

export function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** A genuine, decodable RGBA PNG (solid colour) with an optional tEXt chunk that must be stripped. */
export function makePng(w = 64, h = 64, opts: { text?: string; idat?: Buffer } = {}): Buffer {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 4, 0x7f)]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr)];
  if (opts.text) parts.push(pngChunk('tEXt', Buffer.from(`GPS\0${opts.text}`)));
  parts.push(pngChunk('IDAT', opts.idat ?? deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

export const EXIF_MARKER = 'GPSLatitude-SECRET-EXIF';

/** A genuine, fully decodable JPEG. Optionally carries EXIF (a searchable marker + GPS tags) and an EXIF orientation. */
export async function makeJpeg(w = 64, h = 64, opts: { exif?: boolean; orientation?: number; noise?: boolean; quality?: number } = {}): Promise<Buffer> {
  const exif = opts.exif ?? true;
  const base = sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 30, b: 30 }, ...(opts.noise ? { noise: { type: 'gaussian' as const, mean: 128, sigma: 60 } } : {}) } }).jpeg({ quality: opts.quality ?? 90 });
  let p = base;
  if (exif) p = p.withExif({ IFD0: { ImageDescription: EXIF_MARKER, Copyright: 'camera comment' }, IFD3: { GPSLatitudeRef: 'N', GPSLongitudeRef: 'E' } });
  if (opts.orientation) p = p.withMetadata({ orientation: opts.orientation });
  return p.toBuffer();
}

/** A genuine PNG built by the encoder (optionally with an eXIf chunk and noise so that it does not compress away). */
export async function makeRealPng(w = 64, h = 64, opts: { exif?: boolean; noise?: boolean; alpha?: boolean } = {}): Promise<Buffer> {
  let p = sharp({ create: { width: w, height: h, channels: opts.alpha ? 4 : 3, background: { r: 20, g: 120, b: 220, alpha: 0.5 }, ...(opts.noise ? { noise: { type: 'gaussian' as const, mean: 128, sigma: 60 } } : {}) } }).png();
  if (opts.exif) p = p.withExif({ IFD0: { ImageDescription: EXIF_MARKER } });
  return p.toBuffer();
}

/** Flips a block of bytes in the middle of a file so that the container stays intact but the pixel data is damaged. */
export function corruptMiddle(buf: Buffer, fraction = 0.3): Buffer {
  const out = Buffer.from(buf);
  const start = Math.floor(out.length * 0.35); const end = Math.min(out.length - 4, start + Math.floor(out.length * fraction));
  for (let i = start; i < end; i++) out[i] = (out[i] ^ 0xa5) & 0xff;
  return out;
}

export function multipart(parts: { name: string; filename?: string; type?: string; data: Buffer | string }[]): { body: Buffer; contentType: string } {
  const boundary = `----t${randomUUID().replace(/-/g, '')}`;
  const chunks: Buffer[] = [];
  for (const p of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"${p.filename !== undefined ? `; filename="${p.filename}"` : ''}\r\n${p.type ? `Content-Type: ${p.type}\r\n` : ''}\r\n`), Buffer.isBuffer(p.data) ? p.data : Buffer.from(p.data), Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

export async function upload(ctx: TestCtx, c: Client, token: string | undefined, file: { data: Buffer; filename?: string; type?: string }, fieldName = 'file') {
  const { body, contentType } = multipart([{ name: fieldName, filename: file.filename ?? 'me.png', type: file.type ?? 'image/png', data: file.data }]);
  const res = await ctx.app.inject({ method: 'POST', url: '/v1/me/profile-picture', headers: { 'content-type': contentType, 'x-forwarded-for': c.ip, ...(token ? { authorization: `Bearer ${token}` } : {}) }, payload: body });
  let json: any = null; try { json = res.json(); } catch { /* binary */ }
  return { status: res.statusCode, body: json, data: json?.data };
}

export async function download(ctx: TestCtx, c: Client, token: string) {
  return ctx.app.inject({ method: 'GET', url: '/v1/me/profile-picture', headers: { 'x-forwarded-for': c.ip, authorization: `Bearer ${token}` } });
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
export const randLang = () => `${LETTERS[Math.floor(Math.random() * 26)]}${LETTERS[Math.floor(Math.random() * 26)]}`;

/** Controlled legal-document fixtures. The API never fabricates legal text; tests insert clearly fictional rows. */
export async function publishDoc(ctx: TestCtx, docType: string, over: { version?: string; language?: string; status?: string; from?: string; until?: string | null } = {}): Promise<{ id: string; language: string }> {
  const version = over.version ?? `t${randomUUID().slice(0, 6)}`;
  const language = over.language ?? randLang();
  const status = over.status ?? 'published';
  const r = await ctx.ds.query(
    `INSERT INTO legal_documents (doc_type, version, language, title, content, status, effective_from, effective_until, published_at)
     VALUES ($1,$2,$3,$4,$5,$6, COALESCE($7::timestamptz, now() - interval '1 day'), $8, CASE WHEN $6 = 'published' THEN now() ELSE NULL END) RETURNING id`,
    [docType, version, language, `Fictional ${docType} ${version}`, 'FICTIONAL TEST TEXT - not legal content', status, over.from ?? null, over.until ?? null]);
  return { id: r[0].id, language };
}

export async function customerWithSession(ctx: TestCtx, c = new Client(ctx)) {
  const reg = await registerCustomer(c);
  return { c, ...reg };
}

export async function setStepUp(ctx: TestCtx, userId: string): Promise<void> {
  await ctx.ds.query(`UPDATE user_sessions SET step_up_verified_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
}

export async function staffToken(ctx: TestCtx, role = 'SUPER_ADMIN') {
  const c = new Client(ctx);
  const staff = await createStaff(ctx, role);
  const s = await staffLogin(ctx, c, staff);
  await setStepUp(ctx, staff.userId);
  return { c, staff, access: s.access };
}

/** Creates a quote + booking chain for a customer inside one transaction (the schema checks fare totals at commit). */
export async function makeBooking(ctx: TestCtx, userId: string, customerId: string, patch: { bookingStatus?: string; paymentStatus?: string } = {}): Promise<string> {
  return ctx.ds.transaction(async (m) => {
    const f = new DbFactory(m);
    const quote = await f.quote({ userId });
    const id = await f.booking({ customerId, quote });
    if (patch.bookingStatus === 'completed') await m.query(`UPDATE bookings SET booking_status = 'confirmed', confirmed_at = now() WHERE id = $1`, [id]);
    return id;
  });
}
