import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { auditFinance, blocked, conflict, FINANCE_EVENTS, FinanceEvents, notFound, requirePayoutLimits, returnedRows } from '../finance/finance-support';
import { FinanceConfig } from '../finance/finance.config';
import { minorStr } from '../finance/money';
import type { Owner } from './destinations.service';

const COLS = `s.id, s.settlement_reference AS reference, s.driver_id AS "driverId", s.fleet_partner_id AS "fleetPartnerId", s.currency, s.status, s.total_minor::text AS "totalMinor", s.item_count AS "itemCount", s.created_at AS "createdAt", s.approved_at AS "approvedAt", s.closed_reason AS "closedReason"`;

/**
 * Settlement = the set of AVAILABLE earnings of one beneficiary that is proposed for payment. Generation is explicit (a staff action, behind FINANCE_SETTLEMENT_ENABLED):
 * there is no schedule because no frequency has been approved (D-FIN-16). Approval is maker-checker (the approver is never the creator; the database checks it) and
 * freezes the amount. Items are only ever added while the settlement is a draft; an earning can sit in one ACTIVE settlement only (partial unique indexes).
 */
@Injectable()
export class SettlementsService {
  constructor(private readonly ds: DataSource, private readonly cfg: FinanceConfig, private readonly events: FinanceEvents) {}

  async generate(actor: string, o: Owner, requestId: string | null) {
    if (!this.cfg.settlementEnabled) throw blocked('FINANCE_SETTLEMENT_DISABLED', 'settlement generation is not enabled (FINANCE_SETTLEMENT_ENABLED)');
    const { min } = requirePayoutLimits(this.cfg);
    const earn = o.kind === 'driver' ? 'driver_earnings' : 'fleet_partner_earnings';
    const col = o.kind === 'driver' ? 'driver_id' : 'fleet_partner_id';
    const link = o.kind === 'driver' ? 'driver_earning_id' : 'fleet_partner_earning_id';
    return this.ds.transaction(async (m) => {
      const ok = o.kind === 'driver'
        ? (await m.query(`SELECT 1 FROM driver_profiles WHERE id = $1 AND approval_status = 'approved' AND deleted_at IS NULL`, [o.id])).length
        : (await m.query(`SELECT 1 FROM fleet_partners WHERE id = $1 AND approval_status = 'approved' AND deleted_at IS NULL`, [o.id])).length;
      if (!ok) throw blocked('BENEFICIARY_NOT_ELIGIBLE', 'the beneficiary is not approved');
      // one beneficiary generates one settlement at a time
      await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`settlement:${o.id}`]);
      const rows: { id: string; net: string }[] = await m.query(
        `SELECT e.id, e.net_earning_minor::text AS net FROM ${earn} e
          WHERE e.${col} = $1 AND e.status = 'available' AND e.currency = 'INR' AND e.net_earning_minor > 0
            AND NOT EXISTS (SELECT 1 FROM settlement_items s WHERE s.${link} = e.id AND s.status = 'active')
          ORDER BY e.earned_at, e.id LIMIT 500 FOR UPDATE SKIP LOCKED`, [o.id]);
      if (!rows.length) throw blocked('NOTHING_TO_SETTLE', 'there are no available earnings to settle');
      const total = rows.reduce((a, r) => a + BigInt(r.net), 0n);
      if (total < min) throw blocked('BELOW_MINIMUM_PAYOUT', 'the available amount is below the configured minimum payout');
      const s = (await m.query(`INSERT INTO settlements (${col}, currency, status, total_minor, item_count, created_by) VALUES ($1,'INR','draft',$2,$3,$4) RETURNING id, settlement_reference`, [o.id, total.toString(), rows.length, actor]))[0];
      for (const r of rows) await m.query(`INSERT INTO settlement_items (settlement_id, ${link}, amount_minor) VALUES ($1,$2,$3)`, [s.id, r.id, r.net]);
      await auditFinance(m, { actorUserId: actor, action: 'settlement.generated', entityType: 'settlement', entityId: s.id, after: { status: 'draft', totalMinor: minorStr(total), items: rows.length }, requestId });
      return { id: s.id as string, reference: s.settlement_reference as string, status: 'draft', totalMinor: minorStr(total), itemCount: rows.length };
    });
  }

  /** Approval freezes the amount. The creator cannot approve (database CHECK + here for a clean error). The database also re-adds the items and refuses a mismatch. */
  async approve(actor: string, id: string, requestId: string | null) {
    return this.ds.transaction(async (m) => {
      const s = (await m.query(`SELECT id, status, created_by FROM settlements WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (!s) throw notFound('settlement');
      if (s.created_by === actor) throw blocked('MAKER_CHECKER', 'a settlement cannot be approved by the person who generated it');
      if (s.status !== 'draft') throw conflict('SETTLEMENT_NOT_DRAFT', `the settlement is ${s.status}`);
      await m.query(`UPDATE settlements SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`, [id, actor]);
      await auditFinance(m, { actorUserId: actor, action: 'settlement.approved', entityType: 'settlement', entityId: id, before: { status: 'draft' }, after: { status: 'approved' }, requestId });
      await this.events.publish(m, FINANCE_EVENTS.settlementApproved, 'settlement', id, { status: 'approved' });
      return { id, status: 'approved' };
    });
  }
  async reject(actor: string, id: string, reason: string, requestId: string | null) { return this.close(actor, id, 'draft', 'rejected', reason, requestId); }
  async cancel(actor: string, id: string, reason: string, requestId: string | null) { return this.close(actor, id, 'approved', 'cancelled', reason, requestId); }
  private async close(actor: string, id: string, from: 'draft' | 'approved', to: 'rejected' | 'cancelled', reason: string, requestId: string | null) {
    return this.ds.transaction(async (m) => {
      let r: { id: string }[];
      try { r = returnedRows<{ id: string }>(await m.query(`UPDATE settlements SET status = $3, closed_reason = $4 WHERE id = $1 AND status = $2 RETURNING id`, [id, from, to, reason])); }
      catch (e: any) { if (/live payout/.test(String(e?.message))) throw conflict('SETTLEMENT_HAS_PAYOUT', 'the settlement has a live payout; cancel the payout first'); throw e; }
      if (!r.length) { if (!(await m.query(`SELECT 1 FROM settlements WHERE id = $1`, [id])).length) throw notFound('settlement'); throw conflict('SETTLEMENT_STATE', `only a ${from} settlement can be ${to}`); }
      await auditFinance(m, { actorUserId: actor, action: `settlement.${to}`, entityType: 'settlement', entityId: id, before: { status: from }, after: { status: to }, reason, requestId });
      return { id, status: to };
    });
  }

  async list(q: { page: number; limit: number; status?: string }, o?: Owner) {
    const w = ['1=1']; const a: unknown[] = [];
    if (o) { a.push(o.id); w.push(`s.${o.kind === 'driver' ? 'driver_id' : 'fleet_partner_id'} = $${a.length}`); }
    if (q.status) { a.push(q.status); w.push(`s.status = $${a.length}`); }
    const where = w.join(' AND ');
    const total = Number((await this.ds.query(`SELECT count(*)::int n FROM settlements s WHERE ${where}`, a))[0].n);
    const items = await this.ds.query(`SELECT ${COLS} FROM settlements s WHERE ${where} ORDER BY s.created_at DESC, s.id LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`, a);
    return { total, items };
  }
  async detail(id: string, o?: Owner) {
    const a: unknown[] = [id]; let w = 's.id = $1'; if (o) { a.push(o.id); w += ` AND s.${o.kind === 'driver' ? 'driver_id' : 'fleet_partner_id'} = $2`; }
    const s = (await this.ds.query(`SELECT ${COLS} FROM settlements s WHERE ${w}`, a))[0];
    if (!s) throw notFound('settlement');
    const items = await this.ds.query(`SELECT COALESCE(driver_earning_id, fleet_partner_earning_id) AS "earningId", amount_minor::text AS "amountMinor", status FROM settlement_items WHERE settlement_id = $1 ORDER BY created_at, id`, [id]);
    return { ...s, items };
  }
}
