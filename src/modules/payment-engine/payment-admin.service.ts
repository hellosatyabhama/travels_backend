import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../auth/auth.types';
import { iso, minor, unprocessable } from '../commercial/common';
import { FleetAuditService } from '../fleet/fleet-audit.service';
import { PaymentSettlementService } from './payment-settlement.service';

const nf = (w: string, c: string) => new NotFoundException({ message: `${c}: ${w} not found`, code: c });
/** Cases whose money is NOT in the booking: they can only be settled again, refunded, or (for pure information cases) accepted. */
const ACCEPTABLE = ['refund_mismatch', 'status_conflict'];

/** Staff views of payments and the exception cases. Read-only except for the audited exception actions; staff can never set a payment captured or refunded. */
@Injectable()
export class PaymentAdminService {
  constructor(private readonly ds: DataSource, private readonly settlement: PaymentSettlementService, private readonly audit: FleetAuditService) {}

  async listOrders(q: { status?: string; bookingId?: string; purpose?: string; q?: string; limit: number; offset: number }) {
    const w: string[] = []; const v: unknown[] = []; const add = (c: string, x: unknown) => { v.push(x); w.push(c.replace('?', `$${v.length}`)); };
    if (q.status) add('o.status = ?', q.status);
    if (q.bookingId) add('o.booking_id = ?', q.bookingId);
    if (q.purpose) add('o.purpose = ?', q.purpose);
    if (q.q) { v.push(q.q); w.push(`(o.provider_order_id = $${v.length} OR EXISTS (SELECT 1 FROM payment_attempts a WHERE a.payment_order_id = o.id AND a.provider_payment_id = $${v.length}))`); }
    const where = w.length ? `WHERE ${w.join(' AND ')}` : '';
    const total = Number((await this.ds.query(`SELECT count(*) AS n FROM payment_orders o ${where}`, v))[0].n);
    const rows = await this.ds.query(`SELECT o.* FROM payment_orders o ${where} ORDER BY o.created_at DESC, o.id LIMIT $${v.length + 1} OFFSET $${v.length + 2}`, [...v, q.limit, q.offset]);
    return { total, items: rows.map((o: any) => this.orderRow(o)) };
  }
  private orderRow(o: any) { return { id: o.id as string, bookingId: o.booking_id as string, changeRequestId: (o.change_request_id ?? null) as string | null, purpose: o.purpose as string, status: o.status as string, amountMinor: minor(o.amount_minor), currency: o.currency as string, provider: o.provider as string, providerOrderId: (o.provider_order_id ?? null) as string | null, expiresAt: o.expires_at ? iso(o.expires_at) : null, createdAt: iso(o.created_at) }; }

  async getOrder(id: string) {
    const o = (await this.ds.query(`SELECT * FROM payment_orders WHERE id = $1`, [id]))[0];
    if (!o) throw nf('payment', 'PAYMENT_ORDER_NOT_FOUND');
    const attempts = await this.ds.query(`SELECT attempt_number, method, status, provider_payment_id, failure_code, initiated_at, completed_at FROM payment_attempts WHERE payment_order_id = $1 ORDER BY attempt_number`, [id]);
    const txs = await this.ds.query(`SELECT t.id, t.transaction_type, t.status, t.amount_minor, t.currency, t.provider_transaction_id, t.fee_minor, t.occurred_at, a.allocation_type, a.amount_minor AS allocated FROM payment_transactions t LEFT JOIN payment_allocations a ON a.payment_transaction_id = t.id WHERE t.payment_order_id = $1 ORDER BY t.occurred_at`, [id]);
    const hist = await this.ds.query(`SELECT from_status, to_status, actor_type, reason, occurred_at FROM payment_status_history WHERE payment_order_id = $1 ORDER BY occurred_at, id`, [id]);
    const ex = await this.ds.query(`SELECT id, kind, status, amount_minor, reason_code, created_at FROM payment_exceptions WHERE payment_order_id = $1 ORDER BY created_at`, [id]);
    return {
      ...this.orderRow(o),
      attempts: attempts.map((a: any) => ({ number: a.attempt_number as number, method: a.method as string, status: a.status as string, providerPaymentId: (a.provider_payment_id ?? null) as string | null, failureCode: (a.failure_code ?? null) as string | null, initiatedAt: iso(a.initiated_at), completedAt: a.completed_at ? iso(a.completed_at) : null })),
      transactions: txs.map((t: any) => ({ id: t.id as string, type: t.transaction_type as string, status: t.status as string, amountMinor: minor(t.amount_minor), currency: t.currency as string, providerTransactionId: t.provider_transaction_id as string, feeMinor: minor(t.fee_minor), at: iso(t.occurred_at), allocationType: (t.allocation_type ?? null) as string | null, allocatedMinor: t.allocated == null ? null : minor(t.allocated) })),
      history: hist.map((h: any) => ({ from: h.from_status ?? null, to: h.to_status as string, actor: h.actor_type as string, reason: h.reason ?? null, at: iso(h.occurred_at) })),
      exceptions: ex.map((e: any) => ({ id: e.id as string, kind: e.kind as string, status: e.status as string, amountMinor: minor(e.amount_minor), reasonCode: e.reason_code as string, openedAt: iso(e.created_at) })),
    };
  }

  private exRow(e: any) { return { id: e.id as string, bookingId: e.booking_id as string, paymentOrderId: (e.payment_order_id ?? null) as string | null, paymentTransactionId: (e.payment_transaction_id ?? null) as string | null, changeRequestId: (e.change_request_id ?? null) as string | null, kind: e.kind as string, status: e.status as string, amountMinor: minor(e.amount_minor), currency: e.currency as string, reasonCode: e.reason_code as string, resolution: (e.resolution ?? null) as string | null, resolutionNote: (e.resolution_note ?? null) as string | null, resolvedBy: (e.resolved_by ?? null) as string | null, resolvedAt: e.resolved_at ? iso(e.resolved_at) : null, openedAt: iso(e.created_at), refundIds: (e.detail?.refundIds ?? []) as string[] }; }
  async listExceptions(q: { status?: string; kind?: string; bookingId?: string; limit: number; offset: number }) {
    const w: string[] = []; const v: unknown[] = []; const add = (c: string, x: unknown) => { v.push(x); w.push(c.replace('?', `$${v.length}`)); };
    if (q.status) add('status = ?', q.status); if (q.kind) add('kind = ?', q.kind); if (q.bookingId) add('booking_id = ?', q.bookingId);
    const where = w.length ? `WHERE ${w.join(' AND ')}` : '';
    const total = Number((await this.ds.query(`SELECT count(*) AS n FROM payment_exceptions ${where}`, v))[0].n);
    const rows = await this.ds.query(`SELECT * FROM payment_exceptions ${where} ORDER BY created_at DESC, id LIMIT $${v.length + 1} OFFSET $${v.length + 2}`, [...v, q.limit, q.offset]);
    return { total, items: rows.map((e: any) => this.exRow(e)) };
  }
  async getException(id: string) {
    const e = (await this.ds.query(`SELECT * FROM payment_exceptions WHERE id = $1`, [id]))[0];
    if (!e) throw nf('case', 'EXCEPTION_NOT_FOUND');
    return this.exRow(e);
  }

  /** Re-runs settlement for the captured payment of a case. If it now settles, the case is closed as `settled`. Never changes evidence. */
  async retrySettlement(id: string, p: AuthPrincipal, ctx: Partial<ClientContext>) {
    const e = await this.getException(id);
    if (e.status !== 'open' || !e.paymentTransactionId) throw new ConflictException({ message: 'EXCEPTION_NOT_RETRYABLE: only an open case with a captured payment can be retried', code: 'EXCEPTION_NOT_RETRYABLE' });
    const r = await this.settlement.settle(e.paymentTransactionId, ctx, p.userId);
    if (r.outcome === 'settled' || r.outcome === 'already_settled') {
      await this.ds.transaction(async (m) => {
        await m.query(`UPDATE payment_exceptions SET status = 'resolved', resolution = 'settled', resolution_note = 'settlement succeeded on retry', resolved_by = $2, resolved_at = now(), version = version + 1 WHERE id = $1 AND status = 'open'`, [id, p.userId]);
        await this.audit.record(m, { action: 'payment.exception_resolved', actorUserId: p.userId, entityType: 'payment_exception', entityId: id, after: { resolution: 'settled' }, ctx });
        await this.audit.publish(m, 'payment.exception_resolved', 'payment_exception', id, { bookingId: e.bookingId, kind: e.kind, resolution: 'settled' });
      });
    }
    return { outcome: r.outcome, exception: await this.getException(id) };
  }

  async close(id: string, p: AuthPrincipal, resolution: 'settled' | 'refunded' | 'accepted', note: string, ctx: Partial<ClientContext>) {
    if (!note || note.trim().length < 5) throw new BadRequestException({ message: 'REASON_REQUIRED: a reason of at least 5 characters is required', code: 'REASON_REQUIRED' });
    return this.ds.transaction(async (m) => {
      const h = (await m.query(`SELECT booking_id FROM payment_exceptions WHERE id = $1`, [id]))[0];
      if (!h) throw nf('case', 'EXCEPTION_NOT_FOUND');
      await m.query(`SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE`, [h.booking_id]);
      const e = (await m.query(`SELECT * FROM payment_exceptions WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (e.status === 'resolved') throw new ConflictException({ message: 'EXCEPTION_ALREADY_RESOLVED: the case is already closed', code: 'EXCEPTION_ALREADY_RESOLVED' });
      if (resolution === 'settled' && !(e.payment_transaction_id && (await m.query(`SELECT 1 FROM payment_allocations WHERE payment_transaction_id = $1`, [e.payment_transaction_id])).length)) throw unprocessable('EVIDENCE_REQUIRED', 'the payment has not been allocated to the booking');
      if (resolution === 'refunded') {
        const ids: string[] = e.detail?.refundIds ?? [];
        const done = ids.length ? Number((await m.query(`SELECT count(*) AS n FROM refunds WHERE id = ANY($1::uuid[]) AND status = 'succeeded'`, [ids]))[0].n) : 0;
        if (!ids.length || done !== ids.length) throw unprocessable('EVIDENCE_REQUIRED', 'every refund of this case must have been completed by the provider');
      }
      if (resolution === 'accepted' && !ACCEPTABLE.includes(e.kind)) throw unprocessable('MONEY_NOT_ACCOUNTED', 'captured money cannot be accepted: it must be settled to the booking or refunded');
      await m.query(`UPDATE payment_exceptions SET status = 'resolved', resolution = $2, resolution_note = $3, resolved_by = $4, resolved_at = now(), version = version + 1 WHERE id = $1`, [id, resolution, note.trim().slice(0, 1000), p.userId]);
      await this.audit.record(m, { action: 'payment.exception_resolved', actorUserId: p.userId, entityType: 'payment_exception', entityId: id, before: { status: e.status }, after: { resolution }, reason: note, ctx });
      await this.audit.publish(m, 'payment.exception_resolved', 'payment_exception', id, { bookingId: e.booking_id, kind: e.kind, resolution });
      return this.exRow((await m.query(`SELECT * FROM payment_exceptions WHERE id = $1`, [id]))[0]);
    });
  }
}
