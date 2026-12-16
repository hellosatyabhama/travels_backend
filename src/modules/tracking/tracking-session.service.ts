import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal } from '../auth/auth.types';
import { iso } from '../dispatch/dispatch-dto-support';
import { FleetAuditService } from '../fleet/fleet-audit.service';
import { LatestLocationCache } from './latest-location.cache';
import { PartitionMaintenanceService } from './partition-maintenance.service';
import { TrackingConfig } from './tracking.config';
import { TrackingEventsService } from './tracking-events.service';
import { StartTrackingDto } from './tracking.dto';
import {
  TRACKING_WINDOW, conflictErr, dbCode, dbConstraint, dbMessage, forbiddenErr, isRetryableDb, notFoundErr, reasonProblem, unavailableErr, unprocessableErr,
} from './tracking-support';

const sessionDto = (r: any) => ({ trackingSessionId: r.id, tripId: r.trip_id, status: r.status, startedAt: iso(r.started_at)!, endedAt: iso(r.ended_at), endedReason: r.ended_reason ?? null });

/**
 * The tracking session lifecycle (Phase 16.3). A session is the ONLY thing that lets a driver's location be stored: explicit, consented, bound to one
 * trip + current accepted assignment + vehicle, and terminal once ended. The database enforces every invariant (migration 43); this service chooses the
 * lock order, maps the refusals to API errors, writes audit and outbox records, and fences the cache after commit.
 *
 * Lock order (docs/dispatch/lock-order.md): driver (key share) -> booking (share) -> assignment (share) -> trip (share) -> the session row, which is last.
 * Deadlocks are still possible against Phase 15 paths that lock trip before assignment; they are detected by PostgreSQL and retried here a bounded
 * number of times, never claimed impossible.
 */
@Injectable()
export class TrackingSessionService {
  constructor(
    private readonly ds: DataSource, private readonly audit: FleetAuditService, private readonly cfg: TrackingConfig,
    private readonly cache: LatestLocationCache, private readonly bus: TrackingEventsService, private readonly parts: PartitionMaintenanceService,
  ) {}

  // ------------------------------------------------------------------ helpers
  async driverIdOf(userId: string): Promise<string> {
    const d = (await this.ds.query(`SELECT id FROM driver_profiles WHERE user_id = $1 AND deleted_at IS NULL`, [userId]))[0];
    if (!d) throw forbiddenErr('DRIVER_PROFILE_REQUIRED', 'a driver profile is required');
    return d.id;
  }

  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try { return await fn(); } catch (e) {
        if (isRetryableDb(e) && attempt < 2) continue;
        if (isRetryableDb(e)) throw unavailableErr('TRACKING_TEMPORARILY_UNAVAILABLE', 'the request collided with another change; try again');
        throw e;
      }
    }
  }

  private mapStartError(e: unknown): never {
    const msg = dbMessage(e);
    if (/needs operations approval/i.test(msg)) throw conflictErr('TRACKING_RESUME_NEEDS_APPROVAL', 'sharing was stopped for privacy; operations must approve before it can start again');
    if (/published, effective location consent notice/i.test(msg)) throw conflictErr('TRACKING_CONSENT_NOT_CONFIGURED', 'no approved location notice is published');
    if (/withdrawn|needs a grant/i.test(msg)) throw conflictErr('TRACKING_CONSENT_REQUIRED', 'the driver has not acknowledged the notice');
    if (/cannot be tracked|accepted assignment|current assignment|does not match/i.test(msg)) throw conflictErr('TRACKING_NOT_ALLOWED', 'tracking is not allowed for this trip right now');
    throw e;
  }

  /** The published, currently effective location-consent notice, or null: with null, tracking cannot start (fail closed). */
  async publishedNotice(m?: EntityManager) {
    const q = (m ?? this.ds).query.bind(m ?? this.ds);
    return (await q(`SELECT id, version, title, content, effective_from FROM legal_documents
                     WHERE doc_type = 'location_consent' AND status = 'published' AND effective_from <= now() AND (effective_until IS NULL OR effective_until > now())
                     ORDER BY effective_from DESC, published_at DESC LIMIT 1`))[0] as { id: string; version: string; title: string; content: string; effective_from: Date } | undefined;
  }

  // ------------------------------------------------------------------ driver reads
  async consentNotice(userId: string) {
    await this.driverIdOf(userId);
    if (!this.cfg.enabled) throw conflictErr('TRACKING_DISABLED', 'location sharing is not switched on');
    const n = await this.publishedNotice();
    if (!n) throw conflictErr('TRACKING_CONSENT_NOT_CONFIGURED', 'no approved location notice is published');
    return { id: n.id, version: n.version, title: n.title, content: n.content, effectiveFrom: iso(n.effective_from)! };
  }

  async status(userId: string, tripId: string) {
    const driverId = await this.driverIdOf(userId);
    const t = (await this.ds.query(
      `SELECT t.trip_status, t.current_assignment_id, a.driver_id, a.status AS asg_status FROM trips t LEFT JOIN booking_assignments a ON a.id = t.current_assignment_id WHERE t.id = $1`, [tripId]))[0];
    if (!t || t.driver_id !== driverId) throw notFoundErr('TRIP_NOT_FOUND', 'trip not found');
    const s = (await this.ds.query(`SELECT * FROM tracking_sessions WHERE trip_id = $1 AND driver_id = $2 ORDER BY started_at DESC LIMIT 1`, [tripId, driverId]))[0];
    let blockedBy: string | null = null;
    if (!this.cfg.enabled) blockedBy = 'TRACKING_DISABLED';
    else if (s?.status === 'active') blockedBy = null;
    else if (!TRACKING_WINDOW.includes(t.trip_status) || t.asg_status !== 'accepted') blockedBy = 'TRACKING_NOT_ALLOWED';
    else if (!(await this.publishedNotice())) blockedBy = 'TRACKING_CONSENT_NOT_CONFIGURED';
    else if ((await this.ds.query(`SELECT 1 FROM tracking_sessions WHERE trip_id = $1 AND ended_reason = 'privacy_stop' AND resume_approved_at IS NULL LIMIT 1`, [tripId])).length) blockedBy = 'TRACKING_RESUME_NEEDS_APPROVAL';
    else { try { await this.parts.assertCoverage(); } catch { blockedBy = 'TRACKING_PARTITION_COVERAGE_MISSING'; } }
    return { state: s ? (s.status === 'active' ? 'active' : 'ended') : 'none', canStart: s?.status !== 'active' && blockedBy === null, blockedBy, session: s ? sessionDto(s) : null };
  }

  // ------------------------------------------------------------------ start (idempotent)
  async start(p: AuthPrincipal, tripId: string, dto: StartTrackingDto, ctx?: { ip?: string | null }) {
    if (!this.cfg.enabled) throw conflictErr('TRACKING_DISABLED', 'location sharing is not switched on');
    if (dto.acknowledged !== true) throw unprocessableErr('TRACKING_ACKNOWLEDGEMENT_REQUIRED', 'the driver must acknowledge the notice');
    await this.parts.assertCoverage();
    const driverId = await this.driverIdOf(p.userId);
    try {
      const r = await this.withRetry(() => this.ds.transaction(async (m) => this.startIn(m, p.userId, driverId, tripId, dto, ctx?.ip ?? null)));
      if (r.created) this.bus.publishAuthority({ tripId, reason: 'session_started' }); // after COMMIT: subscribers waiting for a session look again
      return { ...sessionDto(r.row), created: r.created };
    } catch (e) {
      if (dbCode(e) === '23505' && /uq_tracking_sessions_one_active_per_(trip|driver)/.test(dbConstraint(e) ?? dbMessage(e))) {
        // two starts raced: the loser returns the winner's session when it is the same driver's, which makes start idempotent
        const s = (await this.ds.query(`SELECT * FROM tracking_sessions WHERE trip_id = $1 AND driver_id = $2 AND status = 'active'`, [tripId, driverId]))[0];
        if (s) return { ...sessionDto(s), created: false };
        throw conflictErr('TRACKING_NOT_ALLOWED', 'tracking is already active for this trip or driver');
      }
      return this.mapStartError(e);
    }
  }

  private async startIn(m: EntityManager, userId: string, driverId: string, tripId: string, dto: StartTrackingDto, ip: string | null) {
    await m.query(`SELECT id FROM driver_profiles WHERE id = $1 FOR KEY SHARE`, [driverId]);
    const head = (await m.query(`SELECT booking_id, current_assignment_id FROM trips WHERE id = $1`, [tripId]))[0];
    if (!head) throw notFoundErr('TRIP_NOT_FOUND', 'trip not found');
    await m.query(`SELECT id FROM bookings WHERE id = $1 FOR SHARE`, [head.booking_id]);
    const asg = head.current_assignment_id ? (await m.query(`SELECT id, driver_id, vehicle_id, status FROM booking_assignments WHERE id = $1 FOR SHARE`, [head.current_assignment_id]))[0] : null;
    const trip = (await m.query(`SELECT id, trip_status, current_assignment_id FROM trips WHERE id = $1 FOR SHARE`, [tripId]))[0];
    if (!asg || asg.driver_id !== driverId || trip.current_assignment_id !== asg.id) throw notFoundErr('TRIP_NOT_FOUND', 'trip not found'); // never reveals another driver's trip
    const existing = (await m.query(`SELECT * FROM tracking_sessions WHERE trip_id = $1 AND driver_id = $2 AND status = 'active'`, [tripId, driverId]))[0];
    if (existing) return { row: existing, created: false };
    if (!TRACKING_WINDOW.includes(trip.trip_status) || asg.status !== 'accepted') throw conflictErr('TRACKING_NOT_ALLOWED', 'tracking is not allowed for this trip right now');
    const notice = await this.publishedNotice(m);
    if (!notice) throw conflictErr('TRACKING_CONSENT_NOT_CONFIGURED', 'no approved location notice is published');
    if (dto.legalDocumentId && dto.legalDocumentId !== notice.id) throw conflictErr('TRACKING_NOTICE_CHANGED', 'the notice has changed; read it again');
    const consent = (await m.query(`INSERT INTO consent_records (user_id, legal_document_id, action, source, ip_address) VALUES ($1,$2,'granted','app',$3) RETURNING id`, [userId, notice.id, ip && /^[0-9a-fA-F:.]+$/.test(ip) ? ip : null]))[0].id;
    const prior = (await m.query(`SELECT id FROM tracking_sessions WHERE trip_id = $1 AND driver_id = $2 AND status = 'ended' ORDER BY ended_at DESC LIMIT 1`, [tripId, driverId]))[0];
    const row = (await m.query(
      `INSERT INTO tracking_sessions (trip_id, driver_id, assignment_id, vehicle_id, legal_document_id, consent_record_id, resumed_from_session_id, device_id, consent_given_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now()) RETURNING *`,
      [tripId, driverId, asg.id, asg.vehicle_id, notice.id, consent, prior?.id ?? null, dto.deviceId ?? null]))[0];
    await this.audit.record(m, { action: 'tracking.session_started', actorUserId: userId, entityType: 'tracking_session', entityId: row.id, after: { tripId, noticeVersion: notice.version, resumed: !!prior } });
    await this.audit.publish(m, 'tracking.session_started', 'tracking_session', row.id, { trackingSessionId: row.id, tripId, driverId });
    return { row, created: true };
  }

  // ------------------------------------------------------------------ privacy stop (the driver's own, immediate, never blocked by operations)
  async privacyStop(p: AuthPrincipal, tripId: string, reason: string, withdrawConsent: boolean) {
    const problem = reasonProblem(reason);
    if (problem) throw unprocessableErr('TRACKING_REASON_NOT_ALLOWED', problem);
    const driverId = await this.driverIdOf(p.userId);
    const out = await this.withRetry(() => this.ds.transaction(async (m) => {
      const s = (await m.query(`SELECT * FROM tracking_sessions WHERE trip_id = $1 AND driver_id = $2 ORDER BY started_at DESC LIMIT 1`, [tripId, driverId]))[0];
      if (!s) throw notFoundErr('TRACKING_SESSION_NOT_FOUND', 'there is no tracking session for this trip');
      if (s.status === 'ended') return { row: s, ended: 0 }; // repeating the stop changes nothing
      const n = Number((await m.query(`SELECT fn_end_tracking_sessions($1, 'privacy_stop', $2, $3) AS n`, [tripId, p.userId, reason.trim()]))[0].n);
      if (withdrawConsent) await m.query(`INSERT INTO consent_records (user_id, legal_document_id, action, source) VALUES ($1,$2,'withdrawn','app')`, [p.userId, s.legal_document_id]);
      await this.audit.record(m, { action: 'tracking.privacy_stop', actorUserId: p.userId, entityType: 'tracking_session', entityId: s.id, before: { status: 'active' }, after: { status: 'ended', consentWithdrawn: withdrawConsent }, reason: reason.trim() });
      // an internal event for FUTURE notification handling; no consumer exists and nothing is delivered (Phase 17)
      await this.audit.publish(m, 'tracking.privacy_stopped', 'tracking_session', s.id, { trackingSessionId: s.id, tripId, driverId });
      return { row: (await m.query(`SELECT * FROM tracking_sessions WHERE id = $1`, [s.id]))[0], ended: n };
    }));
    if (out.ended > 0) this.bus.publishEnded({ sessionId: out.row.id, tripId, reason: 'privacy_stop' });
    return sessionDto(out.row);
  }

  // ------------------------------------------------------------------ staff
  async operatorClose(p: AuthPrincipal, tripId: string, reason: string) {
    const problem = reasonProblem(reason);
    if (problem) throw unprocessableErr('TRACKING_REASON_NOT_ALLOWED', problem);
    const out = await this.withRetry(() => this.ds.transaction(async (m) => {
      if (!(await m.query(`SELECT id FROM trips WHERE id = $1`, [tripId])).length) throw notFoundErr('TRIP_NOT_FOUND', 'trip not found');
      const open: { id: string }[] = await m.query(`SELECT id FROM tracking_sessions WHERE trip_id = $1 AND status IN ('active','paused')`, [tripId]);
      const n = Number((await m.query(`SELECT fn_end_tracking_sessions($1, 'operator_closed', $2, $3) AS n`, [tripId, p.userId, reason.trim()]))[0].n);
      await this.audit.record(m, { action: 'tracking.operator_closed', actorUserId: p.userId, entityType: 'trip', entityId: tripId, after: { ended: n }, reason: reason.trim() });
      return { n, open };
    }));
    for (const s of out.open) this.bus.publishEnded({ sessionId: s.id, tripId, reason: 'operator_closed' });
    return { ended: out.n };
  }

  async approveResume(p: AuthPrincipal, tripId: string, reason: string) {
    const problem = reasonProblem(reason);
    if (problem) throw unprocessableErr('TRACKING_REASON_NOT_ALLOWED', problem);
    await this.withRetry(() => this.ds.transaction(async (m) => {
      // only a stop that belongs to the trip's CURRENT assignment can be approved (a stop by a replaced driver blocks nobody, and an approval can never travel to another assignment), and never on a finished trip
      const s = (await m.query(
        `SELECT s.id FROM tracking_sessions s JOIN trips t ON t.id = s.trip_id AND t.current_assignment_id = s.assignment_id AND t.trip_status IN ('driver_en_route','driver_arrived','in_progress','driver_accepted','scheduled','driver_assigned')
          WHERE s.trip_id = $1 AND s.ended_reason = 'privacy_stop' AND s.resume_approved_at IS NULL ORDER BY s.ended_at DESC LIMIT 1 FOR UPDATE OF s`, [tripId]))[0];
      if (!s) throw conflictErr('TRACKING_NOTHING_TO_APPROVE', 'there is no privacy stop waiting for approval on this trip');
      await m.query(`UPDATE tracking_sessions SET resume_approved_at = now(), resume_approved_by = $2 WHERE id = $1`, [s.id, p.userId]);
      await this.audit.record(m, { action: 'tracking.resume_approved', actorUserId: p.userId, entityType: 'tracking_session', entityId: s.id, after: { tripId }, reason: reason.trim() });
      await this.audit.publish(m, 'tracking.resume_approved', 'tracking_session', s.id, { trackingSessionId: s.id, tripId });
    }));
    return { approved: true };
  }
}
