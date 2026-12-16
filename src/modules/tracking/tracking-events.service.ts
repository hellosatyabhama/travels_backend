import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter } from 'node:events';
import { Client } from 'pg';
import { LatestLocationCache } from './latest-location.cache';
import { TrackingConfig } from './tracking.config';

export interface LocationEvent { sessionId: string; tripId: string; driverId: string; lat: number; lng: number; acc: number | null; hdg: number | null; spd: number | null; rec: string; micros: string }
export interface SessionEndedEvent { sessionId: string; tripId: string; reason: string }
export interface AuthorityChanged { userId?: string; tripId?: string; reason: string }

/**
 * In-process tracking event bus (single instance today) plus the database listener.
 *
 * Authority changes arrive from TWO places, and both converge here:
 *  1. PostgreSQL NOTIFY 'tracking_session_ended', sent by fn_end_tracking_sessions. PostgreSQL delivers it only when the ending transaction COMMITS, and
 *     fn_end_tracking_sessions runs for EVERY ending path (Phase 15 triggers included), so no revocation can precede or miss its cause.
 *  2. direct calls from this module's own services right after their commit (faster, and the only path if the listener is down).
 * Both are idempotent. Neither carries a coordinate. The socket gateway also re-checks authority on a timer, so a lost notification delays revocation by at most
 * TRACKING_SOCKET_REVALIDATE_SECONDS.
 */
@Injectable()
export class TrackingEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly bus = new EventEmitter();
  private readonly log = new Logger('TrackingEvents');
  private client: Client | null = null;
  private stopped = false;
  private retry: NodeJS.Timeout | null = null;

  constructor(private readonly cfg: TrackingConfig, private readonly env: ConfigService, private readonly cache: LatestLocationCache) { this.bus.setMaxListeners(0); }

  onLocation(fn: (e: LocationEvent) => void) { this.bus.on('location', fn); }
  onEnded(fn: (e: SessionEndedEvent) => void) { this.bus.on('ended', fn); }
  onAuthority(fn: (e: AuthorityChanged) => void) { this.bus.on('authority', fn); }
  publishLocation(e: LocationEvent) { try { this.bus.emit('location', e); } catch { this.log.warn('location listener failed'); } }
  publishEnded(e: SessionEndedEvent) { void this.cache.invalidate(e.sessionId); try { this.bus.emit('ended', e); } catch { this.log.warn('ended listener failed'); } }
  publishAuthority(e: AuthorityChanged) { try { this.bus.emit('authority', e); } catch { this.log.warn('authority listener failed'); } }

  async onModuleInit(): Promise<void> { if (this.cfg.enabled) await this.listen(); }
  async onModuleDestroy(): Promise<void> {
    this.stopped = true; if (this.retry) clearTimeout(this.retry);
    const c = this.client; this.client = null;
    if (c) { try { await c.end(); } catch { /* closing */ } }
  }

  private async listen(): Promise<void> {
    if (this.stopped) return;
    const c = new Client({
      host: this.env.getOrThrow<string>('DB_HOST'), port: this.env.get<number>('DB_PORT', 5433), user: this.env.getOrThrow<string>('DB_USERNAME'),
      password: this.env.getOrThrow<string>('DB_PASSWORD'), database: this.env.getOrThrow<string>('DB_DATABASE'), connectionTimeoutMillis: 5000, application_name: 'tracking-listener',
    });
    const again = () => { if (this.stopped || this.retry) return; this.client = null; this.retry = setTimeout(() => { this.retry = null; void this.listen(); }, 3000); this.retry.unref?.(); };
    c.on('error', () => { this.log.warn('listener connection lost; the gateway keeps revalidating on its timer'); again(); });
    c.on('end', again);
    c.on('notification', (m) => {
      if (m.channel !== 'tracking_session_ended' || !m.payload) return;
      try {
        const p = JSON.parse(m.payload) as { sessionId?: string; tripId?: string; reason?: string };
        if (typeof p.sessionId === 'string' && typeof p.tripId === 'string') this.publishEnded({ sessionId: p.sessionId, tripId: p.tripId, reason: String(p.reason ?? 'ended') });
      } catch { this.log.warn('ignored a malformed notification'); }
    });
    try { await c.connect(); await c.query('LISTEN tracking_session_ended'); this.client = c; } catch { this.log.warn('listener could not connect; will retry'); try { await c.end(); } catch { /* ignore */ } again(); }
  }
}
