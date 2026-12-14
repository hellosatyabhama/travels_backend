import { ConflictException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { returnedRows } from '../auth/crypto/db-rows';
import { minor } from '../commercial/common';
import { FleetAuditService } from '../fleet/fleet-audit.service';
import { PAYMENT_PROVIDER, PaymentProvider, ProviderError } from '../payments/provider/provider.types';
import { addRefundHistory, openException, requireProvider } from './payment-support';

export type AppliedRefund = 'applied' | 'noop' | 'mismatch' | 'not_found';
export interface ProviderRefundFact { providerRefundId: string; providerPaymentId: string; receipt: string | null; amountMinor: bigint; currency: string; status: 'pending' | 'processed' | 'failed' }

/**
 * The part of a refund that talks to the provider, and the only code that moves a refund to succeeded or failed.
 * A refund is marked successful ONLY from provider evidence (a verified webhook, a provider lookup or the provider's own reply), never from a
 * request or an administrator's click. Capacity stays reserved (the refund keeps counting against the captured amount) for every outcome
 * except a definite failure, so an unknown outcome can never release money that may in fact have been refunded.
 */
@Injectable()
export class RefundExecutionService {
  private readonly logger = new Logger(RefundExecutionService.name);
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null) {}

  /** Step B of initiation (no database lock held while the provider is called). Repeating it is safe: the provider call is idempotent on the key. */
  async execute(refundTransactionId: string): Promise<{ refundId: string; refundTransactionId: string; status: string; providerRefundId: string | null }> {
    const prov = requireProvider(this.provider);
    const qr = this.ds.createQueryRunner();
    await qr.connect();
    try {
      if ((await qr.query(`SELECT pg_try_advisory_lock(hashtext($1)) AS ok`, [`refund_execute:${refundTransactionId}`]))[0]?.ok !== true)
        throw new ConflictException({ message: 'REFUND_IN_PROGRESS: this refund is being sent to the provider', code: 'REFUND_IN_PROGRESS' });
      try {
        const rt = (await this.ds.query(`SELECT rt.*, t.provider_transaction_id AS payment_id FROM refund_transactions rt JOIN refunds r ON r.id = rt.refund_id JOIN payment_transactions t ON t.id = r.payment_transaction_id WHERE rt.id = $1`, [refundTransactionId]))[0];
        if (!rt) throw new ConflictException({ message: 'REFUND_NOT_FOUND: refund not found', code: 'REFUND_NOT_FOUND' });
        if (rt.status !== 'pending' || rt.provider_refund_id) return { refundId: rt.refund_id, refundTransactionId, status: rt.status, providerRefundId: rt.provider_refund_id ?? null };
        const receipt: string = rt.provider_metadata?.receipt ?? `rf${refundTransactionId.replace(/-/g, '')}`;
        let pr;
        try {
          pr = (rt.provider_metadata?.outcome === 'unknown' ? await prov.findRefund(rt.payment_id, receipt) : null)
            ?? await prov.refund({ paymentId: rt.payment_id, amountMinor: BigInt(rt.amount_minor), receipt, idempotencyKey: `rtx${refundTransactionId.replace(/-/g, '')}`, notes: { refundId: rt.refund_id } });
        } catch (e) {
          if (e instanceof ProviderError && e.kind === 'rejected') {
            await this.ds.transaction((m) => this.fail(m, rt.id, `PROVIDER_REJECTED:${e.code}`));
            throw new ConflictException({ message: `REFUND_REJECTED_BY_PROVIDER: the provider refused the refund (${e.code})`, code: 'REFUND_REJECTED_BY_PROVIDER' });
          }
          await this.ds.query(`UPDATE refund_transactions SET provider_metadata = provider_metadata || '{"outcome":"unknown"}'::jsonb WHERE id = $1 AND status = 'pending'`, [rt.id]);
          throw new ServiceUnavailableException({ message: 'REFUND_OUTCOME_UNKNOWN: the provider did not confirm the refund; it will be checked automatically and is not repeated blindly', code: 'REFUND_OUTCOME_UNKNOWN' });
        }
        await this.applyProviderRefund({ providerRefundId: pr.id, providerPaymentId: rt.payment_id, receipt, amountMinor: pr.amountMinor, currency: pr.currency, status: pr.status });
        const now = (await this.ds.query(`SELECT refund_id, status, provider_refund_id FROM refund_transactions WHERE id = $1`, [rt.id]))[0];
        return { refundId: now.refund_id, refundTransactionId, status: now.status, providerRefundId: now.provider_refund_id ?? null };
      } finally { await qr.query(`SELECT pg_advisory_unlock(hashtext($1))`, [`refund_execute:${refundTransactionId}`]); }
    } finally { await qr.release(); }
  }

  private async fail(m: EntityManager, rtId: string, reason: string): Promise<void> {
    const head = (await m.query(`SELECT r.id, r.booking_id FROM refund_transactions rt JOIN refunds r ON r.id = rt.refund_id WHERE rt.id = $1`, [rtId]))[0];
    await m.query(`SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE`, [head.booking_id]);
    const r = (await m.query(`SELECT * FROM refunds WHERE id = $1 FOR UPDATE`, [head.id]))[0];
    const rows: any[] = returnedRows(await m.query(`UPDATE refund_transactions SET status = 'failed', failure_reason = $2, completed_at = now() WHERE id = $1 AND status = 'pending' RETURNING id`, [rtId, reason.slice(0, 200)]));
    if (!rows.length) return;
    if (r.status === 'processing') { await m.query(`UPDATE refunds SET status = 'failed', version = version + 1 WHERE id = $1`, [r.id]); await addRefundHistory(m, r.id, 'processing', 'failed', 'provider', null, reason.slice(0, 200)); }
    await this.audit.record(m, { action: 'refund.failed', actorUserId: null, entityType: 'refund', entityId: r.id, after: { bookingId: r.booking_id, amountMinor: minor(r.amount_minor), reason: reason.slice(0, 100) } });
    await this.audit.publish(m, 'refund.failed', 'refund', r.id, { bookingId: r.booking_id, amountMinor: minor(r.amount_minor), currency: r.currency });
  }

  /** Applies provider evidence (webhook, lookup or reply) to the local refund. Idempotent, forward-only, and a contradiction becomes an exception case. */
  async applyProviderRefund(f: ProviderRefundFact): Promise<AppliedRefund> {
    const prov = requireProvider(this.provider);
    return this.ds.transaction(async (m) => {
      let rt = (await m.query(`SELECT rt.id, r.id AS refund_id, r.booking_id FROM refund_transactions rt JOIN refunds r ON r.id = rt.refund_id WHERE rt.provider = $1 AND rt.provider_refund_id = $2`, [prov.name, f.providerRefundId]))[0];
      if (!rt && f.receipt) rt = (await m.query(`SELECT rt.id, r.id AS refund_id, r.booking_id FROM refund_transactions rt JOIN refunds r ON r.id = rt.refund_id WHERE rt.provider = $1 AND rt.provider_refund_id IS NULL AND rt.provider_metadata->>'receipt' = $2`, [prov.name, f.receipt]))[0];
      if (!rt) return 'not_found';
      await m.query(`SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE`, [rt.booking_id]);
      const r = (await m.query(`SELECT * FROM refunds WHERE id = $1 FOR UPDATE`, [rt.refund_id]))[0];
      const x = (await m.query(`SELECT rt.*, t.provider_transaction_id AS payment_id FROM refund_transactions rt JOIN refunds r ON r.id = rt.refund_id JOIN payment_transactions t ON t.id = r.payment_transaction_id WHERE rt.id = $1 FOR UPDATE OF rt`, [rt.id]))[0];
      const mismatch = async (reason: string): Promise<AppliedRefund> => {
        const e = await openException(m, { bookingId: r.booking_id, transactionId: r.payment_transaction_id, kind: 'refund_mismatch', amountMinor: f.amountMinor > 0n ? f.amountMinor : BigInt(r.amount_minor), currency: r.currency, reasonCode: reason, detail: { refundId: r.id, providerStatus: f.status, localStatus: x.status } });
        if (e.created) await this.audit.publish(m, 'payment.exception_opened', 'payment_exception', e.id, { bookingId: r.booking_id, kind: 'refund_mismatch', reasonCode: reason, amountMinor: minor(r.amount_minor) });
        return 'mismatch';
      };
      if (BigInt(x.amount_minor) !== f.amountMinor || x.currency !== f.currency || x.payment_id !== f.providerPaymentId) return mismatch('PROVIDER_REFUND_DIFFERS');
      if (!x.provider_refund_id) await m.query(`UPDATE refund_transactions SET provider_refund_id = $2 WHERE id = $1 AND provider_refund_id IS NULL`, [x.id, f.providerRefundId]);
      if (f.status === 'pending') return x.status === 'pending' ? 'noop' : 'noop';
      if (f.status === 'processed') {
        if (x.status === 'succeeded') return 'noop';
        if (x.status === 'failed') return mismatch('PROCESSED_AFTER_FAILED');
        await m.query(`UPDATE refund_transactions SET status = 'succeeded', completed_at = now(), failure_reason = NULL WHERE id = $1`, [x.id]);
        if (r.status === 'processing') { await m.query(`UPDATE refunds SET status = 'succeeded', version = version + 1 WHERE id = $1`, [r.id]); await addRefundHistory(m, r.id, 'processing', 'succeeded', 'provider', null, 'refund processed by the provider'); }
        await this.afterRefund(m, r);
        await this.audit.record(m, { action: 'refund.succeeded', actorUserId: null, entityType: 'refund', entityId: r.id, after: { bookingId: r.booking_id, amountMinor: minor(r.amount_minor) } });
        await this.audit.publish(m, 'refund.succeeded', 'refund', r.id, { bookingId: r.booking_id, amountMinor: minor(r.amount_minor), currency: r.currency, cancellationId: r.cancellation_id ?? null });
        return 'applied';
      }
      if (x.status === 'failed') return 'noop';
      if (x.status === 'succeeded') return mismatch('FAILED_AFTER_PROCESSED');
      await this.fail(m, x.id, 'PROVIDER_REPORTED_FAILURE');
      return 'applied';
    });
  }

  /** Booking-level consequences of a completed refund: the cancelled booking's payment status, and an exception case that asked for it. */
  private async afterRefund(m: EntityManager, r: any): Promise<void> {
    if (r.cancellation_id) {
      const t = (await m.query(`SELECT COALESCE((SELECT SUM(amount_minor) FROM payment_allocations WHERE booking_id = $1),0)::text AS alloc, COALESCE((SELECT SUM(amount_minor) FROM refunds WHERE booking_id = $1 AND status = 'succeeded'),0)::text AS done, EXISTS (SELECT 1 FROM refunds WHERE booking_id = $1 AND status IN ('requested','approved','processing')) AS open`, [r.booking_id]))[0];
      const next = t.open ? 'refund_pending' : BigInt(t.done) >= BigInt(t.alloc) ? 'refunded' : 'partially_refunded';
      await m.query(`UPDATE bookings SET payment_status = $2, version = version + 1 WHERE id = $1`, [r.booking_id, next]);
    }
    const ex = (await m.query(`SELECT id, detail FROM payment_exceptions WHERE booking_id = $1 AND status = 'refund_requested' AND detail->'refundIds' ? $2`, [r.booking_id, r.id]))[0];
    if (!ex || !r.approved_by) return;
    const unfinished = Number((await m.query(`SELECT count(*) AS n FROM refunds WHERE id::text IN (SELECT jsonb_array_elements_text($1::jsonb->'refundIds')) AND status <> 'succeeded'`, [JSON.stringify(ex.detail)]))[0].n);
    if (unfinished === 0) await m.query(`UPDATE payment_exceptions SET status = 'resolved', resolution = 'refunded', resolution_note = 'refund completed by the provider', resolved_by = $2, resolved_at = now(), version = version + 1 WHERE id = $1`, [ex.id, r.approved_by]);
  }

  /** Worker recovery: re-send a refund that was never confirmed (idempotent on the key) and poll refunds the provider accepted but has not finished. */
  async recoverPending(batch: number): Promise<number> {
    const prov = this.provider; if (!prov) return 0;
    let n = 0;
    for (const rt of await this.ds.query(`SELECT rt.id, rt.provider_refund_id, rt.provider_metadata, t.provider_transaction_id AS payment_id FROM refund_transactions rt JOIN refunds r ON r.id = rt.refund_id JOIN payment_transactions t ON t.id = r.payment_transaction_id WHERE rt.status = 'pending' AND rt.attempted_at < now() - interval '1 minute' ORDER BY rt.attempted_at LIMIT $1`, [batch])) {
      try {
        if (!rt.provider_refund_id) await this.execute(rt.id);
        else {
          const found = await prov.findRefund(rt.payment_id, rt.provider_metadata?.receipt ?? '');
          if (found) await this.applyProviderRefund({ providerRefundId: found.id, providerPaymentId: found.paymentId, receipt: found.receipt, amountMinor: found.amountMinor, currency: found.currency, status: found.status });
        }
        n++;
      } catch (e) { this.logger.warn(`refund recovery for ${rt.id} not finished: ${((e as any)?.response?.code ?? 'ERROR')}`); }
    }
    return n;
  }
}
