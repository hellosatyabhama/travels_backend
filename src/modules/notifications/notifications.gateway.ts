// @db-gen:manual
import { Logger, OnModuleDestroy } from '@nestjs/common';
import { OnGatewayDisconnect, OnGatewayInit, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { AuthConfig } from '../auth/auth.config';
import { SessionService } from '../auth/services/session.service';
import { TokenService } from '../auth/tokens/token.service';
import { InboxService } from './inbox.service';
import { NotificationsConfig } from './notifications.config';
import { InboxSignal, NotificationBus } from './realtime.bus';

/**
 * Best-effort real-time hint channel, namespace `/notifications` (contract v1: docs/notifications/notification-websocket-contract.md).
 *  - The server NEVER trusts anything from the client except the access token in the handshake `auth.token` (not the query string). Identity, account type and the
 *    room are derived from the verified token; the client cannot name a user or room and the namespace accepts no client events at all, so there is nothing to
 *    subscribe to and cross-account subscription is structurally impossible.
 *  - The token, its session (not revoked, not expired), the account (active) and the staff MFA requirement are checked at connect and again every
 *    NOTIFICATION_SOCKET_REVALIDATE_SECONDS; a failed check disconnects the socket (suspension/session revocation end delivery within one interval).
 *  - Signals are emitted by the process AFTER the database commit and carry ids and counters only, never message text. A socket that was offline recovers from
 *    GET /notifications and GET /notifications/unread-count: the inbox, not the socket, is the source of truth.
 *  - Per-IP handshake limit, per-user connection cap, 1 KB message ceiling. Single-instance: a signal reaches only sockets connected to the process that produced it.
 *  - Disabled unless NOTIFICATION_SOCKET_ENABLED=true. The tracking namespace is untouched.
 */
interface Data { userId: string; authSid: string; accountType: string; exp: number; validUntil: number }
const V = 1;
const env = (type: string, body: Record<string, unknown> = {}) => ({ v: V, type, serverTime: new Date().toISOString(), ...body });

@WebSocketGateway({ namespace: '/notifications', cors: false, transports: ['websocket', 'polling'], maxHttpBufferSize: 1024, pingInterval: 20000, pingTimeout: 15000, connectTimeout: 10000 })
export class NotificationsGateway implements OnGatewayInit, OnGatewayDisconnect, OnModuleDestroy {
  @WebSocketServer() ns!: Namespace;
  private readonly log = new Logger('NotificationsGateway');
  private readonly perUser = new Map<string, Set<string>>();
  private readonly attempts = new Map<string, number[]>();
  private timer: NodeJS.Timeout | null = null;
  private off: (() => void) | null = null;
  private busy = false;

  constructor(
    private readonly cfg: NotificationsConfig, private readonly tokens: TokenService, private readonly sessions: SessionService,
    private readonly authCfg: AuthConfig, private readonly bus: NotificationBus, private readonly inbox: InboxService,
  ) {}

  afterInit(ns: Namespace) {
    ns.use((socket, next) => { void this.authenticate(socket).then(() => next(), (e: Error) => next(new Error(['NOTIFICATIONS_DISABLED', 'RATE_LIMITED', 'TOO_MANY_CONNECTIONS'].includes(e.message) ? e.message : 'UNAUTHORISED'))); });
    ns.on('connection', (socket) => { void this.onConnect(socket); });
    this.off = this.bus.on((s) => this.deliver(s));
    this.timer = setInterval(() => { void this.sweep(); }, Math.min(5000, Math.max(1, this.cfg.socketRevalidateSeconds) * 1000));
    this.timer.unref?.();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); this.off?.(); }

  private async authenticate(socket: Socket): Promise<void> {
    if (!this.cfg.socketEnabled) throw new Error('NOTIFICATIONS_DISABLED');
    const ip = socket.handshake.address || 'unknown';
    const now = Date.now(); const a = (this.attempts.get(ip) ?? []).filter((t) => now - t < 60_000);
    a.push(now); this.attempts.set(ip, a);
    if (this.attempts.size > 5000) for (const [k, v] of this.attempts) if (!v.length || now - v[v.length - 1] > 60_000) this.attempts.delete(k);
    if (a.length > 30) throw new Error('RATE_LIMITED');
    const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    if (typeof token !== 'string') throw new Error('UNAUTHORISED');
    const t = await this.tokens.verify(token, 'access');
    await this.check(t.sub, t.sid!);
    const set = this.perUser.get(t.sub) ?? new Set<string>();
    if (set.size >= this.cfg.socketMaxConnectionsPerUser) throw new Error('TOO_MANY_CONNECTIONS');
    const s = (await this.sessions.loadForAccess(t.sid!, t.sub))!;
    (socket.data as Data) = { userId: t.sub, authSid: t.sid!, accountType: s.account_type, exp: t.exp, validUntil: Date.now() + 2 * this.cfg.socketRevalidateSeconds * 1000 };
  }

  /** the single "is this principal still allowed" decision, used at connect and on every sweep */
  private async check(userId: string, sid: string): Promise<void> {
    const s = await this.sessions.loadForAccess(sid, userId);
    if (!s || s.revoked_at || new Date(s.expires_at) <= new Date() || s.deleted_at || s.status !== 'active') throw new Error('UNAUTHORISED');
    if (s.account_type === 'staff' && this.authCfg.staffMfaRequired && !s.mfa_verified_at) throw new Error('UNAUTHORISED');
  }

  private async onConnect(socket: Socket) {
    const d = socket.data as Data;
    const set = this.perUser.get(d.userId) ?? new Set<string>(); set.add(socket.id); this.perUser.set(d.userId, set);
    await socket.join(this.room(d.userId));
    let unread = 0; try { unread = await this.inbox.unreadCount(d.userId); } catch { /* the count is a convenience; the REST endpoint remains */ }
    socket.emit('ready', env('ready', { unread }));
    socket.on('message', () => undefined); // no client events are defined
  }

  handleDisconnect(socket: Socket) {
    const d = socket.data as Data | undefined; if (!d?.userId) return;
    const set = this.perUser.get(d.userId); if (set) { set.delete(socket.id); if (!set.size) this.perUser.delete(d.userId); }
  }

  private room(userId: string) { return `user:${userId}`; }

  private deliver(s: InboxSignal) {
    if (!this.ns) return;
    const room = this.room(s.userId);
    if (s.type === 'created') {
      this.ns.to(room).emit('notification.created', env('notification.created', { id: s.id, category: s.category, createdAt: s.createdAt }));
      void this.inbox.unreadCount(s.userId).then((n) => this.ns.to(room).emit('notification.unread-count', env('notification.unread-count', { unread: n }))).catch(() => undefined);
    } else if (s.type === 'read') {
      this.ns.to(room).emit('notification.read', env('notification.read', { id: s.id }));
      void this.inbox.unreadCount(s.userId).then((n) => this.ns.to(room).emit('notification.unread-count', env('notification.unread-count', { unread: n }))).catch(() => undefined);
    } else {
      this.ns.to(room).emit('notification.read-all', env('notification.read-all'));
      this.ns.to(room).emit('notification.unread-count', env('notification.unread-count', { unread: 0 }));
    }
  }

  /** Re-validates every connected socket; a failure (or a missed deadline) disconnects it. */
  private async sweep() {
    if (this.busy || !this.ns) return; this.busy = true;
    try {
      const interval = Math.max(5, this.cfg.socketRevalidateSeconds) * 1000;
      for (const socket of this.ns.sockets.values()) {
        const d = socket.data as Data | undefined; if (!d?.userId) continue;
        const now = Date.now();
        if (d.exp * 1000 <= now) { socket.disconnect(true); continue; }
        if (now < d.validUntil - interval) continue; // checked recently enough
        try { await this.check(d.userId, d.authSid); d.validUntil = now + 2 * interval; } catch { socket.disconnect(true); }
      }
    } catch { this.log.warn('socket revalidation pass failed'); } finally { this.busy = false; }
  }
}
