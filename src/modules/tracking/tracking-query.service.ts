import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuthPrincipal } from '../auth/auth.types';
import { AuthorizationService } from '../auth/authorization/authorization.service';
import { FleetAuditService } from '../fleet/fleet-audit.service';
import { TrackingAccessService } from './tracking-access.service';
import { TrackingConfig } from './tracking.config';
import { HistoryQuery } from './tracking.dto';
import { conflictErr, forbiddenErr, notFoundErr, parseInstant, reasonProblem, unprocessableErr, microsToIso } from './tracking-support';

@Injectable()
export class TrackingQueryService {
  constructor(private readonly ds: DataSource, private readonly access: TrackingAccessService, private readonly cfg: TrackingConfig, private readonly audit: FleetAuditService, private readonly auth: AuthorizationService) {}

  /** Customer view: the latest position and a generic state. No history, no driver or device identity, no quality flags, never the reason a stop happened. */
  async customer(userId: string, bookingId: string) {
    const tripId = await this.access.customerTripId(userId, bookingId);
    if (!tripId) throw notFoundErr('BOOKING_NOT_FOUND', 'booking not found');
    return this.customerProjection(tripId);
  }
  async customerProjection(tripId: string) {
    const s = await this.access.snapshot(tripId);
    if (!s) throw notFoundErr('BOOKING_NOT_FOUND', 'booking not found');
    const showPos = s.state === 'live' || s.state === 'stale';
    return {
      tripId, state: s.state, staleAfterSeconds: this.cfg.staleAfterSeconds, serverTime: new Date().toISOString(),
      position: showPos && s.position ? { latitude: s.position.latitude, longitude: s.position.longitude, accuracyM: s.position.accuracyM, headingDeg: s.position.headingDeg, recordedAt: s.position.recordedAt, ageSeconds: s.position.ageSeconds } : null,
    };
  }

  // ------------------------------------------------------------------ staff
  async staffCurrent(p: AuthPrincipal, tripId: string) {
    if (!(await this.access.staffMayView(p.userId, p.accountType, tripId))) throw notFoundErr('TRIP_NOT_FOUND', 'trip not found'); // not-allowed and not-there look the same
    const s = await this.access.snapshot(tripId);
    if (!s || !s.sessionId) throw notFoundErr('TRACKING_SESSION_NOT_FOUND', 'there is no tracking session for this trip');
    return { tripId, trackingSessionId: s.sessionId, driverId: s.driverId, vehicleId: s.vehicleId, state: s.state === 'live' ? 'live' : s.state === 'stale' ? 'stale' : 'unavailable',
      lastRecordedAt: s.position?.recordedAt ?? null, ageSeconds: s.position?.ageSeconds ?? null, startedAt: s.startedAt, position: s.position && (s.state === 'live' || s.state === 'stale') ? s.position : null, speedMps: s.position?.speedMps ?? null };
  }

  /** Active sessions, one page. Operating roles see all; case-gated staff see only trips linked to their own open cases. Positions are not included: ask for one trip. */
  async staffList(p: AuthPrincipal, q: { page: number; limit: number; skip: number; state?: string }) {
    const perms = await this.auth.platformPermissions(p.userId, p.accountType);
    if (!perms.has('tracking:read')) throw forbiddenErr('FORBIDDEN', 'not allowed');
    if (!this.cfg.enabled) return { total: 0, items: [] }; // disabled: nothing is listed
    const gated = await this.access.isCaseGated(p.userId);
    const isDispatcher = gated && (await this.auth.roleCodes(p.userId)).has('DISPATCHER');
    const args: unknown[] = [this.cfg.staleAfterSeconds];
    const arg = (v: unknown, cast: string) => { args.push(v); return `$${args.length}::${cast}`; }; // a placeholder exists only when it is used
    const from = `FROM tracking_sessions s JOIN trips t ON t.id = s.trip_id LEFT JOIN driver_location_latest l ON l.tracking_session_id = s.id`;
    const stateSql = `CASE WHEN l.recorded_at IS NULL THEN 'unavailable' WHEN now() - l.recorded_at <= make_interval(secs => $1::double precision) THEN 'live' ELSE 'stale' END`;
    let gate = '';
    if (gated) {
      const me = arg(p.userId, 'uuid'); const canTicket = arg(perms.has('support:reply'), 'boolean'); const canIncident = arg(perms.has('safety:respond'), 'boolean');
      const dispatch = isDispatcher ? `EXISTS (SELECT 1 FROM booking_assignments ba WHERE ba.id = t.current_assignment_id AND ba.assigned_by = ${me} AND ba.status IN ('offered','accepted')) OR ` : '';
      gate = `AND (${dispatch}EXISTS (SELECT 1 FROM support_tickets st WHERE ${canTicket} AND st.assigned_to = ${me} AND st.status NOT IN ('resolved','closed') AND (st.trip_id = t.id OR st.booking_id = t.booking_id))
                OR EXISTS (SELECT 1 FROM safety_incidents si WHERE ${canIncident} AND si.acknowledged_by = ${me} AND si.status IN ('acknowledged','in_progress') AND (si.trip_id = t.id OR si.booking_id = t.booking_id)))`;
    }
    const stateFilter = q.state ? `AND (${stateSql}) = ${arg(q.state, 'text')}` : '';
    const where = `WHERE s.status = 'active' AND $1::double precision > 0 ${gate} ${stateFilter}`; // $1 (the stale threshold) is referenced by every query that shares these arguments
    const total = Number((await this.ds.query(`SELECT count(*)::int AS n ${from} ${where}`, args))[0].n);
    const rows = await this.ds.query(
      `SELECT s.trip_id, s.id AS sid, s.driver_id, s.vehicle_id, s.started_at, l.recorded_at, ${stateSql} AS state,
              CASE WHEN l.recorded_at IS NULL THEN NULL ELSE floor(extract(epoch FROM now() - l.recorded_at))::int END AS age
         ${from} ${where} ORDER BY s.started_at DESC, s.id LIMIT ${q.limit} OFFSET ${q.skip}`, args);
    return { total, items: rows.map((r: any) => ({ tripId: r.trip_id, trackingSessionId: r.sid, driverId: r.driver_id, vehicleId: r.vehicle_id, state: r.state, lastRecordedAt: r.recorded_at ? new Date(r.recorded_at).toISOString() : null, ageSeconds: r.age, startedAt: new Date(r.started_at).toISOString() })) };
  }

  // ------------------------------------------------------------------ history
  /** Bounded, trip-scoped, audited. Requires tracking:history; case-gated staff never get it even if mis-granted. The audit row records window, count and purpose, never a coordinate. */
  async history(p: AuthPrincipal, tripId: string, q: HistoryQuery) {
    const perms = await this.auth.platformPermissions(p.userId, p.accountType);
    if (!perms.has('tracking:history') || (await this.access.isCaseGated(p.userId))) throw forbiddenErr('FORBIDDEN', 'not allowed');
    if (!this.cfg.enabled) throw conflictErr('TRACKING_DISABLED', 'location sharing is not switched on'); // history is not served while the feature is off
    const problem = reasonProblem(q.purpose);
    if (problem) throw unprocessableErr('TRACKING_REASON_NOT_ALLOWED', problem.replace('reason', 'purpose'));
    const a = parseInstant(q.from), b = parseInstant(q.to);
    if (a === null || b === null) throw unprocessableErr('INVALID_WINDOW', 'from and to must be ISO-8601 instants with a time zone');
    if (b <= a) throw unprocessableErr('INVALID_WINDOW', 'to must be after from');
    if (b - a > BigInt(this.cfg.historyMaxWindowMinutes) * 60_000_000n) throw unprocessableErr('WINDOW_TOO_LARGE', `the window may not exceed ${this.cfg.historyMaxWindowMinutes} minutes`);
    const limit = Math.min(q.limit ?? 100, this.cfg.historyMaxPoints);
    let curTs: string | null = null, curId: string | null = null;
    if (q.cursor) {
      const m = /^(\d{1,20})\.([0-9a-f-]{36})$/.exec(Buffer.from(q.cursor, 'base64url').toString('utf8'));
      if (!m) throw unprocessableErr('INVALID_CURSOR', 'the cursor is not valid');
      curTs = microsToIso(BigInt(m[1])); curId = m[2];
    }
    if (!(await this.ds.query(`SELECT 1 FROM trips WHERE id = $1`, [tripId])).length) throw notFoundErr('TRIP_NOT_FOUND', 'trip not found');
    return this.ds.transaction(async (m) => {
      const rows = await m.query(
        `SELECT id, tracking_session_id, ST_Y(location) AS lat, ST_X(location) AS lng, accuracy_m, speed_mps, heading_deg,
                to_char(recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS rec
           FROM driver_locations WHERE trip_id = $1 AND recorded_at >= $2::timestamptz AND recorded_at < $3::timestamptz
            AND ($4::timestamptz IS NULL OR (recorded_at, id) > ($4::timestamptz, $5::uuid))
          ORDER BY recorded_at, id LIMIT ${limit + 1}`, [tripId, microsToIso(a), microsToIso(b), curTs, curId]);
      const more = rows.length > limit; const page = more ? rows.slice(0, limit) : rows;
      await this.audit.record(m, { action: 'tracking.history_read', actorUserId: p.userId, entityType: 'trip', entityId: tripId, after: { from: q.from, to: q.to, returned: page.length }, reason: q.purpose.trim() });
      const last = page[page.length - 1];
      return {
        points: page.map((r: any) => ({ recordedAt: r.rec, latitude: Number(r.lat), longitude: Number(r.lng), accuracyM: r.accuracy_m === null ? null : Number(r.accuracy_m), speedMps: r.speed_mps === null ? null : Number(r.speed_mps), headingDeg: r.heading_deg === null ? null : Number(r.heading_deg), trackingSessionId: r.tracking_session_id })),
        nextCursor: more ? Buffer.from(`${parseInstant(last.rec)}.${last.id}`).toString('base64url') : null, truncated: more,
      };
    });
  }
}
