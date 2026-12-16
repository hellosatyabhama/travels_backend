// @db-gen:manual
import { Logger, OnModuleDestroy } from '@nestjs/common';
import { ConnectedSocket, MessageBody, OnGatewayDisconnect, OnGatewayInit, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { AuthConfig } from '../auth/auth.config';
import { AuthorizationService } from '../auth/authorization/authorization.service';
import { SessionService } from '../auth/services/session.service';
import { TokenService } from '../auth/tokens/token.service';
import { TrackingAccessService } from './tracking-access.service';
import { TrackingConfig } from './tracking.config';
import { LocationEvent, SessionEndedEvent, TrackingEventsService } from './tracking-events.service';
import { TrackingQueryService } from './tracking-query.service';

/**
 * Real-time, READ-ONLY tracking delivery, namespace `/tracking` (event contract v1: docs/tracking/websocket-event-contract.md).
 *
 * Nothing here trusts the HTTP guards (they are no-ops outside HTTP). Every connection is authenticated by this gateway itself, and every delivery is
 * decided from in-memory subscription state that is mutated SYNCHRONOUSLY by the revocation handlers, so once a revocation has been processed in this
 * process no queued older event can still be sent to that subscriber (Node runs handlers one at a time).
 *
 * Authority has three layers:
 *   1. event-driven: PostgreSQL NOTIFY from fn_end_tracking_sessions (fires after COMMIT, for every path that ends a session) and direct calls from this module;
 *   2. a timer re-checking token expiry, auth session, account, permissions and trip authority for every subscription each TRACKING_SOCKET_REVALIDATE_SECONDS;
 *   3. a deadline per subscription: a subscription whose last successful check is older than twice that interval receives nothing (fail closed if the timer is late).
 * Already transmitted messages cannot be recalled; the contract states this.
 */
interface Sub { tripId: string; role: 'customer' | 'staff'; sessionId: string | null; lastMicros: bigint | null; staleSent: boolean; validUntil: number; revoked: boolean }
interface Data { userId: string; authSid: string; accountType: string; exp: number; subs: Map<string, Sub>; subscribeTimes: number[] }

const V = 1;
const env = (type: string, body: Record<string, unknown>) => ({ v: V, type, serverTime: new Date().toISOString(), ...body });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@WebSocketGateway({ namespace: '/tracking', cors: false, transports: ['websocket', 'polling'], maxHttpBufferSize: 2048, pingInterval: 20000, pingTimeout: 15000, connectTimeout: 10000 })
export class TrackingGateway implements OnGatewayInit, OnGatewayDisconnect, OnModuleDestroy {
  @WebSocketServer() ns!: Namespace;
  private readonly log = new Logger('TrackingGateway');
  private timer: NodeJS.Timeout | null = null;
  private readonly perUser = new Map<string, Set<string>>();
  private readonly attempts = new Map<string, number[]>();
  private busy = false;

  constructor(
    private readonly cfg: TrackingConfig, private readonly tokens: TokenService, private readonly sessions: SessionService, private readonly auth: AuthorizationService,
    private readonly authCfg: AuthConfig, private readonly access: TrackingAccessService, private readonly query: TrackingQueryService, private readonly bus: TrackingEventsService,
  ) {}

  afterInit(ns: Namespace) {
    ns.use((socket, next) => { void this.authenticate(socket).then(() => next(), (e: Error) => next(new Error(e.message === 'TOO_MANY_CONNECTIONS' ? 'TOO_MANY_CONNECTIONS' : e.message === 'RATE_LIMITED' ? 'RATE_LIMITED' : e.message === 'TRACKING_DISABLED' ? 'TRACKING_DISABLED' : 'UNAUTHORISED'))); });
    ns.on('connection', (socket) => this.onConnect(socket));
    this.bus.onLocation((e) => this.deliverLocation(e));
    this.bus.onEnded((e) => this.onEnded(e));
    this.bus.onAuthority((e) => { void this.onAuthority(e.tripId, e.userId); });
    const every = Math.max(5, this.cfg.socketRevalidateSeconds) * 1000;
    this.timer = setInterval(() => { void this.sweep(); }, Math.min(every, 5000)); this.timer.unref?.();
    this.revalEvery = every;
  }
  private revalEvery = 30000;
  private lastFull = 0;
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  // ------------------------------------------------------------------ handshake
  private async authenticate(socket: Socket): Promise<void> {
    if (!this.cfg.enabled) throw new Error('TRACKING_DISABLED');
    const ip = socket.handshake.address || 'unknown';
    const now = Date.now(); const a = (this.attempts.get(ip) ?? []).filter((t) => now - t < 60_000);
    a.push(now); this.attempts.set(ip, a);
    if (this.attempts.size > 5000) for (const [k, v] of this.attempts) if (!v.length || now - v[v.length - 1] > 60_000) this.attempts.delete(k);
    if (a.length > 30) throw new Error('RATE_LIMITED');
    const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token; // never the query string, never a header we would have to log
    if (typeof token !== 'string') throw new Error('UNAUTHORISED');
    const t = await this.tokens.verify(token, 'access'); // signature, issuer, audience, purpose and expiry
    const s = await this.sessions.loadForAccess(t.sid!, t.sub);
    if (!s || s.revoked_at || new Date(s.expires_at) <= new Date() || s.deleted_at || s.status !== 'active') throw new Error('UNAUTHORISED');
    if (s.account_type === 'staff' && this.authCfg.staffMfaRequired && !s.mfa_verified_at) throw new Error('UNAUTHORISED');
    if (s.account_type === 'driver') throw new Error('UNAUTHORISED'); // drivers send over HTTP only; the socket is for watching
    const perms = await this.auth.platformPermissions(t.sub, s.account_type);
    if (!perms.has('tracking:read')) throw new Error('UNAUTHORISED');
    const set = this.perUser.get(t.sub) ?? new Set<string>();
    if (set.size >= this.cfg.socketMaxConnectionsPerUser) throw new Error('TOO_MANY_CONNECTIONS');
    (socket.data as Data) = { userId: t.sub, authSid: t.sid!, accountType: s.account_type, exp: t.exp, subs: new Map(), subscribeTimes: [] };
  }

  private onConnect(socket: Socket) {
    const d = socket.data as Data;
    const set = this.perUser.get(d.userId) ?? new Set<string>(); set.add(socket.id); this.perUser.set(d.userId, set);
    socket.emit('ready', env('ready', { maxSubscriptions: this.cfg.socketMaxSubscriptions, staleAfterSeconds: this.cfg.staleAfterSeconds }));
  }
  handleDisconnect(socket: Socket) {
    const d = socket.data as Data | undefined; if (!d?.userId) return;
    d.subs.clear();
    const set = this.perUser.get(d.userId); if (set) { set.delete(socket.id); if (!set.size) this.perUser.delete(d.userId); }
  }

  // ------------------------------------------------------------------ client requests (the only two)
  @SubscribeMessage('subscribe')
  async subscribe(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const d = socket.data as Data;
    const now = Date.now(); d.subscribeTimes = d.subscribeTimes.filter((t) => now - t < 60_000);
    if (d.subscribeTimes.length >= this.cfg.socketSubscribesPerMinute) return this.err(socket, 'RATE_LIMITED', 'too many subscription requests');
    d.subscribeTimes.push(now);
    const tripId = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as { tripId?: unknown }).tripId : undefined;
    if (typeof tripId !== 'string' || !UUID.test(tripId)) return this.err(socket, 'INVALID_REQUEST', 'tripId must be a UUID');
    if (d.subs.has(tripId)) return this.err(socket, 'ALREADY_SUBSCRIBED', 'already subscribed to this trip', tripId);
    if (d.subs.size >= this.cfg.socketMaxSubscriptions) return this.err(socket, 'TOO_MANY_SUBSCRIPTIONS', 'subscription limit reached', tripId);
    if (!(await this.stillAuthenticated(d))) { this.dropAll(socket, 'unauthenticated'); socket.disconnect(true); return; }
    const role = await this.roleFor(d, tripId);
    if (!role) return this.err(socket, 'NOT_FOUND', 'trip not found', tripId); // no access and no such trip answer identically
    if (d.subs.size >= this.cfg.socketMaxSubscriptions || d.subs.has(tripId)) return this.err(socket, 'TOO_MANY_SUBSCRIPTIONS', 'subscription limit reached', tripId);
    const sub: Sub = { tripId, role, sessionId: null, lastMicros: null, staleSent: false, validUntil: Date.now() + 2 * this.revalEvery, revoked: false };
    d.subs.set(tripId, sub);
    await socket.join(this.room(tripId)); // the server picks the room; the client never names one
    socket.emit('subscribed', env('subscribed', { tripId }));
    await this.sendSnapshot(socket, sub);
    return { v: V, ok: true };
  }

  @SubscribeMessage('unsubscribe')
  async unsubscribe(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const d = socket.data as Data;
    const tripId = typeof body === 'object' && body !== null ? (body as { tripId?: unknown }).tripId : undefined;
    if (typeof tripId !== 'string' || !d.subs.has(tripId)) return { v: V, ok: true };
    d.subs.delete(tripId); await socket.leave(this.room(tripId));
    return { v: V, ok: true };
  }

  // ------------------------------------------------------------------ authority
  private room(tripId: string) { return `trip:${tripId}`; }
  private err(socket: Socket, code: string, message: string, tripId?: string) { const e = env('error', { code, message, ...(tripId ? { tripId } : {}) }); socket.emit('error', e); return { v: V, ok: false, code }; }

  private async stillAuthenticated(d: Data): Promise<boolean> {
    if (d.exp * 1000 <= Date.now()) return false;
    try {
      const s = await this.sessions.loadForAccess(d.authSid, d.userId);
      return !!s && !s.revoked_at && new Date(s.expires_at) > new Date() && !s.deleted_at && s.status === 'active';
    } catch { return false; } // cannot establish -> not authorised
  }
  private async roleFor(d: Data, tripId: string): Promise<'customer' | 'staff' | null> {
    try {
      if (d.accountType === 'customer') return (await this.access.customerOwnsTrip(d.userId, tripId)) && (await this.auth.platformPermissions(d.userId, d.accountType)).has('tracking:read') ? 'customer' : null;
      if (d.accountType === 'staff') return (await this.access.staffMayView(d.userId, d.accountType, tripId)) ? 'staff' : null;
      return null;
    } catch { return null; }
  }

  private async sendSnapshot(socket: Socket, sub: Sub) {
    const snap = await this.access.snapshot(sub.tripId);
    if (!snap) return;
    const data = sub.role === 'customer' ? await this.query.customerProjection(sub.tripId) : { tripId: sub.tripId, state: snap.state, position: snap.position, staleAfterSeconds: this.cfg.staleAfterSeconds };
    sub.sessionId = snap.state === 'live' || snap.state === 'stale' || (snap.state === 'unavailable' && snap.sessionId && snap.startedAt && (await this.activeSession(sub.tripId)) === snap.sessionId) ? snap.sessionId : null;
    sub.lastMicros = snap.position ? BigInt(Date.parse(snap.position.recordedAt)) * 1000n : null; sub.staleSent = snap.state === 'stale';
    socket.emit('snapshot', env('snapshot', data));
    if (snap.state === 'unavailable' || snap.state === 'ended') socket.emit('unavailable', env('unavailable', { tripId: sub.tripId, state: snap.state }));
  }
  private async activeSession(tripId: string): Promise<string | null> { return (await this.access.activeSessionId(tripId)); }

  /**
   * Called for each location event after the ingest transaction committed. Authorisation is re-established FROM THE DATABASE for every subscriber before its
   * coordinates are written to the socket (not only on the periodic sweep), so a permission, ownership, case, session or account change takes effect for the very
   * next location. Linearization point: the emit below, which runs in the same synchronous step as the last in-memory check; anything that ended authority
   * before it (including onEnded, which clears sub.sessionId synchronously) prevents the emit. A message already written to the network cannot be recalled.
   * Cost: about three small indexed reads per subscriber per accepted event (documented trade-off; a trip normally has one or two subscribers).
   */
  private deliverLocation(e: LocationEvent) {
    const now = Date.now();
    for (const socket of this.socketsIn(e.tripId)) {
      const d = socket.data as Data; const sub = d.subs.get(e.tripId);
      if (!sub || sub.revoked || sub.sessionId !== e.sessionId || now > sub.validUntil || d.exp * 1000 <= now) continue;
      void this.deliverChecked(socket, d, sub, e);
    }
  }

  private async deliverChecked(socket: Socket, d: Data, sub: Sub, e: LocationEvent) {
    let ok = false; let reason = 'access_removed'; let role: Sub['role'] | null = null;
    try {
      if (!(await this.stillAuthenticated(d))) { reason = 'unauthenticated'; }
      else { role = await this.roleFor(d, e.tripId); ok = role !== null; }
    } catch { ok = false; reason = 'authorisation_unconfirmed'; } // cannot establish -> nothing is sent
    if (!ok) {
      if (reason === 'unauthenticated') { this.dropAll(socket, reason); socket.disconnect(true); return; }
      if (!sub.revoked && d.subs.get(e.tripId) === sub) { sub.revoked = true; d.subs.delete(e.tripId); socket.emit('subscription.revoked', env('subscription.revoked', { tripId: e.tripId, reason })); void socket.leave(this.room(e.tripId)); }
      return;
    }
    // everything below is synchronous: re-check the in-memory state that may have changed while the database was consulted
    if (sub.revoked || d.subs.get(e.tripId) !== sub || sub.sessionId !== e.sessionId || Date.now() > sub.validUntil || d.exp * 1000 <= Date.now()) return;
    sub.role = role!; sub.validUntil = Math.max(sub.validUntil, Date.now() + 2 * this.revalEvery);
    const rec = BigInt(e.micros);
    if (sub.lastMicros !== null && rec < sub.lastMicros) return; // never send backwards
    sub.lastMicros = rec; sub.staleSent = false;
    const base = { tripId: e.tripId, latitude: e.lat, longitude: e.lng, accuracyM: e.acc, headingDeg: e.hdg, recordedAt: e.rec };
    socket.emit('location', env('location', sub.role === 'staff' ? { ...base, speedMps: e.spd } : base));
  }

  private socketsIn(tripId: string): Socket[] {
    const ids = this.ns?.adapter?.rooms?.get(this.room(tripId)); const out: Socket[] = [];
    if (!ids) return out;
    for (const id of ids) { const s = this.ns.sockets.get(id); if (s) out.push(s); }
    return out;
  }

  private onEnded(e: SessionEndedEvent) {
    for (const socket of this.socketsIn(e.tripId)) {
      const sub = (socket.data as Data).subs.get(e.tripId);
      if (!sub || sub.sessionId !== e.sessionId) continue;
      sub.sessionId = null; sub.lastMicros = null; // synchronously: from this instant nothing is delivered for the ended session
      const terminal = ['trip_completed', 'trip_cancelled', 'trip_interrupted', 'trip_no_show', 'booking_cancelled'].includes(e.reason);
      socket.emit('unavailable', env('unavailable', { tripId: e.tripId, state: terminal ? 'ended' : 'unavailable' })); // never the reason
    }
  }

  /** A session started or authority changed for a trip: subscribers without a session look again (a replacement driver gets a fresh snapshot). */
  private async onAuthority(tripId?: string, userId?: string) {
    if (!tripId) return;
    for (const socket of this.socketsIn(tripId)) {
      const d = socket.data as Data; if (userId && d.userId !== userId) continue;
      const sub = d.subs.get(tripId);
      if (sub && !sub.revoked && !sub.sessionId) { try { await this.sendSnapshot(socket, sub); } catch { /* next sweep retries */ } }
    }
  }

  private dropAll(socket: Socket, reason: string) {
    const d = socket.data as Data;
    for (const [tripId, sub] of d.subs) { sub.revoked = true; socket.emit('subscription.revoked', env('subscription.revoked', { tripId, reason })); void socket.leave(this.room(tripId)); }
    d.subs.clear();
  }

  /** Timer: stale notices every tick; full revalidation of every socket once per interval. Bounded: one pass at a time, sequential. */
  private async sweep() {
    const now = Date.now();
    for (const socket of this.ns?.sockets?.values() ?? []) {
      const d = socket.data as Data | undefined; if (!d?.subs) continue;
      if (d.exp * 1000 <= now) { this.dropAll(socket, 'token_expired'); socket.disconnect(true); continue; }
      for (const sub of d.subs.values()) {
        if (sub.lastMicros !== null && !sub.staleSent && sub.sessionId && Number(BigInt(now) * 1000n - sub.lastMicros) / 1e6 > this.cfg.staleAfterSeconds) { sub.staleSent = true; socket.emit('stale', env('stale', { tripId: sub.tripId, staleAfterSeconds: this.cfg.staleAfterSeconds })); }
        if (now > sub.validUntil && !sub.revoked) { sub.revoked = true; socket.emit('subscription.revoked', env('subscription.revoked', { tripId: sub.tripId, reason: 'authorisation_unconfirmed' })); void socket.leave(this.room(sub.tripId)); d.subs.delete(sub.tripId); }
      }
    }
    if (this.busy || now - this.lastFull < this.revalEvery) return;
    this.busy = true; this.lastFull = now;
    try {
      for (const socket of [...(this.ns?.sockets?.values() ?? [])]) {
        const d = socket.data as Data | undefined; if (!d?.subs || !d.subs.size) continue;
        if (!(await this.stillAuthenticated(d))) { this.dropAll(socket, 'unauthenticated'); socket.disconnect(true); continue; }
        for (const sub of [...d.subs.values()]) {
          const role = await this.roleFor(d, sub.tripId);
          if (!role) { sub.revoked = true; d.subs.delete(sub.tripId); socket.emit('subscription.revoked', env('subscription.revoked', { tripId: sub.tripId, reason: 'access_removed' })); await socket.leave(this.room(sub.tripId)); }
          else { sub.validUntil = Date.now() + 2 * this.revalEvery; sub.role = role; if (!sub.sessionId) await this.sendSnapshotIfNew(socket, sub); }
        }
      }
    } catch { this.log.warn('revalidation pass failed; subscriptions expire on their deadline'); } finally { this.busy = false; }
  }
  private async sendSnapshotIfNew(socket: Socket, sub: Sub) { const a = await this.activeSession(sub.tripId); if (a) await this.sendSnapshot(socket, sub); }
}
