import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { TrackingConfig } from './tracking.config';

/** What the cache holds: the latest accepted point of ONE tracking session (never history, never identity beyond ids). */
export interface CachedPosition {
  micros: string; seq: string; eid: string; // order key: microseconds since epoch, sequence, event id as 32 lowercase hex digits
  lat: number; lng: number; acc: number | null; hdg: number | null; spd: number | null; rec: string; // rec = ISO recorded time
}

/**
 * Redis latest-location cache (Phase 16.5). Redis is an ACCELERATOR: PostgreSQL stays the source of truth and of authorisation.
 *  - keyed by tracking SESSION, so a replacement driver's session never reads the old driver's value (assignment-generation isolation);
 *  - written only after the database transaction committed, by an atomic compare-and-set that mirrors fn_upsert_driver_location_latest
 *    (recorded time, then sequence, then event id), so concurrent or delayed writers cannot let an older point win;
 *  - a FENCE key, set when a session ends, makes a late write from an old in-flight request a no-op;
 *  - every failure is swallowed into "miss" / "not written": a Redis problem can never fail or undo an accepted location, and expiry never means "trip ended".
 */
const CAS = `
if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
local cur = redis.call('HMGET', KEYS[1], 'm', 's', 'e')
if cur[1] then
  local cm, cs = tonumber(cur[1]), tonumber(cur[2])
  local m, s = tonumber(ARGV[1]), tonumber(ARGV[2])
  if m < cm then return 0 end
  if m == cm then
    if s < cs then return 0 end
    if s == cs and ARGV[3] <= cur[3] then return 0 end
  end
end
redis.call('HSET', KEYS[1], 'm', ARGV[1], 's', ARGV[2], 'e', ARGV[3], 'v', ARGV[4])
redis.call('EXPIRE', KEYS[1], ARGV[5])
return 1
`;

@Injectable()
export class LatestLocationCache {
  private readonly log = new Logger('TrackingCache');
  constructor(private readonly redis: RedisService, private readonly cfg: TrackingConfig) {}

  private key(sessionId: string) { return `sb-travels:trk:v1:latest:${sessionId}`; }
  private fenceKey(sessionId: string) { return `sb-travels:trk:v1:fence:${sessionId}`; }
  private warn(op: string, e: unknown) { this.log.warn(`cache ${op} failed (${(e as { name?: string })?.name ?? 'error'})`); } // never the message: it could echo a value

  /** Returns true when the point became the cached latest. False when older/equal, fenced, or Redis is unavailable. */
  async put(sessionId: string, p: CachedPosition): Promise<boolean> {
    try {
      const r = await this.redis.getClient().eval(CAS, 2, this.key(sessionId), this.fenceKey(sessionId), p.micros, p.seq, p.eid, JSON.stringify(p), String(this.cfg.cacheTtlSeconds));
      return Number(r) === 1;
    } catch (e) { this.warn('write', e); return false; }
  }

  async get(sessionId: string): Promise<CachedPosition | null> {
    try {
      const v = await this.redis.getClient().hget(this.key(sessionId), 'v');
      if (!v) return null;
      const p = JSON.parse(v) as CachedPosition;
      return typeof p?.lat === 'number' && typeof p?.lng === 'number' && typeof p?.micros === 'string' ? p : null;
    } catch (e) { this.warn('read', e); return null; }
  }

  /** Called after the commit that ended a session: drop the value and fence late writers. */
  async invalidate(sessionId: string): Promise<void> {
    try {
      const ttl = Math.max(this.cfg.cacheTtlSeconds, 300) + 60;
      await this.redis.getClient().multi().set(this.fenceKey(sessionId), '1', 'EX', ttl).del(this.key(sessionId)).exec();
    } catch (e) { this.warn('invalidate', e); }
  }
}
