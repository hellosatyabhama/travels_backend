import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { auditFinance, blocked, conflict, FINANCE_EVENTS, FinanceEvents, FinanceExceptions, minorIn, notFound, returnedRows } from '../finance/finance-support';
import { FinanceConfig } from '../finance/finance.config';
import { LedgerLine, LedgerService } from '../finance/ledger.service';
import { minorStr, percentOf } from '../finance/money';

export type Beneficiary = { type: 'driver'; driverId: string } | { type: 'fleet_partner'; fleetPartnerId: string };
type Policy = { ruleId: string; versionId: string; versionNumber: number; scope: string; commissionBps: number; flatFeeMinor: bigint };

/**
 * Resolves WHO is owed the earning of a completed trip, from the completed assignment (driver, vehicle) and the vehicle's owner at that time.
 * Exactly one beneficiary is returned, so a driver and a fleet partner can never both be owed the same trip.
 *  - driver_direct:      the assigned driver (a fleet vehicle's owner is settled with the driver outside this ledger)
 *  - owner_beneficiary:  the vehicle's fleet partner when it has one, otherwise the assigned driver
 * The model is a business decision (D-FIN-14): unset = no earning is created.
 */
export function resolveBeneficiary(model: 'driver_direct' | 'owner_beneficiary', a: { driverId: string; vehicleFleetPartnerId: string | null }): Beneficiary {
  if (model === 'owner_beneficiary' && a.vehicleFleetPartnerId) return { type: 'fleet_partner', fleetPartnerId: a.vehicleFleetPartnerId };
  return { type: 'driver', driverId: a.driverId };
}

/** commission = percentage part (explicit rounding) + flat fee, both from the published version; never more than the eligible gross. */
export function commissionOf(gross: bigint, p: { commissionBps: number; flatFeeMinor: bigint }, mode: 'half_up' | 'floor' | 'ceil'): bigint {
  const c = percentOf(gross, p.commissionBps, mode) + p.flatFeeMinor;
  return c > gross ? gross : c;
}

@Injectable()
export class EarningsService {
  constructor(private readonly ds: DataSource, private readonly cfg: FinanceConfig, private readonly ledger: LedgerService, private readonly events: FinanceEvents, private readonly exceptions: FinanceExceptions) {}

  // ---------------------------------------------------------------- commission policies
  async listRules() {
    return this.ds.query(`SELECT r.id, r.code, r.name, r.scope, r.status, r.driver_id AS "driverId", r.fleet_partner_id AS "fleetPartnerId", r.service_type_id AS "serviceTypeId",
      COALESCE((SELECT json_agg(json_build_object('id', v.id, 'versionNumber', v.version_number, 'status', v.status, 'commissionBps', v.commission_bps, 'flatFeeMinor', v.flat_fee_minor::text, 'effectiveFrom', v.effective_from, 'effectiveUntil', v.effective_until) ORDER BY v.version_number) FROM commission_versions v WHERE v.commission_rule_id = r.id), '[]'::json) AS versions
      FROM commission_rules r WHERE r.deleted_at IS NULL ORDER BY r.created_at DESC LIMIT 200`);
  }
  async createRule(actor: string, d: { code: string; name: string; scope: 'default' | 'fleet_partner' | 'driver'; fleetPartnerId?: string | null; driverId?: string | null; serviceTypeId?: string | null }, requestId: string | null) {
    return this.ds.transaction(async (m) => {
      let r: { id: string }[];
      try {
        r = await m.query(`INSERT INTO commission_rules (code, name, scope, fleet_partner_id, driver_id, service_type_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [d.code, d.name, d.scope, d.fleetPartnerId ?? null, d.driverId ?? null, d.serviceTypeId ?? null]);
      } catch (e: any) { if (/uq_commission_rules|ck_commission_rules_scope_matches/.test(String(e?.message))) throw blocked('COMMISSION_RULE_INVALID', 'the code is taken or the target does not match the scope'); throw e; }
      await auditFinance(m, { actorUserId: actor, action: 'commission.rule_created', entityType: 'commission_rule', entityId: r[0].id, after: { scope: d.scope }, requestId });
      return { id: r[0].id };
    });
  }
  async createVersion(actor: string, ruleId: string, d: { commissionBps: number; flatFeeMinor?: number | null; effectiveFrom: string; effectiveUntil?: string | null }, requestId: string | null) {
    return this.ds.transaction(async (m) => {
      if (!(await m.query(`SELECT 1 FROM commission_rules WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [ruleId])).length) throw notFound('commission rule');
      const r = (await m.query(`INSERT INTO commission_versions (commission_rule_id, version_number, commission_bps, flat_fee_minor, effective_from, effective_until) VALUES ($1,(SELECT COALESCE(max(version_number),0)+1 FROM commission_versions WHERE commission_rule_id = $1),$2,$3,$4,$5) RETURNING id, version_number`,
        [ruleId, d.commissionBps, minorIn(d.flatFeeMinor ?? 0).toString(), d.effectiveFrom, d.effectiveUntil ?? null]))[0];
      await auditFinance(m, { actorUserId: actor, action: 'commission.version_created', entityType: 'commission_version', entityId: r.id, after: { status: 'draft', commissionBps: d.commissionBps }, requestId });
      return { id: r.id, versionNumber: r.version_number };
    });
  }
  async publishVersion(actor: string, versionId: string, requestId: string | null) {
    return this.ds.transaction(async (m) => {
      const v = (await m.query(`SELECT id, status, commission_rule_id FROM commission_versions WHERE id = $1 FOR UPDATE`, [versionId]))[0];
      if (!v) throw notFound('commission version');
      if (v.status !== 'draft') throw conflict('COMMISSION_VERSION_NOT_DRAFT', `the version is ${v.status}`);
      try { await m.query(`UPDATE commission_versions SET status = 'published', published_at = now(), published_by = $2 WHERE id = $1`, [versionId, actor]); }
      catch (e: any) { if (/ex_commission_versions_no_overlap/.test(String(e?.message))) throw conflict('COMMISSION_OVERLAP', 'another published version of this rule covers part of the period'); throw e; }
      await m.query(`UPDATE commission_rules SET status = 'active' WHERE id = $1 AND status = 'draft'`, [v.commission_rule_id]);
      await auditFinance(m, { actorUserId: actor, action: 'commission.version_published', entityType: 'commission_version', entityId: versionId, before: { status: 'draft' }, after: { status: 'published' }, requestId });
      return { id: versionId, status: 'published' };
    });
  }

  /** Most specific published version effective at `at`: a driver rule, then a fleet-partner rule, then the default; a rule limited to the booking's service type beats an unrestricted one. */
  private async policyFor(m: EntityManager, at: Date, driverId: string, fleetPartnerId: string | null, serviceTypeId: string): Promise<Policy | null> {
    const r = await m.query(
      `SELECT r.id AS rule_id, v.id AS version_id, v.version_number, r.scope, v.commission_bps, COALESCE(v.flat_fee_minor, 0)::text AS flat
         FROM commission_rules r JOIN commission_versions v ON v.commission_rule_id = r.id AND v.status = 'published' AND v.validity @> $1::timestamptz
        WHERE r.deleted_at IS NULL AND r.status = 'active' AND (r.service_type_id IS NULL OR r.service_type_id = $4)
          AND ((r.scope = 'driver' AND r.driver_id = $2) OR (r.scope = 'fleet_partner' AND r.fleet_partner_id = $3) OR r.scope = 'default')
        ORDER BY CASE r.scope WHEN 'driver' THEN 1 WHEN 'fleet_partner' THEN 2 ELSE 3 END, (r.service_type_id IS NULL), v.version_number DESC LIMIT 1`, [at, driverId, fleetPartnerId, serviceTypeId]);
    if (!r[0]) return null;
    return { ruleId: r[0].rule_id, versionId: r[0].version_id, versionNumber: r[0].version_number, scope: r[0].scope, commissionBps: r[0].commission_bps, flatFeeMinor: BigInt(r[0].flat) };
  }

  // ---------------------------------------------------------------- recognition
  /** Recognises the earning of a completed trip's latest bill. Idempotent; blocked (and recorded as a financial exception) when a required decision or policy is missing. */
  async recognize(actor: string | null, tripId: string, requestId: string | null): Promise<{ earningId: string; beneficiary: 'driver' | 'fleet_partner'; created: boolean }> {
    if (!this.cfg.earningsEnabled) throw blocked('FINANCE_EARNINGS_DISABLED', 'earnings recognition is not enabled (FINANCE_EARNINGS_ENABLED)');
    const model = this.cfg.compensationModel; const basis = this.cfg.commissionBasis; const mode = this.cfg.roundingMode;
    const need = async (type: string, key: string, what: string, code: string): Promise<never> => {
      const x = await this.exceptions.raise({ type, dedupeKey: `earning:${key}:${tripId}`, summary: `${what} is not configured; the earning of this trip was not created.`, tripId, sourceType: 'trip', sourceId: tripId });
      throw blocked(code, `${what} is not configured (financial exception ${x.id})`);
    };
    if (!model) await need('compensation_model_unconfigured', 'model', 'The compensation model (FINANCE_COMPENSATION_MODEL, D-FIN-14)', 'COMPENSATION_MODEL_UNCONFIGURED');
    if (!basis) await need('other', 'basis', 'The commission basis (FINANCE_COMMISSION_BASIS, D-FIN-15)', 'COMMISSION_BASIS_UNCONFIGURED');
    if (!mode) await need('rounding_policy_unconfigured', 'rounding', 'The rounding policy (FINANCE_ROUNDING_MODE, D-FIN-11)', 'ROUNDING_POLICY_UNCONFIGURED');

    let missing: { type: string; summary: string; code: string } | null = null;
    const out = await this.ds.transaction(async (m) => {
      await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`earning:${tripId}`]);
      const c = (await m.query(
        `SELECT c.id, c.bill_version, c.final_fare_minor, c.extra_charges_minor, c.completed_at, t.booking_id, t.trip_status, t.current_assignment_id, b.booking_status, b.tax_minor, b.currency, b.service_type_id
           FROM trip_completion_records c JOIN trips t ON t.id = c.trip_id JOIN bookings b ON b.id = t.booking_id WHERE c.trip_id = $1 ORDER BY c.bill_version DESC LIMIT 1`, [tripId]))[0];
      if (!c) throw blocked('TRIP_NOT_COMPLETED', 'the trip has no completed bill');
      if (c.trip_status !== 'completed') throw blocked('TRIP_NOT_COMPLETED', `the trip is ${c.trip_status}`);
      const dup = (await m.query(`SELECT id, 'driver' AS k FROM driver_earnings WHERE trip_id = $1 AND bill_version = $2 UNION ALL SELECT id, 'fleet_partner' FROM fleet_partner_earnings WHERE trip_id = $1 AND bill_version = $2`, [tripId, c.bill_version]))[0];
      if (dup) return { earningId: dup.id as string, beneficiary: dup.k as 'driver' | 'fleet_partner', created: false };
      const a = (await m.query(`SELECT a.id, a.driver_id, a.vehicle_id, v.fleet_partner_id FROM booking_assignments a JOIN vehicles v ON v.id = a.vehicle_id WHERE a.id = $1 AND a.status = 'completed'`, [c.current_assignment_id]))[0];
      if (!a) { missing = { type: 'beneficiary_unresolved', summary: 'The completed trip has no completed assignment to resolve the beneficiary from.', code: 'BENEFICIARY_UNRESOLVED' }; return null; }
      const ben = resolveBeneficiary(model!, { driverId: a.driver_id, vehicleFleetPartnerId: a.fleet_partner_id });
      const bill = BigInt(c.final_fare_minor) + BigInt(c.extra_charges_minor);
      const gross = basis === 'final_fare_excluding_tax' ? bill - BigInt(c.tax_minor) : bill;
      if (gross <= 0n) throw blocked('NOTHING_TO_EARN', 'the eligible amount is zero or negative');
      const pol = await this.policyFor(m, new Date(c.completed_at), a.driver_id, a.fleet_partner_id, c.service_type_id);
      if (!pol) { missing = { type: 'missing_commission_policy', summary: 'No published commission policy applies to this trip.', code: 'COMMISSION_POLICY_MISSING' }; return null; }
      const commission = commissionOf(gross, pol, mode!); const net = gross - commission;
      const policySnapshot = { ruleId: pol.ruleId, versionId: pol.versionId, versionNumber: pol.versionNumber, scope: pol.scope, commissionBps: pol.commissionBps, flatFeeMinor: minorStr(pol.flatFeeMinor), basis, rounding: mode, billVersion: c.bill_version, grossMinor: minorStr(gross), excluded: basis === 'final_fare_excluding_tax' ? ['tax'] : [], calculatedAt: new Date().toISOString() };
      const benSnapshot = { model, beneficiaryType: ben.type, driverId: a.driver_id, vehicleId: a.vehicle_id, fleetPartnerId: a.fleet_partner_id, assignmentId: a.id };
      let id: string;
      if (ben.type === 'driver') {
        id = (await m.query(`INSERT INTO driver_earnings (driver_id, trip_id, trip_completion_id, commission_version_id, bill_version, currency, gross_fare_minor, commission_minor, net_earning_minor, status, earned_at, policy_snapshot, beneficiary_snapshot)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10,$11::jsonb,$12::jsonb) RETURNING id`, [ben.driverId, tripId, c.id, pol.versionId, c.bill_version, c.currency, gross.toString(), commission.toString(), net.toString(), c.completed_at, JSON.stringify(policySnapshot), JSON.stringify(benSnapshot)]))[0].id;
      } else {
        id = (await m.query(`INSERT INTO fleet_partner_earnings (fleet_partner_id, trip_id, commission_version_id, bill_version, currency, gross_fare_minor, commission_minor, net_earning_minor, status, earned_at, policy_snapshot, beneficiary_snapshot)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9,$10::jsonb,$11::jsonb) RETURNING id`, [ben.fleetPartnerId, tripId, pol.versionId, c.bill_version, c.currency, gross.toString(), commission.toString(), net.toString(), c.completed_at, JSON.stringify(policySnapshot), JSON.stringify(benSnapshot)]))[0].id;
      }
      if (this.cfg.ledgerPostingEnabled) {
        const j = await this.ledger.post(m, {
          classification: 'earning_recognition', sourceType: ben.type === 'driver' ? 'driver_earning' : 'fleet_partner_earning', sourceId: id, currency: c.currency, effectiveAt: new Date(c.completed_at), idempotencyKey: `earning:${id}`, actorUserId: actor,
          lines: ([
            { account: { type: 'platform' }, direction: 'debit', amountMinor: gross, entryType: 'trip_earning', tripId, bookingId: c.booking_id, billVersion: c.bill_version },
            { account: ben.type === 'driver' ? { type: 'driver', id: ben.driverId } : { type: 'fleet_partner', id: ben.fleetPartnerId }, direction: 'credit', amountMinor: net, entryType: 'trip_earning', tripId, bookingId: c.booking_id, billVersion: c.bill_version },
            ...(commission > 0n ? [{ account: { type: 'platform' as const }, direction: 'credit' as const, amountMinor: commission, entryType: 'commission' as const, tripId, bookingId: c.booking_id, billVersion: c.bill_version }] : []),
          ] as LedgerLine[]).filter((l) => l.amountMinor > 0n),
        });
        await m.query(`UPDATE ${ben.type === 'driver' ? 'driver_earnings' : 'fleet_partner_earnings'} SET journal_id = $2 WHERE id = $1`, [id, j.journalId]);
      }
      await auditFinance(m, { actorUserId: actor, action: 'earning.recognized', entityType: ben.type === 'driver' ? 'driver_earning' : 'fleet_partner_earning', entityId: id, after: { status: 'pending', netMinor: minorStr(net) }, requestId });
      await this.events.publish(m, FINANCE_EVENTS.earningRecognized, ben.type === 'driver' ? 'driver_earning' : 'fleet_partner_earning', id, { status: 'pending' });
      return { earningId: id, beneficiary: ben.type, created: true };
    });
    if (!out) {
      const miss = missing as { type: string; summary: string; code: string } | null;
      const x = await this.exceptions.raise({ type: miss?.type ?? 'other', dedupeKey: `earning:${miss?.type}:${tripId}`, summary: miss?.summary ?? 'earning blocked', tripId, sourceType: 'trip', sourceId: tripId });
      throw blocked(miss?.code ?? 'EARNING_BLOCKED', `${miss?.summary} (financial exception ${x.id})`);
    }
    return out;
  }

  /** pending -> available once the hold has passed and no refund is open on the booking. With no configured hold nothing is ever released (D-FIN-16). */
  async releaseAvailable(actor: string | null, limit = 200): Promise<{ released: number; heldBack: number }> {
    const hold = this.cfg.earningHoldHours;
    if (hold === null) throw blocked('EARNING_HOLD_UNCONFIGURED', 'the earning hold period is not configured (FINANCE_EARNING_HOLD_HOURS, D-FIN-16)');
    let released = 0;
    for (const [tbl, tripCol] of [['driver_earnings', 'trip_id'], ['fleet_partner_earnings', 'trip_id']] as const) {
      const rows = returnedRows<{ id: string }>(await this.ds.query(
        `UPDATE ${tbl} e SET status = 'available' WHERE e.id IN (
           SELECT x.id FROM ${tbl} x JOIN trips t ON t.id = x.${tripCol}
            WHERE x.status = 'pending' AND x.earned_at <= now() - make_interval(hours => $1::int)
              AND NOT EXISTS (SELECT 1 FROM refunds r WHERE r.booking_id = t.booking_id AND r.status IN ('requested','approved','processing'))
              AND NOT EXISTS (SELECT 1 FROM refunds r JOIN refund_transactions rt ON rt.refund_id = r.id AND rt.status = 'succeeded' WHERE r.booking_id = t.booking_id)
            ORDER BY x.earned_at LIMIT $2 FOR UPDATE SKIP LOCKED) RETURNING e.id`, [hold, limit]));
      released += rows.length;
    }
    return { released, heldBack: 0 };
  }

  /** Reversal of an earning that has not been settled. A settled earning is never silently clawed back (D-FIN-21): that raises a financial exception instead. */
  async reverse(actor: string, kind: 'driver' | 'fleet_partner', id: string, reason: string, requestId: string | null) {
    const tbl = kind === 'driver' ? 'driver_earnings' : 'fleet_partner_earnings';
    const done = await this.ds.transaction(async (m) => {
      const e = (await m.query(`SELECT id, status, journal_id, reversal_journal_id, trip_id FROM ${tbl} WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (!e) throw notFound('earning');
      if (e.status === 'settled') return { settled: true as const, tripId: e.trip_id as string };
      if (e.status === 'reversed') throw conflict('EARNING_ALREADY_REVERSED', 'the earning is already reversed');
      if ((await m.query(`SELECT 1 FROM settlement_items WHERE ${kind === 'driver' ? 'driver_earning_id' : 'fleet_partner_earning_id'} = $1 AND status = 'active'`, [id])).length) throw conflict('EARNING_IN_SETTLEMENT', 'the earning is part of an active settlement; cancel the settlement first');
      let rj: string | null = null;
      if (e.journal_id) rj = (await this.ledger.reverse(m, e.journal_id, { classification: 'earning_reversal', idempotencyKey: `earning-reversal:${id}`, actorUserId: actor, reason })).journalId;
      await m.query(`UPDATE ${tbl} SET status = 'reversed', reversal_journal_id = $2 WHERE id = $1`, [id, rj]);
      await auditFinance(m, { actorUserId: actor, action: 'earning.reversed', entityType: kind === 'driver' ? 'driver_earning' : 'fleet_partner_earning', entityId: id, before: { status: e.status }, after: { status: 'reversed' }, reason, requestId });
      return { settled: false as const };
    });
    if (done.settled) {
      const x = await this.exceptions.raise({ type: 'post_settlement_refund', dedupeKey: `reverse-settled:${id}`, summary: 'A settled earning was asked to be reversed; recovery needs an approved policy.', tripId: done.tripId, sourceType: kind === 'driver' ? 'driver_earning' : 'fleet_partner_earning', sourceId: id });
      throw blocked('SETTLED_EARNING_RECOVERY_BLOCKED', `the earning is already settled; recovery is not automated (financial exception ${x.id}, D-FIN-21)`);
    }
    return { id, status: 'reversed' };
  }

  // ---------------------------------------------------------------- reads
  /** Balances of one beneficiary, derived from the earnings themselves (no mutable balance column). */
  async balances(kind: 'driver' | 'fleet_partner', ownerId: string) {
    const tbl = kind === 'driver' ? 'driver_earnings' : 'fleet_partner_earnings'; const owner = kind === 'driver' ? 'driver_id' : 'fleet_partner_id'; const link = kind === 'driver' ? 'driver_earning_id' : 'fleet_partner_earning_id';
    const r = (await this.ds.query(
      `SELECT COALESCE(sum(e.net_earning_minor) FILTER (WHERE e.status = 'pending'), 0)::text AS pending,
              COALESCE(sum(e.net_earning_minor) FILTER (WHERE e.status = 'on_hold'), 0)::text AS on_hold,
              COALESCE(sum(e.net_earning_minor) FILTER (WHERE e.status = 'available' AND s.id IS NULL), 0)::text AS available,
              COALESCE(sum(e.net_earning_minor) FILTER (WHERE e.status = 'available' AND s.id IS NOT NULL), 0)::text AS reserved,
              COALESCE(sum(e.net_earning_minor) FILTER (WHERE e.status = 'settled'), 0)::text AS paid,
              COUNT(*)::int AS trips
         FROM ${tbl} e LEFT JOIN settlement_items s ON s.${link} = e.id AND s.status = 'active' WHERE e.${owner} = $1`, [ownerId]))[0];
    return { currency: 'INR', pendingMinor: r.pending, onHoldMinor: r.on_hold, availableMinor: r.available, reservedMinor: r.reserved, paidMinor: r.paid, earnings: r.trips,
      notes: ['available = earned, past the hold, not in any settlement; reserved = inside an active settlement or payout; paid = settled by a completed payout.'] };
  }
  async list(kind: 'driver' | 'fleet_partner', ownerId: string, q: { page: number; limit: number; status?: string; vehicleId?: string }) {
    const tbl = kind === 'driver' ? 'driver_earnings' : 'fleet_partner_earnings'; const owner = kind === 'driver' ? 'driver_id' : 'fleet_partner_id';
    const w = [`e.${owner} = $1`]; const a: unknown[] = [ownerId];
    if (q.status) { a.push(q.status); w.push(`e.status = $${a.length}`); }
    if (q.vehicleId) { a.push(q.vehicleId); w.push(`e.beneficiary_snapshot ->> 'vehicleId' = $${a.length}`); }
    const where = w.join(' AND ');
    const total = Number((await this.ds.query(`SELECT count(*)::int n FROM ${tbl} e WHERE ${where}`, a))[0].n);
    const items = await this.ds.query(`SELECT e.id, e.trip_id AS "tripId", e.bill_version AS "billVersion", e.currency, e.gross_fare_minor::text AS "grossMinor", e.commission_minor::text AS "commissionMinor", e.adjustments_minor::text AS "adjustmentsMinor", e.net_earning_minor::text AS "netMinor", e.status, e.earned_at AS "earnedAt", e.beneficiary_snapshot ->> 'vehicleId' AS "vehicleId" FROM ${tbl} e WHERE ${where} ORDER BY e.earned_at DESC, e.id LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`, a);
    return { total, items };
  }
  /** Earnings statement for a period: totals by status plus the lines, bounded to 500 lines. */
  async statement(kind: 'driver' | 'fleet_partner', ownerId: string, from: Date, to: Date) {
    const tbl = kind === 'driver' ? 'driver_earnings' : 'fleet_partner_earnings'; const owner = kind === 'driver' ? 'driver_id' : 'fleet_partner_id';
    const totals = await this.ds.query(`SELECT status, count(*)::int AS trips, COALESCE(sum(gross_fare_minor),0)::text AS "grossMinor", COALESCE(sum(commission_minor),0)::text AS "commissionMinor", COALESCE(sum(net_earning_minor),0)::text AS "netMinor" FROM ${tbl} WHERE ${owner} = $1 AND earned_at >= $2 AND earned_at < $3 GROUP BY status ORDER BY status`, [ownerId, from, to]);
    const lines = await this.ds.query(`SELECT id, trip_id AS "tripId", earned_at AS "earnedAt", status, gross_fare_minor::text AS "grossMinor", commission_minor::text AS "commissionMinor", net_earning_minor::text AS "netMinor" FROM ${tbl} WHERE ${owner} = $1 AND earned_at >= $2 AND earned_at < $3 ORDER BY earned_at LIMIT 500`, [ownerId, from, to]);
    return { from: from.toISOString(), to: to.toISOString(), totals, lines, truncated: lines.length === 500 };
  }
  /** Vehicle-wise totals from the immutable beneficiary snapshot (never from the vehicle's CURRENT owner). */
  async byVehicle(partnerId: string) {
    return this.ds.query(`SELECT beneficiary_snapshot ->> 'vehicleId' AS "vehicleId", count(*)::int AS trips, COALESCE(sum(gross_fare_minor),0)::text AS "grossMinor", COALESCE(sum(commission_minor),0)::text AS "commissionMinor",
      COALESCE(sum(net_earning_minor) FILTER (WHERE status <> 'reversed'),0)::text AS "netMinor" FROM fleet_partner_earnings WHERE fleet_partner_id = $1 GROUP BY 1 ORDER BY 1 LIMIT 500`, [partnerId]);
  }
  async adminList(q: { page: number; limit: number; status?: string; kind?: 'driver' | 'fleet_partner' }) {
    const kind = q.kind ?? 'driver'; const tbl = kind === 'driver' ? 'driver_earnings' : 'fleet_partner_earnings'; const owner = kind === 'driver' ? 'driver_id' : 'fleet_partner_id';
    const a: unknown[] = []; let w = '1=1'; if (q.status) { a.push(q.status); w += ` AND status = $1`; }
    const total = Number((await this.ds.query(`SELECT count(*)::int n FROM ${tbl} WHERE ${w}`, a))[0].n);
    const items = await this.ds.query(`SELECT id, ${owner} AS "beneficiaryId", trip_id AS "tripId", bill_version AS "billVersion", gross_fare_minor::text AS "grossMinor", commission_minor::text AS "commissionMinor", net_earning_minor::text AS "netMinor", status, earned_at AS "earnedAt", (journal_id IS NOT NULL) AS "posted" FROM ${tbl} WHERE ${w} ORDER BY earned_at DESC, id LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`, a);
    return { total, items };
  }
}
