import { BadRequestException, Inject, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import { returnedRows } from '../auth/crypto/db-rows';

import { PAYMENT_PROVIDER, PaymentProvider, ProviderError, ProviderWebhookEvent } from '../payments/provider/provider.types';
import { PaymentSettlementService } from './payment-settlement.service';
import { RefundExecutionService } from './refund-execution.service';
import { requireProvider } from './payment-support';

const MAX_ATTEMPTS = 10;

/**
 * Provider webhooks. The route is public (the provider has no JWT) but is NOT unauthenticated: the raw body must carry a valid HMAC signature
 * BEFORE anything is parsed or stored. Only the normalised, minimal event (ids, amounts, statuses - never the raw body or card details) is
 * persisted, deduplicated on (provider, event id). The event is acknowledged only after it is durably stored; processing then runs, and a
 * failure leaves it `failed` for the worker or an administrator to retry (after MAX_ATTEMPTS it is `parked`). An out-of-order or duplicate
 * event is harmless: payment recording and refund updates are idempotent and forward-only, and a conflict becomes an exception case.
 */
@Injectable()
export class WebhookService {
  private readonly logger = new Logger(WebhookService.name);
  constructor(private readonly ds: DataSource, private readonly settlement: PaymentSettlementService, private readonly refunds: RefundExecutionService, @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null) {}

  async ingest(raw: Buffer | undefined, signature: string | undefined, eventId: string | undefined): Promise<{ received: true; duplicate: boolean }> {
    const prov = requireProvider(this.provider);
    if (!raw?.length) throw new BadRequestException({ message: 'WEBHOOK_BODY_REQUIRED: empty body', code: 'WEBHOOK_BODY_REQUIRED' });
    if (!prov.verifyWebhookSignature(raw, signature)) throw new UnauthorizedException({ message: 'WEBHOOK_SIGNATURE_INVALID: signature missing or invalid', code: 'WEBHOOK_SIGNATURE_INVALID' });
    const ev = prov.parseWebhook(raw, eventId);
    if (!ev) throw new BadRequestException({ message: 'WEBHOOK_EVENT_INVALID: the event could not be understood', code: 'WEBHOOK_EVENT_INVALID' });
    const ins: any[] = returnedRows(await this.ds.query(
      `INSERT INTO webhook_events (provider, event_id, event_type, signature_valid, raw_body_sha256, payload, processing_status) VALUES ($1,$2,$3,true,$4,$5::jsonb,'received')
       ON CONFLICT (provider, event_id) DO NOTHING RETURNING id`,
      [prov.name, ev.eventId, ev.providerEventType.slice(0, 120), createHash('sha256').update(raw).digest('hex'), JSON.stringify(this.safe(ev))]));
    if (!ins.length) return { received: true, duplicate: true };
    await this.process(ins[0].id).catch((e) => this.logger.error(`webhook ${ins[0].id} processing error: ${(e as Error).message?.slice(0, 100)}`));
    return { received: true, duplicate: false };
  }

  private safe(e: ProviderWebhookEvent) {
    return { type: e.type, paymentId: e.paymentId, orderId: e.orderId, refundId: e.refundId, refundReceipt: e.refundReceipt, amountMinor: e.amountMinor?.toString() ?? null, currency: e.currency, paymentStatus: e.paymentStatus, refundStatus: e.refundStatus, method: e.method, feeMinor: e.feeMinor?.toString() ?? null, errorCode: e.errorCode };
  }

  /** Claims and processes one stored event. Safe to call concurrently and repeatedly. */
  async process(id: string): Promise<string> {
    const claimed: any[] = returnedRows(await this.ds.query(`UPDATE webhook_events SET processing_status = 'processing', attempts = attempts + 1 WHERE id = $1 AND processing_status IN ('received','failed','parked') RETURNING payload, attempts`, [id]));
    if (!claimed.length) return 'skipped';
    const p = claimed[0].payload; const attempts: number = claimed[0].attempts;
    try {
      const outcome = await this.apply(p);
      await this.ds.query(`UPDATE webhook_events SET processing_status = $2, outcome = $3, processed_at = now() WHERE id = $1`, [id, outcome.startsWith('ignored') ? 'ignored' : 'processed', outcome]);
      return outcome;
    } catch (e) {
      const c = ((e as any)?.response?.code ?? (e as any)?.code ?? 'PROCESSING_ERROR').toString().slice(0, 60);
      await this.ds.query(`UPDATE webhook_events SET processing_status = $2, outcome = $3 WHERE id = $1`, [id, attempts >= MAX_ATTEMPTS ? 'parked' : 'failed', c]);
      throw e;
    }
  }

  private async apply(p: any): Promise<string> {
    const amount = p.amountMinor != null ? BigInt(p.amountMinor) : null;
    switch (p.type) {
      case 'payment.captured': case 'payment.authorized': case 'payment.failed': case 'order.paid': {
        if (!p.paymentId) return 'ignored:incomplete_event';
        // The event only says WHERE to look. The payment's status, amount, currency and order are read from the provider itself: the documented
        // payload can lag the real state (a payment may already be captured when `payment.authorized` is delivered) and is not proof of funds.
        const prov = requireProvider(this.provider);
        let pay;
        try { pay = await prov.fetchPayment(p.paymentId); } catch (e) {
          if (e instanceof ProviderError && e.kind === 'rejected') return 'ignored:payment_not_found_at_provider';
          throw Object.assign(new Error('provider lookup unavailable'), { code: 'PROVIDER_LOOKUP_UNAVAILABLE' });
        }
        if (!pay.orderId) return 'ignored:payment_without_order';
        const status = pay.status === 'captured' || pay.status === 'refunded' ? 'captured' : pay.status === 'authorized' ? 'authorized' : pay.status === 'failed' ? 'failed' : null;
        if (!status) return 'ignored:not_final';
        const r = await this.settlement.process({ providerPaymentId: pay.id, providerOrderId: pay.orderId, amountMinor: pay.amountMinor, currency: pay.currency, status, method: pay.method ?? null, feeMinor: pay.feeMinor ?? null, errorCode: pay.errorCode ?? null, source: 'webhook' });
        if (r.record.kind === 'unknown_order') return 'ignored:unknown_order';
        if (r.settleError) throw Object.assign(new Error('settlement pending'), { code: 'SETTLEMENT_RETRY_PENDING' });
        return `processed:${r.record.kind}${r.settle ? `:${r.settle.outcome}` : ''}`;
      }
      case 'refund.created': case 'refund.processed': case 'refund.failed': {
        if (!p.refundId || !p.paymentId || amount === null) return 'ignored:incomplete_event';
        const status = p.type === 'refund.processed' ? 'processed' : p.type === 'refund.failed' ? 'failed' : 'pending';
        const r = await this.refunds.applyProviderRefund({ providerRefundId: p.refundId, providerPaymentId: p.paymentId, receipt: p.refundReceipt ?? null, amountMinor: amount, currency: p.currency ?? 'INR', status });
        if (r === 'not_found') throw Object.assign(new Error('refund not yet known'), { code: 'REFUND_NOT_FOUND' });
        return `processed:${r}`;
      }
      default: return 'ignored:unsupported_event';
    }
  }

  // ---- administration ----
  async list(q: { status?: string; limit: number; offset: number }) {
    const w = q.status ? `WHERE processing_status = $3` : '';
    const vals: unknown[] = [q.limit, q.offset]; if (q.status) vals.push(q.status);
    const rows = await this.ds.query(`SELECT id, provider, event_id, event_type, processing_status, attempts, outcome, received_at, processed_at FROM webhook_events ${w} ORDER BY received_at DESC, id LIMIT $1 OFFSET $2`, vals);
    const total = Number((await this.ds.query(`SELECT count(*) AS n FROM webhook_events ${w.replace('$3', '$1')}`, q.status ? [q.status] : []))[0].n);
    return { total, items: rows.map((r: any) => ({ id: r.id, provider: r.provider, eventId: r.event_id, eventType: r.event_type, status: r.processing_status, attempts: r.attempts, outcome: r.outcome ?? null, receivedAt: new Date(r.received_at).toISOString(), processedAt: r.processed_at ? new Date(r.processed_at).toISOString() : null })) };
  }

  /** Puts a failed or parked event back in the queue and processes it once. Never touches a processed event. */
  async replay(id: string): Promise<{ outcome: string }> {
    const r: any[] = returnedRows(await this.ds.query(`UPDATE webhook_events SET processing_status = 'failed', attempts = LEAST(attempts, $2) WHERE id = $1 AND processing_status IN ('failed','parked') RETURNING id`, [id, MAX_ATTEMPTS - 1]));
    if (!r.length) throw new BadRequestException({ message: 'WEBHOOK_NOT_REPLAYABLE: only failed or parked events can be replayed', code: 'WEBHOOK_NOT_REPLAYABLE' });
    return { outcome: await this.process(id) };
  }

  async retryPending(batch: number): Promise<number> {
    const rows = await this.ds.query(`SELECT id FROM webhook_events WHERE processing_status IN ('received','failed') AND attempts < $2 AND received_at < now() - interval '30 seconds' ORDER BY received_at LIMIT $1`, [batch, MAX_ATTEMPTS]);
    let n = 0;
    for (const r of rows) { try { await this.process(r.id); n++; } catch { /* stays failed for the next run */ } }
    return n;
  }
}
