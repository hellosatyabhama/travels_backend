import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { IdempotencyService } from '../../infrastructure/idempotency/idempotency.service';
import type { AuthPrincipal, ClientContext } from '../auth/auth.types';
import { iso, minor, unprocessable } from '../commercial/common';
import { FleetAuditService } from '../fleet/fleet-audit.service';
import { RefundExecutionService } from './refund-execution.service';
import { addRefundHistory } from './payment-support';

const ACTIVE = ['requested', 'approved', 'processing', 'succeeded'];
const notFound = (what: string, code: string) => new NotFoundException({ message: `${code}: ${what} not found`, code });

export interface RefundEligibility { bookingId: string; cancellationId: string | null; refundEligibility: string | null; policyRefundableMinor: number; alreadyRequestedMinor: number; eligibleMinor: number; captures: { transactionId: string; remainingMinor: number }[] }

/**
 * Refund requests and their approval, kept apart from execution (RefundExecutionService). Money out is limited THREE ways: the cancellation
 * calculation frozen in Phase 13 (never the booking total), what each capture actually received less refunds already counted (pending refunds
 * reserve capacity), and a database trigger that re-checks the captured amount under a lock, so parallel requests cannot over-refund.
 * Separation of duties: nobody approves their own request. Customers can ask for the refund their cancellation entitles them to and see its
 * status; they cannot approve, amend or execute one.
 */
@Injectable()
export class RefundService {
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, private readonly idem: IdempotencyService, private readonly exec: RefundExecutionService) {}

  private async captures(m: EntityManager | DataSource, bookingId: string) {
    return m.query(
      `SELECT t.id, t.currency, a.amount_minor AS allocated, a.allocated_at,
              COALESCE((SELECT SUM(r.amount_minor) FROM refunds r WHERE r.payment_transaction_id = t.id AND r.status = ANY($2)), 0) AS refunded
         FROM payment_allocations a JOIN payment_transactions t ON t.id = a.payment_transaction_id WHERE a.booking_id = $1 ORDER BY a.allocated_at DESC, t.id`, [bookingId, ACTIVE]);
  }

  async eligibility(m: EntityManager | DataSource, bookingId: string): Promise<RefundEligibility> {
    const c = (await m.query(`SELECT * FROM booking_cancellations WHERE booking_id = $1 ORDER BY cancelled_at DESC LIMIT 1`, [bookingId]))[0];
    const caps = (await this.captures(m, bookingId)).map((x: any) => ({ transactionId: x.id as string, remaining: BigInt(x.allocated) - BigInt(x.refunded) })).map((x: any) => ({ ...x, remaining: x.remaining > 0n ? x.remaining : 0n }));
    const already = c ? BigInt((await m.query(`SELECT COALESCE(SUM(amount_minor),0)::text AS n FROM refunds WHERE cancellation_id = $1 AND status = ANY($2)`, [c.id, ACTIVE]))[0].n) : 0n;
    const room = caps.reduce((a: bigint, x: any) => a + x.remaining, 0n);
    const policy = c ? BigInt(c.refundable_minor) : 0n;
    const left = policy > already ? policy - already : 0n;
    return { bookingId, cancellationId: c?.id ?? null, refundEligibility: c?.refund_eligibility ?? null, policyRefundableMinor: minor(policy), alreadyRequestedMinor: minor(already), eligibleMinor: minor(left < room ? left : room), captures: caps.map((x: any) => ({ transactionId: x.transactionId, remainingMinor: minor(x.remaining) })) };
  }

  /** A cancelled booking's refund request(s): one per captured payment, summing to the eligible amount. Repeating it returns the same requests. */
  async requestForCancellation(bookingId: string, who: { userId: string; ownerOnly: boolean }, ctx: Partial<ClientContext>) {
    return this.ds.transaction(async (m) => {
      const b = (await m.query(who.ownerOnly
        ? `SELECT b.* FROM bookings b JOIN customer_profiles c ON c.id = b.customer_id WHERE b.id = $1 AND c.user_id = $2 FOR UPDATE OF b`
        : `SELECT b.* FROM bookings b WHERE b.id = $1 AND $2::uuid IS NOT NULL FOR UPDATE`, [bookingId, who.userId]))[0];
      if (!b) throw notFound('booking', 'BOOKING_NOT_FOUND');
      if (b.booking_status !== 'cancelled') throw new ConflictException({ message: 'BOOKING_NOT_CANCELLED: a refund can only be requested for a cancelled booking', code: 'BOOKING_NOT_CANCELLED' });
      const e = await this.eligibility(m, bookingId);
      if (!e.cancellationId) throw unprocessable('NO_CANCELLATION', 'the booking has no cancellation record');
      const existing = await m.query(`SELECT * FROM refunds WHERE cancellation_id = $1 AND status = ANY($2) ORDER BY created_at, id`, [e.cancellationId, ACTIVE]);
      if (existing.length) return { created: false, items: existing.map((r: any) => this.view(r)) };
      if (e.eligibleMinor <= 0) throw unprocessable('NO_REFUND_DUE', 'no refund is due for this cancellation');
      let left = BigInt(e.eligibleMinor); const made: any[] = [];
      for (const c of (await this.captures(m, bookingId)) as any[]) {
        const room = BigInt(c.allocated) - BigInt(c.refunded); if (room <= 0n || left <= 0n) continue;
        const take = room < left ? room : left;
        const r = (await m.query(`INSERT INTO refunds (booking_id, payment_transaction_id, cancellation_id, amount_minor, currency, reason, status, requested_by) VALUES ($1,$2,$3,$4,$5,$6,'requested',$7) RETURNING *`,
          [bookingId, c.id, e.cancellationId, take.toString(), c.currency, 'booking cancelled', who.userId]))[0];
        await addRefundHistory(m, r.id, null, 'requested', who.ownerOnly ? 'customer' : 'staff', who.userId, null);
        await this.audit.record(m, { action: 'refund.requested', actorUserId: who.userId, entityType: 'refund', entityId: r.id, after: { bookingId, amountMinor: minor(take), currency: c.currency }, ctx });
        await this.audit.publish(m, 'refund.requested', 'refund', r.id, { bookingId, amountMinor: minor(take), currency: c.currency, cancellationId: e.cancellationId });
        made.push(r); left -= take;
      }
      await m.query(`UPDATE bookings SET payment_status = 'refund_pending', version = version + 1 WHERE id = $1`, [bookingId]);
      return { created: true, items: made.map((r) => this.view(r)) };
    });
  }

  async approve(refundId: string, p: AuthPrincipal, note: string | undefined, ctx: Partial<ClientContext>) {
    return this.ds.transaction(async (m) => {
      const r = await this.lock(m, refundId);
      if (r.status !== 'requested') throw new ConflictException({ message: `REFUND_NOT_APPROVABLE: the refund is ${r.status}`, code: 'REFUND_NOT_APPROVABLE' });
      if (r.requested_by && r.requested_by === p.userId) throw new ForbiddenException({ message: 'REFUND_SELF_APPROVAL: you cannot approve a refund you requested', code: 'REFUND_SELF_APPROVAL' });
      await m.query(`UPDATE refunds SET status = 'approved', approved_by = $2, approved_at = now(), version = version + 1 WHERE id = $1`, [refundId, p.userId]);
      await addRefundHistory(m, refundId, 'requested', 'approved', 'staff', p.userId, note ?? null);
      await this.audit.record(m, { action: 'refund.approved', actorUserId: p.userId, entityType: 'refund', entityId: refundId, before: { status: 'requested' }, after: { status: 'approved', amountMinor: minor(r.amount_minor) }, reason: note, ctx });
      await this.audit.publish(m, 'refund.approved', 'refund', refundId, { bookingId: r.booking_id, amountMinor: minor(r.amount_minor), currency: r.currency });
      return this.view((await m.query(`SELECT * FROM refunds WHERE id = $1`, [refundId]))[0]);
    });
  }

  async reject(refundId: string, p: AuthPrincipal, reason: string, ctx: Partial<ClientContext>) {
    return this.ds.transaction(async (m) => {
      const r = await this.lock(m, refundId);
      if (!['requested', 'approved'].includes(r.status)) throw new ConflictException({ message: `REFUND_NOT_REJECTABLE: the refund is ${r.status}`, code: 'REFUND_NOT_REJECTABLE' });
      await m.query(`UPDATE refunds SET status = 'rejected', version = version + 1 WHERE id = $1`, [refundId]);
      await addRefundHistory(m, refundId, r.status, 'rejected', 'staff', p.userId, reason);
      if (r.cancellation_id) {
        const open = (await m.query(`SELECT 1 FROM refunds WHERE booking_id = $1 AND cancellation_id IS NOT NULL AND status IN ('requested','approved','processing') AND id <> $2 LIMIT 1`, [r.booking_id, refundId])).length;
        if (!open) await m.query(`UPDATE bookings SET payment_status = CASE WHEN EXISTS (SELECT 1 FROM refunds WHERE booking_id = $1 AND status = 'succeeded') THEN 'partially_refunded' ELSE 'paid' END, version = version + 1 WHERE id = $1`, [r.booking_id]);
      }
      await this.audit.record(m, { action: 'refund.rejected', actorUserId: p.userId, entityType: 'refund', entityId: refundId, before: { status: r.status }, after: { status: 'rejected' }, reason, ctx });
      await this.audit.publish(m, 'refund.rejected', 'refund', refundId, { bookingId: r.booking_id, amountMinor: minor(r.amount_minor), currency: r.currency });
      return this.view((await m.query(`SELECT * FROM refunds WHERE id = $1`, [refundId]))[0]);
    });
  }

  /** Initiation: step A (approved -> processing and a durable pending execution record) is idempotent on the key; step B calls the provider. */
  async initiate(refundId: string, p: AuthPrincipal, key: string | undefined, ctx: Partial<ClientContext>) {
    const a = await this.idem.run<{ refundTransactionId: string }>({ scope: 'refund.initiate', actorId: p.userId, key, request: { refundId } }, async (m) => {
      const r = await this.lock(m, refundId);
      if (r.status !== 'approved') throw new ConflictException({ message: `REFUND_NOT_INITIATABLE: the refund is ${r.status}`, code: 'REFUND_NOT_INITIATABLE' });
      const rt = (await m.query(`INSERT INTO refund_transactions (refund_id, direction, amount_minor, currency, status, provider, provider_metadata) VALUES ($1,'outbound',$2,$3,'pending',(SELECT provider FROM payment_transactions WHERE id = $4),'{}'::jsonb) RETURNING id`, [refundId, r.amount_minor, r.currency, r.payment_transaction_id]))[0];
      await m.query(`UPDATE refund_transactions SET provider_metadata = jsonb_build_object('receipt', $2::text) WHERE id = $1`, [rt.id, `rf${rt.id.replace(/-/g, '')}`]);
      await m.query(`UPDATE refunds SET status = 'processing', attempts = attempts + 1, version = version + 1 WHERE id = $1`, [refundId]);
      await addRefundHistory(m, refundId, 'approved', 'processing', 'staff', p.userId, null);
      await this.audit.record(m, { action: 'refund.initiated', actorUserId: p.userId, entityType: 'refund', entityId: refundId, before: { status: 'approved' }, after: { status: 'processing', amountMinor: minor(r.amount_minor) }, ctx });
      await this.audit.publish(m, 'refund.initiated', 'refund', refundId, { bookingId: r.booking_id, amountMinor: minor(r.amount_minor), currency: r.currency });
      return { code: 200, body: { refundTransactionId: rt.id }, resourceType: 'refund', resourceId: refundId };
    });
    await this.exec.execute(a.body.refundTransactionId);
    return this.getAdmin(refundId);
  }

  /** A late or excess capture: refund the unallocated money of an exception case. Still needs approval and initiation like any refund. */
  async requestForException(exceptionId: string, p: AuthPrincipal, note: string, ctx: Partial<ClientContext>) {
    return this.ds.transaction(async (m) => {
      const x = (await m.query(`SELECT * FROM payment_exceptions WHERE id = $1`, [exceptionId]))[0];
      if (!x) throw notFound('exception', 'EXCEPTION_NOT_FOUND');
      await m.query(`SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE`, [x.booking_id]);
      const e = (await m.query(`SELECT * FROM payment_exceptions WHERE id = $1 FOR UPDATE`, [exceptionId]))[0];
      if (e.status !== 'open' || !e.payment_transaction_id) throw new ConflictException({ message: 'EXCEPTION_NOT_REFUNDABLE: only an open case with a captured payment can be refunded', code: 'EXCEPTION_NOT_REFUNDABLE' });
      if (!['late_payment', 'booking_not_payable', 'change_not_applicable', 'settlement_failed', 'excess_payment', 'duplicate_payment', 'amount_mismatch', 'currency_mismatch'].includes(e.kind)) throw new ConflictException({ message: 'EXCEPTION_NOT_REFUNDABLE: this kind of case is resolved by review, not by refund', code: 'EXCEPTION_NOT_REFUNDABLE' });
      const t = (await m.query(`SELECT t.*, COALESCE((SELECT SUM(a.amount_minor) FROM payment_allocations a WHERE a.payment_transaction_id = t.id),0) AS allocated, COALESCE((SELECT SUM(r.amount_minor) FROM refunds r WHERE r.payment_transaction_id = t.id AND r.status = ANY($2)),0) AS refunded FROM payment_transactions t WHERE t.id = $1`, [e.payment_transaction_id, ACTIVE]))[0];
      const room = BigInt(t.amount_minor) - BigInt(t.allocated) - BigInt(t.refunded);
      const amount = BigInt(e.amount_minor);
      if (amount > room) throw unprocessable('REFUND_EXCEEDS_UNALLOCATED', 'the refundable unallocated amount is smaller than the case amount');
      const r = (await m.query(`INSERT INTO refunds (booking_id, payment_transaction_id, amount_minor, currency, reason, status, requested_by) VALUES ($1,$2,$3,$4,$5,'requested',$6) RETURNING *`, [e.booking_id, e.payment_transaction_id, amount.toString(), e.currency, `payment exception ${e.kind}`, p.userId]))[0];
      await addRefundHistory(m, r.id, null, 'requested', 'staff', p.userId, note);
      await m.query(`UPDATE payment_exceptions SET status = 'refund_requested', detail = detail || jsonb_build_object('refundIds', COALESCE(detail->'refundIds','[]'::jsonb) || to_jsonb($2::text)), version = version + 1 WHERE id = $1`, [exceptionId, r.id]);
      await this.audit.record(m, { action: 'refund.requested', actorUserId: p.userId, entityType: 'refund', entityId: r.id, after: { bookingId: e.booking_id, amountMinor: minor(amount), exceptionId }, reason: note, ctx });
      await this.audit.publish(m, 'refund.requested', 'refund', r.id, { bookingId: e.booking_id, amountMinor: minor(amount), currency: e.currency, exceptionId });
      return this.view(r);
    });
  }

  private async lock(m: EntityManager, refundId: string) {
    const h = (await m.query(`SELECT booking_id FROM refunds WHERE id = $1`, [refundId]))[0];
    if (!h) throw notFound('refund', 'REFUND_NOT_FOUND');
    await m.query(`SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE`, [h.booking_id]);
    return (await m.query(`SELECT * FROM refunds WHERE id = $1 FOR UPDATE`, [refundId]))[0];
  }

  /** What a customer may see: amounts and status, never who approved it or why a case was opened. */
  view(r: any) { return { id: r.id as string, bookingId: r.booking_id as string, amountMinor: minor(r.amount_minor), currency: r.currency as string, status: r.status as string, reason: r.reason as string, requestedAt: iso(r.created_at), updatedAt: iso(r.updated_at) }; }

  async listMine(userId: string, bookingId: string) {
    const b = (await this.ds.query(`SELECT 1 FROM bookings b JOIN customer_profiles c ON c.id = b.customer_id WHERE b.id = $1 AND c.user_id = $2`, [bookingId, userId]))[0];
    if (!b) throw notFound('booking', 'BOOKING_NOT_FOUND');
    const rows = await this.ds.query(`SELECT * FROM refunds WHERE booking_id = $1 ORDER BY created_at, id`, [bookingId]);
    return { eligibility: await this.eligibility(this.ds, bookingId), items: rows.map((r: any) => this.view(r)) };
  }

  async list(q: { status?: string; bookingId?: string; limit: number; offset: number }) {
    const w: string[] = []; const v: unknown[] = [];
    if (q.status) { v.push(q.status); w.push(`status = $${v.length}`); }
    if (q.bookingId) { v.push(q.bookingId); w.push(`booking_id = $${v.length}`); }
    const where = w.length ? `WHERE ${w.join(' AND ')}` : '';
    const total = Number((await this.ds.query(`SELECT count(*) AS n FROM refunds ${where}`, v))[0].n);
    const rows = await this.ds.query(`SELECT * FROM refunds ${where} ORDER BY created_at DESC, id LIMIT $${v.length + 1} OFFSET $${v.length + 2}`, [...v, q.limit, q.offset]);
    return { total, items: rows.map((r: any) => this.adminView(r)) };
  }

  private adminView(r: any) { return { ...this.view(r), paymentTransactionId: r.payment_transaction_id as string, cancellationId: (r.cancellation_id ?? null) as string | null, requestedBy: (r.requested_by ?? null) as string | null, approvedBy: (r.approved_by ?? null) as string | null, approvedAt: r.approved_at ? iso(r.approved_at) : null, attempts: r.attempts as number }; }

  async getAdmin(id: string) {
    const r = (await this.ds.query(`SELECT * FROM refunds WHERE id = $1`, [id]))[0];
    if (!r) throw notFound('refund', 'REFUND_NOT_FOUND');
    const hist = await this.ds.query(`SELECT from_status, to_status, actor_type, reason, occurred_at FROM refund_status_history WHERE refund_id = $1 ORDER BY occurred_at, id`, [id]);
    const txs = await this.ds.query(`SELECT id, status, amount_minor, provider_refund_id, attempted_at, completed_at, failure_reason FROM refund_transactions WHERE refund_id = $1 ORDER BY attempted_at`, [id]);
    return { ...this.adminView(r), history: hist.map((h: any) => ({ from: h.from_status ?? null, to: h.to_status as string, actor: h.actor_type as string, reason: h.reason ?? null, at: iso(h.occurred_at) })), executions: txs.map((t: any) => ({ id: t.id as string, status: t.status as string, amountMinor: minor(t.amount_minor), providerRefundId: t.provider_refund_id ?? null, attemptedAt: iso(t.attempted_at), completedAt: t.completed_at ? iso(t.completed_at) : null, failureReason: t.failure_reason ?? null })) };
  }

  async createForBookingAdmin(bookingId: string, p: AuthPrincipal, ctx: Partial<ClientContext>) { return this.requestForCancellation(bookingId, { userId: p.userId, ownerOnly: false }, ctx); }
}
