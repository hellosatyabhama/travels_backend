import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal } from '../auth/auth.types';
import { RateLimitService } from '../../infrastructure/security/rate-limit.service';
import { LatestLocationCache } from './latest-location.cache';
import { PartitionMaintenanceService } from './partition-maintenance.service';
import { TrackingConfig } from './tracking.config';
import { TrackingEventsService } from './tracking-events.service';
import { TrackingSessionService } from './tracking-session.service';
import { IngestLocationsDto } from './tracking.dto';
import {
  EventKey, TRACKING_WINDOW, compareKeys, conflictErr, dbCode, dbConstraint, dbMessage, haversineMetres, hex32, isRetryableDb, microsToIso, notFoundErr,
  nowMicros, parseInstant, tooLargeErr, tooManyErr, unavailableErr,
} from './tracking-support';

export type Outcome = 'accepted' | 'history_only' | 'duplicate' | 'rejected';
export interface Result { index: number; clientEventId: string | null; outcome: Outcome; code?: string; flags?: string[] }
interface Ev {
  index: number; id: string; seq: bigint; micros: bigint; recordedAt: string; lat: number; lng: number;
  acc: number | null; spd: number | null; hdg: number | null; alt: number | null; source: string; print: string;
}
const KEYS = new Set(['clientEventId', 'clientSequence', 'recordedAt', 'latitude', 'longitude', 'accuracyM', 'speedMps', 'headingDeg', 'altitudeM', 'source']);
const SOURCES = ['gps', 'fused', 'network', 'unknown'];
const f2 = (v: number | null) => (v === null ? '-' : v.toFixed(2));
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Pure validation of one event. Returns the prepared event, or the permanent rejection code (retrying the same event cannot help). */
export function prepareEvent(raw: unknown, index: number, cfg: { maxAgeS: number; futureS: number }, now: bigint, startedMicros: bigint): Ev | { code: string; id: string | null } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { code: 'INVALID_EVENT', id: null };
  const o = raw as Record<string, unknown>;
  const id = typeof o.clientEventId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(o.clientEventId) ? o.clientEventId : null;
  if (!id) return { code: 'INVALID_FIELD', id: null };
  for (const k of Object.keys(o)) if (!KEYS.has(k)) return { code: 'INVALID_FIELD', id }; // an ownership id (driver, vehicle, assignment, trip) from the client is refused, never trusted
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  if (!num(o.latitude) || !num(o.longitude) || (o.latitude as number) < -90 || (o.latitude as number) > 90 || (o.longitude as number) < -180 || (o.longitude as number) > 180) return { code: 'INVALID_COORDINATES', id };
  if (typeof o.clientSequence !== 'number' || !Number.isSafeInteger(o.clientSequence) || o.clientSequence < 0) return { code: 'INVALID_FIELD', id };
  const micros = parseInstant(o.recordedAt);
  if (micros === null) return { code: 'INVALID_FIELD', id };
  const opt = (v: unknown, lo: number, hi: number): number | null | undefined => (v === undefined || v === null ? null : num(v) && (v as number) >= lo && (v as number) <= hi ? round2(v as number) : undefined);
  const acc = opt(o.accuracyM, 0, 999999.99), spd = opt(o.speedMps, 0, 99999.99), alt = opt(o.altitudeM, -500, 20000);
  let hdg = opt(o.headingDeg, 0, 360);
  if (acc === undefined || spd === undefined || alt === undefined || hdg === undefined) return { code: 'INVALID_FIELD', id };
  if (hdg !== null && hdg >= 360) hdg = hdg === 360 && (o.headingDeg as number) >= 360 ? undefined : 0; // 359.996 rounds to 360.00: that is north (0); a real 360 is invalid
  if (hdg === undefined) return { code: 'INVALID_FIELD', id };
  const source = o.source === undefined ? 'unknown' : o.source;
  if (typeof source !== 'string' || !SOURCES.includes(source)) return { code: 'INVALID_FIELD', id };
  if (now - micros > BigInt(cfg.maxAgeS) * 1_000_000n) return { code: 'EVENT_TOO_OLD', id };
  if (micros - now > BigInt(cfg.futureS) * 1_000_000n) return { code: 'EVENT_IN_FUTURE', id };
  if (micros < startedMicros) return { code: 'EVENT_BEFORE_SESSION', id };
  const seq = BigInt(o.clientSequence);
  const ev: Ev = { index, id, seq, micros, recordedAt: microsToIso(micros), lat: o.latitude as number, lng: o.longitude as number, acc, spd, hdg, alt, source, print: '' };
  ev.print = `${micros}|${seq}|${ev.lat}|${ev.lng}|${f2(acc)}|${f2(spd)}|${f2(hdg)}|${f2(alt)}|${source}`;
  return ev;
}

/**
 * Location ingestion (Phase 16.3/16.4/16.9). One request = one transaction. The acknowledgement of an event ALWAYS corresponds to a committed row or to an
 * identical row committed earlier. Order of work inside the transaction follows docs/dispatch/lock-order.md: driver (key share) -> trip (key share) -> session
 * (share, which also linearises against the ending of the session). Nothing outside PostgreSQL is touched until the transaction has committed.
 */
@Injectable()
export class LocationIngestService {
  private readonly log = new Logger('TrackingIngest');
  constructor(
    private readonly ds: DataSource, private readonly cfg: TrackingConfig, private readonly cache: LatestLocationCache, private readonly bus: TrackingEventsService,
    private readonly limiter: RateLimitService, private readonly sessions: TrackingSessionService, private readonly parts: PartitionMaintenanceService,
  ) {}

  async ingest(p: AuthPrincipal, tripId: string, dto: IngestLocationsDto) {
    if (!this.cfg.enabled) throw conflictErr('TRACKING_DISABLED', 'location sharing is not switched on');
    if (dto.events.length > this.cfg.maxBatch) throw tooLargeErr('BATCH_TOO_LARGE', `a request may carry at most ${this.cfg.maxBatch} events`);
    try {
      const r = await this.limiter.consume(`trk:ingest:${p.userId}`, this.cfg.ingestRequestsPerMinute, 60);
      if (!r.allowed) throw tooManyErr('TRACKING_RATE_LIMITED', 'too many location requests; send fewer, larger batches');
    } catch (e) { if ((e as { getStatus?: () => number })?.getStatus?.() === 429) throw e; this.log.warn('rate limiter unavailable; continuing (ingestion must not depend on Redis)'); }
    await this.parts.assertCoverage();
    const driverId = await this.sessions.driverIdOf(p.userId);
    for (let attempt = 0; ; attempt++) {
      try {
        const out = await this.ds.transaction((m) => this.run(m, driverId, tripId, dto));
        await this.afterCommit(out.winner, out.sessionId, tripId, driverId);
        return out.body;
      } catch (e) {
        if (isRetryableDb(e) && attempt < 2) continue;
        if (isRetryableDb(e)) throw unavailableErr('TRACKING_TEMPORARILY_UNAVAILABLE', 'the request collided with another change; send the same batch again');
        throw e;
      }
    }
  }

  private async run(m: EntityManager, driverId: string, tripId: string, dto: IngestLocationsDto) {
    await m.query(`SELECT id FROM driver_profiles WHERE id = $1 FOR KEY SHARE`, [driverId]);
    const trip = (await m.query(`SELECT trip_status, current_assignment_id FROM trips WHERE id = $1 FOR KEY SHARE`, [tripId]))[0];
    const s = (await m.query(
      `SELECT s.id, s.driver_id, s.trip_id, s.assignment_id, s.vehicle_id, s.status, to_char(s.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS started
         FROM tracking_sessions s WHERE s.id = $1 FOR SHARE OF s`, [dto.trackingSessionId]))[0];
    if (!trip || !s || s.driver_id !== driverId || s.trip_id !== tripId) throw notFoundErr('TRACKING_SESSION_NOT_FOUND', 'tracking session not found'); // never reveals another driver's session
    if (s.status !== 'active') throw conflictErr('TRACKING_SESSION_ENDED', 'this tracking session has ended; stop sending and discard its queue');
    if (!TRACKING_WINDOW.includes(trip.trip_status) || trip.current_assignment_id !== s.assignment_id) throw conflictErr('TRACKING_NOT_AUTHORISED', 'tracking is no longer authorised for this trip');
    const startedMicros = parseInstant(s.started)!;
    const now = nowMicros();

    const results: Result[] = dto.events.map((_, i) => ({ index: i, clientEventId: null, outcome: 'rejected' as Outcome }));
    // 1. validate each event; dedupe inside the request by event id, in request order
    const todo: Ev[] = []; const firstPrint = new Map<string, string>();
    dto.events.forEach((raw, i) => {
      const e = prepareEvent(raw, i, { maxAgeS: this.cfg.maxEventAgeSeconds, futureS: this.cfg.futureToleranceSeconds }, now, startedMicros);
      if ('code' in e) { results[i] = { index: i, clientEventId: e.id, outcome: 'rejected', code: e.code }; return; }
      results[i].clientEventId = e.id;
      const seen = firstPrint.get(e.id);
      if (seen !== undefined) { results[i] = seen === e.print ? { index: i, clientEventId: e.id, outcome: 'duplicate' } : { index: i, clientEventId: e.id, outcome: 'rejected', code: 'EVENT_ID_CONFLICT' }; return; }
      firstPrint.set(e.id, e.print); todo.push(e);
    });
    todo.sort((a, b) => (a.micros !== b.micros ? (a.micros < b.micros ? -1 : 1) : a.seq !== b.seq ? (a.seq < b.seq ? -1 : 1) : a.index - b.index)); // deterministic, independent of the request order

    // 2. store in order; the latest row advances only for events newer than it
    const lr = (await m.query(`SELECT event_id, client_sequence, ST_Y(location) AS lat, ST_X(location) AS lng,
                                      to_char(recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS rec FROM driver_location_latest WHERE driver_id = $1 AND tracking_session_id = $2`, [driverId, s.id]))[0];
    let cur: EventKey | null = lr ? { micros: parseInstant(lr.rec)!, seq: BigInt(lr.client_sequence), eid: hex32(lr.event_id) } : null;
    let prev: { lat: number; lng: number; micros: bigint } | null = lr ? { lat: Number(lr.lat), lng: Number(lr.lng), micros: parseInstant(lr.rec)! } : null;
    let winner: { ev: Ev; id: string } | null = null;
    for (const ev of todo) {
      const dupe = await this.lookup(m, s.id, ev.id);
      if (dupe) { results[ev.index] = { index: ev.index, clientEventId: ev.id, outcome: dupe === ev.print ? 'duplicate' : 'rejected', ...(dupe === ev.print ? {} : { code: 'EVENT_ID_CONFLICT' }) }; continue; }
      const flags = this.flags(ev, prev, now);
      const rowId = randomUUID();
      try {
        await m.query('SAVEPOINT trk_ev');
        await m.query(
          `INSERT INTO driver_locations (id, recorded_at, driver_id, trip_id, tracking_session_id, assignment_id, vehicle_id, client_event_id, client_sequence, location,
                                         accuracy_m, speed_mps, heading_deg, altitude_m, source, quality_flags)
           VALUES ($1, $2::timestamptz, $3,$4,$5,$6,$7,$8,$9, ST_SetSRID(ST_MakePoint($10,$11),4326), $12,$13,$14,$15,$16,$17)`,
          [rowId, ev.recordedAt, driverId, tripId, s.id, s.assignment_id, s.vehicle_id, ev.id, ev.seq.toString(), ev.lng, ev.lat, ev.acc, ev.spd, ev.hdg, ev.alt, ev.source, flags]);
        await m.query('RELEASE SAVEPOINT trk_ev');
      } catch (e) {
        await m.query('ROLLBACK TO SAVEPOINT trk_ev');
        if (dbCode(e) === '23505' && (dbConstraint(e) === 'uq_driver_locations_session_event' || /already recorded/.test(dbMessage(e)))) {
          const d2 = await this.lookup(m, s.id, ev.id); // a concurrent identical retry won the race
          results[ev.index] = { index: ev.index, clientEventId: ev.id, outcome: d2 === ev.print ? 'duplicate' : 'rejected', ...(d2 === ev.print ? {} : { code: 'EVENT_ID_CONFLICT' }) }; continue;
        }
        if (/not active for this location event/.test(dbMessage(e))) throw conflictErr('TRACKING_SESSION_ENDED', 'this tracking session has ended; stop sending and discard its queue');
        if (/cannot predate/.test(dbMessage(e))) { results[ev.index] = { index: ev.index, clientEventId: ev.id, outcome: 'rejected', code: 'EVENT_BEFORE_SESSION' }; continue; }
        if (dbCode(e) === '23514' || dbCode(e) === '22003' || dbCode(e) === '22P02') { results[ev.index] = { index: ev.index, clientEventId: ev.id, outcome: 'rejected', code: 'INVALID_FIELD' }; continue; }
        throw e;
      }
      const key: EventKey = { micros: ev.micros, seq: ev.seq, eid: hex32(rowId) };
      let outcome: Outcome = 'history_only';
      if (!cur || compareKeys(key, cur) > 0) {
        const ok = (await m.query(
          `SELECT fn_upsert_driver_location_latest($1,$2,$3,$4,$5,$6,$7, ST_SetSRID(ST_MakePoint($8,$9),4326), $10,$11,$12, $13::timestamptz, now()) AS ok`,
          [driverId, tripId, s.id, s.assignment_id, s.vehicle_id, rowId, ev.seq.toString(), ev.lng, ev.lat, ev.acc, ev.spd, ev.hdg, ev.recordedAt]))[0].ok === true;
        if (ok) { outcome = 'accepted'; cur = key; winner = { ev, id: rowId }; }
      }
      prev = { lat: ev.lat, lng: ev.lng, micros: ev.micros };
      results[ev.index] = { index: ev.index, clientEventId: ev.id, outcome, ...(flags.length ? { flags } : {}) };
    }
    const count = (o: Outcome) => results.filter((r) => r.outcome === o).length;
    return {
      sessionId: s.id as string, winner: winner && { ...winner, key: cur! },
      body: { trackingSessionId: s.id as string, serverTime: new Date().toISOString(), results, accepted: count('accepted'), historyOnly: count('history_only'), duplicates: count('duplicate'), rejected: count('rejected') },
    };
  }

  private async lookup(m: EntityManager, sessionId: string, eventId: string): Promise<string | null> {
    const r = (await m.query(
      `SELECT to_char(recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS rec, client_sequence, ST_Y(location)::text AS lat, ST_X(location)::text AS lng,
              accuracy_m::text AS acc, speed_mps::text AS spd, heading_deg::text AS hdg, altitude_m::text AS alt, source
         FROM driver_locations WHERE tracking_session_id = $1 AND client_event_id = $2 LIMIT 1`, [sessionId, eventId]))[0];
    if (!r) return null;
    const n = (v: string | null) => (v === null ? null : Number(v));
    return `${parseInstant(r.rec)}|${BigInt(r.client_sequence)}|${Number(r.lat)}|${Number(r.lng)}|${f2(n(r.acc))}|${f2(n(r.spd))}|${f2(n(r.hdg))}|${f2(n(r.alt))}|${r.source}`;
  }

  /** Advisory quality hints. They never reject an event and never penalise anyone; they are not a spoofing detector. */
  private flags(ev: Ev, prev: { lat: number; lng: number; micros: bigint } | null, now: bigint): string[] {
    const f: string[] = [];
    if (ev.acc !== null && ev.acc > this.cfg.lowAccuracyM) f.push('low_accuracy');
    if (ev.spd !== null && ev.spd > this.cfg.maxPlausibleSpeedMps) f.push('high_speed');
    if (prev && ev.micros > prev.micros) {
      const dt = Number(ev.micros - prev.micros) / 1e6;
      if (dt >= 1 && haversineMetres(prev.lat, prev.lng, ev.lat, ev.lng) / dt > this.cfg.maxPlausibleSpeedMps) f.push('implied_speed_high');
    }
    if (Number(now - ev.micros) / 1e6 > this.cfg.staleAfterSeconds) f.push('late');
    return f;
  }

  /** After COMMIT only. Cache and broadcast are best-effort: the point is already durable, so a failure here never changes the outcome returned to the driver. */
  private async afterCommit(w: { ev: Ev; id: string; key: EventKey } | null, sessionId: string, tripId: string, driverId: string): Promise<void> {
    if (!w) return;
    const pos = { micros: w.key.micros.toString(), seq: w.key.seq.toString(), eid: w.key.eid, lat: w.ev.lat, lng: w.ev.lng, acc: w.ev.acc, hdg: w.ev.hdg, spd: w.ev.spd, rec: w.ev.recordedAt };
    // Each secondary step is isolated: whatever happens here, the durable outcome the driver is told stays "accepted" (and only the error NAME is ever logged).
    try { await this.cache.put(sessionId, pos); } catch (e) { this.log.warn(`cache update after commit failed (${(e as { name?: string })?.name ?? 'error'}); the next read refills it from PostgreSQL`); }
    try { this.bus.publishLocation({ sessionId, tripId, driverId, lat: pos.lat, lng: pos.lng, acc: pos.acc, hdg: pos.hdg, spd: pos.spd, rec: pos.rec, micros: pos.micros }); } catch (e) { this.log.warn(`broadcast after commit failed (${(e as { name?: string })?.name ?? 'error'})`); }
  }
}
