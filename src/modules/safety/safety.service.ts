import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { IdempotencyService } from '../../infrastructure/idempotency/idempotency.service';
import type { AuthPrincipal } from '../auth/auth.types';
import { returnedRows } from '../auth/crypto/db-rows';
import { iso } from '../dispatch/dispatch-dto-support';
import { conflictErr, forbiddenErr, notFoundErr, safeText, unprocessableErr } from '../dispatch/dispatch-support';
import { FleetAuditService } from '../fleet/fleet-audit.service';

export const SAFETY_NOTICE = 'Your alert has been recorded and SB Travels staff can see it. This does NOT contact the police, an ambulance or any emergency service. If you are in danger, call your local emergency number now.';
const SEVERITY_RANK = `CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`;

type Point = { latitude?: number; longitude?: number };
const point = (p: Point) => {
  if (p.latitude == null && p.longitude == null) return null;
  if (p.latitude == null || p.longitude == null) throw unprocessableErr('LOCATION_INCOMPLETE', 'send both latitude and longitude or neither');
  return { lat: p.latitude, lng: p.longitude };
};

/**
 * Safety (Phase 15.9): SOS alerts, incident reports, emergency contacts and the staff response workflow. This is a RECORD and a QUEUE, not an emergency
 * service: nothing here contacts the police, an ambulance or anyone else, and the database event `contacted_authorities` is deliberately not exposed
 * (decision DX-15). A location is stored only when the user sends one with the request: there is no tracking (Phase 16). The reporter sees their own
 * report and its status, never staff notes; emergency contacts are visible to the owner and, audited, to responders with safety:respond.
 */
@Injectable()
export class SafetyService {
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, private readonly idem: IdempotencyService) {}

  private async actorKind(m: EntityManager | DataSource, userId: string): Promise<'customer' | 'driver'> {
    if ((await m.query(`SELECT 1 FROM customer_profiles WHERE user_id = $1 AND deleted_at IS NULL`, [userId])).length) return 'customer';
    if ((await m.query(`SELECT 1 FROM driver_profiles WHERE user_id = $1 AND deleted_at IS NULL`, [userId])).length) return 'driver';
    throw forbiddenErr('SAFETY_PROFILE_REQUIRED', 'a customer or driver profile is required');
  }

  /** The trip and booking must be the caller's: a customer's booking, or a driver's own assignment. */
  private async resolveRefs(m: EntityManager, userId: string, kind: 'customer' | 'driver', tripId?: string, bookingId?: string): Promise<{ tripId: string | null; bookingId: string | null }> {
    let t: string | null = tripId ?? null; let b: string | null = bookingId ?? null;
    if (t) {
      const r = (await m.query(
        kind === 'customer'
          ? `SELECT t.booking_id FROM trips t JOIN bookings b ON b.id = t.booking_id JOIN customer_profiles c ON c.id = b.customer_id WHERE t.id = $1 AND c.user_id = $2`
          : `SELECT t.booking_id FROM trips t JOIN booking_assignments a ON a.booking_id = t.booking_id JOIN driver_profiles d ON d.id = a.driver_id WHERE t.id = $1 AND d.user_id = $2 LIMIT 1`, [t, userId]))[0];
      if (!r) throw notFoundErr('TRIP_NOT_FOUND', 'trip not found');
      if (b && b !== r.booking_id) throw unprocessableErr('SAFETY_REFERENCE_MISMATCH', 'the trip does not belong to that booking');
      b = r.booking_id;
    } else if (b) {
      const r = (await m.query(
        kind === 'customer'
          ? `SELECT b.id FROM bookings b JOIN customer_profiles c ON c.id = b.customer_id WHERE b.id = $1 AND c.user_id = $2`
          : `SELECT a.booking_id AS id FROM booking_assignments a JOIN driver_profiles d ON d.id = a.driver_id WHERE a.booking_id = $1 AND d.user_id = $2 LIMIT 1`, [b, userId]))[0];
      if (!r) throw notFoundErr('BOOKING_NOT_FOUND', 'booking not found');
    }
    return { tripId: t, bookingId: b };
  }

  private async openIncident(m: EntityManager, a: { userId: string; type: string; severity: string; tripId: string | null; bookingId: string | null; description: string | null; loc: { lat: number; lng: number } | null }): Promise<string> {
    const r = (await m.query(
      `INSERT INTO safety_incidents (booking_id, trip_id, reported_by, incident_type, severity, status, location, description)
       VALUES ($1,$2,$3,$4,$5,'open', CASE WHEN $6::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($7::float8, $6::float8), 4326) END, $8) RETURNING id`,
      [a.bookingId, a.tripId, a.userId, a.type, a.severity, a.loc?.lat ?? null, a.loc?.lng ?? null, a.description]))[0];
    await m.query(`INSERT INTO safety_incident_events (safety_incident_id, event_type, actor_user_id, notes, occurred_at) VALUES ($1,'reported',$2,NULL, clock_timestamp())`, [r.id, a.userId]);
    return r.id;
  }

  // ---------------------------------------------------------------- SOS and reports (customer, driver)
  /** One open SOS per user and trip: pressing it twice returns the same alert (the database enforces it with a partial unique index). */
  async sos(p: AuthPrincipal, dto: { tripId?: string; bookingId?: string; note?: string } & Point, key: string | undefined) {
    const out = await this.idem.run({ scope: 'safety.sos', actorId: p.userId, key, request: dto }, async (m) => {
      const kind = await this.actorKind(m, p.userId);
      const refs = await this.resolveRefs(m, p.userId, kind, dto.tripId, dto.bookingId);
      const loc = point(dto);
      const existing = (await m.query(`SELECT id, safety_incident_id FROM sos_alerts WHERE user_id = $1 AND COALESCE(trip_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE($2::uuid, '00000000-0000-0000-0000-000000000000'::uuid) AND status IN ('triggered','acknowledged')`, [p.userId, refs.tripId]))[0];
      if (existing) return { code: 200, body: { alertId: existing.id, incidentId: existing.safety_incident_id, duplicate: true }, resourceType: 'sos_alert', resourceId: existing.id };
      const incidentId = await this.openIncident(m, { userId: p.userId, type: 'sos', severity: 'high', ...refs, description: safeText(dto.note), loc });
      const a = (await m.query(
        `INSERT INTO sos_alerts (user_id, trip_id, booking_id, location, status, safety_incident_id) VALUES ($1,$2,$3, CASE WHEN $4::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($5::float8, $4::float8), 4326) END, 'triggered', $6) RETURNING id`,
        [p.userId, refs.tripId, refs.bookingId, loc?.lat ?? null, loc?.lng ?? null, incidentId]))[0];
      await this.audit.record(m, { action: 'safety.sos_triggered', actorUserId: p.userId, entityType: 'safety_incident', entityId: incidentId, after: { by: kind, tripId: refs.tripId, hasLocation: !!loc } });
      await this.audit.publish(m, 'safety.incident_reported', 'safety_incident', incidentId, { incidentId, alertId: a.id, type: 'sos', severity: 'high', reporterType: kind, tripId: refs.tripId, bookingId: refs.bookingId, hasLocation: !!loc });
      return { code: 201, body: { alertId: a.id, incidentId, duplicate: false }, resourceType: 'sos_alert', resourceId: a.id };
    });
    return { alertId: out.body.alertId, incidentId: out.body.incidentId, status: 'triggered', duplicate: out.body.duplicate, notice: SAFETY_NOTICE };
  }

  async report(p: AuthPrincipal, dto: { type: string; description: string; tripId?: string; bookingId?: string } & Point, key: string | undefined) {
    const out = await this.idem.run({ scope: 'safety.report', actorId: p.userId, key, request: dto }, async (m) => {
      const kind = await this.actorKind(m, p.userId);
      const refs = await this.resolveRefs(m, p.userId, kind, dto.tripId, dto.bookingId);
      const id = await this.openIncident(m, { userId: p.userId, type: dto.type, severity: 'medium', ...refs, description: safeText(dto.description), loc: point(dto) });
      await this.audit.record(m, { action: 'safety.incident_reported', actorUserId: p.userId, entityType: 'safety_incident', entityId: id, after: { type: dto.type, by: kind } });
      await this.audit.publish(m, 'safety.incident_reported', 'safety_incident', id, { incidentId: id, type: dto.type, severity: 'medium', reporterType: kind, tripId: refs.tripId, bookingId: refs.bookingId });
      return { code: 201, body: { id }, resourceType: 'safety_incident', resourceId: id };
    });
    return { ...(await this.getMine(p.userId, out.body.id)), notice: SAFETY_NOTICE };
  }

  async listMine(userId: string, limit: number, offset: number) {
    const total = Number((await this.ds.query(`SELECT count(*) AS n FROM safety_incidents WHERE reported_by = $1`, [userId]))[0].n);
    const rows = await this.ds.query(`SELECT id, incident_type, status, trip_id, booking_id, created_at, resolved_at FROM safety_incidents WHERE reported_by = $1 ORDER BY created_at DESC, id LIMIT $2 OFFSET $3`, [userId, limit, offset]);
    return { total, items: rows.map((r: any) => ({ id: r.id, type: r.incident_type, status: r.status, tripId: r.trip_id ?? null, bookingId: r.booking_id ?? null, reportedAt: iso(r.created_at), resolvedAt: iso(r.resolved_at) })) };
  }

  /** The reporter's view: their own report and its status. Severity, staff notes and the response timeline stay with staff. */
  async getMine(userId: string, id: string) {
    const r = (await this.ds.query(`SELECT id, incident_type, status, trip_id, booking_id, description, created_at, acknowledged_at, resolved_at FROM safety_incidents WHERE id = $1 AND reported_by = $2`, [id, userId]))[0];
    if (!r) throw notFoundErr('INCIDENT_NOT_FOUND', 'incident not found');
    return { id: r.id, type: r.incident_type, status: r.status, tripId: r.trip_id ?? null, bookingId: r.booking_id ?? null, description: r.description ?? null, reportedAt: iso(r.created_at), acknowledgedAt: iso(r.acknowledged_at), resolvedAt: iso(r.resolved_at) };
  }

  // ---------------------------------------------------------------- emergency contacts (own)
  private cview(r: any) { return { id: r.id, fullName: r.full_name, relationship: r.relationship ?? null, phone: r.phone, isPrimary: r.is_primary, createdAt: iso(r.created_at) }; }
  async contacts(userId: string) {
    const rows = await this.ds.query(`SELECT * FROM emergency_contacts WHERE user_id = $1 AND deleted_at IS NULL ORDER BY is_primary DESC, created_at, id`, [userId]);
    return rows.map((r: any) => this.cview(r));
  }
  async addContact(userId: string, dto: { fullName: string; relationship?: string; phone: string; isPrimary?: boolean }) {
    return this.ds.transaction(async (m) => {
      await this.actorKind(m, userId);
      await m.query(`SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, [userId]); // serialises concurrent contact changes of one user
      const n = Number((await m.query(`SELECT count(*) AS n FROM emergency_contacts WHERE user_id = $1 AND deleted_at IS NULL`, [userId]))[0].n);
      if (n >= 5) throw conflictErr('EMERGENCY_CONTACT_LIMIT', 'at most 5 emergency contacts can be saved');
      const primary = dto.isPrimary === true || n === 0;
      if (primary) await m.query(`UPDATE emergency_contacts SET is_primary = false WHERE user_id = $1 AND is_primary AND deleted_at IS NULL`, [userId]);
      const r = (await m.query(`INSERT INTO emergency_contacts (user_id, full_name, relationship, phone, is_primary) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [userId, safeText(dto.fullName), safeText(dto.relationship), dto.phone, primary]))[0];
      await this.audit.record(m, { action: 'safety.contact_added', actorUserId: userId, entityType: 'emergency_contact', entityId: r.id }); // no phone number in the audit trail
      return this.cview(r);
    });
  }
  async updateContact(userId: string, id: string, dto: { fullName?: string; relationship?: string; phone?: string; isPrimary?: boolean }) {
    return this.ds.transaction(async (m) => {
      await m.query(`SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, [userId]);
      const cur = (await m.query(`SELECT * FROM emergency_contacts WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL FOR UPDATE`, [id, userId]))[0];
      if (!cur) throw notFoundErr('CONTACT_NOT_FOUND', 'contact not found');
      if (dto.isPrimary === true) await m.query(`UPDATE emergency_contacts SET is_primary = false WHERE user_id = $1 AND is_primary AND deleted_at IS NULL AND id <> $2`, [userId, id]);
      const r = returnedRows<any>(await m.query(
        `UPDATE emergency_contacts SET full_name = COALESCE($3, full_name), relationship = COALESCE($4, relationship), phone = COALESCE($5, phone), is_primary = COALESCE($6, is_primary) WHERE id = $1 AND user_id = $2 RETURNING *`,
        [id, userId, safeText(dto.fullName), safeText(dto.relationship), dto.phone ?? null, dto.isPrimary ?? null]))[0];
      await this.audit.record(m, { action: 'safety.contact_updated', actorUserId: userId, entityType: 'emergency_contact', entityId: id });
      return this.cview(r);
    });
  }
  async removeContact(userId: string, id: string): Promise<void> {
    await this.ds.transaction(async (m) => {
      const r = returnedRows(await m.query(`UPDATE emergency_contacts SET deleted_at = now(), is_primary = false WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL RETURNING id`, [id, userId]));
      if (!r.length) throw notFoundErr('CONTACT_NOT_FOUND', 'contact not found');
      await this.audit.record(m, { action: 'safety.contact_removed', actorUserId: userId, entityType: 'emergency_contact', entityId: id });
    });
  }

  // ---------------------------------------------------------------- staff
  async listAdmin(q: { status?: string; severity?: string; type?: string; open?: boolean; limit: number; offset: number }) {
    const vals: unknown[] = []; const w: string[] = [];
    if (q.status) { vals.push(q.status); w.push(`i.status = $${vals.length}`); }
    if (q.severity) { vals.push(q.severity); w.push(`i.severity = $${vals.length}`); }
    if (q.type) { vals.push(q.type); w.push(`i.incident_type = $${vals.length}`); }
    if (q.open) w.push(`i.status IN ('open','acknowledged','in_progress')`);
    const where = w.length ? `WHERE ${w.join(' AND ')}` : '';
    const total = Number((await this.ds.query(`SELECT count(*) AS n FROM safety_incidents i ${where}`, vals))[0].n);
    vals.push(q.limit, q.offset);
    const rows = await this.ds.query(`SELECT i.*, ${SEVERITY_RANK.replace('severity', 'i.severity')} AS rk FROM safety_incidents i ${where} ORDER BY rk, i.created_at, i.id LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals);
    return { total, items: rows.map((r: any) => this.adminHead(r)) };
  }
  private adminHead(r: any) {
    return { id: r.id, type: r.incident_type, severity: r.severity, status: r.status, tripId: r.trip_id ?? null, bookingId: r.booking_id ?? null, reportedBy: r.reported_by, reportedAt: iso(r.created_at), acknowledgedBy: r.acknowledged_by ?? null, acknowledgedAt: iso(r.acknowledged_at), resolvedAt: iso(r.resolved_at) };
  }

  /** Staff detail. The reporter's emergency contacts are returned only when asked for AND the caller may respond; that read is audited. */
  async getAdmin(p: AuthPrincipal, id: string, includeContacts: boolean) {
    const r = (await this.ds.query(`SELECT i.*, ST_Y(i.location) AS lat, ST_X(i.location) AS lng, u.display_name AS reporter_name, u.account_type AS reporter_type FROM safety_incidents i JOIN users u ON u.id = i.reported_by WHERE i.id = $1`, [id]))[0];
    if (!r) throw notFoundErr('INCIDENT_NOT_FOUND', 'incident not found');
    const [events, alerts] = await Promise.all([
      this.ds.query(`SELECT event_type, actor_user_id, notes, occurred_at FROM safety_incident_events WHERE safety_incident_id = $1 AND event_type <> 'contacted_authorities' ORDER BY occurred_at, id`, [id]),
      this.ds.query(`SELECT id, status, triggered_at, acknowledged_at FROM sos_alerts WHERE safety_incident_id = $1 ORDER BY triggered_at`, [id]),
    ]);
    let contacts: unknown[] | undefined;
    if (includeContacts) {
      const rows = await this.ds.query(`SELECT id, full_name, relationship, phone, is_primary FROM emergency_contacts WHERE user_id = $1 AND deleted_at IS NULL ORDER BY is_primary DESC, created_at`, [r.reported_by]);
      contacts = rows.map((c: any) => ({ id: c.id, fullName: c.full_name, relationship: c.relationship ?? null, phone: c.phone, isPrimary: c.is_primary }));
      await this.ds.transaction((m) => this.audit.record(m, { action: 'safety.contacts_viewed', actorUserId: p.userId, entityType: 'safety_incident', entityId: id, reason: 'responder opened the reporter\'s emergency contacts' }));
    }
    return {
      ...this.adminHead(r), description: r.description ?? null, reporterName: r.reporter_name, reporterType: r.reporter_type, resolutionNotes: r.resolution_notes ?? null,
      location: r.lat == null ? null : { latitude: Number(r.lat), longitude: Number(r.lng), source: 'sent by the reporter with the request' },
      alerts: alerts.map((a: any) => ({ id: a.id, status: a.status, triggeredAt: iso(a.triggered_at), acknowledgedAt: iso(a.acknowledged_at) })),
      timeline: events.map((e: any) => ({ type: e.event_type, actorUserId: e.actor_user_id ?? null, notes: e.notes ?? null, at: iso(e.occurred_at) })),
      ...(contacts ? { emergencyContacts: contacts } : {}),
    };
  }

  private async lockIncident(m: EntityManager, id: string): Promise<any> {
    const i = (await m.query(`SELECT * FROM safety_incidents WHERE id = $1 FOR UPDATE`, [id]))[0];
    if (!i) throw notFoundErr('INCIDENT_NOT_FOUND', 'incident not found');
    return i;
  }
  private ev(m: EntityManager, id: string, type: string, actor: string, notes: string | null) {
    return m.query(`INSERT INTO safety_incident_events (safety_incident_id, event_type, actor_user_id, notes, occurred_at) VALUES ($1,$2,$3,$4, clock_timestamp())`, [id, type, actor, notes]);
  }

  async acknowledge(p: AuthPrincipal, id: string) {
    await this.ds.transaction(async (m) => {
      const i = await this.lockIncident(m, id);
      if (i.status !== 'open') return; // already taken: the first responder stays on record
      await m.query(`UPDATE safety_incidents SET status = 'acknowledged', acknowledged_by = $2, acknowledged_at = now() WHERE id = $1`, [id, p.userId]);
      await m.query(`UPDATE sos_alerts SET status = 'acknowledged', acknowledged_by = $2, acknowledged_at = now() WHERE safety_incident_id = $1 AND status = 'triggered'`, [id, p.userId]);
      await this.ev(m, id, 'acknowledged', p.userId, null);
      await this.audit.record(m, { action: 'safety.incident_acknowledged', actorUserId: p.userId, entityType: 'safety_incident', entityId: id, before: { status: 'open' }, after: { status: 'acknowledged' } });
    });
    return this.getAdmin(p, id, false);
  }

  async start(p: AuthPrincipal, id: string) {
    await this.ds.transaction(async (m) => {
      const i = await this.lockIncident(m, id);
      if (i.status === 'in_progress') return;
      if (i.status !== 'acknowledged') throw conflictErr('INVALID_INCIDENT_TRANSITION', `an incident that is ${i.status} cannot move to in_progress`);
      await m.query(`UPDATE safety_incidents SET status = 'in_progress' WHERE id = $1`, [id]);
      await this.ev(m, id, 'note', p.userId, 'response started');
      await this.audit.record(m, { action: 'safety.incident_updated', actorUserId: p.userId, entityType: 'safety_incident', entityId: id, before: { status: 'acknowledged' }, after: { status: 'in_progress' } });
    });
    return this.getAdmin(p, id, false);
  }

  async escalate(p: AuthPrincipal, id: string, dto: { reason: string; severity?: 'high' | 'critical' }) {
    await this.ds.transaction(async (m) => {
      const i = await this.lockIncident(m, id);
      if (['resolved', 'closed'].includes(i.status)) throw conflictErr('INVALID_INCIDENT_TRANSITION', `an incident that is ${i.status} cannot be escalated`);
      const sev = dto.severity ?? 'critical';
      await m.query(`UPDATE safety_incidents SET severity = $2 WHERE id = $1`, [id, sev]);
      await this.ev(m, id, 'escalated', p.userId, safeText(dto.reason));
      await this.audit.record(m, { action: 'safety.incident_escalated', actorUserId: p.userId, entityType: 'safety_incident', entityId: id, before: { severity: i.severity }, after: { severity: sev }, reason: safeText(dto.reason) });
      await this.audit.publish(m, 'safety.incident_escalated', 'safety_incident', id, { incidentId: id, severity: sev }); // an internal escalation record: it notifies no authority
    });
    return this.getAdmin(p, id, false);
  }

  async note(p: AuthPrincipal, id: string, note: string) {
    await this.ds.transaction(async (m) => {
      const i = await this.lockIncident(m, id);
      if (i.status === 'closed') throw conflictErr('INVALID_INCIDENT_TRANSITION', 'the incident is closed');
      await this.ev(m, id, 'note', p.userId, safeText(note));
      await this.audit.record(m, { action: 'safety.incident_updated', actorUserId: p.userId, entityType: 'safety_incident', entityId: id, after: { note: true } });
    });
    return this.getAdmin(p, id, false);
  }

  async resolve(p: AuthPrincipal, id: string, dto: { resolution: string; falseAlarm?: boolean }) {
    await this.ds.transaction(async (m) => {
      const i = await this.lockIncident(m, id);
      if (i.status === 'resolved') return;
      if (!['acknowledged', 'in_progress'].includes(i.status)) throw conflictErr('INVALID_INCIDENT_TRANSITION', i.status === 'open' ? 'acknowledge the incident before resolving it' : `an incident that is ${i.status} cannot be resolved`);
      await m.query(`UPDATE safety_incidents SET status = 'resolved', resolved_by = $2, resolved_at = now(), resolution_notes = $3 WHERE id = $1`, [id, p.userId, safeText(dto.resolution)]);
      await m.query(`UPDATE sos_alerts SET status = $2 WHERE safety_incident_id = $1 AND status IN ('triggered','acknowledged')`, [id, dto.falseAlarm ? 'false_alarm' : 'resolved']);
      await this.ev(m, id, 'resolved', p.userId, safeText(dto.resolution));
      await this.audit.record(m, { action: 'safety.incident_resolved', actorUserId: p.userId, entityType: 'safety_incident', entityId: id, before: { status: i.status }, after: { status: 'resolved', falseAlarm: dto.falseAlarm === true } });
      await this.audit.publish(m, 'safety.incident_resolved', 'safety_incident', id, { incidentId: id, falseAlarm: dto.falseAlarm === true });
    });
    return this.getAdmin(p, id, false);
  }

  async close(p: AuthPrincipal, id: string) {
    await this.ds.transaction(async (m) => {
      const i = await this.lockIncident(m, id);
      if (i.status === 'closed') return;
      if (i.status !== 'resolved') throw conflictErr('INVALID_INCIDENT_TRANSITION', 'only a resolved incident can be closed');
      await m.query(`UPDATE safety_incidents SET status = 'closed' WHERE id = $1`, [id]);
      await this.ev(m, id, 'closed', p.userId, null);
      await this.audit.record(m, { action: 'safety.incident_closed', actorUserId: p.userId, entityType: 'safety_incident', entityId: id, before: { status: 'resolved' }, after: { status: 'closed' } });
    });
    return this.getAdmin(p, id, false);
  }
}
