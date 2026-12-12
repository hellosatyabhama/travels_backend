import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { utimes, writeFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { STORAGE_PROVIDER, StorageProvider } from '../../src/infrastructure/storage/interfaces/storage-provider.interface';
import { ProfilePictureService } from '../../src/modules/customers/media/profile-picture.service';
import { CleanupOptions, ProfilePictureCleanupService } from '../../src/modules/customers/media/profile-picture-cleanup.service';
import { CustomerAuditService } from '../../src/modules/customers/customer-audit.service';
import { download, makePng, upload } from './support';

const BIG: Partial<CleanupOptions> = { graceMinutes: 60, batchSize: 1000, maxBatches: 50 };

describe('scheduled profile picture cleanup', () => {
  let ctx: TestCtx; let storage: StorageProvider; let svc: ProfilePictureCleanupService; let root: string;
  beforeAll(async () => {
    ctx = await createAuthApp();
    storage = ctx.app.get<StorageProvider>(STORAGE_PROVIDER);
    svc = ctx.app.get(ProfilePictureCleanupService);
    root = resolve(ctx.app.get(ConfigService).get<string>('STORAGE_PATH', './storage'));
  });
  afterAll(async () => { await ctx.close(); });
  beforeEach(() => { (svc as any).listCursor = null; (svc as any).danglingCursor = '00000000-0000-0000-0000-000000000000'; (svc as any).failures = 0; (svc as any).backoffUntil = 0; });

  const age = (key: string, minutes: number) => { const t = new Date(Date.now() - minutes * 60_000); return utimes(resolve(root, key), t, t); };
  const orphan = async (category: 'customers' | 'documents' = 'customers') => (await storage.store({ category, originalName: 'x.png', mimeType: 'image/png', buffer: makePng(40, 40) })).key;
  const rowOf = async (userId: string) => (await ctx.ds.query(`SELECT sf.id, sf.storage_key FROM customer_profiles cp JOIN stored_files sf ON sf.id = cp.profile_photo_file_id WHERE cp.user_id = $1`, [userId]))[0];

  it('is disabled unless configured, and schedules only when enabled', () => {
    expect((svc as any).timer).toBeUndefined();
    const cfg = { get: (k: string, d?: unknown) => ({ PROFILE_PICTURE_CLEANUP_ENABLED: true, PROFILE_PICTURE_CLEANUP_INTERVAL_MINUTES: 60 } as Record<string, unknown>)[k] ?? d } as unknown as ConfigService;
    const s = new ProfilePictureCleanupService(ctx.ds, cfg, ctx.app.get(ProfilePictureService), ctx.app.get(CustomerAuditService), storage);
    s.onModuleInit();
    expect((s as any).timer).toBeDefined();
    return s.onModuleDestroy();
  });

  it('removes orphaned objects (no row) only after the grace period', async () => {
    const key = await orphan();
    let r = await svc.runOnce(BIG);
    expect(await storage.exists(key)).toBe(true); // fresh: an upload may still be about to commit its row
    await age(key, 30);
    r = await svc.runOnce(BIG);
    expect(await storage.exists(key)).toBe(true); // still inside the 60 minute grace
    await age(key, 120);
    r = await svc.runOnce(BIG);
    expect(await storage.exists(key)).toBe(false);
    expect(r.untrackedObjectsRemoved).toBeGreaterThanOrEqual(1);
    expect(r.skipped).toBeUndefined();
  });

  it('never removes objects referenced by a live or retired row, however old', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    await upload(ctx, c, reg.access, { data: makePng(64, 64) });
    const live = await rowOf(reg.userId);
    await age(live.storage_key, 60 * 24 * 30);
    // a retired (soft-deleted) row that is still inside the grace period keeps its object too
    const recent = await orphan();
    const rec = (await ctx.ds.query(`INSERT INTO stored_files (storage_provider, storage_key, original_filename, mime_type, size_bytes, sha256, category, scan_status, deleted_at) VALUES ('local',$1,'profile-picture.png','image/png',10,$2,'profile_photo','skipped', now() - interval '5 minutes') RETURNING id`, [recent, 'a'.repeat(64)]))[0];
    await age(recent, 600);
    await svc.runOnce(BIG);
    expect(await storage.exists(live.storage_key)).toBe(true);
    expect(await storage.exists(recent)).toBe(true);
    expect((await download(ctx, c, reg.access)).statusCode).toBe(200);
    await ctx.ds.query(`DELETE FROM stored_files WHERE id = $1`, [rec.id]);
  });

  it('removes the object of a retired picture after grace, is idempotent and marks the row so it is not re-selected', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    await upload(ctx, c, reg.access, { data: makePng(64, 64) });
    const row = await rowOf(reg.userId);
    await ctx.ds.query(`UPDATE customer_profiles SET profile_photo_file_id = NULL WHERE user_id = $1`, [reg.userId]);
    await ctx.ds.query(`UPDATE stored_files SET deleted_at = now() - interval '3 hours' WHERE id = $1`, [row.id]);
    const first = await svc.runOnce(BIG);
    expect(first.retiredObjectsRemoved).toBeGreaterThanOrEqual(1);
    expect(await storage.exists(row.storage_key)).toBe(false);
    expect((await ctx.ds.query(`SELECT metadata ? 'objectPurgedAt' AS purged FROM stored_files WHERE id = $1`, [row.id]))[0].purged).toBe(true);
    const second = await svc.runOnce(BIG);
    expect(second.retiredObjectsRemoved).toBe(0);
    expect(second.errors).toBe(0);
  });

  it('a retired row whose object is already gone is simply marked (missing file handling)', async () => {
    const key = await orphan();
    const id = (await ctx.ds.query(`INSERT INTO stored_files (storage_provider, storage_key, original_filename, mime_type, size_bytes, sha256, category, scan_status, deleted_at) VALUES ('local',$1,'profile-picture.png','image/png',10,$2,'profile_photo','skipped', now() - interval '3 hours') RETURNING id`, [key, 'b'.repeat(64)]))[0].id;
    await storage.delete(key);
    const r = await svc.runOnce(BIG);
    expect(r.errors).toBe(0);
    expect((await ctx.ds.query(`SELECT metadata ? 'objectPurgedAt' AS purged FROM stored_files WHERE id = $1`, [id]))[0].purged).toBe(true);
  });

  it('does not touch other storage categories or files with unexpected names', async () => {
    const other = await orphan('documents'); await age(other, 60 * 24 * 7);
    const stray = resolve(root, 'customers', 'notes.txt'); await writeFile(stray, 'keep me');
    const strayPng = resolve(root, 'customers', 'not-a-uuid.png'); await writeFile(strayPng, 'keep me too');
    const oldDate = new Date(Date.now() - 7 * 864e5);
    await utimes(stray, oldDate, oldDate); await utimes(strayPng, oldDate, oldDate);
    try {
      await svc.runOnce(BIG);
      expect(await storage.exists(other)).toBe(true);
      expect((await import('node:fs')).existsSync(stray)).toBe(true);
      expect((await import('node:fs')).existsSync(strayPng)).toBe(true);
    } finally {
      await storage.delete(other); await rm(stray, { force: true }); await rm(strayPng, { force: true });
    }
  });

  it('a concurrent upload is never broken by cleanup: the object it just wrote survives until its row exists', async () => {
    const clients = await Promise.all([1, 2, 3, 4, 5].map(async () => { const c = new Client(ctx); return { c, reg: await registerCustomer(c) }; }));
    const uploads = Promise.all(clients.map(({ c, reg }, i) => upload(ctx, c, reg.access, { data: makePng(64 + i, 64 + i) })));
    const runs = Promise.all([svc.runOnce(BIG), svc.runOnce(BIG), svc.runOnce(BIG)]);
    const [ups] = await Promise.all([uploads, runs]);
    expect(ups.map((u) => u.status)).toEqual([201, 201, 201, 201, 201]);
    for (const { c, reg } of clients) expect((await download(ctx, c, reg.access)).statusCode).toBe(200);
  });

  it('only one instance cleans at a time (advisory lock); a locked run changes nothing', async () => {
    const key = await orphan(); await age(key, 600);
    const holder = ctx.ds.createQueryRunner(); await holder.connect();
    await holder.query(`SELECT pg_advisory_lock(hashtext('profile_picture_cleanup'))`);
    try {
      const blocked = await svc.runOnce(BIG);
      expect(blocked.skipped).toBe('locked');
      expect(await storage.exists(key)).toBe(true);
    } finally {
      await holder.query(`SELECT pg_advisory_unlock(hashtext('profile_picture_cleanup'))`); await holder.release();
    }
    const after = await svc.runOnce(BIG);
    expect(after.skipped).toBeUndefined();
    expect(await storage.exists(key)).toBe(false);
  });

  it('a failed deletion is counted and retried by the next run', async () => {
    const key = await orphan(); await age(key, 600);
    const spy = jest.spyOn(storage, 'delete').mockRejectedValueOnce(new Error('EBUSY'));
    const bad = await svc.runOnce(BIG);
    spy.mockRestore();
    expect(bad.errors).toBeGreaterThanOrEqual(1);
    expect(await storage.exists(key)).toBe(true);
    (svc as any).listCursor = null;
    const good = await svc.runOnce(BIG);
    expect(good.errors).toBe(0);
    expect(await storage.exists(key)).toBe(false);
  });

  it('a run that throws backs off instead of spinning, and the next allowed run succeeds', async () => {
    const spy = jest.spyOn(svc, 'runOnce').mockRejectedValueOnce(new Error('db down'));
    expect(await svc.tick()).toBeNull();
    expect((svc as any).backoffUntil).toBeGreaterThan(Date.now());
    expect(await svc.tick()).toBeNull(); // inside the backoff window: nothing runs
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    (svc as any).backoffUntil = 0;
    expect((await svc.tick())?.skipped).toBeUndefined();
  });

  it('reports live pictures whose object is missing and repairs them only when asked to', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    await upload(ctx, c, reg.access, { data: makePng(64, 64) });
    const row = await rowOf(reg.userId);
    await storage.delete(row.storage_key);
    const report = await svc.runOnce(BIG);
    expect(report.danglingRows).toBeGreaterThanOrEqual(1);
    expect(report.danglingRepaired).toBe(0);
    expect((await rowOf(reg.userId)).id).toBe(row.id); // untouched by default
    (svc as any).danglingCursor = '00000000-0000-0000-0000-000000000000';
    const fixed = await svc.runOnce({ ...BIG, repairDangling: true });
    expect(fixed.danglingRepaired).toBeGreaterThanOrEqual(1);
    expect(await rowOf(reg.userId)).toBeUndefined();
    expect((await download(ctx, c, reg.access)).statusCode).toBe(404);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'customer.profile_picture.removed' AND actor_user_id IS NULL AND after_values->>'reason' = 'object_missing'`))[0].n).toBeGreaterThanOrEqual(1);
    expect((await upload(ctx, new Client(ctx), reg.access, { data: makePng(70, 70) })).status).toBe(201); // customer can simply upload again
  });

  it('shutdown waits for the current run, then refuses new ones', async () => {
    const fresh = new ProfilePictureCleanupService(ctx.ds, ctx.app.get(ConfigService), ctx.app.get(ProfilePictureService), ctx.app.get(CustomerAuditService), storage);
    const listSpy = jest.spyOn(storage, 'list').mockImplementationOnce(async () => { await new Promise((r) => setTimeout(r, 150)); return { items: [], nextCursor: null }; });
    const run = fresh.tick();
    await new Promise((r) => setTimeout(r, 20));
    await fresh.onModuleDestroy(); // must not return before the run is finished
    expect(await run).not.toBeNull();
    listSpy.mockRestore();
    expect(await fresh.tick()).toBeNull();
    expect((await fresh.runOnce()).skipped).toBe('stopping');
  });

  it('logs only counts: no storage keys, paths or identifiers', async () => {
    const key = await orphan(); await age(key, 600);
    const lines: string[] = [];
    const spy = jest.spyOn(Logger.prototype, 'log').mockImplementation((m: unknown) => { lines.push(String(m)); });
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: unknown) => { lines.push(String(m)); });
    const err = jest.spyOn(Logger.prototype, 'error').mockImplementation((m: unknown) => { lines.push(String(m)); });
    try { await svc.runOnce(BIG); } finally { spy.mockRestore(); warn.mockRestore(); err.mockRestore(); }
    const text = lines.filter((l) => l.includes('cleanup')).join('\n');
    expect(text).toMatch(/profile picture cleanup: retired=\d+ untracked=\d+/);
    expect(text).not.toMatch(/customers\/|\.png|\.jpg|[0-9a-f]{8}-[0-9a-f]{4}-/);
    void randomUUID;
  });
});
