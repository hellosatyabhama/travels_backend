import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { paginate } from '../../../common/utils/pagination.util';
import { SensitiveDataService } from '../../../infrastructure/sensitive/sensitive-data.service';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { DriverEligibilityService } from '../../fleet/drivers/driver-eligibility.service';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { mapFleetDbError } from '../../fleet/fleet-db-errors';
import type { ApprovalStatus } from '../driver-rules';
import { allowedDriverActions, canApply, DRIVER_RULES } from '../driver-transitions';
import type { DriverAction } from '../driver-transitions';
import type { DriverCommitmentsDto, DriverDecisionResultDto, DriverDetailDto, DriverListDto, DriverListItemDto, DriverQueryDto } from './admin-driver.dto';

const like = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const SORT: Record<string, string> = { createdAt: 'dp.created_at', displayName: 'u.display_name', approvalStatus: 'dp.approval_status', licenceValidUntil: 'dp.licence_valid_until' };
const EVENT: Record<DriverAction, string> = { approve: 'fleet.driver.approved', reject: 'fleet.driver.rejected', request_changes: 'fleet.driver.changes_requested', suspend: 'fleet.driver.suspended', reinstate: 'fleet.driver.reinstated' };

const COLS = `dp.id, dp.user_id, u.display_name, u.status AS account_status, dp.approval_status, dp.eligibility_status, dp.eligibility_reason, dp.availability_status,
  dp.fleet_partner_id, COALESCE(fp.trade_name, fp.legal_name) AS partner_name, dp.licence_valid_until::text AS licence_valid_until, dp.created_at`;
const FROM = `FROM driver_profiles dp JOIN users u ON u.id = dp.user_id LEFT JOIN fleet_partners fp ON fp.id = dp.fleet_partner_id`;

/** Administrative driver registry and approval workflow (platform staff only; partner self-service is deferred, D-01). */
@Injectable()
export class AdminDriversService {
  constructor(
    private readonly ds: DataSource, private readonly audit: FleetAuditService, private readonly eligibility: DriverEligibilityService,
    private readonly sensitive: SensitiveDataService,
  ) {}

  async list(q: DriverQueryDto): Promise<DriverListDto> {
    const limit = Math.min(q.limit, 100);
    const where: string[] = ['dp.deleted_at IS NULL'];
    const vals: unknown[] = [];
    const bind = (v: unknown) => { vals.push(v); return `$${vals.length}`; };
    if (q.q) where.push(`u.display_name ILIKE ${bind(`%${like(q.q)}%`)}`);
    if (q.approvalStatus) where.push(`dp.approval_status = ${bind(q.approvalStatus)}`);
    if (q.eligibilityStatus) where.push(`dp.eligibility_status = ${bind(q.eligibilityStatus)}`);
    if (q.availabilityStatus) where.push(`dp.availability_status = ${bind(q.availabilityStatus)}`);
    if (q.partnerId) where.push(`dp.fleet_partner_id = ${bind(q.partnerId)}`);
    if (q.ownership === 'partner') where.push('dp.fleet_partner_id IS NOT NULL');
    if (q.ownership === 'platform') where.push('dp.fleet_partner_id IS NULL');
    if (q.documents) {
      const today = bind(this.eligibility.today());
      where.push(q.documents === 'compliant' ? `cardinality(fn_driver_blocking_gaps(dp.id, ${today}::date)) = 0` : `cardinality(fn_driver_blocking_gaps(dp.id, ${today}::date)) > 0`);
    }
    const dir = q.sortOrder === 'asc' ? 'ASC' : 'DESC';
    const total = Number((await this.ds.query(`SELECT count(*) AS n ${FROM} WHERE ${where.join(' AND ')}`, vals))[0].n);
    // Deterministic order: the chosen column, then the unique driver id.
    const rows = await this.ds.query(
      `SELECT ${COLS} ${FROM} WHERE ${where.join(' AND ')} ORDER BY ${SORT[q.sortBy ?? 'createdAt']} ${dir} NULLS LAST, dp.id ASC LIMIT ${bind(limit)} OFFSET ${bind((q.page - 1) * limit)}`, vals);
    return paginate(rows.map((r: any) => this.item(r)), total, q.page, limit) as DriverListDto;
  }

  /** Exact licence lookup through the keyed blind index. Audited; the number itself is never stored or logged. */
  async lookupByLicence(actor: AuthPrincipal, licenceNumber: string, ctx: ClientContext): Promise<DriverListItemDto> {
    const hash = this.sensitive.blindIndexForInput('driver_profile.licence_number', licenceNumber);
    const r = (await this.ds.query(`SELECT ${COLS} ${FROM} WHERE dp.licence_number_hash = $1 AND dp.deleted_at IS NULL`, [hash]))[0];
    await this.ds.transaction((m) => this.audit.record(m, { action: 'fleet.driver.licence_lookup', actorUserId: actor.userId, entityType: 'driver_profile', entityId: r?.id ?? '00000000-0000-0000-0000-000000000000', after: { matched: !!r }, ctx }));
    if (!r) throw new NotFoundException({ message: 'No driver matches', code: 'DRIVER_NOT_FOUND' });
    return this.item(r);
  }

  async get(id: string): Promise<DriverDetailDto> {
    const r = (await this.ds.query(
      `SELECT ${COLS}, dp.licence_number_last4, (dp.licence_number_hash IS NOT NULL) AS licence_present, dp.licence_class, dp.licence_issued_on::text AS licence_issued_on, dp.approved_at ${FROM}
        WHERE dp.id = $1 AND dp.deleted_at IS NULL`, [id]))[0];
    if (!r) throw new NotFoundException({ message: 'Driver not found', code: 'DRIVER_NOT_FOUND' });
    const ev = await this.eligibility.evaluate(this.ds, id);
    const today = this.eligibility.today();
    const docs = await this.ds.query(
      `SELECT dt.code, dt.name, dt.is_required, l.status AS latest_status, l.expires_on::text AS expires_on
         FROM document_types dt LEFT JOIN LATERAL (
           SELECT e.status, e.expires_on FROM (SELECT CASE WHEN dd.status = 'approved' AND dd.expires_on IS NOT NULL AND dd.expires_on < $2::date THEN 'expired' ELSE dd.status END AS status, dd.expires_on, dd.created_at
              FROM driver_documents dd WHERE dd.driver_id = $1 AND dd.document_type_id = dt.id AND dd.status IN ('approved','under_review','uploaded','rejected','expired')) e
           ORDER BY array_position(ARRAY['approved','under_review','uploaded','rejected','expired']::text[], e.status), e.created_at DESC LIMIT 1) l ON true
        WHERE dt.owner_type = 'driver' AND dt.status = 'active' ORDER BY dt.code`, [id, today]);
    const validUntil: string | null = r.licence_valid_until;
    return {
      ...this.item(r), accountStatus: r.account_status,
      licence: {
        present: !!r.licence_present, numberMasked: r.licence_present ? this.sensitive.mask('driver_profile.licence_number', { last4: r.licence_number_last4 ?? null, present: true }) : null,
        licenceClass: r.licence_class ?? null, issuedOn: r.licence_issued_on ?? null, validUntil, expired: !!validUntil && validUntil < today,
      },
      evaluation: { eligible: ev.eligible, blockers: ev.blockers, documentGaps: ev.documentGaps, evaluatedOn: ev.evaluatedOn },
      documents: docs.map((d: any) => ({ code: d.code, name: d.name, required: d.is_required, latestStatus: d.latest_status ?? null, expiresOn: d.expires_on ?? null })),
      commitments: await this.commitments(this.ds, id), approvedAt: r.approved_at ? new Date(r.approved_at).toISOString() : null,
      allowedActions: allowedDriverActions(r.approval_status as ApprovalStatus),
    };
  }

  // ───────── decisions ─────────
  async decide(actor: AuthPrincipal, id: string, action: DriverAction, reason: string | undefined, ctx: ClientContext): Promise<DriverDecisionResultDto> {
    const rule = DRIVER_RULES[action];
    if (rule.reasonRequired && !reason) throw new UnprocessableEntityException({ message: 'A reason is required for this action', code: 'REASON_REQUIRED' });
    try {
      return await this.ds.transaction(async (m) => {
        const d = await this.lock(m, id);
        if (!canApply(action, d.approval_status)) {
          throw new ConflictException({ message: `Cannot ${action.replace('_', ' ')} a driver whose approval is ${d.approval_status} (possible: ${allowedDriverActions(d.approval_status).join(', ') || 'none'})`, code: 'DRIVER_INVALID_TRANSITION' });
        }
        if (action === 'approve' || action === 'reinstate') await this.assertApprovable(m, id, action);
        await m.query(`INSERT INTO driver_status_history (driver_id, status_type, from_status, to_status, reason, changed_by) VALUES ($1,'approval',$2,$3,$4,$5)`, [id, d.approval_status, rule.to, reason ?? null, actor.userId]);
        // approval change + eligibility consequence in one statement (see DriverEligibilityService.recompute)
        const ev = await this.eligibility.recompute(m, id, { userId: actor.userId }, ctx, `approval_${action}`, { status: rule.to, grantedBy: actor.userId });
        await this.audit.record(m, { action: EVENT[action] as never, actorUserId: actor.userId, entityType: 'driver_profile', entityId: id, before: { approvalStatus: d.approval_status }, after: { approvalStatus: rule.to }, reason: reason ?? null, ctx });
        // The reason text stays in the audit trail: events carry state only.
        await this.audit.publish(m, EVENT[action], 'driver_profile', id, { driverId: id, fromStatus: d.approval_status, toStatus: rule.to, reasonProvided: !!reason });
        const st = (await m.query(`SELECT eligibility_status, eligibility_reason FROM driver_profiles WHERE id = $1`, [id]))[0];
        return {
          id, previousApprovalStatus: d.approval_status, approvalStatus: rule.to, eligibilityStatus: ev.eligible ? 'eligible' : 'ineligible', eligibilityReason: st.eligibility_reason ?? null,
          commitments: await this.commitments(m, id),
        };
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  async setPartner(actor: AuthPrincipal, id: string, partnerId: string | null, ctx: ClientContext): Promise<DriverDetailDto> {
    try {
      await this.ds.transaction(async (m) => {
        // lock order: partner -> driver
        if (partnerId) {
          const p = (await m.query(`SELECT approval_status FROM fleet_partners WHERE id = $1 AND deleted_at IS NULL FOR SHARE`, [partnerId]))[0];
          if (!p) throw new NotFoundException({ message: 'Fleet partner not found', code: 'PARTNER_NOT_FOUND' });
          if (p.approval_status === 'rejected') throw new ConflictException({ message: 'A rejected partner cannot receive drivers', code: 'PARTNER_REJECTED' });
        }
        const d = (await m.query(`SELECT id, fleet_partner_id FROM driver_profiles WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]))[0];
        if (!d) throw new NotFoundException({ message: 'Driver not found', code: 'DRIVER_NOT_FOUND' });
        if ((d.fleet_partner_id ?? null) === partnerId) return;
        const c = await this.commitments(m, id);
        if (c.liveBookingAssignments > 0 || c.standingVehicleAssignments > 0) {
          throw new ConflictException({ message: `The driver has ${c.liveBookingAssignments} live booking assignment(s) and ${c.standingVehicleAssignments} standing vehicle assignment(s); end them before changing the partner`, code: 'DRIVER_HAS_COMMITMENTS' });
        }
        await m.query(`UPDATE driver_profiles SET fleet_partner_id = $2 WHERE id = $1`, [id, partnerId]);
        await this.eligibility.recompute(m, id, { userId: actor.userId }, ctx, 'partner_changed');
        await this.audit.record(m, { action: 'fleet.driver.partner_changed', actorUserId: actor.userId, entityType: 'driver_profile', entityId: id, before: { hadPartner: d.fleet_partner_id !== null }, after: { hasPartner: partnerId !== null }, ctx });
        await this.audit.publish(m, 'fleet.driver.partner_changed', 'driver_profile', id, { driverId: id, fromPartnerId: d.fleet_partner_id ?? null, toPartnerId: partnerId });
      });
    } catch (e) { return mapFleetDbError(e); }
    return this.get(id);
  }

  // ───────── internals ─────────
  /** partner (FOR SHARE) -> driver (FOR UPDATE); retried by the caller when the partner changed in between. */
  private async lock(m: EntityManager, id: string): Promise<{ approval_status: ApprovalStatus; fleet_partner_id: string | null }> {
    const peek = (await m.query(`SELECT fleet_partner_id FROM driver_profiles WHERE id = $1 AND deleted_at IS NULL`, [id]))[0];
    if (!peek) throw new NotFoundException({ message: 'Driver not found', code: 'DRIVER_NOT_FOUND' });
    if (peek.fleet_partner_id) await m.query(`SELECT 1 FROM fleet_partners WHERE id = $1 FOR SHARE`, [peek.fleet_partner_id]);
    const d = (await m.query(`SELECT approval_status, fleet_partner_id FROM driver_profiles WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]))[0];
    if (!d) throw new NotFoundException({ message: 'Driver not found', code: 'DRIVER_NOT_FOUND' });
    if ((d.fleet_partner_id ?? null) !== (peek.fleet_partner_id ?? null)) throw new ConflictException({ message: 'The driver changed while it was being processed; retry', code: 'DRIVER_CHANGED_RETRY' });
    return d;
  }

  /** Approval prerequisites: everything the evaluator checks except the approval itself, plus profile completeness. */
  private async assertApprovable(m: EntityManager, id: string, action: DriverAction): Promise<void> {
    const ev = await this.eligibility.evaluate(m, id);
    const blockers = ev.blockers.filter((b) => b !== 'DRIVER_NOT_APPROVED');
    const name = (await m.query(`SELECT u.display_name FROM driver_profiles dp JOIN users u ON u.id = dp.user_id WHERE dp.id = $1`, [id]))[0]?.display_name;
    if (!name || String(name).trim().length < 2) blockers.push('PROFILE_INCOMPLETE');
    if (blockers.length) {
      const what = `${blockers.join(', ')}${ev.documentGaps.length ? `; documents: ${ev.documentGaps.join(', ')}` : ''}`;
      throw new UnprocessableEntityException({ message: `${action === 'reinstate' ? 'The driver does not currently meet the requirements to be reinstated' : 'The driver does not yet meet the approval requirements'} (${what})`, code: 'DRIVER_APPROVAL_BLOCKED' });
    }
  }

  async commitments(m: EntityManager | DataSource, id: string): Promise<DriverCommitmentsDto> {
    const r = (await m.query(
      `SELECT (SELECT count(*) FROM booking_assignments ba WHERE ba.driver_id = $1 AND ba.status IN ('offered','accepted') AND ba.ends_at > now()) AS live,
              (SELECT count(*) FROM driver_vehicle_assignments dva WHERE dva.driver_id = $1 AND dva.status = 'active' AND (dva.ends_at IS NULL OR dva.ends_at > now())) AS standing`, [id]))[0];
    return { liveBookingAssignments: Number(r.live), standingVehicleAssignments: Number(r.standing) };
  }

  private item(r: any): DriverListItemDto {
    return {
      id: r.id, userId: r.user_id, displayName: r.display_name ?? null, approvalStatus: r.approval_status, eligibilityStatus: r.eligibility_status, eligibilityReason: r.eligibility_reason ?? null,
      availabilityStatus: r.availability_status, partnerId: r.fleet_partner_id ?? null, partnerName: r.partner_name ?? null, licenceValidUntil: r.licence_valid_until ?? null, createdAt: new Date(r.created_at).toISOString(),
    };
  }
}

