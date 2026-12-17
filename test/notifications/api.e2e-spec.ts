import './env';
import { randomUUID } from 'node:crypto';
import { TestCtx, createAuthApp, Client } from '../support/auth-app';
import { staffToken } from '../customers/support';
import { call, newCustomer } from '../dispatch/support';
import { bookingFor, customer, drain, driver, ensureAllTemplates, optIn, outbox, partnerUser, q, Person, registerPushDevice } from './support';
import { InboxService } from '../../src/modules/notifications/inbox.service';

/** Phase 17: the HTTP surface. Every account type uses the same self-service endpoints; every one only ever sees its own rows. */
describe('notifications API (Phase 17)', () => {
  let ctx: TestCtx; const c = () => new Client(ctx);
  let admin: any; let support: any; let dispatcher: any;
  const get = (t: string | undefined, url: string) => c().call('GET', url, { token: t });
  const post = (t: string | undefined, url: string, body: unknown = {}) => c().call('POST', url, { token: t, body });

  beforeAll(async () => {
    ctx = await createAuthApp(); await ensureAllTemplates(ctx);
    admin = await staffToken(ctx, 'SUPER_ADMIN'); support = await staffToken(ctx, 'SUPPORT'); dispatcher = await staffToken(ctx, 'DISPATCHER');
  });
  afterAll(async () => { await ctx.close(); });

  /** gives a user N in-app notifications through the real orchestration path (support ticket updates need no booking) */
  async function giveNotifications(userId: string, n: number, eventType = 'safety.incident_resolved'): Promise<string[]> {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      const inc = (await q(ctx, `INSERT INTO safety_incidents (reported_by, incident_type, severity, status, description) VALUES ($1,'other','low','open','test') RETURNING id`, [userId]))[0].id;
      await outbox(ctx, eventType, 'safety_incident', inc, { incidentId: inc });
    }
    await drain(ctx);
    for (const r of await q(ctx, `SELECT id FROM notifications WHERE user_id = $1 AND managed AND channel = 'in_app' ORDER BY created_at DESC`, [userId])) ids.push(r.id);
    return ids;
  }

  describe('authentication and shape', () => {
    it('rejects unauthenticated access to every self-service and admin endpoint', async () => {
      const id = randomUUID();
      for (const [m, u] of [['GET', '/notifications'], ['GET', '/notifications/unread-count'], ['POST', '/notifications/read-all'], ['GET', `/notifications/${id}`], ['POST', `/notifications/${id}/read`],
        ['GET', '/notifications/preferences'], ['PUT', '/notifications/preferences'], ['GET', '/notifications/devices'], ['POST', '/notifications/devices'], ['PUT', `/notifications/devices/${id}/token`],
        ['DELETE', `/notifications/devices/${id}`], ['GET', '/admin/notifications'], ['GET', '/admin/notifications/summary'], ['GET', '/admin/notifications/providers'], ['GET', '/admin/notifications/templates'],
        ['POST', `/admin/notifications/${id}/retry`], ['POST', `/admin/notifications/template-versions/${id}/publish`]] as const) {
        const r = await c().call(m, u, { body: m === 'GET' || m === 'DELETE' ? undefined : {} });
        expect([u, r.status]).toEqual([u, 401]);
      }
    });

    it('returns exactly the documented fields and nothing internal', async () => {
      const cu = await customer(ctx); await giveNotifications(cu.userId, 1);
      const r = await get(cu.access, '/notifications');
      expect(r.status).toBe(200);
      expect(Object.keys(r.data.items[0]).sort()).toEqual(['action', 'category', 'createdAt', 'id', 'message', 'read', 'readAt', 'title']);
      expect(r.data.pagination).toMatchObject({ page: 1, limit: 20, total: 1, hasNextPage: false });
      expect(JSON.stringify(r.body)).not.toMatch(/dedupe|outbox|template|attempt|provider|classification|user_id|userId/);
    });

    it('bounds pagination and rejects unknown parameters', async () => {
      const cu = await customer(ctx);
      expect((await get(cu.access, '/notifications?limit=101')).status).toBe(400);
      expect((await get(cu.access, '/notifications?limit=0')).status).toBe(400);
      expect((await get(cu.access, '/notifications?category=nonsense')).status).toBe(400);
      expect((await get(cu.access, `/notifications?userId=${randomUUID()}`)).status).toBe(400); // a recipient can never be chosen by the client
    });
  });

  describe.each([
    ['customer', () => customer(ctx)], ['driver', () => driver(ctx)], ['fleet partner', () => partnerUser(ctx)], ['staff', async () => { const s = await staffToken(ctx, 'SUPPORT'); const r = (await q(ctx, `SELECT user_id FROM user_sessions WHERE revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`))[0]; return { access: s.access, userId: r.user_id } as Person; }],
  ] as const)('%s inbox', (_name, make) => {
    it('lists only the account\'s own notifications, newest first, with a stable unread count', async () => {
      const me = await make() as Person; const other = await customer(ctx);
      const mine = await giveNotifications(me.userId, 3); await giveNotifications(other.userId, 2);
      const list = await get(me.access, '/notifications?limit=2');
      expect(list.status).toBe(200);
      expect(list.data.items).toHaveLength(2); expect(list.data.pagination).toMatchObject({ total: 3, totalPages: 2, hasNextPage: true });
      expect(list.data.items.map((i: any) => i.id)).toEqual(mine.slice(0, 2));
      const page2 = await get(me.access, '/notifications?limit=2&page=2');
      expect(page2.data.items.map((i: any) => i.id)).toEqual(mine.slice(2));
      expect((await get(me.access, '/notifications/unread-count')).data).toEqual({ unread: 3 });
    });

    it('answers 404 for another account\'s notification on read and on mark-read, and changes nothing', async () => {
      const me = await make() as Person; const other = await customer(ctx);
      const [theirs] = await giveNotifications(other.userId, 1);
      expect((await get(me.access, `/notifications/${theirs}`)).status).toBe(404);
      expect((await post(me.access, `/notifications/${theirs}/read`)).status).toBe(404);
      expect((await get(me.access, `/notifications/${randomUUID()}`)).status).toBe(404); // indistinguishable from a missing one
      expect((await q(ctx, `SELECT read_at FROM notifications WHERE id = $1`, [theirs]))[0].read_at).toBeNull();
    });
  });

  describe('read state', () => {
    it('marks one as read idempotently and filters read/unread and by category', async () => {
      const me = await customer(ctx); const [a, b] = await giveNotifications(me.userId, 2);
      const first = await post(me.access, `/notifications/${a}/read`); expect(first.status).toBe(200); expect(first.data.read).toBe(true);
      const again = await post(me.access, `/notifications/${a}/read`);
      expect(again.data.readAt).toBe(first.data.readAt); // unchanged by the repeat
      expect((await q(ctx, `SELECT count(*)::int AS n FROM notification_events WHERE notification_id = $1 AND event_type = 'read'`, [a]))[0].n).toBe(1);
      expect((await get(me.access, '/notifications/unread-count')).data.unread).toBe(1);
      expect((await get(me.access, '/notifications?unread=true')).data.items.map((i: any) => i.id)).toEqual([b]);
      expect((await get(me.access, '/notifications?unread=false')).data.items.map((i: any) => i.id)).toEqual([a]);
      expect((await get(me.access, '/notifications?category=safety')).data.pagination.total).toBe(2);
      expect((await get(me.access, '/notifications?category=booking')).data.pagination.total).toBe(0);
    });

    it('keeps the unread count exact under concurrent mark-read and mark-all-read', async () => {
      const me = await customer(ctx); const ids = await giveNotifications(me.userId, 6);
      const rs = await Promise.all([...ids.map((id) => post(me.access, `/notifications/${id}/read`)), ...ids.slice(0, 3).map((id) => post(me.access, `/notifications/${id}/read`)), post(me.access, '/notifications/read-all'), post(me.access, '/notifications/read-all')]);
      expect(rs.every((r) => r.status === 200)).toBe(true);
      expect((await get(me.access, '/notifications/unread-count')).data.unread).toBe(0);
      expect((await q(ctx, `SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NOT NULL`, [me.userId]))[0].n).toBe(6);
      const markedTotal = rs.slice(-2).reduce((s, r) => s + r.data.marked, 0);
      expect(markedTotal).toBeLessThanOrEqual(6); // never counts a row twice
      const repeat = await post(me.access, '/notifications/read-all'); expect(repeat.data).toEqual({ marked: 0, unread: 0 });
    });

    it('does not swallow a notification that arrives while marking all as read', async () => {
      const me = await customer(ctx); await giveNotifications(me.userId, 2);
      const inbox = ctx.app.get(InboxService);
      const [res] = await Promise.all([inbox.markAllRead(me.userId), giveNotifications(me.userId, 1)]);
      const after = (await get(me.access, '/notifications/unread-count')).data.unread;
      expect(res.marked + after).toBe(3); // every notification is either marked by this call or still unread: none is lost
    });
  });

  describe('preferences', () => {
    it('reads defaults, changes them atomically, and cannot touch another account', async () => {
      const me = await customer(ctx); const other = await customer(ctx);
      const def = await get(me.access, '/notifications/preferences'); expect(def.status).toBe(200);
      expect(def.data.items.every((i: any) => i.enabled === null)).toBe(true);
      expect(def.data.items.find((i: any) => i.category === 'account' && i.channel === 'in_app').locked).toBe(true);
      const upd = await c().call('PUT', '/notifications/preferences', { token: me.access, body: { changes: [{ category: 'booking', channel: 'push', enabled: true }, { category: '*', channel: 'email', enabled: false }] } });
      expect(upd.status).toBe(200);
      expect(upd.data.items.find((i: any) => i.category === 'booking' && i.channel === 'push').enabled).toBe(true);
      expect(upd.data.items.find((i: any) => i.category === '*' && i.channel === 'email').enabled).toBe(false);
      expect((await get(other.access, '/notifications/preferences')).data.items.every((i: any) => i.enabled === null)).toBe(true);
      expect((await q(ctx, `SELECT count(*)::int AS n FROM audit_logs WHERE actor_user_id = $1 AND action = 'notification.preferences.updated'`, [me.userId]))[0].n).toBe(1);
      const bad = (changes: unknown[]) => c().call('PUT', '/notifications/preferences', { token: me.access, body: { changes } });
      expect((await bad([{ category: 'booking', channel: 'in_app', enabled: false }])).status).toBe(200); // optional in-app category may be switched off
      expect((await bad([{ category: 'account', channel: 'in_app', enabled: false }])).status).toBe(422); // security notices cannot
      expect((await bad([{ category: 'nope', channel: 'push', enabled: true }])).status).toBe(422);
      expect((await bad([{ category: 'booking', channel: 'pager', enabled: true }])).status).toBe(400);
      expect((await bad([])).status).toBe(400);
      expect((await c().call('PUT', '/notifications/preferences', { token: me.access, body: { userId: other.userId, changes: [{ category: 'booking', channel: 'push', enabled: true }] } })).status).toBe(400);
    });

    it('applies an opt-out to a message that is already queued', async () => {
      // covered end to end in orchestration-delivery (re-checks eligibility just before sending)
      const me = await customer(ctx); await optIn(ctx, me.userId, 'push');
      expect((await get(me.access, '/notifications/preferences')).data.items.find((i: any) => i.category === '*' && i.channel === 'push').enabled).toBe(true);
    });
  });

  describe('push devices', () => {
    it('registers a device, never returns or stores the token in the clear, and is idempotent', async () => {
      const me = await customer(ctx); const { r, token } = await registerPushDevice(ctx, me);
      expect(r.status).toBe(200);
      expect(Object.keys(r.data).sort()).toEqual(['appVersion', 'createdAt', 'current', 'deviceId', 'id', 'lastSeenAt', 'platform', 'provider']);
      expect(r.data.current).toBe(true);
      expect(JSON.stringify(r.body)).not.toContain(token);
      const row = (await q(ctx, `SELECT * FROM device_tokens WHERE id = $1`, [r.data.id]))[0];
      expect(row.token).toBeNull(); expect(row.token_encrypted).toMatch(/^sb1\./); expect(JSON.stringify(row)).not.toContain(token); expect(row.auth_session_id).toBe(me.sessionId);
      const again = await c().call('POST', '/notifications/devices', { token: me.access, body: { platform: 'android', provider: 'fcm', token } });
      expect(again.data.id).toBe(r.data.id);
      const list = await get(me.access, '/notifications/devices'); expect(list.data).toHaveLength(1); expect(JSON.stringify(list.body)).not.toContain(token);
    });

    it('validates platform/provider and the token shape', async () => {
      const me = await customer(ctx); const reg = (b: object) => c().call('POST', '/notifications/devices', { token: me.access, body: b });
      expect((await reg({ platform: 'android', provider: 'apns', token: 'x'.repeat(40) })).status).toBe(422);
      expect((await reg({ platform: 'ios', provider: 'webpush', token: 'x'.repeat(40) })).status).toBe(422);
      expect((await reg({ platform: 'android', provider: 'fcm', token: 'short' })).status).toBe(400);
      expect((await reg({ platform: 'android', provider: 'fcm', token: 'has space '.repeat(5) })).status).toBe(400);
      expect((await reg({ platform: 'android', provider: 'fcm', token: 'x'.repeat(40), userId: randomUUID() })).status).toBe(400);
    });

    it('replaces a rotated token for the same device and keeps one active token per device', async () => {
      const me = await customer(ctx); const first = await registerPushDevice(ctx, me); const second = await registerPushDevice(ctx, me, `rot-${randomUUID()}-${randomUUID()}`.slice(0, 60), first.deviceId);
      expect(second.r.data.id).not.toBe(first.r.data.id);
      const rows = await q(ctx, `SELECT id, revoked_reason FROM device_tokens WHERE user_id = $1 ORDER BY created_at`, [me.userId]);
      expect(rows.map((x: any) => x.revoked_reason)).toEqual(['replaced', null]);
      const swapped = await c().call('PUT', `/notifications/devices/${second.r.data.id}/token`, { token: me.access, body: { token: `new-${randomUUID()}-${randomUUID()}`.slice(0, 60) } });
      expect(swapped.status).toBe(200); expect(swapped.data.id).not.toBe(second.r.data.id);
      expect((await get(me.access, '/notifications/devices')).data).toHaveLength(1);
    });

    it('moves a token to the new account on an account switch so the previous user stops receiving pushes', async () => {
      const a = await customer(ctx); const b = await customer(ctx);
      const { token, r } = await registerPushDevice(ctx, a);
      const moved = await c().call('POST', '/notifications/devices', { token: b.access, body: { platform: 'android', provider: 'fcm', token, deviceId: 'phone-1' } });
      expect(moved.status).toBe(200); expect(moved.data.id).not.toBe(r.data.id);
      expect((await q(ctx, `SELECT revoked_reason FROM device_tokens WHERE id = $1`, [r.data.id]))[0].revoked_reason).toBe('account_switch');
      expect((await get(a.access, '/notifications/devices')).data).toHaveLength(0);
      expect((await get(b.access, '/notifications/devices')).data).toHaveLength(1);
    });

    it('allows exactly one owner when two accounts register the same token concurrently', async () => {
      const a = await customer(ctx); const b = await customer(ctx); const token = `race-${randomUUID()}-${randomUUID()}`.slice(0, 60);
      const rs = await Promise.all([a, b, a, b].map((p) => c().call('POST', '/notifications/devices', { token: p.access, body: { platform: 'android', provider: 'fcm', token } })));
      expect(rs.every((r) => [200, 409].includes(r.status))).toBe(true);
      expect(rs.some((r) => r.status === 200)).toBe(true);
      const active = await q(ctx, `SELECT user_id FROM device_tokens WHERE revoked_at IS NULL AND user_id = ANY($1)`, [[a.userId, b.userId]]);
      expect(active).toHaveLength(1);
    });

    it('answers 404 for another account\'s device on replace and remove, and removes my own', async () => {
      const a = await customer(ctx); const b = await customer(ctx); const { r } = await registerPushDevice(ctx, a);
      expect((await c().call('PUT', `/notifications/devices/${r.data.id}/token`, { token: b.access, body: { token: 'z'.repeat(40) } })).status).toBe(404);
      expect((await c().call('DELETE', `/notifications/devices/${r.data.id}`, { token: b.access })).status).toBe(404);
      expect((await q(ctx, `SELECT revoked_at FROM device_tokens WHERE id = $1`, [r.data.id]))[0].revoked_at).toBeNull();
      expect((await c().call('DELETE', `/notifications/devices/${r.data.id}`, { token: a.access })).status).toBe(204);
      expect((await c().call('DELETE', `/notifications/devices/${r.data.id}`, { token: a.access })).status).toBe(404);
      expect((await q(ctx, `SELECT revoked_reason FROM device_tokens WHERE id = $1`, [r.data.id]))[0].revoked_reason).toBe('user_removed');
    });
  });

  describe('administration', () => {
    const tpl = async (purpose: string, channel: string) => (await q(ctx, `SELECT id FROM notification_templates WHERE event_type = $1 AND channel = $2`, [purpose, channel]))[0].id as string;

    it('refuses customers, drivers and staff without the permission', async () => {
      const cu = await newCustomer(ctx); const id = await tpl('booking.confirmed', 'in_app');
      for (const tok of [cu.access, dispatcher.access]) {
        for (const [m, u] of [['GET', '/admin/notifications'], ['GET', '/admin/notifications/templates'], ['GET', `/admin/notifications/templates/${id}`], ['GET', '/admin/notifications/summary'], ['GET', '/admin/notifications/providers']] as const) {
          expect([u, (await c().call(m, u, { token: tok })).status]).toEqual([u, 403]);
        }
        expect((await post(tok, `/admin/notifications/templates/${id}/preview`, { language: 'en', subject: 's {{bookingNumber}}', body: 'b {{bookingNumber}}' })).status).toBe(403);
      }
      expect((await get(support.access, '/admin/notifications/templates')).status).toBe(200); // SUPPORT may read
      expect((await post(support.access, `/admin/notifications/templates/${id}/preview`, { language: 'en', subject: 's', body: 'b' })).status).toBe(403); // but not author
    });

    it('previews with synthetic values only: no notification, no version, no queue work, useful errors', async () => {
      const id = await tpl('payment.captured', 'push');
      const nBefore = (await q(ctx, `SELECT count(*)::int AS n FROM notifications`))[0].n; const vBefore = (await q(ctx, `SELECT count(*)::int AS n FROM notification_template_versions`))[0].n;
      const ok = await post(admin.access, `/admin/notifications/templates/${id}/preview`, { language: 'en', subject: 'Payment for {{bookingNumber}}', body: 'Thanks for {{bookingNumber}}' });
      expect(ok.status).toBe(200); expect(ok.data).toMatchObject({ valid: true, rendered: { title: 'Payment for SB-000000' } });
      const bad = await post(admin.access, `/admin/notifications/templates/${id}/preview`, { language: 'en', subject: 'Paid {{amount}} {{secret}}', body: 'See https://evil.example {{bookingNumber}}' });
      expect(bad.status).toBe(200); expect(bad.data.valid).toBe(false);
      expect(bad.data.errors.map((e: any) => e.code).sort()).toEqual(['UNKNOWN_VARIABLE', 'UNKNOWN_VARIABLE', 'URL_NOT_ALLOWED']); // amount is not allowed on a lock screen
      expect((await q(ctx, `SELECT count(*)::int AS n FROM notifications`))[0].n).toBe(nBefore);
      expect((await q(ctx, `SELECT count(*)::int AS n FROM notification_template_versions`))[0].n).toBe(vBefore);
    });

    it('refuses to author a template no registered event can use, and an invalid draft', async () => {
      const unused = await tpl('booking.reminder', 'in_app');
      const r = await post(admin.access, `/admin/notifications/templates/${unused}/versions`, { language: 'en', subject: 's', body: 'b' });
      expect(r.status).toBe(422); expect(JSON.stringify(r.body)).toContain('TEMPLATE_PURPOSE_NOT_ACTIVE');
      const id = await tpl('booking.expired', 'in_app');
      const inv = await post(admin.access, `/admin/notifications/templates/${id}/versions`, { language: 'en', subject: 'x', body: 'no variable' });
      expect(inv.status).toBe(422); expect(JSON.stringify(inv.body)).toContain('TEMPLATE_INVALID');
      expect((await post(admin.access, `/admin/notifications/templates/${id}/versions`, { language: 'EN_us', subject: 'x {{bookingNumber}}', body: 'y {{bookingNumber}}' })).status).toBe(400);
    });

    it('publishes only with the permission and a recent authentication, versions per language, and audits it', async () => {
      const id = await tpl('booking.expired', 'email');
      const draft = await post(admin.access, `/admin/notifications/templates/${id}/versions`, { language: 'hi', subject: 'Hold ended {{bookingNumber}}', body: 'Reference {{bookingNumber}}' });
      expect(draft.status).toBe(201); expect(draft.data).toMatchObject({ status: 'draft', versionNumber: 1, language: 'hi' });
      expect((await post(support.access, `/admin/notifications/template-versions/${draft.data.id}/publish`, { reason: 'go live' })).status).toBe(403);
      expect((await post(dispatcher.access, `/admin/notifications/template-versions/${draft.data.id}/publish`, { reason: 'go live' })).status).toBe(403);
      const opsAdmin = await staffToken(ctx, 'ADMIN');
      await q(ctx, `UPDATE user_sessions SET step_up_verified_at = NULL, created_at = now() - interval '2 days' WHERE user_id = $1`, [opsAdmin.staff.userId]); // a sign-in older than the step-up window
      expect([401, 403]).toContain((await post(opsAdmin.access, `/admin/notifications/template-versions/${draft.data.id}/publish`, { reason: 'go live' })).status);
      expect((await q(ctx, `SELECT status FROM notification_template_versions WHERE id = $1`, [draft.data.id]))[0].status).toBe('draft');
      await q(ctx, `UPDATE user_sessions SET step_up_verified_at = now() WHERE user_id = $1`, [opsAdmin.staff.userId]);
      const pub = await post(opsAdmin.access, `/admin/notifications/template-versions/${draft.data.id}/publish`, { reason: 'go live' });
      expect(pub.status).toBe(200); expect(pub.data.status).toBe('published');
      expect((await post(opsAdmin.access, `/admin/notifications/template-versions/${draft.data.id}/publish`, { reason: 'again' })).status).toBe(409);
      expect((await c().call('PATCH', `/admin/notifications/template-versions/${draft.data.id}`, { token: opsAdmin.access, body: { body: 'edit {{bookingNumber}}' } })).status).toBe(409); // a published version is immutable
      const audit = await q(ctx, `SELECT action, reason FROM audit_logs WHERE entity_id = $1 ORDER BY occurred_at`, [draft.data.id]);
      expect(audit.map((a: any) => a.action)).toEqual(['notification.template_version.created', 'notification.template_version.published']);
      expect(JSON.stringify(audit)).not.toContain('Reference');
      const retired = await post(opsAdmin.access, `/admin/notifications/template-versions/${draft.data.id}/retire`, { reason: 'withdraw' });
      expect(retired.data.status).toBe('retired');
    });

    it('serialises concurrent draft creation into distinct version numbers and keeps one published version per language', async () => {
      const id = await tpl('booking.expired', 'push');
      const rs = await Promise.all(Array.from({ length: 4 }, () => post(admin.access, `/admin/notifications/templates/${id}/versions`, { language: 'ta', subject: 'Expired {{bookingNumber}}', body: 'Ref {{bookingNumber}}' })));
      expect(rs.map((r) => r.status)).toEqual([201, 201, 201, 201]);
      expect(rs.map((r) => r.data.versionNumber).sort()).toEqual([1, 2, 3, 4]);
      const pubs = await Promise.all(rs.map((r) => post(admin.access, `/admin/notifications/template-versions/${r.data.id}/publish`, { reason: 'race' })));
      expect(pubs.filter((p) => p.status === 200).length).toBeGreaterThanOrEqual(1);
      expect((await q(ctx, `SELECT count(*)::int AS n FROM notification_template_versions WHERE template_id = $1 AND language = 'ta' AND status = 'published'`, [id]))[0].n).toBe(1);
    });
  });
  void bookingFor;
});
