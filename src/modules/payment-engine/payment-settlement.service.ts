import { HttpException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { ClientContext } from '../auth/auth.types';
import { minor } from '../commercial/common';
import { BookingChangeService } from '../booking-engine/bookings/booking-change.service';
import { BookingConfirmationService } from '../booking-engine/bookings/booking-confirmation.service';
import { FleetAuditService } from '../fleet/fleet-audit.service';
import { PAYMENT_PROVIDER, PaymentProvider } from '../payments/provider/provider.types';
import { allocatedToChange, allocatedToPrice, openException, setOrderStatus } from './payment-support';

export interface ProviderPaymentInput { providerPaymentId: string; providerOrderId: string; amountMinor: bigint; currency: string; status: 'captured' | 'authorized' | 'failed' | 'created'; method: string | null; feeMinor: bigint | null; errorCode: string | null; source: 'callback' | 'webhook' | 'reconciliation' | 'worker' }
export type RecordResult =
  | { kind: 'unknown_order' } | { kind: 'failed' | 'pending' | 'authorized'; orderId: string; bookingId: string }
  | { kind: 'captured'; orderId: string; bookingId: string; transactionId: string; created: boolean };
export interface SettleResult { outcome: 'settled' | 'already_settled' | 'exception' | 'needs_review' | 'not_capture'; bookingStatus?: string; confirmed?: boolean; exceptionKind?: string; exceptionId?: string; allocatedMinor?: number }

const METHODS = ['upi', 'card', 'netbanking', 'wallet', 'cash', 'bank_transfer'];
const code = (e: unknown): string | null => {
  if (!(e instanceof HttpException)) return null;
  const r: any = e.getResponse();
  return typeof r?.code === 'string' ? r.code : typeof r?.message === 'string' ? String(r.message).split(':')[0] : 'DOMAIN_ERROR';
};

/**
 * Turns a provider payment into recorded evidence, and recorded evidence into an allocation (and a confirmation or applied change).
 *
 * TWO TRANSACTIONS ON PURPOSE. `recordProviderPayment` commits the evidence of the capture first and alone, so nothing that happens later
 * (a constraint, a crash, a lapsed hold) can erase it. `settle` then applies it under the booking lock and is idempotent: a second call from
 * the callback, a webhook, the worker or reconciliation finds the allocation and does nothing. If settle fails unexpectedly it rolls back
 * completely and the capture stays "recorded, not settled", which the worker retries; if the domain refuses it (hold lapsed, booking
 * cancelled, change expired) an exception case is opened and the money is neither lost nor allocated nor used to confirm anything.
 * Lock order: booking, then payment order, then the change request (see docs/payments/lock-order.md).
 */
@Injectable()
export class PaymentSettlementService {
  private readonly logger = new Logger(PaymentSettlementService.name);
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, private readonly confirmation: BookingConfirmationService, private readonly changes: BookingChangeService, @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null) {}

  async recordProviderPayment(ev: ProviderPaymentInput, ctx: Partial<ClientContext> = {}): Promise<RecordResult> {
    const providerName = this.provider?.name ?? 'none';
    return this.ds.transaction(async (m) => {
      const head = (await m.query(`SELECT id, booking_id FROM payment_orders WHERE provider = $1 AND provider_order_id = $2`, [providerName, ev.providerOrderId]))[0];
      if (!head) return { kind: 'unknown_order' } as RecordResult;
      await m.query(`SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE`, [head.booking_id]);
      const o = (await m.query(`SELECT * FROM payment_orders WHERE id = $1 FOR UPDATE`, [head.id]))[0];
      const method = ev.method && METHODS.includes(ev.method) ? ev.method : 'other';
      const next = ev.status === 'captured' ? 'succeeded' : ev.status === 'failed' ? 'failed' : 'pending';
      const at = (await m.query(`SELECT id, status FROM payment_attempts WHERE provider = $1 AND provider_payment_id = $2 FOR UPDATE`, [providerName, ev.providerPaymentId]))[0];
      if (!at) {
        await m.query(
          `INSERT INTO payment_attempts (payment_order_id, attempt_number, method, status, provider, provider_payment_id, failure_code, completed_at, provider_metadata)
           VALUES ($1, (SELECT COALESCE(MAX(attempt_number), 0) + 1 FROM payment_attempts WHERE payment_order_id = $1), $2, $3, $4, $5, $6, $7, '{}'::jsonb)`,
          [o.id, method, next, providerName, ev.providerPaymentId, next === 'failed' ? (ev.errorCode ?? 'FAILED').slice(0, 100) : null, next === 'pending' ? null : new Date()]);
      } else if (at.status !== 'succeeded' && at.status !== next) {
        // forward only: a delayed failure can never reverse a verified success
        await m.query(`UPDATE payment_attempts SET status = $2, failure_code = $3, completed_at = CASE WHEN $2 = 'pending' THEN NULL ELSE now() END WHERE id = $1`, [at.id, next, next === 'failed' ? (ev.errorCode ?? 'FAILED').slice(0, 100) : null]);
      }
      if (ev.status === 'failed' || ev.status === 'created') return { kind: ev.status === 'failed' ? 'failed' : 'pending', orderId: o.id, bookingId: o.booking_id } as RecordResult;
      if (ev.status === 'authorized') {
        await m.query(`INSERT INTO payment_transactions (payment_order_id, direction, transaction_type, amount_minor, currency, status, provider, provider_transaction_id, occurred_at) VALUES ($1,'inbound','authorization',$2,$3,'succeeded',$4,$5, now()) ON CONFLICT (provider, provider_transaction_id) DO NOTHING`,
          [o.id, ev.amountMinor.toString(), ev.currency, providerName, `${ev.providerPaymentId}:auth`]);
        return { kind: 'authorized', orderId: o.id, bookingId: o.booking_id } as RecordResult;
      }
      const ins: any[] = (await m.query(
        `INSERT INTO payment_transactions (payment_order_id, payment_attempt_id, direction, transaction_type, amount_minor, currency, status, provider, provider_transaction_id, fee_minor, provider_metadata)
         VALUES ($1, (SELECT id FROM payment_attempts WHERE provider = $2 AND provider_payment_id = $3), 'inbound', 'capture', $4, $5, 'succeeded', $2, $3, $6, $7::jsonb)
         ON CONFLICT (provider, provider_transaction_id) DO NOTHING RETURNING id`,
        [o.id, providerName, ev.providerPaymentId, ev.amountMinor.toString(), ev.currency, (ev.feeMinor ?? 0n).toString(), JSON.stringify({ source: ev.source, method })]));
      const rows = Array.isArray(ins[0]) ? ins[0] : ins;
      if (!rows.length) {
        const ex = (await m.query(`SELECT id, amount_minor, currency FROM payment_transactions WHERE provider = $1 AND provider_transaction_id = $2`, [providerName, ev.providerPaymentId]))[0];
        if (BigInt(ex.amount_minor) !== ev.amountMinor || ex.currency !== ev.currency) {
          const x = await openException(m, { bookingId: o.booking_id, orderId: o.id, transactionId: ex.id, kind: 'amount_mismatch', amountMinor: ev.amountMinor, currency: ev.currency, reasonCode: 'PROVIDER_REPORTED_DIFFERENT_AMOUNT', detail: { source: ev.source } });
          if (x.created) await this.audit.publish(m, 'payment.exception_opened', 'payment_exception', x.id, { bookingId: o.booking_id, kind: 'amount_mismatch', amountMinor: minor(ev.amountMinor) });
        }
        return { kind: 'captured', orderId: o.id, bookingId: o.booking_id, transactionId: ex.id, created: false } as RecordResult;
      }
      const txId: string = rows[0].id;
      if (ev.currency !== o.currency || ev.amountMinor !== BigInt(o.amount_minor)) {
        const kind = ev.currency !== o.currency ? 'currency_mismatch' : 'amount_mismatch';
        const x = await openException(m, { bookingId: o.booking_id, orderId: o.id, transactionId: txId, kind, amountMinor: ev.amountMinor, currency: ev.currency, reasonCode: kind === 'currency_mismatch' ? 'CURRENCY_DIFFERS_FROM_ORDER' : 'AMOUNT_DIFFERS_FROM_ORDER', detail: { orderAmountMinor: minor(o.amount_minor), source: ev.source } });
        await this.audit.publish(m, 'payment.exception_opened', 'payment_exception', x.id, { bookingId: o.booking_id, kind, amountMinor: minor(ev.amountMinor) });
      }
      await this.audit.record(m, { action: 'payment.capture_recorded', actorUserId: null, entityType: 'payment_transaction', entityId: txId, after: { bookingId: o.booking_id, paymentOrderId: o.id, amountMinor: minor(ev.amountMinor), currency: ev.currency, source: ev.source }, ctx });
      await this.audit.publish(m, 'payment.captured', 'payment_transaction', txId, { bookingId: o.booking_id, paymentOrderId: o.id, amountMinor: minor(ev.amountMinor), currency: ev.currency });
      return { kind: 'captured', orderId: o.id, bookingId: o.booking_id, transactionId: txId, created: true } as RecordResult;
    });
  }

  /** Record, then settle. A settle failure never hides the recorded capture: it is logged and left for the worker. */
  async process(ev: ProviderPaymentInput, ctx: Partial<ClientContext> = {}): Promise<{ record: RecordResult; settle: SettleResult | null; settleError?: string }> {
    const record = await this.recordProviderPayment(ev, ctx);
    if (record.kind !== 'captured') return { record, settle: null };
    try { return { record, settle: await this.settle(record.transactionId, ctx) }; } catch (e) {
      this.logger.error(`settlement of ${record.transactionId} failed and will be retried: ${(e as Error).message?.slice(0, 120)}`);
      return { record, settle: null, settleError: 'SETTLEMENT_RETRY_PENDING' };
    }
  }

  async settle(transactionId: string, ctx: Partial<ClientContext> = {}, actorUserId: string | null = null): Promise<SettleResult> {
    return this.ds.transaction((m) => this.settleIn(m, transactionId, ctx, actorUserId));
  }

  async settleIn(m: EntityManager, transactionId: string, ctx: Partial<ClientContext>, actorUserId: string | null): Promise<SettleResult> {
    const head = (await m.query(`SELECT t.id, o.booking_id, o.id AS order_id FROM payment_transactions t JOIN payment_orders o ON o.id = t.payment_order_id WHERE t.id = $1`, [transactionId]))[0];
    if (!head) throw new NotFoundException({ message: 'PAYMENT_NOT_FOUND: payment not found', code: 'PAYMENT_NOT_FOUND' });
    const b = (await m.query(`SELECT * FROM bookings WHERE id = $1 FOR UPDATE`, [head.booking_id]))[0];
    const o = (await m.query(`SELECT * FROM payment_orders WHERE id = $1 FOR UPDATE`, [head.order_id]))[0];
    const t = (await m.query(`SELECT * FROM payment_transactions WHERE id = $1`, [transactionId]))[0];
    if (t.transaction_type !== 'capture' || t.status !== 'succeeded') return { outcome: 'not_capture' };
    if ((await m.query(`SELECT 1 FROM payment_allocations WHERE payment_transaction_id = $1`, [transactionId])).length) return { outcome: 'already_settled', bookingStatus: b.booking_status };
    if ((await m.query(`SELECT 1 FROM payment_exceptions WHERE payment_transaction_id = $1 AND kind IN ('amount_mismatch','currency_mismatch') AND status <> 'resolved'`, [transactionId])).length) return { outcome: 'needs_review', bookingStatus: b.booking_status };

    const amount = BigInt(t.amount_minor); const total = BigInt(b.total_minor); const dueNow = BigInt(b.amount_due_now_minor);
    const price = await allocatedToPrice(m, b.id);
    let need = 0n; let type: 'advance' | 'full' | 'balance' | 'change' | null = null; let none: [string, string] | null = null; let ch: any = null;
    const st: string = b.booking_status;
    if (o.purpose === 'advance' || o.purpose === 'full') {
      if (st === 'pending_payment') { need = dueNow > price ? dueNow - price : 0n; type = o.purpose; if (need === 0n) none = ['duplicate_payment', 'ALREADY_PAID']; }
      else if (st === 'confirmed') none = ['duplicate_payment', 'ALREADY_CONFIRMED'];
      else none = ['late_payment', `BOOKING_${st.toUpperCase()}`];
    } else if (o.purpose === 'balance') {
      if (st === 'confirmed') { need = total > price ? total - price : 0n; type = 'balance'; if (need === 0n) none = ['duplicate_payment', 'ALREADY_PAID']; }
      else none = ['booking_not_payable', `BOOKING_${st.toUpperCase()}`];
    } else if (o.purpose === 'change') {
      ch = o.change_request_id ? (await m.query(`SELECT * FROM booking_change_requests WHERE id = $1 FOR UPDATE`, [o.change_request_id]))[0] : null;
      if (ch && ch.status === 'pending_payment' && st === 'confirmed' && (!ch.expires_at || new Date(ch.expires_at) > new Date())) {
        const paid = await allocatedToChange(m, ch.id); const due = BigInt(ch.amount_due_minor);
        need = due > paid ? due - paid : 0n; type = 'change'; if (need === 0n) none = ['duplicate_payment', 'ALREADY_PAID'];
      } else none = ['change_not_applicable', ch ? `CHANGE_${String(ch.status).toUpperCase()}` : 'CHANGE_MISSING'];
    } else none = ['booking_not_payable', 'UNSUPPORTED_PURPOSE'];

    const raise = async (kind: string, reason: string): Promise<SettleResult> => {
      const x = await openException(m, { bookingId: b.id, orderId: o.id, transactionId, changeRequestId: o.change_request_id, kind, amountMinor: amount, currency: t.currency, reasonCode: reason, detail: { purpose: o.purpose, bookingStatus: st } });
      if (x.created) {
        await this.audit.record(m, { action: 'payment.exception_opened', actorUserId, entityType: 'payment_exception', entityId: x.id, after: { bookingId: b.id, kind, reasonCode: reason, amountMinor: minor(amount) }, ctx });
        await this.audit.publish(m, 'payment.exception_opened', 'payment_exception', x.id, { bookingId: b.id, kind, reasonCode: reason, amountMinor: minor(amount), currency: t.currency });
      }
      return { outcome: 'exception', exceptionKind: kind, exceptionId: x.id, bookingStatus: st };
    };
    if (none || !type || need <= 0n) return raise(none?.[0] ?? 'booking_not_payable', none?.[1] ?? 'NOTHING_DUE');

    const alloc = amount < need ? amount : need;
    const excess = amount - alloc;
    await m.query('SAVEPOINT settle_sp');
    let confirmed = false; let newStatus = st;
    try {
      await m.query(`INSERT INTO payment_allocations (payment_transaction_id, booking_id, allocation_type, amount_minor) VALUES ($1,$2,$3,$4)`, [transactionId, b.id, type, alloc.toString()]);
      if (type === 'advance' || type === 'full') {
        if (price + alloc >= dueNow) { const r = await this.confirmation.confirmAfterPayment(m, b.id, ctx, actorUserId); confirmed = !r.alreadyConfirmed; newStatus = 'confirmed'; }
        else await m.query(`UPDATE bookings SET payment_status = 'partially_paid', version = version + 1 WHERE id = $1`, [b.id]);
      } else if (type === 'balance') {
        await m.query(`UPDATE bookings SET payment_status = $2, version = version + 1 WHERE id = $1`, [b.id, price + alloc >= total ? 'paid' : 'partially_paid']);
      } else if (BigInt(ch.amount_due_minor) <= (await allocatedToChange(m, ch.id))) {
        await this.changes.applyChange(m, ch.id, { type: 'system', userId: null }, ctx, { verifyPayment: true });
      }
      await m.query('RELEASE SAVEPOINT settle_sp');
    } catch (e) {
      await m.query('ROLLBACK TO SAVEPOINT settle_sp');
      const c = code(e);
      if (!c) throw e; // unexpected: roll the whole settlement back; the capture stays recorded and the worker retries
      const kind = type === 'change' ? 'change_not_applicable' : c === 'HOLD_EXPIRED' ? 'late_payment' : /NOT_OFFERABLE|NOT_VALID|BOOKING_NOT_CONFIRMABLE|BOOKING_FINAL/.test(c) ? 'booking_not_payable' : 'settlement_failed';
      return raise(kind, c);
    }
    await setOrderStatus(m, o.id, alloc >= BigInt(o.amount_minor) ? 'paid' : 'partially_paid', 'system', 'payment captured and allocated', ['created', 'pending', 'partially_paid']);
    await this.audit.record(m, { action: 'payment.allocated', actorUserId, entityType: 'payment_transaction', entityId: transactionId, after: { bookingId: b.id, allocationType: type, amountMinor: minor(alloc), confirmed }, ctx });
    await this.audit.publish(m, 'payment.allocated', 'payment_transaction', transactionId, { bookingId: b.id, paymentOrderId: o.id, allocationType: type, amountMinor: minor(alloc), currency: t.currency });
    if (excess > 0n) {
      const x = await openException(m, { bookingId: b.id, orderId: o.id, transactionId, changeRequestId: o.change_request_id, kind: 'excess_payment', amountMinor: excess, currency: t.currency, reasonCode: 'CAPTURE_EXCEEDS_AMOUNT_DUE', detail: { purpose: o.purpose } });
      if (x.created) await this.audit.publish(m, 'payment.exception_opened', 'payment_exception', x.id, { bookingId: b.id, kind: 'excess_payment', amountMinor: minor(excess), currency: t.currency });
    }
    return { outcome: 'settled', bookingStatus: newStatus, confirmed, allocatedMinor: minor(alloc) };
  }
}
