import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { returnedRows } from '../../auth/crypto/db-rows';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { mapFleetDbError } from '../../fleet/fleet-db-errors';
import { normaliseLicenceClass } from '../driver-rules';
import type { CreateLicenceRuleDto, LicenceRuleDto } from './driver-vehicle.dto';

const dto = (r: any): LicenceRuleDto => ({
  id: r.id, licenceClass: r.licence_class, vehicleClass: r.vehicle_class, status: r.status, effectiveFrom: r.effective_from, effectiveUntil: r.effective_until ?? null,
  sourceReference: r.source_reference ?? null, approvedBy: r.approved_by ?? null,
});
const COLS = `id, licence_class, vehicle_class, status, effective_from::text AS effective_from, effective_until::text AS effective_until, source_reference, approved_by`;

/**
 * D-30: configurable licence-class to vehicle-class compatibility. Rules are created as drafts, take effect only when ACTIVATED by an
 * approver and are never seeded: until the business approves a mapping, compatibility cannot be established and assignments are refused.
 * The one-active-rule-per-pair-and-period exclusion constraint prevents ambiguous configuration.
 */
@Injectable()
export class LicenceRulesService {
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService) {}

  async list(): Promise<{ items: LicenceRuleDto[] }> {
    return { items: (await this.ds.query(`SELECT ${COLS} FROM licence_vehicle_class_rules ORDER BY licence_class, vehicle_class, effective_from DESC, id LIMIT 500`)).map(dto) };
  }

  async create(actor: AuthPrincipal, d: CreateLicenceRuleDto, ctx: ClientContext): Promise<LicenceRuleDto> {
    const cls = normaliseLicenceClass(d.licenceClass);
    if (!cls) throw new UnprocessableEntityException({ message: 'LICENCE_CLASS_INVALID: the licence class is empty', code: 'LICENCE_CLASS_INVALID' });
    if (d.effectiveFrom && d.effectiveUntil && d.effectiveUntil < d.effectiveFrom) throw new UnprocessableEntityException({ message: 'RULE_WINDOW_INVALID: effectiveUntil is before effectiveFrom', code: 'RULE_WINDOW_INVALID' });
    try {
      return await this.ds.transaction(async (m) => {
        const r = (await m.query(
          `INSERT INTO licence_vehicle_class_rules (licence_class, vehicle_class, effective_from, effective_until, source_reference)
           VALUES ($1,$2,COALESCE($3::date, CURRENT_DATE),$4::date,$5) RETURNING ${COLS}`, [cls, d.vehicleClass, d.effectiveFrom ?? null, d.effectiveUntil ?? null, d.sourceReference ?? null]))[0];
        await this.audit.record(m, { action: 'fleet.licence_rule.created', actorUserId: actor.userId, entityType: 'licence_vehicle_class_rule', entityId: r.id, after: { vehicleClass: d.vehicleClass, status: 'draft' }, ctx });
        return dto(r);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  async activate(actor: AuthPrincipal, id: string, ctx: ClientContext): Promise<LicenceRuleDto> {
    try {
      return await this.ds.transaction(async (m) => {
        const cur = (await m.query(`SELECT status FROM licence_vehicle_class_rules WHERE id = $1 FOR UPDATE`, [id]))[0];
        if (!cur) throw new NotFoundException({ message: 'Rule not found', code: 'RULE_NOT_FOUND' });
        if (cur.status !== 'draft') throw new ConflictException({ message: `RULE_NOT_DRAFT: only a draft rule can be activated (this one is ${cur.status})`, code: 'RULE_NOT_DRAFT' });
        const r = returnedRows<any>(await m.query(`UPDATE licence_vehicle_class_rules SET status = 'active', approved_by = $2, approved_at = now() WHERE id = $1 RETURNING ${COLS}`, [id, actor.userId]))[0];
        await this.audit.record(m, { action: 'fleet.licence_rule.activated', actorUserId: actor.userId, entityType: 'licence_vehicle_class_rule', entityId: id, before: { status: 'draft' }, after: { status: 'active' }, ctx });
        return dto(r);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  async retire(actor: AuthPrincipal, id: string, reason: string, ctx: ClientContext): Promise<LicenceRuleDto> {
    return this.ds.transaction(async (m) => {
      const cur = (await m.query(`SELECT status FROM licence_vehicle_class_rules WHERE id = $1 FOR UPDATE`, [id]))[0];
      if (!cur) throw new NotFoundException({ message: 'Rule not found', code: 'RULE_NOT_FOUND' });
      if (cur.status === 'retired') throw new ConflictException({ message: 'RULE_ALREADY_RETIRED: the rule is already retired', code: 'RULE_ALREADY_RETIRED' });
      const r = returnedRows<any>(await m.query(`UPDATE licence_vehicle_class_rules SET status = 'retired' WHERE id = $1 RETURNING ${COLS}`, [id]))[0];
      // retiring a rule never ends an existing assignment: it only stops NEW pairings that depended on it
      await this.audit.record(m, { action: 'fleet.licence_rule.retired', actorUserId: actor.userId, entityType: 'licence_vehicle_class_rule', entityId: id, before: { status: cur.status }, after: { status: 'retired' }, reason, ctx });
      return dto(r);
    });
  }
}
