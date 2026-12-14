import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../auth/auth.types';
import { iso, minor, unprocessable } from '../commercial/common';
import { FleetAuditService } from '../fleet/fleet-audit.service';
import { PAYMENT_PROVIDER, PaymentProvider, ProviderError, ProviderPayment, ProviderRefund } from '../payments/provider/provider.types';
import { PaymentSettlementService } from './payment-settlement.service';
import { RefundExecutionService } from './refund-execution.service';
import { cfgInt, istDayWindow, requireProvider } from './payment-support';

export interface ReconcileReport { runId: string; status: string; items: number; discrepancies: number; providerTotalMinor: number; internalTotalMinor: number; truncated: boolean }
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Provider reconciliation of ONE business day (Asia/Kolkata), bounded: the provider is read page by page up to a configured number of pages, so
 * a run can never become an unbounded history poll. It COMPARES and RECORDS; it never edits payment, allocation or refund history. A
 * difference becomes an item with a stable reason code (the match_status enum is unchanged: `amount_mismatch` means "the two views disagree or
 * need attention", `missing_internal`/`missing_provider` say which side lacks the record, and `reason_code` says why). Items already resolved
 * by a person are never reopened. Re-running a day updates the same run, so it is idempotent. This is NOT accounting or partner settlement
 * (Phase 18): it only checks that provider money and our records agree.
 */
@Injectable()
export class PaymentReconciliationService {
  private readonly logger = new Logger(PaymentReconciliationService.name);
  constructor(private readonly ds: DataSource, private readonly config: ConfigService, private readonly audit: FleetAuditService, private readonly settlement: PaymentSettlementService, private readonly refunds: RefundExecutionService, @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null) {}

  async run(day: string, actorUserId: string | null, ctx: Partial<ClientContext> = {}): Promise<ReconcileReport> {
    const prov = requireProvider(this.provider);
    if (!DAY.test(day) || Number.isNaN(Date.parse(day))) throw new BadRequestException({ message: 'RECONCILIATION_DAY_INVALID: use a YYYY-MM-DD business day', code: 'RECONCILIATION_DAY_INVALID' });
    const { from, to } = istDayWindow(day);
    if (to.getTime() > Date.now() + 86_400_000) throw unprocessable('RECONCILIATION_DAY_FUTURE', 'that business day has not happened yet');
    const qr = this.ds.createQueryRunner(); await qr.connect();
    try {
      if ((await qr.query(`SELECT pg_try_advisory_lock(hashtext($1)) AS ok`, [`payment_reconcile:${prov.name}:${day}`]))[0]?.ok !== true) throw new ConflictException({ message: 'RECONCILIATION_IN_PROGRESS: this day is already being reconciled', code: 'RECONCILIATION_IN_PROGRESS' });
      try { return await this.runLocked(prov, day, from, to, actorUserId, ctx); } finally { await qr.query(`SELECT pg_advisory_unlock(hashtext($1))`, [`payment_reconcile:${prov.name}:${day}`]); }
    } finally { await qr.release(); }
  }

  private async runLocked(prov: PaymentProvider, day: string, from: Date, to: Date, actorUserId: string | null, ctx: Partial<ClientContext>): Promise<ReconcileReport> {
    const runId: string = (await this.ds.query(
      `INSERT INTO payment_reconciliations (provider, period_start, period_end, status, run_by) VALUES ($1,$2,$2,'in_progress',$3)
       ON CONFLICT (provider, period_start, period_end) DO UPDATE SET status = 'in_progress', run_by = EXCLUDED.run_by, completed_at = NULL RETURNING id`, [prov.name, day, actorUserId]))[0].id;
    const size = Math.min(100, cfgInt(this.config, 'PAYMENT_RECONCILIATION_PAGE_SIZE', 100)); const maxPages = cfgInt(this.config, 'PAYMENT_RECONCILIATION_MAX_PAGES', 20);
    const pays: ProviderPayment[] = []; const refs: ProviderRefund[] = []; let truncated = false;
    const page = async <T>(fn: (i: { from: Date; to: Date; skip: number; count: number }) => Promise<T[]>, into: T[]) => {
      for (let i = 0; i < maxPages; i++) {
        let got: T[];
        for (let attempt = 0; ; attempt++) { try { got = await fn({ from, to, skip: i * size, count: size }); break; } catch (e) { if (attempt >= 2 || !(e instanceof ProviderError) || e.kind === 'rejected') throw e; } }
        into.push(...got);
        if (got.length < size) return;
      }
      truncated = true;
    };
    await page((i) => prov.listPayments(i), pays);
    await page((i) => prov.listRefunds(i), refs);

    let providerTotal = 0n; let internalTotal = 0n; let items = 0; let bad = 0;
    const put = async (reference: string, o: { status: string; reason: string | null; provider?: bigint | null; internal?: bigint | null; txId?: string | null; rtId?: string | null }) => {
      await this.ds.query(
        `INSERT INTO reconciliation_items (reconciliation_id, payment_transaction_id, refund_transaction_id, provider_reference, provider_amount_minor, internal_amount_minor, match_status, reason_code)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (reconciliation_id, provider_reference) DO UPDATE SET payment_transaction_id = EXCLUDED.payment_transaction_id, refund_transaction_id = EXCLUDED.refund_transaction_id, provider_amount_minor = EXCLUDED.provider_amount_minor, internal_amount_minor = EXCLUDED.internal_amount_minor, match_status = EXCLUDED.match_status, reason_code = EXCLUDED.reason_code
         WHERE reconciliation_items.match_status <> 'resolved'`,
        [runId, o.txId ?? null, o.rtId ?? null, reference, o.provider?.toString() ?? null, o.internal?.toString() ?? null, o.status, o.reason]);
      items++; if (o.status !== 'matched') bad++;
    };
    const seen = new Set<string>();
    for (const p of pays) {
      if (p.status !== 'captured' && p.status !== 'refunded') continue;
      seen.add(p.id); providerTotal += p.amountMinor;
      const t = (await this.ds.query(`SELECT t.id, t.amount_minor, t.currency, t.status, (SELECT count(*) FROM payment_allocations a WHERE a.payment_transaction_id = t.id) AS allocated, (SELECT count(*) FROM payment_exceptions e WHERE e.payment_transaction_id = t.id AND e.status <> 'resolved') AS open_cases FROM payment_transactions t WHERE t.provider = $1 AND t.provider_transaction_id = $2`, [prov.name, p.id]))[0];
      if (!t) {
        const known = p.orderId ? (await this.ds.query(`SELECT 1 FROM payment_orders WHERE provider = $1 AND provider_order_id = $2`, [prov.name, p.orderId]))[0] : null;
        await put(p.id, { status: 'missing_internal', reason: known ? 'CAPTURE_NOT_RECORDED' : 'UNKNOWN_ORDER', provider: p.amountMinor });
        continue;
      }
      internalTotal += BigInt(t.amount_minor);
      if (BigInt(t.amount_minor) !== p.amountMinor) await put(p.id, { status: 'amount_mismatch', reason: 'AMOUNT_MISMATCH', provider: p.amountMinor, internal: BigInt(t.amount_minor), txId: t.id });
      else if (t.currency !== p.currency) await put(p.id, { status: 'amount_mismatch', reason: 'CURRENCY_MISMATCH', provider: p.amountMinor, internal: BigInt(t.amount_minor), txId: t.id });
      else if (t.status !== 'succeeded') await put(p.id, { status: 'amount_mismatch', reason: 'STATUS_MISMATCH', provider: p.amountMinor, internal: BigInt(t.amount_minor), txId: t.id });
      else if (Number(t.allocated) === 0 && Number(t.open_cases) === 0) await put(p.id, { status: 'amount_mismatch', reason: 'CAPTURE_NOT_ALLOCATED', provider: p.amountMinor, internal: BigInt(t.amount_minor), txId: t.id });
      else if (Number(t.open_cases) > 0) await put(p.id, { status: 'amount_mismatch', reason: 'OPEN_EXCEPTION', provider: p.amountMinor, internal: BigInt(t.amount_minor), txId: t.id });
      else await put(p.id, { status: 'matched', reason: null, provider: p.amountMinor, internal: BigInt(t.amount_minor), txId: t.id });
    }
    if (!truncated) {
      for (const t of await this.ds.query(`SELECT id, amount_minor, provider_transaction_id FROM payment_transactions WHERE provider = $1 AND transaction_type = 'capture' AND status = 'succeeded' AND occurred_at >= $2 AND occurred_at < $3`, [prov.name, from, to])) {
        if (seen.has(t.provider_transaction_id)) continue;
        internalTotal += BigInt(t.amount_minor);
        await put(t.provider_transaction_id, { status: 'missing_provider', reason: 'MISSING_AT_PROVIDER', internal: BigInt(t.amount_minor), txId: t.id });
      }
    }
    for (const r of refs) {
      const rt = (await this.ds.query(`SELECT id, amount_minor, status FROM refund_transactions WHERE provider = $1 AND provider_refund_id = $2`, [prov.name, r.id]))[0];
      if (!rt) { await put(r.id, { status: 'missing_internal', reason: 'REFUND_NOT_RECORDED', provider: r.amountMinor }); continue; }
      const mapped = r.status === 'processed' ? 'succeeded' : r.status === 'failed' ? 'failed' : 'pending';
      if (BigInt(rt.amount_minor) !== r.amountMinor) await put(r.id, { status: 'amount_mismatch', reason: 'REFUND_AMOUNT_MISMATCH', provider: r.amountMinor, internal: BigInt(rt.amount_minor), rtId: rt.id });
      else if (rt.status !== mapped) await put(r.id, { status: 'amount_mismatch', reason: 'REFUND_STATUS_MISMATCH', provider: r.amountMinor, internal: BigInt(rt.amount_minor), rtId: rt.id });
      else await put(r.id, { status: 'matched', reason: null, provider: r.amountMinor, internal: BigInt(rt.amount_minor), rtId: rt.id });
    }
    const open = Number((await this.ds.query(`SELECT count(*) AS n FROM reconciliation_items WHERE reconciliation_id = $1 AND match_status NOT IN ('matched','resolved')`, [runId]))[0].n);
    const status = open > 0 ? 'has_discrepancies' : 'completed';
    await this.ds.query(`UPDATE payment_reconciliations SET status = $2, provider_total_minor = $3, internal_total_minor = $4, completed_at = now() WHERE id = $1`, [runId, status, providerTotal.toString(), internalTotal.toString()]);
    await this.ds.transaction(async (m) => {
      await this.audit.record(m, { action: 'reconciliation.run_completed', actorUserId, entityType: 'payment_reconciliation', entityId: runId, after: { day, status, items, discrepancies: open, truncated }, ctx });
      if (open > 0) await this.audit.publish(m, 'reconciliation.discrepancies_found', 'payment_reconciliation', runId, { day, discrepancies: open, provider: prov.name });
    });
    return { runId, status, items, discrepancies: open, providerTotalMinor: minor(providerTotal), internalTotalMinor: minor(internalTotal), truncated };
  }

  private itemRow(i: any) { return { id: i.id as string, runId: i.reconciliation_id as string, providerReference: i.provider_reference as string, matchStatus: i.match_status as string, reasonCode: (i.reason_code ?? null) as string | null, providerAmountMinor: i.provider_amount_minor == null ? null : minor(i.provider_amount_minor), internalAmountMinor: i.internal_amount_minor == null ? null : minor(i.internal_amount_minor), paymentTransactionId: (i.payment_transaction_id ?? null) as string | null, refundTransactionId: (i.refund_transaction_id ?? null) as string | null, resolvedBy: (i.resolved_by ?? null) as string | null, resolvedAt: i.resolved_at ? iso(i.resolved_at) : null, notes: (i.notes ?? null) as string | null }; }
  async listRuns(q: { limit: number; offset: number }) {
    const rows = await this.ds.query(`SELECT * FROM payment_reconciliations ORDER BY period_start DESC, id LIMIT $1 OFFSET $2`, [q.limit, q.offset]);
    const total = Number((await this.ds.query(`SELECT count(*) AS n FROM payment_reconciliations`))[0].n);
    return { total, items: rows.map((r: any) => ({ id: r.id as string, provider: r.provider as string, day: (r.period_start instanceof Date ? r.period_start.toISOString().slice(0, 10) : String(r.period_start).slice(0, 10)), status: r.status as string, providerTotalMinor: r.provider_total_minor == null ? null : minor(r.provider_total_minor), internalTotalMinor: r.internal_total_minor == null ? null : minor(r.internal_total_minor), completedAt: r.completed_at ? iso(r.completed_at) : null })) };
  }
  async listItems(q: { runId?: string; status?: string; reason?: string; limit: number; offset: number }) {
    const w: string[] = []; const v: unknown[] = []; const add = (c: string, x: unknown) => { v.push(x); w.push(c.replace('?', `$${v.length}`)); };
    if (q.runId) add('reconciliation_id = ?', q.runId); if (q.status) add('match_status = ?', q.status); if (q.reason) add('reason_code = ?', q.reason);
    const where = w.length ? `WHERE ${w.join(' AND ')}` : '';
    const total = Number((await this.ds.query(`SELECT count(*) AS n FROM reconciliation_items ${where}`, v))[0].n);
    const rows = await this.ds.query(`SELECT * FROM reconciliation_items ${where} ORDER BY created_at DESC, id LIMIT $${v.length + 1} OFFSET $${v.length + 2}`, [...v, q.limit, q.offset]);
    return { total, items: rows.map((i: any) => this.itemRow(i)) };
  }
  async getItem(id: string) {
    const i = (await this.ds.query(`SELECT * FROM reconciliation_items WHERE id = $1`, [id]))[0];
    if (!i) throw new NotFoundException({ message: 'RECONCILIATION_ITEM_NOT_FOUND: item not found', code: 'RECONCILIATION_ITEM_NOT_FOUND' });
    return this.itemRow(i);
  }

  /** Re-checks an item against the provider and records what the provider verifiably holds (a missing capture or refund), then settles it. Never invents money. */
  async retryItem(id: string, p: AuthPrincipal, ctx: Partial<ClientContext>) {
    const prov = requireProvider(this.provider);
    const it = await this.getItem(id);
    if (['matched', 'resolved'].includes(it.matchStatus)) throw new ConflictException({ message: 'RECONCILIATION_ITEM_CLOSED: nothing to retry', code: 'RECONCILIATION_ITEM_CLOSED' });
    let outcome = 'no_change';
    if (!(it.providerReference.startsWith('rfnd_') || it.refundTransactionId)) {
      const pay = await prov.fetchPayment(it.providerReference).catch(() => null);
      if (pay && pay.orderId && (pay.status === 'captured' || pay.status === 'refunded')) {
        const r = await this.settlement.process({ providerPaymentId: pay.id, providerOrderId: pay.orderId, amountMinor: pay.amountMinor, currency: pay.currency, status: 'captured', method: pay.method, feeMinor: pay.feeMinor, errorCode: null, source: 'reconciliation' }, ctx);
        outcome = r.record.kind === 'unknown_order' ? 'unknown_order' : `${r.record.kind}${r.settle ? `:${r.settle.outcome}` : ''}`;
      }
    } else {
      const rf = (await prov.listRefunds({ from: new Date(Date.now() - 7 * 86_400_000), to: new Date(), skip: 0, count: 100 })).find((x) => x.id === it.providerReference);
      if (rf) outcome = await this.refunds.applyProviderRefund({ providerRefundId: rf.id, providerPaymentId: rf.paymentId, receipt: rf.receipt, amountMinor: rf.amountMinor, currency: rf.currency, status: rf.status });
    }
    await this.audit.record(this.ds.manager, { action: 'reconciliation.item_retried', actorUserId: p.userId, entityType: 'reconciliation_item', entityId: id, after: { outcome }, ctx });
    return { outcome, item: await this.getItem(id) };
  }

  /** Closes an item with a reason. It does not change money: a capture or refund the provider holds but we lack must be recorded (retry) before the item can close. */
  async resolveItem(id: string, p: AuthPrincipal, note: string, ctx: Partial<ClientContext>) {
    if (!note || note.trim().length < 5) throw new BadRequestException({ message: 'REASON_REQUIRED: a reason of at least 5 characters is required', code: 'REASON_REQUIRED' });
    const it = await this.getItem(id);
    if (['matched', 'resolved'].includes(it.matchStatus)) throw new ConflictException({ message: 'RECONCILIATION_ITEM_CLOSED: the item is already closed', code: 'RECONCILIATION_ITEM_CLOSED' });
    if (it.reasonCode === 'CAPTURE_NOT_RECORDED' || it.reasonCode === 'REFUND_NOT_RECORDED') {
      const recorded = it.reasonCode === 'CAPTURE_NOT_RECORDED'
        ? (await this.ds.query(`SELECT 1 FROM payment_transactions WHERE provider_transaction_id = $1`, [it.providerReference])).length
        : (await this.ds.query(`SELECT 1 FROM refund_transactions WHERE provider_refund_id = $1`, [it.providerReference])).length;
      if (!recorded) throw unprocessable('EVIDENCE_REQUIRED', 'the provider holds this money but it is not recorded: retry verification to record it first');
    }
    await this.ds.transaction(async (m) => {
      await m.query(`UPDATE reconciliation_items SET match_status = 'resolved', resolved_by = $2, resolved_at = now(), notes = $3 WHERE id = $1 AND match_status NOT IN ('matched','resolved')`, [id, p.userId, note.trim().slice(0, 1000)]);
      await this.audit.record(m, { action: 'reconciliation.item_resolved', actorUserId: p.userId, entityType: 'reconciliation_item', entityId: id, before: { matchStatus: it.matchStatus, reasonCode: it.reasonCode }, after: { matchStatus: 'resolved' }, reason: note, ctx });
      await this.audit.publish(m, 'reconciliation.item_resolved', 'reconciliation_item', id, { reasonCode: it.reasonCode, providerReference: it.providerReference });
    });
    return this.getItem(id);
  }
}
