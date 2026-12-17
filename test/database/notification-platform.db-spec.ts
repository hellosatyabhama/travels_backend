import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';

/**
 * Phase 17: schema-level invariants of the notification platform (migration 1796004400000). Every test runs in a rolled-back transaction.
 * These are the guarantees the application relies on for correctness under concurrency, so they are enforced by PostgreSQL, not by code.
 */
describe('notification platform schema (Phase 17)', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  const note = (m: any, userId: string, o: { key?: string | null; channel?: string; managed?: boolean; status?: string } = {}) =>
    q(m, `INSERT INTO notifications (user_id, event_type, channel, title, body, status, managed, classification, category, dedupe_key)
          VALUES ($1, 'booking.confirmed', $2, 'T', 'B', $3, $4, 'transactional', 'booking', $5) RETURNING id`,
      [userId, o.channel ?? 'in_app', o.status ?? 'pending', o.managed ?? true, o.key === undefined ? `k-${Math.random()}` : o.key]).then((r: any[]) => r[0].id as string);

  it('keeps the seeded template definitions', async () => {
    expect(Number((await ds.query(`SELECT count(*) AS n FROM notification_templates`))[0].n)).toBeGreaterThanOrEqual(30);
  });

  it('enforces one logical notification per idempotency key', async () => {
    await inTx(ds, async (m, f) => {
      const u = await f.user();
      await note(m, u, { key: 'evt:booking.confirmed:u:in_app' });
      await dbError(m, () => note(m, u, { key: 'evt:booking.confirmed:u:in_app' }), /uq_notifications_dedupe_key/);
    });
  });

  it('requires a classification, category and key for managed rows only', async () => {
    await inTx(ds, async (m, f) => {
      const u = await f.user();
      await dbError(m, () => q(m, `INSERT INTO notifications (user_id, event_type, channel, body, managed) VALUES ($1,'x','in_app','b', true)`, [u]), /ck_notifications_managed_has_classification/);
      await q(m, `INSERT INTO notifications (user_id, event_type, channel, body) VALUES ($1,'auth.email.password_reset','email','b')`, [u]); // legacy auth rows unchanged
    });
  });

  it('makes a rendered notification immutable, read state set once, and terminal states final', async () => {
    await inTx(ds, async (m, f) => {
      const u = await f.user();
      const id = await note(m, u, { status: 'delivered' });
      await dbError(m, () => q(m, `UPDATE notifications SET body = 'changed' WHERE id = $1`, [id]), /immutable/);
      await q(m, `UPDATE notifications SET read_at = now() WHERE id = $1`, [id]);
      await dbError(m, () => q(m, `UPDATE notifications SET read_at = now() + interval '1 minute' WHERE id = $1`, [id]), /read_at is set once/);
      await dbError(m, () => q(m, `UPDATE notifications SET status = 'pending' WHERE id = $1`, [id]), /transition delivered -> pending/);
    });
  });

  it('allows only the documented status transitions for deliveries', async () => {
    await inTx(ds, async (m, f) => {
      const u = await f.user();
      const id = await note(m, u, { channel: 'email' });
      await q(m, `UPDATE notifications SET status = 'queued' WHERE id = $1`, [id]);
      await q(m, `UPDATE notifications SET status = 'processing' WHERE id = $1`, [id]);
      await dbError(m, () => q(m, `UPDATE notifications SET status = 'retry_scheduled' WHERE id = $1`, [id]), /ck_notifications_retry_has_next/);
      await q(m, `UPDATE notifications SET status = 'retry_scheduled', next_attempt_at = now() WHERE id = $1`, [id]);
      await q(m, `UPDATE notifications SET status = 'processing' WHERE id = $1`, [id]);
      await q(m, `UPDATE notifications SET status = 'failed' WHERE id = $1`, [id]);
      await dbError(m, () => q(m, `UPDATE notifications SET status = 'sent' WHERE id = $1`, [id]), /transition failed -> sent/);
      await q(m, `UPDATE notifications SET status = 'pending' WHERE id = $1`, [id]); // controlled retry
    });
  });

  it('keeps legacy (unmanaged) authentication rows on their old transitions', async () => {
    await inTx(ds, async (m, f) => {
      const u = await f.user();
      const id = (await q(m, `INSERT INTO notifications (user_id, event_type, channel, body) VALUES ($1,'auth.email.x','email','b') RETURNING id`, [u]))[0].id;
      await q(m, `UPDATE notifications SET status = 'sent' WHERE id = $1`, [id]);
    });
  });

  it('allows read_at only on in-app rows and bounds counters', async () => {
    await inTx(ds, async (m, f) => {
      const u = await f.user();
      const id = await note(m, u, { channel: 'email' });
      await dbError(m, () => q(m, `UPDATE notifications SET read_at = now() WHERE id = $1`, [id]), /ck_notifications_read_in_app_only/);
      await dbError(m, () => q(m, `UPDATE notifications SET attempt_count = -1 WHERE id = $1`, [id]), /ck_notifications_attempt_count_nonneg/);
    });
  });

  it('enforces device-token uniqueness on the blind index among active rows and one active token per user device', async () => {
    await inTx(ds, async (m, f) => {
      const a = await f.user(), b = await f.user();
      const ins = (u: string, hash: string, dev: string | null, revoked = false) =>
        q(m, `INSERT INTO device_tokens (user_id, platform, token_encrypted, token_hash, token_last4, device_id, revoked_at, revoked_reason)
              VALUES ($1,'android','sb1.x',$2,'abcd',$3, ${revoked ? 'now()' : 'NULL'}, ${revoked ? `'replaced'` : 'NULL'})`, [u, hash.padEnd(64, '0'), dev]);
      await ins(a, 'aa', 'dev-1');
      await dbError(m, () => ins(b, 'aa', 'dev-2'), /uq_device_tokens_hash_active/);
      await dbError(m, () => ins(a, 'bb', 'dev-1'), /uq_device_tokens_user_device_active/);
      await ins(a, 'aa', 'dev-1', true); // revoked rows do not collide
      await dbError(m, () => q(m, `INSERT INTO device_tokens (user_id, platform, token) VALUES ($1,'android','plaintext-token-0123456789abcdef')`, [a]), /ck_device_tokens_no_plaintext_for_new/);
    });
  });

  it('rejects an unknown push provider and a token row with neither plaintext nor ciphertext', async () => {
    await inTx(ds, async (m, f) => {
      const a = await f.user();
      await dbError(m, () => q(m, `INSERT INTO device_tokens (user_id, platform, token_encrypted, token_hash, provider) VALUES ($1,'ios','x',$2,'other')`, [a, 'c'.repeat(64)]), /ck_device_tokens_provider/);
      await dbError(m, () => q(m, `INSERT INTO device_tokens (user_id, platform) VALUES ($1,'ios')`, [a]), /ck_device_tokens_protected/);
    });
  });

  it('records each outbox event at most once in the ledger', async () => {
    await inTx(ds, async (m) => {
      const ev = (await q(m, `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload) VALUES ('booking.confirmed','booking','x','{}') RETURNING id`))[0].id;
      await q(m, `INSERT INTO notification_event_ledger (outbox_event_id, event_type, outcome) VALUES ($1,'booking.confirmed','processed')`, [ev]);
      await dbError(m, () => q(m, `INSERT INTO notification_event_ledger (outbox_event_id, event_type, outcome) VALUES ($1,'booking.confirmed','processed')`, [ev]), /pk_notification_event_ledger/);
      await dbError(m, () => q(m, `UPDATE notification_event_ledger SET outcome = 'retry' WHERE outbox_event_id = $1`, [ev]), /ck_notification_event_ledger_retry_has_next/);
    });
  });
});
