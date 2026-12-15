import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { IdempotencyService } from '../../infrastructure/idempotency/idempotency.service';
import type { AuthPrincipal } from '../auth/auth.types';
import { iso } from '../dispatch/dispatch-dto-support';
import { conflictErr, forbiddenErr, notFoundErr, safeText, unprocessableErr } from '../dispatch/dispatch-support';
import { FleetAuditService } from '../fleet/fleet-audit.service';

/** Status moves the application allows. closed is terminal; a resolved ticket can be closed or reopened. Reopening counts in reopened_count. */
const MOVES: Record<string, string[]> = {
  open: ['in_progress', 'pending_customer', 'escalated', 'resolved'],
  in_progress: ['pending_customer', 'escalated', 'resolved'],
  pending_customer: ['in_progress', 'escalated', 'resolved'],
  escalated: ['in_progress', 'resolved'],
  resolved: ['closed', 'open'],
  closed: [],
};
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Customer and driver support (Phase 15.8). Ownership is checked in SQL on every read and write: a requester sees only their own tickets and NEVER an
 * internal staff note; staff see everything. A ticket may LINK a booking, trip or payment order the requester owns, but support has no power over money:
 * a payment or refund complaint is a conversation only, and refunds stay in the Phase 14 approval workflow. No SLA clock is started (sla_due_at stays NULL,
 * decision DX-14) and no compensation is ever offered by the system. Attachments are deferred (decision DX-20).
 */
@Injectable()
export class SupportService {
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, private readonly idem: IdempotencyService) {}

  private async requester(m: EntityManager | DataSource, userId: string): Promise<{ type: 'customer' | 'driver'; customerId?: string; driverId?: string }> {
    const c = (await m.query(`SELECT id FROM customer_profiles WHERE user_id = $1 AND deleted_at IS NULL`, [userId]))[0];
    if (c) return { type: 'customer', customerId: c.id };
    const d = (await m.query(`SELECT id FROM driver_profiles WHERE user_id = $1 AND deleted_at IS NULL`, [userId]))[0];
    if (d) return { type: 'driver', driverId: d.id };
    throw forbiddenErr('SUPPORT_PROFILE_REQUIRED', 'a customer or driver profile is required');
  }

  async categories() {
    const rows = await this.ds.query(`SELECT code, name, default_priority, requires_booking FROM support_categories WHERE status = 'active' ORDER BY display_order, code`);
    return rows.map((r: any) => ({ code: r.code, name: r.name, defaultPriority: r.default_priority, requiresBooking: r.requires_booking }));
  }

  // ---------------------------------------------------------------- requester
  async create(p: AuthPrincipal, dto: { categoryCode: string; subject: string; description: string; bookingId?: string; tripId?: string; paymentOrderId?: string }, key: string | undefined) {
    const out = await this.idem.run({ scope: 'support.ticket.create', actorId: p.userId, key, request: dto }, async (m) => {
      const who = await this.requester(m, p.userId);
      const cat = (await m.query(`SELECT id, default_priority, requires_booking FROM support_categories WHERE code = $1 AND status = 'active'`, [dto.categoryCode]))[0];
      if (!cat) throw unprocessableErr('SUPPORT_CATEGORY_INVALID', 'unknown support category');
      if (cat.requires_booking && !dto.bookingId && !dto.tripId) throw unprocessableErr('SUPPORT_BOOKING_REQUIRED', 'this category needs a booking or trip reference');
      let bookingId = dto.bookingId ?? null; let tripId = dto.tripId ?? null; const orderId = dto.paymentOrderId ?? null;
      if (tripId) {
        const t = (await m.query(
          who.type === 'customer'
            ? `SELECT t.booking_id FROM trips t JOIN bookings b ON b.id = t.booking_id WHERE t.id = $1 AND b.customer_id = $2`
            : `SELECT t.booking_id FROM trips t WHERE t.id = $1 AND EXISTS (SELECT 1 FROM booking_assignments a WHERE a.booking_id = t.booking_id AND a.driver_id = $2)`, [tripId, who.customerId ?? who.driverId]))[0];
        if (!t) throw notFoundErr('TRIP_NOT_FOUND', 'trip not found');
        if (bookingId && bookingId !== t.booking_id) throw unprocessableErr('SUPPORT_REFERENCE_MISMATCH', 'the trip does not belong to that booking');
        bookingId = t.booking_id;
      }
      if (bookingId && !tripId) {
        const b = (await m.query(
          who.type === 'customer'
            ? `SELECT id FROM bookings WHERE id = $1 AND customer_id = $2`
            : `SELECT b.id FROM bookings b WHERE b.id = $1 AND EXISTS (SELECT 1 FROM booking_assignments a WHERE a.booking_id = b.id AND a.driver_id = $2)`, [bookingId, who.customerId ?? who.driverId]))[0];
        if (!b) throw notFoundErr('BOOKING_NOT_FOUND', 'booking not found');
      }
      if (orderId) {
        if (who.type !== 'customer') throw unprocessableErr('SUPPORT_REFERENCE_INVALID', 'a payment order can only be referenced by the customer who paid');
        const o = (await m.query(`SELECT o.id FROM payment_orders o JOIN bookings b ON b.id = o.booking_id WHERE o.id = $1 AND b.customer_id = $2`, [orderId, who.customerId]))[0];
        if (!o) throw notFoundErr('PAYMENT_ORDER_NOT_FOUND', 'payment order not found');
      }
      const t = (await m.query(
        `INSERT INTO support_tickets (requester_user_id, requester_type, booking_id, payment_order_id, trip_id, category_id, subject, description, priority) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, ticket_number`,
        [p.userId, who.type, bookingId, orderId, tripId, cat.id, safeText(dto.subject), safeText(dto.description), cat.default_priority]))[0];
      await m.query(`INSERT INTO support_ticket_status_history (ticket_id, from_status, to_status, actor_user_id, reason, occurred_at) VALUES ($1,NULL,'open',$2,'ticket created', clock_timestamp())`, [t.id, p.userId]);
      await this.audit.record(m, { action: 'support.ticket_created', actorUserId: p.userId, entityType: 'support_ticket', entityId: t.id, after: { category: dto.categoryCode, requesterType: who.type, bookingId, tripId } });
      await this.audit.publish(m, 'support.ticket_created', 'support_ticket', t.id, { ticketId: t.id, ticketNumber: t.ticket_number, category: dto.categoryCode, requesterType: who.type, bookingId });
      return { code: 201, body: { id: t.id }, resourceType: 'support_ticket', resourceId: t.id };
    });
    return this.getMine(p.userId, out.body.id);
  }

  async listMine(userId: string, q: { status?: string; limit: number; offset: number }) {
    const vals: unknown[] = [userId]; let w = 't.requester_user_id = $1';
    if (q.status) { vals.push(q.status); w += ` AND t.status = $${vals.length}`; }
    const total = Number((await this.ds.query(`SELECT count(*) AS n FROM support_tickets t WHERE ${w}`, vals))[0].n);
    vals.push(q.limit, q.offset);
    const rows = await this.ds.query(`SELECT t.*, c.code AS category_code FROM support_tickets t JOIN support_categories c ON c.id = t.category_id WHERE ${w} ORDER BY t.updated_at DESC, t.id LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals);
    return { total, items: rows.map((r: any) => this.head(r)) };
  }

  private head(r: any) {
    return { id: r.id, ticketNumber: r.ticket_number, category: r.category_code, subject: r.subject, priority: r.priority, status: r.status, bookingId: r.booking_id ?? null, tripId: r.trip_id ?? null, paymentOrderId: r.payment_order_id ?? null, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), resolvedAt: iso(r.resolved_at) };
  }

  /** The requester's view: public messages only. An internal staff note is filtered in SQL, not in the client. */
  async getMine(userId: string, id: string) {
    const t = (await this.ds.query(`SELECT t.*, c.code AS category_code FROM support_tickets t JOIN support_categories c ON c.id = t.category_id WHERE t.id = $1 AND t.requester_user_id = $2`, [id, userId]))[0];
    if (!t) throw notFoundErr('TICKET_NOT_FOUND', 'ticket not found');
    const msgs = await this.ds.query(
      `SELECT m.id, m.body, m.created_at, (m.author_user_id = $2) AS mine FROM support_ticket_messages m WHERE m.ticket_id = $1 AND m.is_internal = false ORDER BY m.created_at, m.id`, [id, userId]);
    return { ...this.head(t), description: t.description, messages: msgs.map((x: any) => ({ id: x.id, from: x.mine ? 'me' : 'support', body: x.body, at: iso(x.created_at) })) };
  }

  async replyMine(p: AuthPrincipal, id: string, body: string, key: string | undefined) {
    await this.idem.run({ scope: 'support.ticket.reply', actorId: p.userId, key, request: { id, body } }, async (m) => {
      const t = (await m.query(`SELECT id, status FROM support_tickets WHERE id = $1 AND requester_user_id = $2 FOR UPDATE`, [id, p.userId]))[0];
      if (!t) throw notFoundErr('TICKET_NOT_FOUND', 'ticket not found');
      if (t.status === 'closed') throw conflictErr('TICKET_CLOSED', 'this ticket is closed; open a new one');
      await m.query(`INSERT INTO support_ticket_messages (ticket_id, author_user_id, body, is_internal) VALUES ($1,$2,$3,false)`, [id, p.userId, safeText(body)]);
      let to: string | null = null;
      if (t.status === 'resolved') { to = 'open'; await m.query(`UPDATE support_tickets SET status = 'open', reopened_count = reopened_count + 1, version = version + 1 WHERE id = $1`, [id]); }
      else if (t.status === 'pending_customer') { to = 'in_progress'; await m.query(`UPDATE support_tickets SET status = 'in_progress', version = version + 1 WHERE id = $1`, [id]); }
      else await m.query(`UPDATE support_tickets SET version = version + 1 WHERE id = $1`, [id]);
      if (to) await m.query(`INSERT INTO support_ticket_status_history (ticket_id, from_status, to_status, actor_user_id, reason, occurred_at) VALUES ($1,$2,$3,$4,'requester replied', clock_timestamp())`, [id, t.status, to, p.userId]);
      await this.audit.publish(m, 'support.ticket_updated', 'support_ticket', id, { ticketId: id, change: to ? `status:${to}` : 'message', by: 'requester' });
      return { code: 201, body: { id }, resourceType: 'support_ticket', resourceId: id };
    });
    return this.getMine(p.userId, id);
  }

  // ---------------------------------------------------------------- staff
  async listAdmin(q: { status?: string; priority?: string; categoryCode?: string; assignedTo?: string; unassigned?: boolean; q?: string; limit: number; offset: number }) {
    const vals: unknown[] = []; const w: string[] = [];
    const add = (sql: string, v: unknown) => { vals.push(v); w.push(sql.replace('?', `$${vals.length}`)); };
    if (q.status) add('t.status = ?', q.status);
    if (q.priority) add('t.priority = ?', q.priority);
    if (q.categoryCode) add('c.code = ?', q.categoryCode);
    if (q.assignedTo) add('t.assigned_to = ?', q.assignedTo);
    if (q.unassigned) w.push('t.assigned_to IS NULL');
    if (q.q) add(`(t.ticket_number ILIKE ? ESCAPE '\\')`, likeEscape(q.q) + '%');
    const where = w.length ? `WHERE ${w.join(' AND ')}` : '';
    const from = `FROM support_tickets t JOIN support_categories c ON c.id = t.category_id ${where}`;
    const total = Number((await this.ds.query(`SELECT count(*) AS n ${from}`, vals))[0].n);
    vals.push(q.limit, q.offset);
    const rows = await this.ds.query(
      `SELECT t.*, c.code AS category_code ${from} ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, t.created_at, t.id LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals);
    return { total, items: rows.map((r: any) => ({ ...this.head(r), requesterType: r.requester_type, assignedTo: r.assigned_to ?? null, team: r.team ?? null })) };
  }

  async getAdmin(id: string) {
    const t = (await this.ds.query(`SELECT t.*, c.code AS category_code, u.display_name AS requester_name FROM support_tickets t JOIN support_categories c ON c.id = t.category_id JOIN users u ON u.id = t.requester_user_id WHERE t.id = $1`, [id]))[0];
    if (!t) throw notFoundErr('TICKET_NOT_FOUND', 'ticket not found');
    const [msgs, hist, asg] = await Promise.all([
      this.ds.query(`SELECT m.id, m.body, m.is_internal, m.created_at, m.author_user_id, u.display_name FROM support_ticket_messages m JOIN users u ON u.id = m.author_user_id WHERE m.ticket_id = $1 ORDER BY m.created_at, m.id`, [id]),
      this.ds.query(`SELECT from_status, to_status, actor_user_id, reason, occurred_at FROM support_ticket_status_history WHERE ticket_id = $1 ORDER BY occurred_at, id`, [id]),
      this.ds.query(`SELECT a.assigned_to, a.assigned_by, a.assigned_at, a.unassigned_at, u.display_name FROM support_ticket_assignments a JOIN users u ON u.id = a.assigned_to WHERE a.ticket_id = $1 ORDER BY a.assigned_at`, [id]),
    ]);
    return {
      ...this.head(t), description: t.description, requesterType: t.requester_type, requesterUserId: t.requester_user_id, requesterName: t.requester_name, assignedTo: t.assigned_to ?? null, team: t.team ?? null, reopenedCount: t.reopened_count, slaDueAt: iso(t.sla_due_at),
      messages: msgs.map((x: any) => ({ id: x.id, internal: x.is_internal, authorUserId: x.author_user_id, authorName: x.display_name, body: x.body, at: iso(x.created_at) })),
      history: hist.map((h: any) => ({ from: h.from_status, to: h.to_status, actorUserId: h.actor_user_id, reason: h.reason, at: iso(h.occurred_at) })),
      assignments: asg.map((a: any) => ({ assignedTo: a.assigned_to, assigneeName: a.display_name, assignedBy: a.assigned_by, assignedAt: iso(a.assigned_at), unassignedAt: iso(a.unassigned_at) })),
    };
  }

  async replyAdmin(p: AuthPrincipal, id: string, body: string, internal: boolean) {
    await this.ds.transaction(async (m) => {
      const t = (await m.query(`SELECT id, status FROM support_tickets WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (!t) throw notFoundErr('TICKET_NOT_FOUND', 'ticket not found');
      if (t.status === 'closed') throw conflictErr('TICKET_CLOSED', 'the ticket is closed');
      await m.query(`INSERT INTO support_ticket_messages (ticket_id, author_user_id, body, is_internal) VALUES ($1,$2,$3,$4)`, [id, p.userId, safeText(body), internal]);
      await m.query(`UPDATE support_tickets SET version = version + 1 WHERE id = $1`, [id]);
      await this.audit.record(m, { action: 'support.ticket_updated', actorUserId: p.userId, entityType: 'support_ticket', entityId: id, after: { message: internal ? 'internal_note' : 'reply' } });
      if (!internal) await this.audit.publish(m, 'support.ticket_updated', 'support_ticket', id, { ticketId: id, change: 'message', by: 'staff' }); // a private note never leaves the building
    });
    return this.getAdmin(id);
  }

  async assign(p: AuthPrincipal, id: string, assigneeUserId: string) {
    await this.ds.transaction(async (m) => {
      const t = (await m.query(`SELECT id, status, assigned_to FROM support_tickets WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (!t) throw notFoundErr('TICKET_NOT_FOUND', 'ticket not found');
      if (t.status === 'closed') throw conflictErr('TICKET_CLOSED', 'the ticket is closed');
      const a = (await m.query(`SELECT id FROM users WHERE id = $1 AND account_type = 'staff' AND status = 'active' AND deleted_at IS NULL`, [assigneeUserId]))[0];
      if (!a) throw unprocessableErr('ASSIGNEE_INVALID', 'the assignee must be an active staff member');
      if (t.assigned_to === assigneeUserId) return;
      await m.query(`UPDATE support_ticket_assignments SET unassigned_at = now() WHERE ticket_id = $1 AND unassigned_at IS NULL`, [id]);
      await m.query(`INSERT INTO support_ticket_assignments (ticket_id, assigned_to, assigned_by) VALUES ($1,$2,$3)`, [id, assigneeUserId, p.userId]);
      await m.query(`UPDATE support_tickets SET assigned_to = $2, version = version + 1 WHERE id = $1`, [id, assigneeUserId]);
      await this.audit.record(m, { action: 'support.ticket_assigned', actorUserId: p.userId, entityType: 'support_ticket', entityId: id, before: { assignedTo: t.assigned_to }, after: { assignedTo: assigneeUserId } });
      await this.audit.publish(m, 'support.ticket_updated', 'support_ticket', id, { ticketId: id, change: 'assigned', by: 'staff' });
    });
    return this.getAdmin(id);
  }

  /** Every staff status change goes through here so the move table, the history row, the timestamps and the events stay together. */
  async setStatus(p: AuthPrincipal, id: string, to: string, reason: string | null, publicNote?: string) {
    await this.ds.transaction(async (m) => {
      const t = (await m.query(`SELECT id, status FROM support_tickets WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (!t) throw notFoundErr('TICKET_NOT_FOUND', 'ticket not found');
      if (t.status === to) return;
      if (!MOVES[t.status]?.includes(to)) throw conflictErr('INVALID_TICKET_TRANSITION', `a ticket that is ${t.status} cannot become ${to}`);
      const sets = ['status = $2', 'version = version + 1'];
      if (to === 'resolved') sets.push('resolved_at = now()');
      if (to === 'closed') sets.push('closed_at = now()');
      if (to === 'open') sets.push('reopened_count = reopened_count + 1');
      await m.query(`UPDATE support_tickets SET ${sets.join(', ')} WHERE id = $1`, [id, to]);
      await m.query(`INSERT INTO support_ticket_status_history (ticket_id, from_status, to_status, actor_user_id, reason, occurred_at) VALUES ($1,$2,$3,$4,$5, clock_timestamp())`, [id, t.status, to, p.userId, safeText(reason)]);
      if (publicNote) await m.query(`INSERT INTO support_ticket_messages (ticket_id, author_user_id, body, is_internal) VALUES ($1,$2,$3,false)`, [id, p.userId, safeText(publicNote)]);
      await this.audit.record(m, { action: to === 'resolved' ? 'support.ticket_resolved' : 'support.ticket_updated', actorUserId: p.userId, entityType: 'support_ticket', entityId: id, before: { status: t.status }, after: { status: to }, reason: safeText(reason) });
      await this.audit.publish(m, to === 'resolved' ? 'support.ticket_resolved' : 'support.ticket_updated', 'support_ticket', id, { ticketId: id, change: `status:${to}`, by: 'staff' });
    });
    return this.getAdmin(id);
  }
}
