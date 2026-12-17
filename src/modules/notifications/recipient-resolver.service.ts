import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import type { EventRule } from './core/registry';

export interface EventContext { id: string; eventType: string; aggregateType: string; aggregateId: string; payload: Record<string, unknown> }
export interface Resolution {
  /** exactly the people who may be told. Resolved from the real relationship, never from an address or user id carried by the event. */
  userIds: string[];
  bookingId: string | null;
  tripId: string | null;
  vars: Record<string, string>;
  actionId: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

/** Formats integer minor units with the ISO currency, e.g. `INR 1050.00`. Only 2-decimal currencies are produced; anything else is refused rather than mis-formatted. */
export function formatMoney(minor: unknown, currency: unknown): string | null {
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return null;
  if (typeof minor !== 'number' && typeof minor !== 'string') return null;
  let n: bigint; try { n = BigInt(minor); } catch { return null; }
  if (n < 0n) return null;
  return `${currency} ${n / 100n}.${String(n % 100n).padStart(2, '0')}`;
}

/**
 * Turns an event into recipients + safe template variables by reading the REAL relationship rows (booking -> customer, assignment -> driver, ticket -> requester ...).
 * The event payload is a hint for identifiers and display values; it never supplies a recipient address, user id or free text.
 * Returns null when no recipient can be determined (the orchestrator records "skipped", it does not guess).
 */
@Injectable()
export class RecipientResolver {
  async resolve(m: EntityManager, rule: EventRule, e: EventContext): Promise<Resolution | null> {
    const p = e.payload;
    const bookingId = uuid(p.bookingId) ?? (e.aggregateType === 'booking' ? uuid(e.aggregateId) : null);
    const out: Resolution = { userIds: [], bookingId, tripId: uuid(p.tripId) ?? (e.aggregateType === 'trip' ? uuid(e.aggregateId) : null), vars: {}, actionId: null };
    for (const [name, key] of Object.entries(rule.vars ?? {})) {
      if (name === 'amount') { const a = formatMoney(p.amountMinor, p.currency); if (a) out.vars.amount = a; } else { const s = str(p[key]); if (s) out.vars[name] = s; }
    }
    switch (rule.recipient) {
      case 'booking_customer': {
        if (!bookingId && !out.tripId) return null;
        const r = bookingId
          ? await m.query(`SELECT cp.user_id, b.booking_number, b.id AS booking_id FROM bookings b JOIN customer_profiles cp ON cp.id = b.customer_id WHERE b.id = $1`, [bookingId])
          : await m.query(`SELECT cp.user_id, b.booking_number, b.id AS booking_id FROM trips t JOIN bookings b ON b.id = t.booking_id JOIN customer_profiles cp ON cp.id = b.customer_id WHERE t.id = $1`, [out.tripId]);
        if (!r[0]) return null;
        out.userIds = [r[0].user_id]; out.bookingId = r[0].booking_id;
        if (!out.vars.bookingNumber) out.vars.bookingNumber = r[0].booking_number;
        break;
      }
      case 'assignment_driver':
      case 'driver_profile_user': {
        const driverId = uuid(p.driverId); if (!driverId) return null;
        const r = await m.query(`SELECT user_id FROM driver_profiles WHERE id = $1 AND deleted_at IS NULL`, [driverId]);
        if (!r[0]) return null;
        out.userIds = [r[0].user_id];
        if (rule.recipient === 'assignment_driver' && bookingId) {
          const b = await m.query(`SELECT booking_number FROM bookings WHERE id = $1`, [bookingId]);
          if (b[0]) out.vars.bookingNumber = b[0].booking_number;
        }
        break;
      }
      case 'document_owner_driver': {
        const ownerId = uuid(p.ownerId); if (!ownerId || p.ownerKind !== 'driver') return null;
        const r = await m.query(`SELECT user_id FROM driver_profiles WHERE id = $1 AND deleted_at IS NULL`, [ownerId]);
        if (!r[0]) return null;
        out.userIds = [r[0].user_id];
        break;
      }
      case 'ticket_requester':
      case 'ticket_assignee': {
        const ticketId = uuid(p.ticketId); if (!ticketId) return null;
        const r = await m.query(`SELECT requester_user_id, assigned_to, ticket_number, booking_id, trip_id FROM support_tickets WHERE id = $1`, [ticketId]);
        if (!r[0]) return null;
        const who = rule.recipient === 'ticket_requester' ? r[0].requester_user_id : r[0].assigned_to;
        if (!who) return null;
        out.userIds = [who]; out.vars.ticketNumber = r[0].ticket_number; out.bookingId = r[0].booking_id ?? null; out.tripId = r[0].trip_id ?? null;
        break;
      }
      case 'incident_reporter': {
        const incidentId = uuid(p.incidentId); if (!incidentId) return null;
        const r = await m.query(`SELECT reported_by, booking_id, trip_id FROM safety_incidents WHERE id = $1`, [incidentId]);
        if (!r[0]?.reported_by) return null;
        out.userIds = [r[0].reported_by]; out.bookingId = r[0].booking_id ?? null; out.tripId = r[0].trip_id ?? null;
        break;
      }
      case 'account_user': {
        const userId = uuid(p.userId); if (!userId) return null;
        out.userIds = [userId];
        break;
      }
    }
    // identifiers copied from a payload are only kept when they point at a real row (a stale or malformed reference must not break the foreign keys)
    if (out.bookingId && !(await m.query(`SELECT 1 FROM bookings WHERE id = $1`, [out.bookingId])).length) out.bookingId = null;
    if (out.tripId && !(await m.query(`SELECT 1 FROM trips WHERE id = $1`, [out.tripId])).length) out.tripId = null;
    return out;
  }
}
