import './env';
import { ConfigService } from '@nestjs/config';
import { AddressInfo } from 'node:net';
import { io as connect, Socket } from 'socket.io-client';
import { TestCtx, createAuthApp, Client } from '../support/auth-app';
import { staffToken } from '../customers/support';
import { customer, drain, ensureAllTemplates, outbox, q, Person } from './support';
import { Orchestrator } from '../../src/modules/notifications/orchestrator.service';

interface Msg { v: number; type: string; [k: string]: any }
class Watch {
  msgs: Msg[] = [];
  constructor(public s: Socket) { for (const n of ['ready', 'notification.created', 'notification.read', 'notification.read-all', 'notification.unread-count']) s.on(n, (m: Msg) => this.msgs.push({ ...m, event: n } as Msg)); }
  of = (e: string) => this.msgs.filter((m) => m.event === e);
  async until(e: string, count = 1, ms = 10000): Promise<Msg[]> {
    const end = Date.now() + ms;
    while (Date.now() < end) { const r = this.of(e); if (r.length >= count) return r; await new Promise((r2) => setTimeout(r2, 40)); }
    throw new Error(`timed out waiting for ${e} (have: ${this.msgs.map((m) => m.event).join(',')})`);
  }
  async quiet(ms = 500) { const n = this.msgs.length; await new Promise((r) => setTimeout(r, ms)); return this.msgs.slice(n); }
  closed = () => new Promise<void>((res) => { if (this.s.disconnected) res(); else this.s.once('disconnect', () => res()); });
}

/** Phase 17: the /notifications Socket.IO namespace on the real application, with real clients. */
describe('notifications: WebSocket namespace (Phase 17)', () => {
  let ctx: TestCtx; let url: string; const open: Socket[] = [];
  const cfg = () => ctx.app.get(ConfigService) as any;
  const connectWith = (auth: Record<string, unknown> | undefined, query?: string): Promise<Watch> => new Promise((resolve, reject) => {
    const s = connect(`${url}${query ?? ''}`, { auth, transports: ['websocket'], reconnection: false, forceNew: true }); open.push(s);
    s.on('connect', () => resolve(new Watch(s))); s.on('connect_error', (e) => { s.close(); reject(e); });
  });
  const as = (t: string) => connectWith({ token: t });
  const giveEvent = async (p: Person) => {
    const inc = (await q(ctx, `INSERT INTO safety_incidents (reported_by, incident_type, severity, status, description) VALUES ($1,'other','low','open','x') RETURNING id`, [p.userId]))[0].id;
    await outbox(ctx, 'safety.incident_resolved', 'safety_incident', inc, { incidentId: inc }); await drain(ctx);
  };

  beforeAll(async () => { ctx = await createAuthApp(); await ctx.app.listen(0, '127.0.0.1'); url = `http://127.0.0.1:${(ctx.app.getHttpServer().address() as AddressInfo).port}/notifications`; await ensureAllTemplates(ctx); });
  afterAll(async () => { for (const s of open) s.close(); await ctx.close(); });
  afterEach(() => { for (const s of open.splice(0)) s.close(); cfg().set('NOTIFICATION_SOCKET_ENABLED', 'true'); cfg().set('NOTIFICATION_SOCKET_MAX_CONNECTIONS_PER_USER', '5'); });

  it('refuses missing, malformed, query-string and tampered credentials', async () => {
    const cu = await customer(ctx);
    await expect(connectWith(undefined)).rejects.toThrow('UNAUTHORISED');
    await expect(connectWith({ token: 'garbage' })).rejects.toThrow('UNAUTHORISED');
    await expect(connectWith({ token: 42 as any })).rejects.toThrow('UNAUTHORISED');
    await expect(connectWith(undefined, `?token=${cu.access}`)).rejects.toThrow('UNAUTHORISED');
    await expect(connectWith({ token: cu.access.slice(0, -4) + 'AAAA' })).rejects.toThrow('UNAUTHORISED');
  });

  it('accepts customers, drivers and staff, and tells them only the unread count and the contract version', async () => {
    const cu = await customer(ctx); await giveEvent(cu);
    const w = await as(cu.access); const ready = (await w.until('ready'))[0];
    expect(ready).toMatchObject({ v: 1, type: 'ready', unread: 1 }); expect(Object.keys(ready).sort()).toEqual(['event', 'serverTime', 'type', 'unread', 'v']);
    const st = await staffToken(ctx, 'SUPPORT'); await (await as(st.access)).until('ready');
  });

  it('delivers a created signal to the owner only, after commit, with no message text', async () => {
    const a = await customer(ctx); const b = await customer(ctx);
    const wa = await as(a.access); await wa.until('ready'); const wb = await as(b.access); await wb.until('ready');
    await giveEvent(a);
    const created = (await wa.until('notification.created'))[0];
    expect(Object.keys(created).sort()).toEqual(['category', 'createdAt', 'event', 'id', 'serverTime', 'type', 'v']);
    expect(created.category).toBe('safety');
    const row = (await q(ctx, `SELECT id FROM notifications WHERE user_id = $1 AND channel = 'in_app'`, [a.userId]))[0];
    expect(created.id).toBe(row.id);
    expect((await wa.until('notification.unread-count'))[0].unread).toBe(1);
    expect(await wb.quiet()).toEqual([]); // the other account hears nothing
    expect(JSON.stringify(wa.msgs)).not.toMatch(/message|title|body|TEST wording/i);
  });

  it('does not signal for a transaction that never committed', async () => {
    const a = await customer(ctx); const w = await as(a.access); await w.until('ready');
    await expect(ctx.ds.transaction(async (m) => {
      const inc = (await m.query(`INSERT INTO safety_incidents (reported_by, incident_type, severity, status, description) VALUES ($1,'other','low','open','x') RETURNING id`, [a.userId]))[0].id;
      await m.query(`INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload) VALUES ('safety.incident_resolved','safety_incident',$1,$2::jsonb)`, [inc, JSON.stringify({ incidentId: inc, version: 1 })]);
      throw new Error('rollback');
    })).rejects.toThrow();
    await drain(ctx);
    expect(await w.quiet()).toEqual([]);
  });

  it('keeps every tab of one account in sync on read and read-all, and ignores anything the client sends', async () => {
    const a = await customer(ctx); await giveEvent(a); await giveEvent(a);
    const t1 = await as(a.access); const t2 = await as(a.access); await t1.until('ready'); await t2.until('ready');
    const id = (await q(ctx, `SELECT id FROM notifications WHERE user_id = $1 AND channel = 'in_app' LIMIT 1`, [a.userId]))[0].id;
    expect((await new Client(ctx).call('POST', `/notifications/${id}/read`, { token: a.access })).status).toBe(200);
    expect((await t2.until('notification.read'))[0].id).toBe(id);
    expect((await t2.until('notification.unread-count'))[0].unread).toBe(1);
    await new Client(ctx).call('POST', '/notifications/read-all', { token: a.access, body: {} });
    await t1.until('notification.read-all'); expect((await t1.until('notification.unread-count', 2))[1].unread).toBe(0);
    // the namespace defines no client events: asking for another user's room or id is simply never answered
    const other = await customer(ctx); await giveEvent(other);
    t1.s.emit('subscribe', { userId: other.userId, room: `user:${other.userId}` }); t1.s.emit('join', `user:${other.userId}`);
    const before = t1.msgs.length; await new Promise((r) => setTimeout(r, 600));
    expect(t1.msgs.length).toBe(before);
  });

  it('recovers after a reconnect from the inbox, not from replayed socket messages', async () => {
    const a = await customer(ctx); const w = await as(a.access); await w.until('ready'); w.s.close(); await w.closed();
    await giveEvent(a); // arrives while offline
    const again = await as(a.access); expect((await again.until('ready'))[0].unread).toBe(1);
    expect(again.of('notification.created')).toHaveLength(0); // nothing is replayed
    expect((await new Client(ctx).call('GET', '/notifications/unread-count', { token: a.access })).data.unread).toBe(1);
  });

  it('ends delivery when the session is revoked or the account is suspended, and rejects the next handshake', async () => {
    const a = await customer(ctx); const b = await customer(ctx);
    const wa = await as(a.access); const wb = await as(b.access); await wa.until('ready'); await wb.until('ready');
    await q(ctx, `UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'admin_revoked' WHERE user_id = $1`, [a.userId]);
    await q(ctx, `UPDATE users SET status = 'suspended' WHERE id = $1`, [b.userId]);
    await Promise.race([Promise.all([wa.closed(), wb.closed()]), new Promise((_r, rej) => setTimeout(() => rej(new Error('sockets stayed open')), 25000))]);
    await giveEvent(a); await giveEvent(b);
    expect(wa.of('notification.created')).toHaveLength(0); expect(wb.of('notification.created')).toHaveLength(0);
    await expect(as(a.access)).rejects.toThrow('UNAUTHORISED'); await expect(as(b.access)).rejects.toThrow('UNAUTHORISED');
  }, 40000);

  it('caps connections per user and is switched off by configuration', async () => {
    const a = await customer(ctx); cfg().set('NOTIFICATION_SOCKET_MAX_CONNECTIONS_PER_USER', '2');
    await as(a.access); await as(a.access);
    await expect(as(a.access)).rejects.toThrow('TOO_MANY_CONNECTIONS');
    cfg().set('NOTIFICATION_SOCKET_ENABLED', 'false');
    await expect(as((await customer(ctx)).access)).rejects.toThrow('NOTIFICATIONS_DISABLED');
  });
  void Orchestrator;
});
