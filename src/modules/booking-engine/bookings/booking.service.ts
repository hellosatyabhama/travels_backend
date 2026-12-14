import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { IdempotencyService } from '../../../infrastructure/idempotency/idempotency.service';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { iso, like, minor, notFound, unprocessable } from '../../commercial/common';
import { binder, pageLimit, pageOf } from '../../commercial/query';
import { InventoryService } from '../inventory/inventory.service';
import { PolicyAdminService } from '../policies/policy-admin.service';
import { computeCancellation, hoursBefore, type FrozenRule } from './booking-calc';
import { addHistory, assertOfferable, mapBookingDbError, paidMinor } from './booking-support';
import type { AdminBookingQuery, BookingQuery, CreateBookingDto } from './booking.dto';

/**
 * Booking creation and reads. A booking is made FROM A QUOTATION: the quotation's price snapshot is copied byte for byte (the database
 * refuses a booking whose price differs from its quotation), the category is re-checked for offerability (booking-time D-41), one unit of
 * category inventory is held under the pool lock, and the quotation's promotion (if any) is reserved. All of it commits or none of it does,
 * together with the audit trail, the outbox event and the idempotency record.
 *
 * Lock order (global, shared with cancellation, rescheduling, confirmation and expiry):
 *   customer profile -> quote -> booking -> vehicle category -> service type -> service area -> promotion -> inventory pool -> hold -> reservation
 * Every transaction takes the locks it needs in this order, so two of them can never wait for each other in a cycle.
 */
@Injectable()
export class BookingService {
  constructor(
    private readonly ds: DataSource, private readonly config: ConfigService, private readonly idem: IdempotencyService, private readonly audit: FleetAuditService,
    private readonly inventory: InventoryService, private readonly policies: PolicyAdminService,
  ) {}

  holdMinutes(): number {
    const v = Number(this.config.get('BOOKING_HOLD_MINUTES'));
    if (!Number.isInteger(v) || v < 5) throw unprocessable('BOOKING_HOLD_NOT_CONFIGURED', 'booking is not enabled: the inventory hold duration has not been configured');
    return v;
  }

  /* ============================================================ create */
  async create(p: AuthPrincipal, dto: CreateBookingDto, key: string | undefined, ctx: ClientContext) {
    return this.idem.run({ scope: 'booking.create', actorId: p.userId, key, request: { quoteId: dto.quoteId, specialInstructions: dto.specialInstructions ?? null } }, async (m) => {
      const id = await this.createIn(m, p, dto, ctx);
      return { code: 201, body: await this.view(m, id), resourceType: 'booking', resourceId: id };
    });
  }

  private async createIn(m: EntityManager, p: AuthPrincipal, dto: CreateBookingDto, ctx: ClientContext): Promise<string> {
    const holdMinutes = this.holdMinutes(); // fails closed before any work
    const cust = (await m.query(`SELECT id, profile_status FROM customer_profiles WHERE user_id = $1 AND deleted_at IS NULL FOR SHARE`, [p.userId]))[0];
    if (!cust) throw notFound('customer profile', 'CUSTOMER_NOT_FOUND');
    if (cust.profile_status !== 'active') throw unprocessable('CUSTOMER_NOT_ACTIVE', 'this account cannot make new bookings');
    const q = (await m.query(`SELECT * FROM quotes WHERE id = $1 AND user_id = $2 FOR UPDATE`, [dto.quoteId, p.userId]))[0];
    if (!q) throw notFound('quotation', 'QUOTE_NOT_FOUND');
    if (q.status === 'accepted' || (await m.query(`SELECT 1 FROM bookings WHERE quote_id = $1`, [q.id])).length) throw new ConflictException({ message: 'QUOTE_ALREADY_BOOKED: this quotation has already been used for a booking', code: 'QUOTE_ALREADY_BOOKED' });
    if (q.status !== 'active') throw unprocessable('QUOTE_NOT_ACTIVE', `this quotation can no longer be booked (${q.status})`);
    const now = new Date((await m.query(`SELECT now() AS n`))[0].n);
    if (new Date(q.expires_at) <= now) throw unprocessable('QUOTE_EXPIRED', 'this quotation has expired: request a new one');
    if (new Date(q.pickup_at) <= now) throw unprocessable('PICKUP_PASSED', 'the pickup time has passed');
    await assertOfferable(m, { vehicleCategoryId: q.vehicle_category_id, serviceTypeId: q.service_type_id, serviceAreaId: q.service_area_id });

    if (q.promotion_id) {
      const pr = (await m.query(`SELECT * FROM promotions WHERE id = $1 FOR UPDATE`, [q.promotion_id]))[0];
      const t = Date.now();
      if (!pr || pr.status !== 'active' || pr.deleted_at || t < new Date(pr.valid_from).getTime() || t >= new Date(pr.valid_until).getTime() || BigInt(pr.min_booking_amount_minor) > BigInt(q.subtotal_minor))
        throw unprocessable('PROMOTION_NOT_VALID', 'the promotion on this quotation is no longer valid: request a new quotation without it or with another code');
    }

    const avail = await this.inventory.evaluate(m, { areaId: q.service_area_id, categoryId: q.vehicle_category_id, start: new Date(q.pickup_at), end: new Date(q.estimated_end_at) });
    if (!avail.poolConfigured) throw unprocessable('INVENTORY_NOT_CONFIGURED', 'this category is not open for booking in this area: no inventory has been configured');
    if (avail.reservableUnits < 1) throw new ConflictException({ message: 'INVENTORY_UNAVAILABLE: no vehicle of this category can be promised for these dates', code: 'INVENTORY_UNAVAILABLE' });

    let b: any;
    try {
      b = (await m.query(
        `INSERT INTO bookings (customer_id, created_by_user_id, quote_id, service_type_id, service_area_id, vehicle_category_id, guarantee_type, booking_source, booking_status, payment_status,
            passenger_count, large_luggage_count, small_luggage_count, scheduled_start_at, scheduled_end_at, tariff_version_id, cancellation_policy_version_id, rescheduling_policy_version_id,
            currency, subtotal_minor, discount_minor, tax_minor, total_minor, amount_due_now_minor, special_instructions)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'customer_app','pending_payment','unpaid',$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id, booking_number`,
        [cust.id, p.userId, q.id, q.service_type_id, q.service_area_id, q.vehicle_category_id, q.guarantee_type, q.passenger_count, q.large_luggage_count, q.small_luggage_count, q.pickup_at, q.estimated_end_at,
          q.tariff_version_id, q.cancellation_policy_version_id, q.rescheduling_policy_version_id, q.currency, q.subtotal_minor, q.discount_minor, q.tax_minor, q.total_minor, q.amount_due_now_minor, dto.specialInstructions ?? null]))[0];
      await m.query(
        `INSERT INTO booking_fare_components (booking_id, pricing_component_id, source_quote_component_id, line_kind, charge_status, counts_toward_total, description, quantity, unit_amount_minor, amount_minor, tax_rate_bps, line_order)
         SELECT $1, pricing_component_id, id, line_kind, charge_status, counts_toward_total, description, quantity, unit_amount_minor, amount_minor, tax_rate_bps, line_order FROM quote_fare_components WHERE quote_id = $2`, [b.id, q.id]);
      await m.query(`INSERT INTO booking_stops (booking_id, stop_sequence, stop_type, place_id, address, location, planned_at) SELECT $1, stop_sequence, stop_type, place_id, address, location, planned_at FROM quote_stops WHERE quote_id = $2`, [b.id, q.id]);
      for (const versionId of [q.cancellation_policy_version_id, q.rescheduling_policy_version_id].filter(Boolean) as string[]) {
        const v = await this.policies.versionView(m, versionId);
        await m.query(`INSERT INTO booking_policy_snapshots (booking_id, policy_version_id, policy_type, snapshot, accepted_by) VALUES ($1,$2,$3,$4::jsonb,$5)`,
          [b.id, versionId, v.policyType, JSON.stringify({ versionNumber: v.versionNumber, contentHash: v.contentHash, acknowledgementText: v.acknowledgementText, rules: v.rules }), p.userId]);
      }
      const holdExpiry = (await m.query(`SELECT LEAST(now() + ($1::int * interval '1 minute'), $2::timestamptz) AS t`, [holdMinutes, q.pickup_at]))[0].t;
      await this.inventory.allocateHold(m, { bookingId: b.id, areaId: q.service_area_id, categoryId: q.vehicle_category_id, start: new Date(q.pickup_at), end: new Date(q.estimated_end_at), expiresAt: new Date(holdExpiry) });
      if (q.promotion_id)
        await m.query(`INSERT INTO promotion_redemptions (promotion_id, user_id, booking_id, discount_minor, status) VALUES ($1,$2,$3,$4,'reserved')`, [q.promotion_id, p.userId, b.id, q.discount_minor]);
      await m.query(`UPDATE quotes SET status = 'accepted', accepted_at = now() WHERE id = $1`, [q.id]);
    } catch (e) { mapBookingDbError(e); }
    await addHistory(m, b.id, null, 'pending_payment', 'customer', p.userId, 'booking created from quotation', ctx.requestId);
    await this.audit.record(m, { action: 'booking.created', actorUserId: p.userId, entityType: 'booking', entityId: b.id, after: { status: 'pending_payment', totalMinor: minor(q.total_minor), amountDueNowMinor: minor(q.amount_due_now_minor) }, ctx });
    await this.audit.publish(m, 'booking.created', 'booking', b.id, {
      bookingNumber: b.booking_number, customerId: cust.id, serviceTypeId: q.service_type_id, serviceAreaId: q.service_area_id, vehicleCategoryId: q.vehicle_category_id, pickupAt: iso(q.pickup_at),
      totalMinor: minor(q.total_minor), amountDueNowMinor: minor(q.amount_due_now_minor), currency: q.currency });
    return b.id;
  }

  /* ============================================================ reads */
  /** The booking as the customer sees it: price, schedule, the frozen cancellation terms and the hold. No vehicle, driver or partner data. */
  async view(db: DataSource | EntityManager, id: string) {
    const b = (await db.query(`SELECT * FROM bookings WHERE id = $1`, [id]))[0];
    if (!b) throw notFound('booking', 'BOOKING_NOT_FOUND');
    const [stops, fares, snaps, holds, cancel, changes, paid] = await Promise.all([
      db.query(`SELECT stop_sequence, stop_type, address, planned_at FROM booking_stops WHERE booking_id = $1 ORDER BY stop_sequence`, [id]),
      db.query(`SELECT description, line_kind, amount_minor, counts_toward_total FROM booking_fare_components WHERE booking_id = $1 ORDER BY line_order`, [id]),
      db.query(`SELECT snapshot FROM booking_policy_snapshots WHERE booking_id = $1 AND policy_type = 'cancellation'`, [id]),
      db.query(`SELECT status, expires_at FROM inventory_holds WHERE booking_id = $1 AND change_request_id IS NULL ORDER BY created_at DESC LIMIT 1`, [id]),
      db.query(`SELECT * FROM booking_cancellations WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1`, [id]),
      db.query(`SELECT c.id, c.change_type, c.status, c.amount_due_minor, c.expires_at, c.created_at, c.applied_at, r.original_start_at, r.new_start_at
                  FROM booking_change_requests c JOIN booking_reschedule_requests r ON r.change_request_id = c.id WHERE c.booking_id = $1 ORDER BY c.created_at DESC`, [id]),
      db.query(`SELECT COALESCE(SUM(amount_minor), 0)::text AS n FROM payment_allocations WHERE booking_id = $1`, [id]),
    ]);
    const hold = holds[0];
    const lapsed = !!hold && (hold.status !== 'active' ? hold.status === 'expired' : new Date(hold.expires_at) <= new Date());
    const awaiting = b.booking_status === 'pending_payment' && hold?.status === 'active' && !lapsed;
    const snap = snaps[0]?.snapshot as { acknowledgementText?: string | null; rules?: FrozenRule[] } | undefined;
    const total = BigInt(b.total_minor); const paidB = BigInt(paid[0].n);
    const c = cancel[0];
    return {
      id: b.id, bookingNumber: b.booking_number, status: b.booking_status, paymentStatus: b.payment_status, quoteId: b.quote_id, serviceTypeId: b.service_type_id, serviceAreaId: b.service_area_id, vehicleCategoryId: b.vehicle_category_id,
      passengerCount: b.passenger_count, largeLuggageCount: b.large_luggage_count, smallLuggageCount: b.small_luggage_count, pickupAt: iso(b.scheduled_start_at)!, endAt: iso(b.scheduled_end_at)!, businessTimezone: b.business_timezone,
      currency: b.currency, subtotalMinor: minor(b.subtotal_minor), discountMinor: minor(b.discount_minor), taxMinor: minor(b.tax_minor), totalMinor: minor(b.total_minor), amountDueNowMinor: minor(b.amount_due_now_minor),
      paidMinor: minor(paidB), outstandingMinor: minor(paidB >= total ? 0n : total - paidB), paymentDeadline: awaiting ? iso(hold.expires_at) : null,
      hold: hold ? { status: lapsed && hold.status === 'active' ? 'expired' : hold.status, expiresAt: iso(hold.expires_at)!, lapsed } : null,
      specialInstructions: b.special_instructions ?? null,
      stops: stops.map((s: any) => ({ sequence: s.stop_sequence, type: s.stop_type, address: s.address, plannedAt: iso(s.planned_at) })),
      fareLines: fares.map((f: any) => ({ description: f.description, kind: f.line_kind, amountMinor: minor(f.amount_minor), countsTowardTotal: f.counts_toward_total })),
      cancellationConditions: (snap?.rules ?? []).map((r) => ({ fromHoursBeforePickup: r.minHoursBeforePickup, untilHoursBeforePickup: r.maxHoursBeforePickup, chargeType: r.chargeType ?? 'none', chargeAmountMinor: r.chargeAmountMinor ?? null, chargeBps: r.chargeBps ?? null, refundableBps: r.refundableBps ?? 0 })),
      cancellationAcknowledgement: snap?.acknowledgementText ?? null,
      cancellation: c ? { id: c.id, reasonCode: c.reason_code, cancelledBy: c.cancelled_by_type, cancelledAt: iso(c.cancelled_at)!, hoursBeforePickup: Number(c.hours_before_pickup), chargeMinor: minor(c.charge_minor), refundableMinor: minor(c.refundable_minor), refundEligibility: c.refund_eligibility, status: c.status } : null,
      changes: changes.map((r: any) => ({ id: r.id, changeType: r.change_type, status: r.status, originalPickupAt: iso(r.original_start_at)!, newPickupAt: iso(r.new_start_at)!, amountDueMinor: minor(r.amount_due_minor), expiresAt: iso(r.expires_at), createdAt: iso(r.created_at)!, appliedAt: iso(r.applied_at) })),
      createdAt: iso(b.created_at)!, confirmedAt: iso(b.confirmed_at), cancelledAt: iso(b.cancelled_at),
    };
  }

  /** Ownership check that discloses nothing: another customer's booking looks exactly like a missing one. */
  async getMine(userId: string, id: string) {
    const ok = (await this.ds.query(`SELECT 1 FROM bookings b JOIN customer_profiles c ON c.id = b.customer_id WHERE b.id = $1 AND c.user_id = $2`, [id, userId])).length;
    if (!ok) throw new NotFoundException({ message: 'BOOKING_NOT_FOUND: booking not found', code: 'BOOKING_NOT_FOUND' });
    return this.view(this.ds, id);
  }

  listMine(userId: string, q: BookingQuery) {
    const vals: unknown[] = [userId]; const b = binder(vals);
    const where = [`t.customer_id = (SELECT id FROM customer_profiles WHERE user_id = $1)`];
    if (q.status) where.push(`t.booking_status = ${b(q.status)}`);
    if (q.q) where.push(`t.booking_number ILIKE ${b(`%${like(q.q.toUpperCase())}%`)}`);
    return pageOf(this.ds, { select: 't.id', from: 'bookings t', where, vals, orderBy: `t.created_at ${q.sortOrder === 'asc' ? 'ASC' : 'DESC'}`, page: q.page ?? 1, limit: pageLimit(q.limit ?? 20) }, (r) => r.id)
      .then(async (pg) => ({ ...pg, items: await Promise.all((pg.items as unknown as string[]).map((id) => this.view(this.ds, id))) }));
  }

  /** Estimate of what cancelling now would cost, from the frozen policy. Nothing is changed and nothing is refunded. */
  async cancellationPreview(userId: string | null, id: string) {
    if (userId) await this.getMine(userId, id);
    const b = (await this.ds.query(`SELECT booking_status, total_minor, scheduled_start_at FROM bookings WHERE id = $1`, [id]))[0];
    if (!b) throw notFound('booking', 'BOOKING_NOT_FOUND');
    const snap = (await this.ds.query(`SELECT snapshot FROM booking_policy_snapshots WHERE booking_id = $1 AND policy_type = 'cancellation'`, [id]))[0]?.snapshot;
    const hours = hoursBefore(new Date(b.scheduled_start_at), new Date());
    const paid = await paidMinor(this.ds as any, id);
    const calc = computeCancellation(snap?.rules ?? [], hours, BigInt(b.total_minor), paid);
    const open = ['pending_payment', 'awaiting_confirmation', 'confirmed', 'draft'].includes(b.booking_status);
    return {
      bookingId: id, cancellable: open && hours > 0, reason: !open ? `the booking is ${b.booking_status}` : hours <= 0 ? 'the pickup time has passed' : null,
      hoursBeforePickup: Math.round(hours * 100) / 100, paidMinor: minor(paid), chargeMinor: minor(calc.chargeMinor), refundableMinor: minor(calc.refundableMinor), refundEligibility: calc.refundEligibility, estimate: true as const,
    };
  }

  /* ============================================================ administration */
  adminList(q: AdminBookingQuery) {
    const vals: unknown[] = []; const b = binder(vals); const where: string[] = [];
    if (q.status) where.push(`t.booking_status = ${b(q.status)}`);
    if (q.paymentStatus) where.push(`t.payment_status = ${b(q.paymentStatus)}`);
    if (q.customerId) where.push(`t.customer_id = ${b(q.customerId)}`);
    if (q.vehicleCategoryId) where.push(`t.vehicle_category_id = ${b(q.vehicleCategoryId)}`);
    if (q.serviceAreaId) where.push(`t.service_area_id = ${b(q.serviceAreaId)}`);
    if (q.pickupFrom) where.push(`t.scheduled_start_at >= ${b(q.pickupFrom)}`);
    if (q.pickupTo) where.push(`t.scheduled_start_at < ${b(q.pickupTo)}`);
    if (q.q) where.push(`t.booking_number ILIKE ${b(`%${like(q.q.toUpperCase())}%`)}`);
    return pageOf(this.ds, { select: 't.*', from: 'bookings t', where, vals, orderBy: `t.created_at ${q.sortOrder === 'asc' ? 'ASC' : 'DESC'}`, page: q.page ?? 1, limit: pageLimit(q.limit ?? 20) },
      (r) => ({ id: r.id, bookingNumber: r.booking_number, status: r.booking_status, paymentStatus: r.payment_status, customerId: r.customer_id, vehicleCategoryId: r.vehicle_category_id, serviceAreaId: r.service_area_id, pickupAt: iso(r.scheduled_start_at)!, totalMinor: minor(r.total_minor), createdAt: iso(r.created_at)! }));
  }

  async adminGet(id: string) {
    const v = await this.view(this.ds, id);
    const b = (await this.ds.query(`SELECT customer_id, tariff_version_id, cancellation_policy_version_id, rescheduling_policy_version_id FROM bookings WHERE id = $1`, [id]))[0];
    const [history, reservations, promo] = await Promise.all([
      this.ds.query(`SELECT from_status, to_status, actor_type, reason, occurred_at FROM booking_status_history WHERE booking_id = $1 ORDER BY occurred_at, id`, [id]),
      this.ds.query(`SELECT id, status, units, starts_at, ends_at, release_reason FROM inventory_reservations WHERE booking_id = $1 ORDER BY created_at`, [id]),
      this.ds.query(`SELECT status FROM promotion_redemptions WHERE booking_id = $1`, [id]),
    ]);
    return {
      ...v, customerId: b.customer_id, tariffVersionId: b.tariff_version_id, cancellationPolicyVersionId: b.cancellation_policy_version_id, reschedulingPolicyVersionId: b.rescheduling_policy_version_id ?? null,
      history: history.map((h: any) => ({ from: h.from_status, to: h.to_status, actorType: h.actor_type, reason: h.reason ?? null, occurredAt: iso(h.occurred_at)! })),
      reservations: reservations.map((r: any) => ({ id: r.id, status: r.status, units: r.units, startsAt: iso(r.starts_at)!, endsAt: iso(r.ends_at)!, releaseReason: r.release_reason ?? null })),
      promotionStatus: promo[0]?.status ?? null,
    };
  }
}
