import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { paginate } from '../../../common/utils/pagination.util';
import { FleetAuditService } from '../fleet-audit.service';
import { mapFleetDbError } from '../fleet-db-errors';
import type { CreateDocumentPolicyDto, DocumentPolicyDto, DocumentPolicyListDto, PolicyQueryDto, UpdateDocumentPolicyDto } from '../dto/vehicle-document-policy.dto';

const ENTITY = 'vehicle_document_policy';
const COLS = `p.id, dt.code AS type_code, p.vehicle_class, p.vehicle_category_id, p.state_id, p.city_id, p.requirement, p.effective_from, p.effective_until, p.status, p.source_reference, p.approved_at, p.created_at`;
const pad = (n: number) => String(n).padStart(2, '0');
const day = (d: unknown): string | null => (d ? (d instanceof Date ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : String(d).slice(0, 10)) : null);
const nf = () => new NotFoundException({ message: 'Document policy not found', code: 'POLICY_NOT_FOUND' });

/**
 * Requirement policies for vehicle documents (D-31). A policy only matters once ACTIVE, and activation is an approval decision
 * (`fleet:approve`, step-up, reason, audited) because it changes which documents a vehicle must hold. Nothing is seeded: with no
 * active policy the document type's own flags are the behaviour. Policy changes never cancel bookings or assignments; they change
 * what the compliance evaluation reports from the next evaluation on.
 */
@Injectable()
export class AdminVehicleDocumentPoliciesService {
  private readonly maxPage: number;
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, config: ConfigService) {
    this.maxPage = Math.min(100, Math.max(1, Number(config.get('ADMIN_LIST_MAX_PAGE_SIZE', 100)) || 100));
  }

  async list(q: PolicyQueryDto): Promise<DocumentPolicyListDto> {
    const limit = Math.min(q.limit, this.maxPage);
    const where = ['true']; const vals: unknown[] = [];
    const bind = (v: unknown) => { vals.push(v); return `$${vals.length}`; };
    if (q.documentTypeCode) where.push(`dt.code = ${bind(q.documentTypeCode)}`);
    if (q.status) where.push(`p.status = ${bind(q.status)}`);
    if (q.vehicleClass) where.push(`p.vehicle_class = ${bind(q.vehicleClass)}`);
    const from = `FROM vehicle_document_policies p JOIN document_types dt ON dt.id = p.document_type_id WHERE ${where.join(' AND ')}`;
    const total = Number((await this.ds.query(`SELECT count(*) AS n ${from}`, vals))[0].n);
    const rows = await this.ds.query(`SELECT ${COLS} ${from} ORDER BY p.created_at DESC, p.id LIMIT ${bind(limit)} OFFSET ${bind((q.page - 1) * limit)}`, vals);
    return paginate(rows.map((r: any) => this.view(r)), total, q.page, limit) as DocumentPolicyListDto;
  }

  async get(id: string): Promise<DocumentPolicyDto> {
    return this.load(this.ds.manager, id, false);
  }

  async create(actor: AuthPrincipal, dto: CreateDocumentPolicyDto, ctx: ClientContext): Promise<DocumentPolicyDto> {
    try {
      return await this.ds.transaction(async (m) => {
        const type = (await m.query(`SELECT id FROM document_types WHERE code = $1 AND owner_type = 'vehicle' AND status = 'active'`, [dto.documentTypeCode]))[0];
        if (!type) throw new UnprocessableEntityException({ message: 'Unknown or inactive vehicle document type', code: 'DOCUMENT_TYPE_INVALID' });
        await this.validateScope(m, dto);
        const r = (await m.query(
          `INSERT INTO vehicle_document_policies (document_type_id, vehicle_class, vehicle_category_id, state_id, city_id, requirement, effective_from, effective_until, source_reference)
           VALUES ($1,$2,$3,$4,$5,$6, COALESCE($7::date, (now() AT TIME ZONE 'Asia/Kolkata')::date), $8, $9) RETURNING id`,
          [type.id, dto.vehicleClass ?? null, dto.categoryId ?? null, dto.stateId ?? null, dto.cityId ?? null, dto.requirement, dto.effectiveFrom ?? null, dto.effectiveUntil ?? null, dto.sourceReference ?? null]))[0];
        await this.audit.record(m, { action: 'fleet.document_policy.created', actorUserId: actor.userId, entityType: ENTITY, entityId: r.id, ctx, after: { status: 'draft', requirement: dto.requirement } });
        return this.load(m, r.id, false);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  async update(actor: AuthPrincipal, id: string, dto: UpdateDocumentPolicyDto, ctx: ClientContext): Promise<DocumentPolicyDto> {
    const sets: string[] = []; const vals: unknown[] = [id];
    const add = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
    if (dto.requirement !== undefined) add('requirement', dto.requirement);
    if (dto.effectiveFrom !== undefined) add('effective_from', dto.effectiveFrom);
    if (dto.effectiveUntil !== undefined) add('effective_until', dto.effectiveUntil);
    if (dto.sourceReference !== undefined) add('source_reference', dto.sourceReference);
    if (!sets.length) throw new BadRequestException({ message: 'No editable field was supplied', code: 'NO_CHANGES' });
    try {
      return await this.ds.transaction(async (m) => {
        const cur = await this.lock(m, id);
        if (cur.status !== 'draft') throw new ConflictException({ message: 'Only a draft policy can be edited; retire an active policy and create a new one', code: 'POLICY_NOT_DRAFT' });
        await m.query(`UPDATE vehicle_document_policies SET ${sets.join(', ')} WHERE id = $1`, vals);
        await this.audit.record(m, { action: 'fleet.document_policy.updated', actorUserId: actor.userId, entityType: ENTITY, entityId: id, ctx, after: { fields: sets.map((s) => s.split(' ')[0]).join(',') } });
        return this.load(m, id, false);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  /** Approval: draft -> active. Overlap with an active policy of the identical scope is refused by the database (409). */
  async activate(actor: AuthPrincipal, id: string, reason: string, ctx: ClientContext): Promise<DocumentPolicyDto> {
    try {
      return await this.ds.transaction(async (m) => {
        const cur = await this.lock(m, id);
        if (cur.status !== 'draft') throw new ConflictException({ message: `A ${cur.status} policy cannot be activated`, code: 'POLICY_TRANSITION_NOT_ALLOWED' });
        await m.query(`UPDATE vehicle_document_policies SET status = 'active', approved_by = $2, approved_at = now() WHERE id = $1`, [id, actor.userId]);
        await this.audit.record(m, { action: 'fleet.document_policy.activated', actorUserId: actor.userId, entityType: ENTITY, entityId: id, ctx, reason, before: { status: 'draft' }, after: { status: 'active' } });
        await this.audit.publish(m, 'vehicle.document_policy_changed', ENTITY, id, { policyId: id, change: 'activated' });
        return this.load(m, id, false);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  async retire(actor: AuthPrincipal, id: string, reason: string, ctx: ClientContext): Promise<DocumentPolicyDto> {
    return this.ds.transaction(async (m) => {
      const cur = await this.lock(m, id);
      if (cur.status === 'retired') throw new ConflictException({ message: 'The policy is already retired', code: 'POLICY_TRANSITION_NOT_ALLOWED' });
      await m.query(`UPDATE vehicle_document_policies SET status = 'retired' WHERE id = $1`, [id]);
      await this.audit.record(m, { action: 'fleet.document_policy.retired', actorUserId: actor.userId, entityType: ENTITY, entityId: id, ctx, reason, before: { status: cur.status }, after: { status: 'retired' } });
      if (cur.status === 'active') await this.audit.publish(m, 'vehicle.document_policy_changed', ENTITY, id, { policyId: id, change: 'retired' });
      return this.load(m, id, false);
    });
  }

  // ───────── helpers ─────────
  private async lock(m: EntityManager, id: string): Promise<{ status: string }> {
    const r = (await m.query(`SELECT status FROM vehicle_document_policies WHERE id = $1 FOR UPDATE`, [id]))[0] as { status: string } | undefined;
    if (!r) throw nf();
    return r;
  }

  private async validateScope(m: EntityManager, d: CreateDocumentPolicyDto): Promise<void> {
    if (d.categoryId && !(await m.query(`SELECT 1 FROM vehicle_categories WHERE id = $1 AND deleted_at IS NULL`, [d.categoryId])).length) {
      throw new UnprocessableEntityException({ message: 'Vehicle category not found', code: 'CATEGORY_NOT_FOUND' });
    }
    if (d.stateId && !(await m.query(`SELECT 1 FROM states WHERE id = $1`, [d.stateId])).length) throw new UnprocessableEntityException({ message: 'State not found', code: 'STATE_NOT_FOUND' });
    if (d.cityId) {
      const c = (await m.query(`SELECT state_id FROM cities WHERE id = $1`, [d.cityId]))[0];
      if (!c) throw new UnprocessableEntityException({ message: 'City not found', code: 'CITY_NOT_FOUND' });
      if (d.stateId && c.state_id !== d.stateId) throw new UnprocessableEntityException({ message: 'The city does not belong to the state', code: 'JURISDICTION_MISMATCH' });
    }
    if (d.effectiveFrom && d.effectiveUntil && d.effectiveUntil < d.effectiveFrom) throw new UnprocessableEntityException({ message: 'effectiveUntil must not be before effectiveFrom', code: 'INVALID_DATE_RANGE' });
  }

  private async load(m: EntityManager, id: string, _lock: boolean): Promise<DocumentPolicyDto> {
    const r = (await m.query(`SELECT ${COLS} FROM vehicle_document_policies p JOIN document_types dt ON dt.id = p.document_type_id WHERE p.id = $1`, [id]))[0];
    if (!r) throw nf();
    return this.view(r);
  }

  private view(r: any): DocumentPolicyDto {
    return { id: r.id, documentTypeCode: r.type_code, vehicleClass: r.vehicle_class, categoryId: r.vehicle_category_id, stateId: r.state_id, cityId: r.city_id, requirement: r.requirement,
      effectiveFrom: day(r.effective_from)!, effectiveUntil: day(r.effective_until), status: r.status, sourceReference: r.source_reference,
      approvedAt: r.approved_at ? new Date(r.approved_at).toISOString() : null, createdAt: new Date(r.created_at).toISOString() };
  }
}
