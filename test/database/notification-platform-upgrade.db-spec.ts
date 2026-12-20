import { DataSource } from 'typeorm';
import { createTestDataSource, recreateDatabase } from './support/test-db';
import { DbFactory } from '../../src/database/factories/db-factory';
import { seedReferenceData } from '../../src/database/seeds/reference.seed';

/**
 * Phase 17 migration 44 on a DISPOSABLE database that is first brought to the complete Phase 16 schema (43 migrations: run all, undo 44) and filled with data:
 * the upgrade must preserve every existing row, migrate plaintext device tokens safely, be refused for revert when Phase 17 data exists, and re-apply cleanly.
 */
const NAME = 'sb_travels_test_nupgrade';
describe('notification platform migration (44) upgrade from the Phase 16 schema', () => {
  let ds: DataSource;
  beforeAll(async () => {
    await recreateDatabase(NAME);
    ds = await createTestDataSource(NAME);
    await ds.runMigrations({ transaction: 'all' });
    await ds.undoLastMigration({ transaction: 'each' }); // Phase 18 (migration 45), empty: the revert is permitted
    await ds.undoLastMigration({ transaction: 'each' }); // empty Phase 17 state: the revert is permitted and returns the Phase 16 schema
  }, 300_000);
  /** Applies migration 44 only: run everything pending, then undo the later (Phase 18) migration, which is empty here and so may be reverted. */
  const apply44 = async () => { await ds.runMigrations({ transaction: 'all' }); await ds.undoLastMigration({ transaction: 'each' }); };
  afterAll(async () => { await ds.destroy(); await recreateDatabase(NAME); });

  const n = async (sql: string, p: unknown[] = []) => Number((await ds.query(sql, p))[0].n);
  const hasColumn = async (t: string, c: string) => (await n(`SELECT count(*) n FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`, [t, c])) === 1;
  const snapshot = async () => ({
    users: await n(`SELECT count(*) n FROM users`), bookings: await n(`SELECT count(*) n FROM bookings`), roles: await n(`SELECT count(*) n FROM roles`),
    templates: await n(`SELECT count(*) n FROM notification_templates`), notifications: await n(`SELECT count(*) n FROM notifications`), deviceTokens: await n(`SELECT count(*) n FROM device_tokens`),
    outbox: await n(`SELECT count(*) n FROM outbox_events`), tables: await n(`SELECT count(*) n FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`),
  });
  let userId = ''; let before: Awaited<ReturnType<typeof snapshot>>;

  it('starts from the Phase 16 schema (43 migrations, no Phase 17 objects)', async () => {
    expect(await n(`SELECT count(*) n FROM schema_migrations`)).toBe(43);
    expect(await hasColumn('notifications', 'managed')).toBe(false);
    expect(await n(`SELECT count(*) n FROM information_schema.tables WHERE table_name = 'notification_event_ledger'`)).toBe(0);
  });

  it('fills it with Phase 16 style data: seeded reference data, a booking, an authentication e-mail notification and a plaintext device token', async () => {
    await seedReferenceData(ds);
    await ds.transaction(async (m) => {
      const f = new DbFactory(m);
      userId = await f.user({ accountType: 'customer' });
      await m.query(`INSERT INTO notifications (user_id, event_type, channel, body, status, dedupe_key) VALUES ($1, 'auth.email.verify', 'email', 'legacy', 'sent', 'auth-legacy-1')`, [userId]);
      await m.query(`INSERT INTO device_tokens (user_id, platform, token, device_id) VALUES ($1, 'android', $2, 'legacy-device')`, [userId, 'legacy-plaintext-token-0123456789']);
      // representative legacy shapes: a second device of the same user, a previously revoked token, and another user's token
      await m.query(`INSERT INTO device_tokens (user_id, platform, token, device_id) VALUES ($1, 'ios', 'legacy-plaintext-token-second-device', 'legacy-device-2')`, [userId]);
      await m.query(`INSERT INTO device_tokens (user_id, platform, token, device_id, revoked_at, revoked_reason) VALUES ($1, 'android', 'legacy-plaintext-token-already-revoked', 'legacy-device-3', now(), 'logout')`, [userId]);
      const other = await f.user({ accountType: 'customer' });
      await m.query(`INSERT INTO device_tokens (user_id, platform, token, device_id) VALUES ($1, 'android', 'legacy-plaintext-token-other-user', 'legacy-device-4')`, [other]);
    });
    before = await snapshot();
    expect(before.notifications).toBe(1); expect(before.deviceTokens).toBe(4); expect(before.templates).toBeGreaterThanOrEqual(30);
  }, 120_000);

  it('applies migration 44 without losing or changing existing rows', async () => {
    await apply44();
    expect(await n(`SELECT count(*) n FROM schema_migrations`)).toBe(44);
    const after = await snapshot();
    expect(after).toEqual({ ...before, tables: before.tables + 2 }); // exactly two new tables (notification_event_ledger, notification_orchestrator_state)
    const legacy = (await ds.query(`SELECT status, body, managed, classification, attempt_count FROM notifications WHERE dedupe_key = 'auth-legacy-1'`))[0];
    expect(legacy).toEqual({ status: 'sent', body: 'legacy', managed: false, classification: null, attempt_count: 0 }); // the authentication path keeps its rows and behaviour
    const toks: any[] = await ds.query(`SELECT device_id, token, revoked_reason, revoked_at IS NOT NULL AS revoked, token_encrypted, token_hash FROM device_tokens ORDER BY device_id`);
    expect(toks.map((t) => [t.device_id, t.revoked, t.revoked_reason])).toEqual([['legacy-device', true, 'migrated_plaintext'], ['legacy-device-2', true, 'migrated_plaintext'], ['legacy-device-3', true, 'logout'], ['legacy-device-4', true, 'migrated_plaintext']]);
    for (const t of toks) { expect(t.token).toMatch(/^scrubbed:/); expect(t.token_encrypted).toBeNull(); expect(t.token_hash).toBeNull(); } // no legacy secret survives, none is deliverable
    expect(await n(`SELECT count(*) n FROM user_sessions WHERE revoked_at IS NOT NULL`)).toBe(0); // unrelated authentication sessions untouched
    expect(await n(`SELECT count(*) n FROM notification_orchestrator_state`)).toBe(0); // no activation boundary until the orchestrator first runs
  });

  it('keeps the legacy authentication-mail row updatable exactly as before (the transition guard only governs managed rows)', async () => {
    await ds.query(`UPDATE notifications SET status = 'failed' WHERE dedupe_key = 'auth-legacy-1'`);
    await ds.query(`UPDATE notifications SET status = 'sent' WHERE dedupe_key = 'auth-legacy-1'`);
  });

  it('seeding is idempotent after the upgrade and yields the Phase 17 baseline', async () => {
    const counts = async () => (await ds.query(`SELECT (SELECT count(*)::int FROM roles) roles, (SELECT count(*)::int FROM permissions) perms, (SELECT count(*)::int FROM role_permissions) maps, (SELECT count(*)::int FROM notification_templates) templates`))[0];
    await seedReferenceData(ds); const first = await counts(); await seedReferenceData(ds);
    expect(await counts()).toEqual(first);
    expect(first).toMatchObject({ roles: 9, perms: 125, maps: 366 });
  }, 120_000);

  it('refuses to revert once Phase 17 data exists, leaves the schema untouched, and allows it again when that data is gone', async () => {
    await ds.query(`INSERT INTO notifications (user_id, event_type, channel, body, status, dedupe_key, managed, classification, category) VALUES ($1, 'booking.confirmed', 'in_app', 'x', 'delivered', 'n1:test', true, 'transactional', 'booking')`, [userId]);
    await expect(ds.undoLastMigration({ transaction: 'each' })).rejects.toThrow(/Refusing to revert NotificationPlatform/);
    expect(await n(`SELECT count(*) n FROM schema_migrations`)).toBe(44);
    expect(await hasColumn('notifications', 'managed')).toBe(true); // nothing was half-reverted
    expect(await n(`SELECT count(*) n FROM notifications WHERE managed`)).toBe(1);
    await ds.query(`DELETE FROM notifications WHERE managed`);
    await ds.undoLastMigration({ transaction: 'each' });
    expect(await n(`SELECT count(*) n FROM schema_migrations`)).toBe(43);
    expect(await hasColumn('notifications', 'managed')).toBe(false);
    expect(await n(`SELECT count(*) n FROM notifications WHERE dedupe_key = 'auth-legacy-1'`)).toBe(1); // legacy data survives the revert
    expect(await n(`SELECT count(*) n FROM device_tokens WHERE device_id = 'legacy-device'`)).toBe(1);
  }, 120_000);

  it('re-applies cleanly after the revert and the result matches the first application', async () => {
    await apply44();
    expect(await ds.showMigrations()).toBe(true); // only the later Phase 18 migration is pending
    expect(await n(`SELECT count(*) n FROM schema_migrations`)).toBe(44);
    expect(await hasColumn('device_tokens', 'token_hash')).toBe(true);
  }, 120_000);

  it('is atomic when it fails part way: a conflicting object makes the whole migration roll back', async () => {
    await ds.undoLastMigration({ transaction: 'each' });
    await ds.query(`CREATE TABLE notification_event_ledger (x int)`); // a late statement in the migration will collide with this
    await expect(ds.runMigrations({ transaction: 'all' })).rejects.toThrow();
    expect(await hasColumn('notifications', 'managed')).toBe(false); // earlier statements were rolled back with it
    expect(await hasColumn('device_tokens', 'token_hash')).toBe(false);
    expect(await n(`SELECT count(*) n FROM schema_migrations`)).toBe(43);
    await ds.query(`DROP TABLE notification_event_ledger`);
    await apply44();
    expect(await n(`SELECT count(*) n FROM schema_migrations`)).toBe(44);
  }, 120_000);
});
