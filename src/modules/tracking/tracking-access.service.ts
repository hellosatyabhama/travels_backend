import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthorizationService } from '../auth/authorization/authorization.service';
import { LatestLocationCache } from './latest-location.cache';
import { TrackingConfig } from './tracking.config';
import { TRACKING_WINDOW, hex32, microsToIso, nowMicros, parseInstant } from './tracking-support';

/**
 * Staff roles that may view any single named trip (never a search by driver). DISPATCHER is NOT in this list: a dispatcher sees only trips whose current assignment
 * they made themselves (booking_assignments.assigned_by, an existing Phase 15 relationship; no territory or branch is invented). Everyone else holding
 * tracking:read (SUPPORT) is case-gated.
 */
export const BROAD_STAFF_ROLES = ['SUPER_ADMIN', 'ADMIN', 'OPERATIONS'];
const TERMINAL = ['completed', 'cancelled', 'interrupted', 'no_show'];

export type TrackState = 'not_started' | 'live' | 'stale' | 'unavailable' | 'ended';
export interface Snapshot {
  tripId: string; state: TrackState; sessionId: string | null; driverId: string | null; vehicleId: string | null; startedAt: string | null;
  position: { latitude: number; longitude: number; accuracyM: number | null; headingDeg: number | null; speedMps: number | null; recordedAt: string; ageSeconds: number } | null;
}

/**
 * The one place that decides WHO may see a trip's position and WHAT the position is. HTTP endpoints and the socket gateway both call it, so the two can never
 * disagree. Every call reads PostgreSQL for the authority (session, trip, assignment, case linkage); Redis only supplies the point itself.
 */
@Injectable()
export class TrackingAccessService {
  constructor(private readonly ds: DataSource, private readonly auth: AuthorizationService, private readonly cache: LatestLocationCache, private readonly cfg: TrackingConfig) {}

  /** The trip of a booking the customer owns, or null (callers answer 404: existence is never revealed). */
  async customerTripId(userId: string, bookingId: string): Promise<string | null> {
    const r = (await this.ds.query(
      `SELECT t.id FROM bookings b JOIN customer_profiles c ON c.id = b.customer_id AND c.user_id = $2 JOIN trips t ON t.booking_id = b.id WHERE b.id = $1`, [bookingId, userId]))[0];
    return r?.id ?? null;
  }
  async customerOwnsTrip(userId: string, tripId: string): Promise<boolean> {
    return (await this.ds.query(`SELECT 1 FROM trips t JOIN bookings b ON b.id = t.booking_id JOIN customer_profiles c ON c.id = b.customer_id WHERE t.id = $1 AND c.user_id = $2`, [tripId, userId])).length > 0;
  }

  /** Is this staff member scoped (dispatcher scope or case link) rather than a broad operating role? */
  async isCaseGated(userId: string): Promise<boolean> {
    const roles = await this.auth.roleCodes(userId);
    return !BROAD_STAFF_ROLES.some((r) => roles.has(r));
  }

  /** Dispatcher scope: the trip's CURRENT assignment is one this dispatcher made. A reassignment by someone else ends it at once (the next check reads the new row). */
  async dispatcherOwnsTrip(userId: string, tripId: string): Promise<boolean> {
    return (await this.ds.query(
      `SELECT 1 FROM trips t JOIN booking_assignments a ON a.id = t.current_assignment_id WHERE t.id = $2 AND a.assigned_by = $1 AND a.status IN ('offered','accepted') LIMIT 1`, [userId, tripId])).length > 0;
  }

  /** SUPPORT access: an assigned, unresolved ticket, or an incident this employee acknowledged and is still handling, on this trip or its booking. */
  async hasCaseLink(userId: string, tripId: string, perms: Set<string>): Promise<boolean> {
    const checks: Promise<unknown[]>[] = [];
    if (perms.has('support:reply')) checks.push(this.ds.query(
      `SELECT 1 FROM support_tickets s JOIN trips t ON t.id = $2 WHERE s.assigned_to = $1 AND s.status NOT IN ('resolved','closed') AND (s.trip_id = t.id OR s.booking_id = t.booking_id) LIMIT 1`, [userId, tripId]));
    if (perms.has('safety:respond')) checks.push(this.ds.query(
      `SELECT 1 FROM safety_incidents i JOIN trips t ON t.id = $2 WHERE i.acknowledged_by = $1 AND i.status IN ('acknowledged','in_progress') AND (i.trip_id = t.id OR i.booking_id = t.booking_id) LIMIT 1`, [userId, tripId]));
    for (const c of checks) if ((await c).length) return true;
    return false;
  }

  /** May this staff account view the live position of this one trip right now? Requires tracking:read. */
  async staffMayView(userId: string, accountType: string, tripId: string): Promise<boolean> {
    const perms = await this.auth.platformPermissions(userId, accountType);
    if (!perms.has('tracking:read')) return false;
    const roles = await this.auth.roleCodes(userId);
    if (BROAD_STAFF_ROLES.some((r) => roles.has(r))) return true;
    if (roles.has('DISPATCHER') && (await this.dispatcherOwnsTrip(userId, tripId))) return true;
    return this.hasCaseLink(userId, tripId, perms);
  }

  async activeSessionId(tripId: string): Promise<string | null> { return (await this.ds.query(`SELECT id FROM tracking_sessions WHERE trip_id = $1 AND status = 'active'`, [tripId]))[0]?.id ?? null; }

  // ------------------------------------------------------------------ snapshot
  /** The projection for one trip: authority comes from the database; the point from Redis when present, else PostgreSQL (and the cache is refilled). */
  async snapshot(tripId: string): Promise<Snapshot | null> {
    const t = (await this.ds.query(`SELECT trip_status FROM trips WHERE id = $1`, [tripId]))[0];
    if (!t) return null;
    const s = (await this.ds.query(`SELECT id, driver_id, vehicle_id, status, ended_reason, started_at FROM tracking_sessions WHERE trip_id = $1 ORDER BY started_at DESC LIMIT 1`, [tripId]))[0];
    const base = { tripId, sessionId: null, driverId: null, vehicleId: null, startedAt: null, position: null };
    // Disabled mode: no coordinate is ever served (neither from Redis nor PostgreSQL), even for a session that was active before the switch-off.
    if (!this.cfg.enabled) return { ...base, state: !s ? (TERMINAL.includes(t.trip_status) ? 'ended' : 'not_started') : TERMINAL.includes(t.trip_status) ? 'ended' : 'unavailable' };
    if (!s) return { ...base, state: TERMINAL.includes(t.trip_status) ? 'ended' : 'not_started' };
    const head = { ...base, sessionId: s.id as string, driverId: s.driver_id as string, vehicleId: s.vehicle_id as string, startedAt: new Date(s.started_at).toISOString() };
    if (s.status !== 'active') return { ...head, state: TERMINAL.includes(t.trip_status) ? 'ended' : 'unavailable' };
    if (!TRACKING_WINDOW.includes(t.trip_status)) return { ...head, state: 'unavailable' }; // the trigger ends the session in the same transaction; this is only the instant before

    let pos = await this.cache.get(s.id);
    if (!pos) {
      const r = (await this.ds.query(
        `SELECT event_id, client_sequence, ST_Y(location) AS lat, ST_X(location) AS lng, accuracy_m, heading_deg, speed_mps,
                to_char(recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS rec FROM driver_location_latest WHERE tracking_session_id = $1`, [s.id]))[0];
      if (r) {
        const micros = parseInstant(r.rec)!;
        pos = { micros: micros.toString(), seq: String(r.client_sequence), eid: hex32(r.event_id), lat: Number(r.lat), lng: Number(r.lng), acc: r.accuracy_m === null ? null : Number(r.accuracy_m), hdg: r.heading_deg === null ? null : Number(r.heading_deg), spd: r.speed_mps === null ? null : Number(r.speed_mps), rec: microsToIso(micros) };
        void this.cache.put(s.id, pos); // recovery after a miss; never blocks or fails the read
      }
    }
    if (!pos) return { ...head, state: 'unavailable' };
    const age = Math.max(0, Math.floor(Number(nowMicros() - BigInt(pos.micros)) / 1e6));
    return { ...head, state: age <= this.cfg.staleAfterSeconds ? 'live' : 'stale', position: { latitude: pos.lat, longitude: pos.lng, accuracyM: pos.acc, headingDeg: pos.hdg, speedMps: pos.spd, recordedAt: pos.rec, ageSeconds: age } };
  }
}
