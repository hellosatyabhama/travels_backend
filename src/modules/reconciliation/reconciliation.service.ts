import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { auditFinance, conflict, FinanceExceptions, notFound, returnedRows } from '../finance/finance-support';

type RunType = 'ledger' | 'earnings' | 'invoices' | 'settlements' | 'payouts' | 'all';
interface Finding { type: string; key: string; summary: string; sourceType: string; sourceId: string; bookingId?: string | null; tripId?: string | null; details?: Record<string, unknown> }
const CAP = 200; // every check is bounded; a run that hits the cap says so

/**
 * Financial reconciliation: READ-ONLY with respect to financial records. A run compares authoritative records with each other and raises (idempotent) financial
 * exceptions; it never edits an invoice, earning, journal, settlement or payout to make a check pass. The one protective side effect is described on the earnings check.
 * Corrections follow the audited workflows (credit note, earning reversal, payout resolution). Checks are SQL set comparisons over the most recent CAP offenders.
 */
@Injectable()
export class ReconciliationService {
  constructor(private readonly ds: DataSource, private readonly exceptions: FinanceExceptions) {}

  async run(actor: string, type: RunType, requestId: string | null) {
    const run = (await this.ds.query(`INSERT INTO financial_reconciliation_runs (run_type, started_by) VALUES ($1,$2) RETURNING id`, [type, actor]))[0];
    let checks = 0; let raised = 0; const summary: Record<string, number> = {}; let capped = false;
    const want = (t: RunType) => type === 'all' || type === t;
    const checkers: [RunType, string, () => Promise<Finding[]>][] = [
      ['ledger', 'unbalanced_journals', () => this.unbalancedJournals()],
      ['ledger', 'orphan_ledger_lines', () => this.journalsWithoutLines()],
      ['invoices', 'issued_invoice_vs_trip_bill', () => this.invoiceVsBill()],
      ['invoices', 'credit_notes_vs_invoice', () => this.creditNotesVsInvoice()],
      ['earnings', 'earnings_without_policy', () => this.earningsWithoutPolicy()],
      ['earnings', 'earnings_not_posted', () => this.earningsNotPosted()],
      ['earnings', 'refund_after_earning', () => this.refundAfterEarning()],
      ['earnings', 'duplicate_beneficiary', () => this.duplicateBeneficiary()],
      ['settlements', 'settlement_totals', () => this.settlementTotals()],
      ['settlements', 'settled_without_payout', () => this.settledWithoutPayout()],
      ['payouts', 'orphaned_reservations', () => this.orphanedReservations()],
      ['payouts', 'unknown_outcomes', () => this.unknownPayouts()],
      ['payouts', 'provider_success_not_completed', () => this.providerMismatch()],
    ];
    try {
      for (const [t, name, fn] of checkers) {
        if (!want(t)) continue;
        checks++;
        const found = await fn();
        if (found.length >= CAP) capped = true;
        summary[name] = found.length;
        for (const f of found) {
          const r = await this.exceptions.raise({ type: f.type, dedupeKey: `recon:${f.key}`, summary: f.summary, severity: 'blocking', sourceType: f.sourceType, sourceId: f.sourceId, bookingId: f.bookingId ?? null, tripId: f.tripId ?? null, details: f.details, runId: run.id });
          if (r.created) raised++;
        }
      }
      await this.ds.query(`UPDATE financial_reconciliation_runs SET status = 'completed', checks_run = $2, exceptions_raised = $3, completed_at = now(), summary = $4::jsonb WHERE id = $1`, [run.id, checks, raised, JSON.stringify({ ...summary, capped })]);
    } catch (e) {
      await this.ds.query(`UPDATE financial_reconciliation_runs SET status = 'failed', checks_run = $2, exceptions_raised = $3, completed_at = now() WHERE id = $1`, [run.id, checks, raised]);
      throw e;
    }
    await auditFinance(this.ds.manager, { actorUserId: actor, action: 'reconciliation.run', entityType: 'financial_reconciliation_run', entityId: run.id, after: { type, checks, raised }, requestId });
    return { id: run.id as string, status: 'completed', checksRun: checks, exceptionsRaised: raised, summary: { ...summary, capped } };
  }

  // ---- checks (each returns offenders only)
  private async unbalancedJournals(): Promise<Finding[]> {
    const r = await this.ds.query(`SELECT journal_id, currency, sum(CASE direction WHEN 'debit' THEN amount_minor ELSE -amount_minor END)::text AS diff FROM financial_ledger_entries GROUP BY journal_id, currency HAVING sum(CASE direction WHEN 'debit' THEN amount_minor ELSE -amount_minor END) <> 0 LIMIT ${CAP}`);
    return r.map((x: any) => ({ type: 'unbalanced_journal', key: `unbalanced:${x.journal_id}`, summary: 'A journal does not balance.', sourceType: 'financial_journal', sourceId: x.journal_id, details: { diffMinor: x.diff } }));
  }
  private async journalsWithoutLines(): Promise<Finding[]> {
    const r = await this.ds.query(`SELECT j.id FROM financial_journals j WHERE NOT EXISTS (SELECT 1 FROM financial_ledger_entries e WHERE e.journal_id = j.id) LIMIT ${CAP}`);
    return r.map((x: any) => ({ type: 'other', key: `journal-empty:${x.id}`, summary: 'A journal has no lines.', sourceType: 'financial_journal', sourceId: x.id, details: { kind: 'missing_financial_record' } }));
  }
  private async invoiceVsBill(): Promise<Finding[]> {
    const r = await this.ds.query(
      `SELECT i.id, i.booking_id, i.total_minor::text AS inv, (c.final_fare_minor + c.extra_charges_minor)::text AS bill, c.trip_id FROM invoices i
         JOIN trips t ON t.booking_id = i.booking_id JOIN trip_completion_records c ON c.trip_id = t.id AND c.bill_version = i.final_bill_version
        WHERE i.status = 'issued' AND i.invoice_type = 'invoice' AND i.total_minor <> c.final_fare_minor + c.extra_charges_minor LIMIT ${CAP}`);
    return r.map((x: any) => ({ type: 'amount_mismatch', key: `invoice-bill:${x.id}`, summary: 'An issued invoice differs from the completed-trip bill it was built from.', sourceType: 'invoice', sourceId: x.id, bookingId: x.booking_id, tripId: x.trip_id, details: { invoiceMinor: x.inv, billMinor: x.bill } }));
  }
  private async creditNotesVsInvoice(): Promise<Finding[]> {
    const r = await this.ds.query(`SELECT i.id, i.total_minor::text AS inv, sum(c.total_minor)::text AS cn FROM invoices i JOIN credit_notes c ON c.invoice_id = i.id AND c.status = 'issued' GROUP BY i.id HAVING sum(c.total_minor) > i.total_minor LIMIT ${CAP}`);
    return r.map((x: any) => ({ type: 'amount_mismatch', key: `cn-over:${x.id}`, summary: 'Issued credit notes exceed their invoice.', sourceType: 'invoice', sourceId: x.id, details: { invoiceMinor: x.inv, creditedMinor: x.cn } }));
  }
  private async earningsWithoutPolicy(): Promise<Finding[]> {
    const out: Finding[] = [];
    for (const [tbl, kind] of [['driver_earnings', 'driver'], ['fleet_partner_earnings', 'fleet_partner']] as const) {
      const r = await this.ds.query(`SELECT id, trip_id FROM ${tbl} WHERE status <> 'reversed' AND (commission_version_id IS NULL OR policy_snapshot = '{}'::jsonb) LIMIT ${CAP}`);
      out.push(...r.map((x: any) => ({ type: 'missing_commission_policy', key: `earning-policy:${x.id}`, summary: 'An earning has no policy snapshot.', sourceType: `${kind}_earning`, sourceId: x.id, tripId: x.trip_id })));
    }
    return out;
  }
  private async earningsNotPosted(): Promise<Finding[]> {
    const out: Finding[] = [];
    for (const [tbl, kind] of [['driver_earnings', 'driver'], ['fleet_partner_earnings', 'fleet_partner']] as const) {
      const r = await this.ds.query(`SELECT id, trip_id FROM ${tbl} WHERE status <> 'reversed' AND journal_id IS NULL AND EXISTS (SELECT 1 FROM financial_journals LIMIT 1) LIMIT ${CAP}`);
      out.push(...r.map((x: any) => ({ type: 'other', key: `earning-unposted:${x.id}`, summary: 'An earning exists without a ledger journal while other journals exist.', sourceType: `${kind}_earning`, sourceId: x.id, tripId: x.trip_id, details: { kind: 'missing_financial_record' } })));
    }
    return out;
  }
  /**
   * A refund (completed or open) after an earning exists puts the exposed, not-yet-settled earning ON HOLD so it cannot be settled meanwhile: a protective status change only
   * (no amount changes; releasing it needs the audited reversal workflow). The allocation of refunds to earnings is an open decision (D-FIN-20). A SETTLED earning is
   * only reported (post_settlement_refund): recovery is not automated (D-FIN-21).
   */
  private async refundAfterEarning(): Promise<Finding[]> {
    const out: Finding[] = [];
    for (const [tbl, kind] of [['driver_earnings', 'driver'], ['fleet_partner_earnings', 'fleet_partner']] as const) {
      const exposed = await this.ds.query(
        `SELECT e.id, e.status, e.trip_id, t.booking_id FROM ${tbl} e JOIN trips t ON t.id = e.trip_id
          WHERE e.status IN ('pending','available','on_hold','settled') AND EXISTS (SELECT 1 FROM refunds r WHERE r.booking_id = t.booking_id AND r.status IN ('requested','approved','processing','succeeded')) LIMIT ${CAP}`);
      for (const x of exposed) {
        let held = x.status === 'on_hold';
        if (x.status !== 'settled' && !held) held = returnedRows(await this.ds.query(`UPDATE ${tbl} SET status = 'on_hold' WHERE id = $1 AND status IN ('pending','available') AND NOT EXISTS (SELECT 1 FROM settlement_items s WHERE s.${kind === 'driver' ? 'driver_earning_id' : 'fleet_partner_earning_id'} = ${tbl}.id AND s.status = 'active') RETURNING id`, [x.id])).length > 0;
        // the summary states what actually happened: a settled earning is only reported; an earning reserved in a settlement/payout cannot be held (the reservation is not touched)
        const summary = x.status === 'settled' ? 'A refund exists for a booking whose earning is already settled; recovery needs an approved policy.'
          : held ? 'A refund exists for a booking whose earning is not yet settled; the earning was placed on hold.'
          : 'A refund exists for a booking whose earning is reserved in an active settlement or payout; it could not be held and the reservation was left untouched. An authorised person must decide (cancel the payout or settlement, or accept the exposure).';
        out.push({ type: 'post_settlement_refund', key: `refund-exposure:${x.id}`, summary, sourceType: `${kind}_earning`, sourceId: x.id, bookingId: x.booking_id, tripId: x.trip_id, details: { earningStatus: x.status, held } });
      }
    }
    return out;
  }
  private async duplicateBeneficiary(): Promise<Finding[]> {
    const r = await this.ds.query(`SELECT d.trip_id, d.bill_version FROM driver_earnings d JOIN fleet_partner_earnings f ON f.trip_id = d.trip_id AND f.bill_version = d.bill_version WHERE d.status <> 'reversed' AND f.status <> 'reversed' LIMIT ${CAP}`);
    return r.map((x: any) => ({ type: 'duplicate_record', key: `double-beneficiary:${x.trip_id}:${x.bill_version}`, summary: 'A trip has live earnings for both a driver and a fleet partner.', sourceType: 'trip', sourceId: x.trip_id, tripId: x.trip_id }));
  }
  private async settlementTotals(): Promise<Finding[]> {
    const r = await this.ds.query(`SELECT s.id, s.total_minor::text AS t, COALESCE(sum(i.amount_minor),0)::text AS items FROM settlements s LEFT JOIN settlement_items i ON i.settlement_id = s.id AND i.status = 'active' WHERE s.status IN ('approved','paid') GROUP BY s.id HAVING COALESCE(sum(i.amount_minor),0) <> s.total_minor LIMIT ${CAP}`);
    return r.map((x: any) => ({ type: 'amount_mismatch', key: `settlement-total:${x.id}`, summary: 'An approved settlement does not match its items.', sourceType: 'settlement', sourceId: x.id, details: { totalMinor: x.t, itemsMinor: x.items } }));
  }
  private async settledWithoutPayout(): Promise<Finding[]> {
    const out: Finding[] = [];
    for (const [tbl, link, kind] of [['driver_earnings', 'driver_earning_id', 'driver'], ['fleet_partner_earnings', 'fleet_partner_earning_id', 'fleet_partner']] as const) {
      const r = await this.ds.query(`SELECT e.id, e.trip_id FROM ${tbl} e WHERE e.status = 'settled' AND NOT EXISTS (SELECT 1 FROM payout_items i JOIN payouts p ON p.id = i.payout_id AND p.status = 'completed' WHERE i.${link} = e.id) LIMIT ${CAP}`);
      out.push(...r.map((x: any) => ({ type: 'orphaned_reservation', key: `settled-no-payout:${x.id}`, summary: 'An earning is settled but no completed payout covers it.', sourceType: `${kind}_earning`, sourceId: x.id, tripId: x.trip_id })));
    }
    return out;
  }
  private async orphanedReservations(): Promise<Finding[]> {
    const r = await this.ds.query(`SELECT DISTINCT p.id FROM payout_items i JOIN payouts p ON p.id = i.payout_id WHERE i.status = 'included' AND p.status IN ('failed','cancelled','rejected') LIMIT ${CAP}`);
    return r.map((x: any) => ({ type: 'orphaned_reservation', key: `orphan-reservation:${x.id}`, summary: 'A closed payout still holds reserved earnings.', sourceType: 'payout', sourceId: x.id }));
  }
  private async unknownPayouts(): Promise<Finding[]> {
    const r = await this.ds.query(`SELECT id FROM payouts WHERE status IN ('processing_unknown','reconciliation_required') LIMIT ${CAP}`);
    return r.map((x: any) => ({ type: 'unknown_provider_outcome', key: `payout-unknown:${x.id}`, summary: 'A payout outcome is unknown. It is never retried automatically.', sourceType: 'payout', sourceId: x.id }));
  }
  private async providerMismatch(): Promise<Finding[]> {
    const r = await this.ds.query(`SELECT p.id FROM payouts p JOIN payout_transactions t ON t.payout_id = p.id AND t.status = 'succeeded' WHERE p.status <> 'completed' LIMIT ${CAP}`);
    return r.map((x: any) => ({ type: 'provider_mismatch', key: `provider-success:${x.id}`, summary: 'The provider reported success but the payout is not completed.', sourceType: 'payout', sourceId: x.id }));
  }

  // ---- reads and resolution
  async runs(q: { page: number; limit: number }) {
    const total = Number((await this.ds.query(`SELECT count(*)::int n FROM financial_reconciliation_runs`))[0].n);
    const items = await this.ds.query(`SELECT id, run_type AS "runType", status, checks_run AS "checksRun", exceptions_raised AS "exceptionsRaised", summary, created_at AS "createdAt", completed_at AS "completedAt" FROM financial_reconciliation_runs ORDER BY created_at DESC LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`);
    return { total, items };
  }
  async exceptionList(q: { page: number; limit: number; status?: string; type?: string }) {
    const w = ['1=1']; const a: unknown[] = [];
    if (q.status) { a.push(q.status); w.push(`status = $${a.length}`); }
    if (q.type) { a.push(q.type); w.push(`exception_type = $${a.length}`); }
    const where = w.join(' AND ');
    const total = Number((await this.ds.query(`SELECT count(*)::int n FROM financial_exceptions WHERE ${where}`, a))[0].n);
    const items = await this.ds.query(`SELECT id, exception_type AS type, severity, status, summary, source_type AS "sourceType", source_id AS "sourceId", booking_id AS "bookingId", trip_id AS "tripId", details, created_at AS "createdAt", resolved_at AS "resolvedAt", resolution_note AS "resolutionNote", adjustment_ref AS "adjustmentRef" FROM financial_exceptions WHERE ${where} ORDER BY created_at DESC, id LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`, a);
    return { total, items };
  }
  /** Resolution records WHAT was done (and the reference of the audited adjustment); it changes no financial record itself. */
  async resolve(actor: string, id: string, d: { outcome: 'resolved' | 'dismissed' | 'under_review'; note: string; adjustmentRef?: string | null }, requestId: string | null) {
    return this.ds.transaction(async (m) => {
      const e = (await m.query(`SELECT id, status FROM financial_exceptions WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (!e) throw notFound('financial exception');
      if (['resolved', 'dismissed'].includes(e.status)) throw conflict('EXCEPTION_CLOSED', `the exception is already ${e.status}`);
      if (d.outcome === 'under_review') await m.query(`UPDATE financial_exceptions SET status = 'under_review' WHERE id = $1`, [id]);
      else await m.query(`UPDATE financial_exceptions SET status = $2, resolved_by = $3, resolved_at = now(), resolution_note = $4, adjustment_ref = $5 WHERE id = $1`, [id, d.outcome, actor, d.note, d.adjustmentRef ?? null]);
      await auditFinance(m, { actorUserId: actor, action: 'financial_exception.updated', entityType: 'financial_exception', entityId: id, before: { status: e.status }, after: { status: d.outcome }, reason: d.note, requestId });
      return { id, status: d.outcome };
    });
  }
}
