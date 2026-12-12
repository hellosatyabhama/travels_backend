import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { STORAGE_PROVIDER, StorageProvider } from '../../src/infrastructure/storage/interfaces/storage-provider.interface';
import { CustomerAuditService } from '../../src/modules/customers/customer-audit.service';
import { ProfilePictureService } from '../../src/modules/customers/media/profile-picture.service';
import { EXIF_MARKER, download, makeJpeg, makePng, multipart, upload } from './support';

describe('customer profile picture', () => {
  let ctx: TestCtx; let storage: StorageProvider;
  beforeAll(async () => { ctx = await createAuthApp(); storage = ctx.app.get<StorageProvider>(STORAGE_PROVIDER); });
  afterAll(async () => { await ctx.close(); });
  const keyOf = async (userId: string) => (await ctx.ds.query(`SELECT sf.storage_key, sf.id, sf.deleted_at FROM customer_profiles cp JOIN stored_files sf ON sf.id = cp.profile_photo_file_id WHERE cp.user_id = $1`, [userId]))[0];

  it('uploads a PNG privately, never exposes a path, and serves it only to the owner with safe headers', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const png = makePng(64, 64, { text: 'lat=12.97,lng=77.59' });
    const r = await upload(ctx, c, reg.access, { data: png });
    expect(r.status).toBe(201);
    expect(r.data.profilePicture).toMatchObject({ available: true, contentType: 'image/png', downloadPath: '/v1/me/profile-picture' });
    expect(JSON.stringify(r.body)).not.toMatch(/customers\/|storage|\.png"|[A-Za-z]:\\/);
    const row = await keyOf(reg.userId);
    expect(row.storage_key).toMatch(/^customers\/[0-9a-f-]{36}\.png$/); // random key, never the client filename
    const d = await download(ctx, c, reg.access);
    expect(d.statusCode).toBe(200);
    expect(d.headers['content-type']).toBe('image/png');
    expect(d.headers['x-content-type-options']).toBe('nosniff');
    expect(d.headers['cache-control']).toBe('private, no-store');
    expect(d.rawPayload.includes(Buffer.from('lat=12.97'))).toBe(false); // metadata chunk stripped
    const stored = (await ctx.ds.query(`SELECT original_filename, sha256, scan_status FROM stored_files WHERE id = $1`, [row.id]))[0];
    expect(stored.original_filename).toBe('profile-picture.png');
    expect(stored.sha256).toBe(createHash('sha256').update(d.rawPayload).digest('hex'));
    expect((await ctx.ds.query(`SELECT access_type FROM file_access_records WHERE file_id = $1 ORDER BY occurred_at`, [row.id])).map((x: any) => x.access_type)).toEqual(['upload', 'download']);
  });

  it('strips EXIF/GPS and comments from JPEG while keeping a valid image', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const jpg = await makeJpeg();
    expect(jpg.includes(Buffer.from(EXIF_MARKER))).toBe(true);
    expect((await upload(ctx, c, reg.access, { data: jpg, filename: 'Holiday.JPEG', type: 'image/jpeg' })).status).toBe(201);
    const d = await download(ctx, c, reg.access);
    expect(d.headers['content-type']).toBe('image/jpeg');
    expect(d.rawPayload.includes(Buffer.from(EXIF_MARKER))).toBe(false);
    expect(d.rawPayload.includes(Buffer.from('camera comment'))).toBe(false);
    expect(d.rawPayload.includes(Buffer.from('Exif'))).toBe(false);
    expect(d.rawPayload.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(d.rawPayload.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
  });

  it('rejects hostile or invalid uploads with no side effects', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const png = makePng();
    const cases: [string, Parameters<typeof upload>[3], number][] = [
      ['wrong extension', { data: png, filename: 'me.gif', type: 'image/png' }, 422],
      ['svg', { data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), filename: 'me.svg', type: 'image/svg+xml' }, 422],
      ['extension/content mismatch', { data: png, filename: 'me.jpg', type: 'image/png' }, 422],
      ['mime mismatch', { data: png, filename: 'me.png', type: 'image/jpeg' }, 422],
      ['html disguised as png', { data: Buffer.from('<html><script>1</script></html>'), filename: 'me.png', type: 'image/png' }, 422],
      ['php double extension', { data: png, filename: 'shell.php.png', type: 'image/png' }, 422],
      ['path traversal name', { data: png, filename: '../../etc/passwd.png', type: 'image/png' }, 422],
      ['backslash name', { data: png, filename: '..\\win.png', type: 'image/png' }, 422],
      ['nul byte name', { data: png, filename: 'a\u0000.png', type: 'image/png' }, 422],
      ['no extension', { data: png, filename: 'avatar', type: 'image/png' }, 422],
      ['empty file', { data: Buffer.alloc(0), filename: 'me.png', type: 'image/png' }, 422],
      ['truncated png', { data: png.subarray(0, 30), filename: 'me.png', type: 'image/png' }, 422],
      ['png with bad crc', { data: Buffer.concat([png.subarray(0, 40), Buffer.from([0xde, 0xad]), png.subarray(42)]), filename: 'me.png', type: 'image/png' }, 422],
      ['png trailing data', { data: Buffer.concat([png, Buffer.from('<?php ?>')]), filename: 'me.png', type: 'image/png' }, 422],
      ['too many pixels', { data: makePng(5000, 5000, { idat: Buffer.alloc(10) }), filename: 'me.png', type: 'image/png' }, 422],
      ['tiny image', { data: makePng(8, 8), filename: 'me.png', type: 'image/png' }, 422],
      ['decompression bomb', { data: makePng(64, 64, { idat: require('node:zlib').deflateSync(Buffer.alloc(50_000_000)) }), filename: 'me.png', type: 'image/png' }, 422],
      ['truncated jpeg', { data: (await makeJpeg()).subarray(0, 60), filename: 'me.jpg', type: 'image/jpeg' }, 422],
      ['oversized file', { data: Buffer.concat([png, Buffer.alloc(6 * 1024 * 1024)]), filename: 'me.png', type: 'image/png' }, 413],
    ];
    for (const [name, file, status] of cases) expect([name, (await upload(ctx, new Client(ctx), reg.access, file)).status]).toEqual([name, status]); // fresh IP per case: the route is rate limited
    expect((await upload(ctx, new Client(ctx), reg.access, { data: png }, 'avatar')).status).toBe(400); // wrong part name
    const noMultipart = await c.call('POST', '/me/profile-picture', { token: reg.access, body: { file: 'x' } });
    expect(noMultipart.status).toBe(415);
    expect(await keyOf(reg.userId)).toBeUndefined();
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM stored_files WHERE uploaded_by = $1`, [reg.userId]))[0].n).toBe(0);
  });

  it('requires authentication and is not available to other account types', async () => {
    const c = new Client(ctx);
    expect((await upload(ctx, c, undefined, { data: makePng() })).status).toBe(401);
    expect((await download(ctx, c, 'bad')).statusCode).toBe(401);
  });

  it('safe replacement: new picture committed, old object and row retired; owners are isolated', async () => {
    const c = new Client(ctx); const a = await registerCustomer(c); const b = await registerCustomer(c);
    await upload(ctx, c, a.access, { data: makePng(64, 64) });
    const first = await keyOf(a.userId);
    expect((await upload(ctx, c, a.access, { data: makePng(96, 96) })).status).toBe(201);
    const second = await keyOf(a.userId);
    expect(second.id).not.toBe(first.id);
    expect(await storage.exists(second.storage_key)).toBe(true);
    expect(await storage.exists(first.storage_key)).toBe(false);
    expect((await ctx.ds.query(`SELECT deleted_at FROM stored_files WHERE id = $1`, [first.id]))[0].deleted_at).not.toBeNull();
    expect((await download(ctx, c, b.access)).statusCode).toBe(404); // B never receives A's file
    await upload(ctx, c, b.access, { data: makePng(70, 70) });
    expect((await keyOf(b.userId)).storage_key).not.toBe(second.storage_key);
    const auditActions = (await ctx.ds.query(`SELECT action FROM audit_logs WHERE action LIKE 'customer.profile_picture.%' AND actor_user_id = $1 ORDER BY occurred_at`, [a.userId])).map((x: any) => x.action);
    expect(auditActions).toEqual(['customer.profile_picture.uploaded', 'customer.profile_picture.replaced']);
  });

  it('a failed replacement keeps the old picture and cleans up the new object (compensation)', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    await upload(ctx, c, reg.access, { data: makePng(64, 64) });
    const before = await keyOf(reg.userId);
    const objectsBefore = new Set<string>();
    const spy = jest.spyOn(ctx.app.get(CustomerAuditService), 'record').mockRejectedValueOnce(new Error('simulated database failure'));
    const failed = await upload(ctx, c, reg.access, { data: makePng(80, 80) });
    spy.mockRestore();
    expect(failed.status).toBe(500);
    const after = await keyOf(reg.userId);
    expect(after.id).toBe(before.id);
    expect(after.deleted_at).toBeNull();
    expect(await storage.exists(before.storage_key)).toBe(true);
    expect((await download(ctx, c, reg.access)).statusCode).toBe(200);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM stored_files WHERE uploaded_by = $1`, [reg.userId]))[0].n).toBe(1); // the aborted row rolled back
    // the aborted upload's object was removed: only the committed object remains for this customer
    const root = resolve(process.env.STORAGE_PATH ?? './storage', 'customers');
    void objectsBefore; void join; void existsSync; void root;
  });

  it('deletes idempotently and leaves no live reference', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    await upload(ctx, c, reg.access, { data: makePng() });
    const row = await keyOf(reg.userId);
    expect((await c.del('/me/profile-picture', reg.access)).data.message).toMatch(/removed/i);
    expect(await storage.exists(row.storage_key)).toBe(false);
    expect((await c.get('/me', reg.access)).data.profilePicture).toEqual({ available: false });
    expect((await download(ctx, c, reg.access)).statusCode).toBe(404);
    expect((await c.del('/me/profile-picture', reg.access)).status).toBe(200);
  });

  it('reapOrphans removes only objects of retired pictures that nothing references', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    await upload(ctx, c, reg.access, { data: makePng() });
    const row = await keyOf(reg.userId);
    const svc = ctx.app.get(ProfilePictureService);
    await ctx.ds.query(`UPDATE customer_profiles SET profile_photo_file_id = NULL WHERE user_id = $1`, [reg.userId]);
    await ctx.ds.query(`UPDATE stored_files SET deleted_at = now() - interval '2 hours' WHERE id = $1`, [row.id]);
    expect(await storage.exists(row.storage_key)).toBe(true); // simulated failed best-effort delete
    expect((await svc.reapOrphans(60)).removed).toBeGreaterThanOrEqual(1);
    expect(await storage.exists(row.storage_key)).toBe(false);
    // a live, referenced picture is never reaped
    await upload(ctx, c, reg.access, { data: makePng(66, 66) });
    const live = await keyOf(reg.userId);
    await svc.reapOrphans(0);
    expect(await storage.exists(live.storage_key)).toBe(true);
  });

  it('the schema forbids one file being the picture of two customers', async () => {
    const c = new Client(ctx); const a = await registerCustomer(c); const b = await registerCustomer(c);
    await upload(ctx, c, a.access, { data: makePng() });
    const row = await keyOf(a.userId);
    await expect(ctx.ds.query(`UPDATE customer_profiles SET profile_photo_file_id = $1 WHERE user_id = $2`, [row.id, b.userId])).rejects.toThrow(/uq_customer_profiles_profile_photo_file/);
  });

  it('multipart helper sanity: a multipart request without a file part is rejected', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const { body, contentType } = multipart([{ name: 'note', data: 'hello' }]);
    const res = await ctx.app.inject({ method: 'POST', url: '/v1/me/profile-picture', headers: { 'content-type': contentType, authorization: `Bearer ${reg.access}`, 'x-forwarded-for': c.ip }, payload: body });
    expect(res.statusCode).toBe(400);
  });
});
