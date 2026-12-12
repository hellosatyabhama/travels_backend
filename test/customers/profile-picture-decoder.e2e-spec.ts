import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { STORAGE_PROVIDER, StorageProvider } from '../../src/infrastructure/storage/interfaces/storage-provider.interface';
import { CustomerAuditService } from '../../src/modules/customers/customer-audit.service';
import { EXIF_MARKER, corruptMiddle, download, makeJpeg, makeRealPng, upload } from './support';

describe('profile picture: decoding and re-encoding through the API', () => {
  let ctx: TestCtx; let storage: StorageProvider;
  beforeAll(async () => { ctx = await createAuthApp(); storage = ctx.app.get<StorageProvider>(STORAGE_PROVIDER); });
  afterAll(async () => { await ctx.close(); });
  const row = async (userId: string) => (await ctx.ds.query(`SELECT sf.id, sf.storage_key, sf.sha256, sf.size_bytes, sf.scan_status, sf.metadata FROM customer_profiles cp JOIN stored_files sf ON sf.id = cp.profile_photo_file_id WHERE cp.user_id = $1 AND sf.deleted_at IS NULL`, [userId]))[0];
  const liveCount = async () => (await ctx.ds.query(`SELECT count(*)::int AS n FROM stored_files WHERE category = 'profile_photo' AND deleted_at IS NULL`))[0].n;

  it('stores only the sanitised re-encoding, never the upload; GPS/EXIF are gone; scan status stays truthful', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const src = await makeJpeg(120, 90, { exif: true, noise: true });
    expect(src.includes(Buffer.from(EXIF_MARKER))).toBe(true);
    const r = await upload(ctx, c, reg.access, { data: src, filename: 'cam.jpg', type: 'image/jpeg' });
    expect(r.status).toBe(201);
    const stored = await row(reg.userId);
    const bytes = await storage.read(stored.storage_key);
    expect(bytes.equals(src)).toBe(false);
    expect(bytes.includes(Buffer.from(EXIF_MARKER))).toBe(false);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(stored.sha256);
    const meta = await sharp(bytes).metadata();
    expect([meta.format, meta.width, meta.height, meta.exif]).toEqual(['jpeg', 120, 90, undefined]);
    expect(stored.scan_status).toBe('skipped'); // re-encoding is not malware scanning
    expect(stored.metadata).toMatchObject({ metadataStripped: true, reencoded: true, width: 120, height: 90 });
  });

  it('applies EXIF orientation and serves a correctly rotated picture', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    expect((await upload(ctx, c, reg.access, { data: await makeJpeg(100, 50, { orientation: 6, exif: false }), filename: 'r.jpg', type: 'image/jpeg' })).status).toBe(201);
    const d = await download(ctx, c, reg.access);
    const m = await sharp(d.rawPayload).metadata();
    expect([m.width, m.height, m.orientation ?? 1]).toEqual([50, 100, 1]);
    expect((await row(reg.userId)).metadata).toMatchObject({ width: 50, height: 100 });
  });

  it('accepts a real PNG with EXIF and serves a metadata-free PNG', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const src = await makeRealPng(64, 64, { exif: true, alpha: true });
    expect(src.includes(Buffer.from(EXIF_MARKER))).toBe(true);
    expect((await upload(ctx, c, reg.access, { data: src })).status).toBe(201);
    const d = await download(ctx, c, reg.access);
    expect(d.headers['content-type']).toBe('image/png');
    expect(d.rawPayload.includes(Buffer.from(EXIF_MARKER))).toBe(false);
    expect((await sharp(d.rawPayload).metadata()).format).toBe('png');
  });

  it('rejects damaged, truncated and unsupported images, leaves the existing picture and stores nothing', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    expect((await upload(ctx, c, reg.access, { data: await makeRealPng(64, 64) })).status).toBe(201);
    const keep = await row(reg.userId);
    const before = await liveCount();
    const noisy = await makeJpeg(200, 200, { exif: false, noise: true });
    const cut = Buffer.concat([noisy.subarray(0, Math.floor(noisy.length / 2)), Buffer.from([0xff, 0xd9])]);
    const cases: [string, Buffer, string, string][] = [
      ['corrupted pixel data', corruptMiddle(noisy, 0.3), 'x.jpg', 'image/jpeg'],
      ['scan ends early', cut, 'x.jpg', 'image/jpeg'],
      ['truncated file', noisy.subarray(0, noisy.length - 50), 'x.jpg', 'image/jpeg'],
      ['webp', await sharp({ create: { width: 64, height: 64, channels: 3, background: '#123456' } }).webp().toBuffer(), 'x.jpg', 'image/webp'],
      ['gif', await sharp({ create: { width: 64, height: 64, channels: 3, background: '#123456' } }).gif().toBuffer(), 'x.png', 'image/gif'],
      ['tall png beyond side limit', await sharp({ create: { width: 40, height: 4097, channels: 3, background: '#000' } }).png().toBuffer(), 'x.png', 'image/png'],
      ['pixel count beyond limit', await sharp({ create: { width: 4096, height: 4000, channels: 3, background: '#000' } }).png().toBuffer(), 'x.png', 'image/png'],
    ];
    for (const [label, data, filename, type] of cases) {
      const r = await upload(ctx, new Client(ctx), reg.access, { data, filename, type });
      expect([label, r.status]).toEqual([label, 422]);
    }
    expect((await row(reg.userId)).id).toBe(keep.id);
    expect(await liveCount()).toBe(before);
    expect(await storage.exists(keep.storage_key)).toBe(true);
  });

  it('a storage failure leaves the existing picture intact and creates no database row', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    await upload(ctx, c, reg.access, { data: await makeRealPng(64, 64) });
    const keep = await row(reg.userId);
    const rows = (await ctx.ds.query(`SELECT count(*)::int AS n FROM stored_files WHERE uploaded_by = $1`, [reg.userId]))[0].n;
    const spy = jest.spyOn(storage, 'store').mockRejectedValueOnce(new Error('disk full'));
    const r = await upload(ctx, new Client(ctx), reg.access, { data: await makeRealPng(80, 80) });
    spy.mockRestore();
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toMatch(/disk full|customers\//);
    expect((await row(reg.userId)).id).toBe(keep.id);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM stored_files WHERE uploaded_by = $1`, [reg.userId]))[0].n).toBe(rows);
    expect((await download(ctx, c, reg.access)).statusCode).toBe(200);
  });

  it('a database failure after the sanitised object was written removes that object and keeps the old picture', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    await upload(ctx, c, reg.access, { data: await makeRealPng(64, 64) });
    const keep = await row(reg.userId);
    const storeSpy = jest.spyOn(storage, 'store');
    const audit = jest.spyOn(ctx.app.get(CustomerAuditService), 'record').mockRejectedValueOnce(new Error('db down'));
    const r = await upload(ctx, new Client(ctx), reg.access, { data: await makeJpeg(70, 70, { exif: true }), filename: 'n.jpg', type: 'image/jpeg' });
    audit.mockRestore();
    expect(r.status).toBe(500);
    const written = await storeSpy.mock.results[0].value;
    storeSpy.mockRestore();
    expect(await storage.exists(written.key)).toBe(false); // compensation
    expect((await row(reg.userId)).id).toBe(keep.id);
    expect(await storage.exists(keep.storage_key)).toBe(true);
  });

  it('unauthenticated uploads are refused before any decoding', async () => {
    const c = new Client(ctx);
    const r = await upload(ctx, c, undefined, { data: await makeRealPng(64, 64) });
    expect(r.status).toBe(401);
  });

  it('concurrent uploads of heavy images are bounded: all finish, none exceed the 503 queue limit', async () => {
    const big = await makeJpeg(1200, 1200, { exif: false, noise: true });
    const regs = await Promise.all([1, 2, 3, 4].map(() => registerCustomer(new Client(ctx))));
    const results = await Promise.all(regs.map((r) => upload(ctx, new Client(ctx), r.access, { data: big, filename: 'big.jpg', type: 'image/jpeg' })));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
  });
});
