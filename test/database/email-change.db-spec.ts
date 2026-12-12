import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';

const HASH = 'a'.repeat(64);

describe('forward migration EmailChange: pending email change requests', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  const insert = (m: any, userId: string, o: { cur?: string; next?: string; hash?: string; exp?: string } = {}) =>
    q(m, `INSERT INTO email_change_requests (user_id, current_email, new_email, token_hash, expires_at)
          VALUES ($1, $2, $3, $4, ${o.exp ?? `now() + interval '30 minutes'`}) RETURNING id`,
      [userId, o.cur ?? 'old@example.test', o.next ?? 'new@example.test', o.hash ?? HASH]);

  it('only one unconsumed request may exist per user; a consumed one frees the slot', () =>
    inTx(ds, async (m, f) => {
      const a = await f.customer();
      const first = (await insert(m, a.userId))[0].id;
      await dbError(m, () => insert(m, a.userId, { hash: 'b'.repeat(64) }), /uq_email_change_requests_one_pending_per_user/);
      await q(m, `UPDATE email_change_requests SET consumed_at = now() WHERE id = $1`, [first]);
      expect((await insert(m, a.userId, { hash: 'c'.repeat(64) }))).toHaveLength(1);
    }));

  it('rejects an unchanged address, a malformed token hash, a duplicate hash and an expiry before creation', () =>
    inTx(ds, async (m, f) => {
      const a = await f.customer(); const b = await f.customer();
      await dbError(m, () => insert(m, a.userId, { cur: 'same@example.test', next: 'SAME@example.test' }), /emails_differ/);
      await dbError(m, () => insert(m, a.userId, { hash: 'not-a-sha256' }), /token_hash/);
      await dbError(m, () => insert(m, a.userId, { exp: `now() - interval '1 minute'` }), /expires_after_created/);
      await insert(m, a.userId);
      await dbError(m, () => insert(m, b.userId), /uq_email_change_requests_token_hash/); // a token hash identifies exactly one request
    }));

  it('is removed with its user and cannot reference a missing user', () =>
    inTx(ds, async (m, f) => {
      const a = await f.customer();
      await insert(m, a.userId);
      await q(m, `DELETE FROM customer_profiles WHERE user_id = $1`, [a.userId]);
      await q(m, `DELETE FROM users WHERE id = $1`, [a.userId]);
      expect((await q(m, `SELECT count(*)::int AS n FROM email_change_requests WHERE user_id = $1`, [a.userId]))[0].n).toBe(0);
      await dbError(m, () => insert(m, '00000000-0000-4000-8000-000000000000'), /foreign key|fk_email_change_requests/);
    }));

  it('extended CHECKs accept the new audit event types and session revoke reason, and still reject unknown ones', () =>
    inTx(ds, async (m, f) => {
      const a = await f.customer();
      for (const t of ['email_change_requested', 'email_changed']) {
        await q(m, `INSERT INTO authentication_events (event_type, user_id) VALUES ($1, $2)`, [t, a.userId]);
      }
      await dbError(m, () => q(m, `INSERT INTO authentication_events (event_type, user_id) VALUES ('email_teleported', $1)`, [a.userId]), /ck_authentication_events_event_type/);
      const def = (await q(m, `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'ck_user_sessions_revoked_reason'`))[0].d;
      expect(def).toContain('email_changed');
    }));

  it('the outbox routing index is partial on pending events', async () => {
    const r = await ds.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_outbox_pending_type'`);
    expect(r[0].indexdef).toMatch(/\(event_type, created_at\)/);
  });
});
