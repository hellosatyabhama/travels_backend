import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import { IdempotencyService } from '../../infrastructure/idempotency/idempotency.service';
import type { AuthPrincipal, ClientContext } from '../auth/auth.types';
import { iso, minor, unprocessable } from '../commercial/common';
import { FleetAuditService } from '../fleet/fleet-audit.service';
import { PAYMENT_PROVIDER, PaymentProvider, ProviderError } from '../payments/provider/provider.types';
import { Obligation, ObligationPurpose, obligationsFor } from './obligations';
import { returnedRows } from '../auth/crypto/db-rows';
import { addPaymentHistory, cfgInt, providerHttpError, requireProvider, refundedForBooking, setOrderStatus } from './payment-support';

export interface CreateOrderInput { bookingId: string; purpose: ObligationPurpose; changeRequestId?: string | null }

/**
 * Customer payment orders. The AMOUNT IS NEVER TAKEN FROM THE CLIENT: it is the derived outstanding obligation of the booking.
 *
 * An external call cannot share a database transaction, so creation is two durable steps:
 *   A (one transaction, idempotent on the Idempotency-Key): validate, lock, and persist the local order (status `created`, no provider order).
 *     This row IS the durable operation record: a crash anywhere after it leaves a recoverable order, never a lost or duplicated one.
 *   B (no database lock held): call the provider, then record its order id and move to `pending`. If the outcome is unknown (timeout, reply
 *     lost) the order stays `created` and is NEVER blindly re-sent: the next attempt first looks the order up by its unique receipt.
 * One open order per obligation is enforced by a unique index, so two concurrent requests converge on the same order.
 */
@Injectable()
export class PaymentOrderService {
  private readonly logger = new Logger(PaymentOrderService.name);
  constructor(private readonly ds: DataSource, private readonly config: ConfigService, private readonly idem: IdempotencyService, private readonly audit: FleetAuditService, @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null) {}

  receiptOf(orderId: string): string { return `po${orderId.replace(/-/g, '')}`; }

  async create(p: AuthPrincipal, dto: CreateOrderInput, key: string | undefined, ctx: Partial<ClientContext>) {
    const prov = requireProvider(this.provider);
    const a = await this.idem.run<{ paymentOrderId: string }>({ scope: 'payment.order.create', actorId: p.userId, key, request: dto }, async (m) => {
      const id = await this.createIn(m, p, dto, prov, ctx);
      return { code: 201, body: { paymentOrderId: id }, resourceType: 'payment_order', resourceId: id };
    });
    return { code: a.code, body: await this.finalize(a.body.paymentOrderId, p.userId) };
  }

  private async createIn(m: EntityManager, p: AuthPrincipal, dto: CreateOrderInput, prov: PaymentProvider, ctx: Partial<ClientContext>): Promise<string> {
    const b = (await m.query(`SELECT b.* FROM bookings b JOIN customer_profiles c ON c.id = b.customer_id WHERE b.id = $1 AND c.user_id = $2 FOR UPDATE OF b`, [dto.bookingId, p.userId]))[0];
    if (!b) throw new NotFoundException({ message: 'BOOKING_NOT_FOUND: booking not found', code: 'BOOKING_NOT_FOUND' });
    const ob = (await obligationsFor(m, b)).find((o) => o.purpose === dto.purpose && (o.changeRequestId ?? null) === (dto.changeRequestId ?? null));
    if (!ob) throw unprocessable('NOTHING_TO_PAY', 'this booking has no payment due for that purpose');
    if (ob.dueMinor <= 0n) throw unprocessable('NOTHING_TO_PAY', 'this payment is already complete');
    const now = Date.now();
    if (ob.deadlineAt && ob.deadlineAt.getTime() <= now) throw unprocessable(ob.changeRequestId ? 'PAYMENT_WINDOW_CLOSED' : 'HOLD_EXPIRED', 'the time allowed for this payment has passed');
    const ttl = new Date(now + cfgInt(this.config, 'PAYMENT_ORDER_TTL_MINUTES', 60) * 60_000);
    const expires = ob.deadlineAt && ob.deadlineAt < ttl ? ob.deadlineAt : ttl;
    const changeId = ob.changeRequestId;
    const open = (await m.query(`SELECT id, amount_minor, status FROM payment_orders WHERE booking_id = $1 AND purpose = $2 AND COALESCE(change_request_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE($3::uuid, '00000000-0000-0000-0000-000000000000'::uuid) AND status IN ('created','pending') FOR UPDATE`, [b.id, ob.purpose, changeId]))[0];
    if (open) {
      if (BigInt(open.amount_minor) === ob.dueMinor) return open.id;
      await setOrderStatus(m, open.id, 'cancelled', 'system', 'the amount due changed');
    }
    const ins = (await m.query(
      `INSERT INTO payment_orders (booking_id, change_request_id, purpose, amount_minor, currency, status, provider, expires_at, created_by, provider_metadata) VALUES ($1,$2,$3,$4,$5,'created',$6,$7,$8,'{}'::jsonb) RETURNING id`,
      [b.id, changeId, ob.purpose, ob.dueMinor.toString(), b.currency, prov.name, expires, p.userId]))[0];
    await addPaymentHistory(m, ins.id, null, 'created', 'customer', p.userId, null);
    await this.audit.record(m, { action: 'payment.order_created', actorUserId: p.userId, entityType: 'payment_order', entityId: ins.id, after: { bookingId: b.id, purpose: ob.purpose, amountMinor: minor(ob.dueMinor), currency: b.currency }, ctx });
    return ins.id;
  }

  /** Step B. Safe to call repeatedly: it never creates a second provider order for the same local order. */
  async finalize(orderId: string, userId: string | null) {
    const prov = requireProvider(this.provider);
    const qr = this.ds.createQueryRunner();
    await qr.connect();
    try {
      const got = (await qr.query(`SELECT pg_try_advisory_lock(hashtext($1)) AS ok`, [`payment_order_finalize:${orderId}`]))[0]?.ok === true;
      if (!got) throw new ConflictException({ message: 'PAYMENT_ORDER_IN_PROGRESS: this payment is being set up, please retry in a moment', code: 'PAYMENT_ORDER_IN_PROGRESS' });
      try {
        let o = (await this.ds.query(`SELECT * FROM payment_orders WHERE id = $1`, [orderId]))[0];
        if (!o) throw new NotFoundException({ message: 'PAYMENT_ORDER_NOT_FOUND: payment not found', code: 'PAYMENT_ORDER_NOT_FOUND' });
        if (!o.provider_order_id && o.status === 'created') {
          if (o.expires_at && new Date(o.expires_at).getTime() <= Date.now()) {
            await this.ds.transaction((m) => setOrderStatus(m, orderId, 'expired', 'system', 'expired before the provider order was created'));
            throw unprocessable('PAYMENT_WINDOW_CLOSED', 'the time allowed for this payment has passed');
          }
          const receipt = this.receiptOf(orderId);
          const unknown = o.provider_metadata?.outcome === 'unknown';
          let po = null as Awaited<ReturnType<PaymentProvider['createOrder']>> | null;
          try {
            if (unknown) po = await prov.findOrderByReceipt(receipt, new Date(o.created_at.getTime() - 60_000));
            if (!po) po = await prov.createOrder({ amountMinor: BigInt(o.amount_minor), currency: o.currency, receipt, notes: { paymentOrderId: orderId } });
          } catch (e) {
            if (e instanceof ProviderError && e.kind === 'unknown') {
              await this.ds.query(`UPDATE payment_orders SET provider_metadata = provider_metadata || '{"outcome":"unknown"}'::jsonb WHERE id = $1`, [orderId]);
              this.logger.warn(`provider order outcome unknown for ${orderId}`);
            } else if (e instanceof ProviderError && e.kind === 'rejected') {
              await this.ds.transaction((m) => setOrderStatus(m, orderId, 'failed', 'system', `provider refused the order (${e.code})`));
            }
            providerHttpError(e);
          }
          if (po!.amountMinor !== BigInt(o.amount_minor) || po!.currency !== o.currency) {
            await this.ds.query(`UPDATE payment_orders SET provider_metadata = provider_metadata || '{"outcome":"mismatch"}'::jsonb WHERE id = $1`, [orderId]);
            throw new ConflictException({ message: 'PAYMENT_ORDER_MISMATCH: the provider order does not match; contact support', code: 'PAYMENT_ORDER_MISMATCH' });
          }
          await this.ds.transaction(async (m) => {
            const rows: any[] = returnedRows(await m.query(`UPDATE payment_orders SET provider_order_id = $2, status = 'pending', provider_metadata = '{}'::jsonb || jsonb_build_object('receipt', $3::text), version = version + 1 WHERE id = $1 AND provider_order_id IS NULL AND status = 'created' RETURNING id`, [orderId, po!.id, receipt]));
            if (rows.length) await addPaymentHistory(m, orderId, 'created', 'pending', 'system', userId, 'provider order created');
          });
        }
        o = (await this.ds.query(`SELECT * FROM payment_orders WHERE id = $1`, [orderId]))[0];
        return this.checkoutView(o, prov);
      } finally { await qr.query(`SELECT pg_advisory_unlock(hashtext($1))`, [`payment_order_finalize:${orderId}`]); }
    } finally { await qr.release(); }
  }

  private checkoutView(o: any, prov: PaymentProvider) {
    return {
      paymentOrderId: o.id as string, bookingId: o.booking_id as string, purpose: o.purpose as string, status: o.status as string, provider: prov.name,
      providerKeyId: prov.publicKeyId(), providerOrderId: (o.provider_order_id ?? null) as string | null, amountMinor: minor(o.amount_minor), currency: o.currency as string, expiresAt: o.expires_at ? iso(o.expires_at) : null,
    };
  }

  /** The customer's view of one payment order (404 for anyone else's). */
  async getMine(userId: string, id: string) {
    const o = (await this.ds.query(`SELECT o.* FROM payment_orders o JOIN bookings b ON b.id = o.booking_id JOIN customer_profiles c ON c.id = b.customer_id WHERE o.id = $1 AND c.user_id = $2`, [id, userId]))[0];
    if (!o) throw new NotFoundException({ message: 'PAYMENT_ORDER_NOT_FOUND: payment not found', code: 'PAYMENT_ORDER_NOT_FOUND' });
    return this.statusOf(o);
  }

  async statusOf(o: any) {
    const attempts = await this.ds.query(`SELECT attempt_number, method, status, failure_code, initiated_at, completed_at FROM payment_attempts WHERE payment_order_id = $1 ORDER BY attempt_number`, [o.id]);
    const caps = await this.ds.query(`SELECT t.id, t.amount_minor, t.status, t.occurred_at, (a.id IS NOT NULL) AS allocated FROM payment_transactions t LEFT JOIN payment_allocations a ON a.payment_transaction_id = t.id WHERE t.payment_order_id = $1 AND t.transaction_type = 'capture' ORDER BY t.occurred_at`, [o.id]);
    return {
      paymentOrderId: o.id as string, bookingId: o.booking_id as string, purpose: o.purpose as string, status: o.status as string, amountMinor: minor(o.amount_minor), currency: o.currency as string, expiresAt: o.expires_at ? iso(o.expires_at) : null, createdAt: iso(o.created_at),
      attempts: attempts.map((a: any) => ({ number: a.attempt_number as number, method: a.method as string, status: a.status as string, failureCode: (a.failure_code ?? null) as string | null, initiatedAt: iso(a.initiated_at), completedAt: a.completed_at ? iso(a.completed_at) : null })),
      captures: caps.map((c: any) => ({ id: c.id as string, amountMinor: minor(c.amount_minor), status: c.status as string, allocated: !!c.allocated, at: iso(c.occurred_at) })),
    };
  }

  /** What the booking owes and has paid; the mobile app shows this and nothing else as the payable amount. */
  async summary(userId: string, bookingId: string) {
    const b = (await this.ds.query(`SELECT b.* FROM bookings b JOIN customer_profiles c ON c.id = b.customer_id WHERE b.id = $1 AND c.user_id = $2`, [bookingId, userId]))[0];
    if (!b) throw new NotFoundException({ message: 'BOOKING_NOT_FOUND: booking not found', code: 'BOOKING_NOT_FOUND' });
    const obs: Obligation[] = await this.ds.transaction((m) => obligationsFor(m, b));
    const refunded = await refundedForBooking(this.ds as any, bookingId);
    const pendingRefund = await refundedForBooking(this.ds as any, bookingId, ['requested', 'approved', 'processing']);
    const open = await this.ds.query(`SELECT id, purpose, change_request_id, status FROM payment_orders WHERE booking_id = $1 AND status IN ('created','pending')`, [bookingId]);
    return {
      bookingId, currency: b.currency as string, bookingStatus: b.booking_status as string, paymentStatus: b.payment_status as string, totalMinor: minor(b.total_minor), amountDueNowMinor: minor(b.amount_due_now_minor),
      refundedMinor: minor(refunded), refundPendingMinor: minor(pendingRefund),
      obligations: obs.map((o) => ({ purpose: o.purpose, amountMinor: minor(o.amountMinor), paidMinor: minor(o.paidMinor), dueMinor: minor(o.dueMinor), deadlineAt: o.deadlineAt ? iso(o.deadlineAt) : null, changeRequestId: o.changeRequestId })),
      openOrders: open.map((x: any) => ({ paymentOrderId: x.id as string, purpose: x.purpose as string, changeRequestId: (x.change_request_id ?? null) as string | null, status: x.status as string })),
      providerEnabled: !!this.provider,
    };
  }

  async historyMine(userId: string, bookingId: string) {
    await this.summary(userId, bookingId);
    const rows = await this.ds.query(`SELECT * FROM payment_orders WHERE booking_id = $1 ORDER BY created_at DESC, id`, [bookingId]);
    return { items: await Promise.all(rows.map((o: any) => this.statusOf(o))) };
  }
}
