import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { returnedRows } from '../../auth/crypto/db-rows';
import { paginate } from '../../../common/utils/pagination.util';
import { FleetAuditService } from '../fleet-audit.service';
import { mapFleetDbError } from '../fleet-db-errors';
import { lockCategoryForVehicle, seatingFitsCategory } from '../categories/category-rules';
import type { CreateVehicleDto, UpdateVehicleDto, VehicleDetailDto, VehicleListDto, VehicleListItemDto, VehicleQueryDto, VehicleStatusHistoryItemDto, VehicleStatusResultDto } from '../dto/vehicle.dto';
import { REASON_REQUIRED, canMove, movesFrom, normalizeRegistration, vehicleCommitments, type VehicleStatus } from './vehicle-rules';
import { VehicleComplianceService, type ComplianceReport } from './vehicle-compliance.service';

const ENTITY = 'vehicle';
const COLS = `v.id, v.registration_number, v.fleet_partner_id, v.vehicle_category_id, v.service_area_id, v.manufacturer, v.model, v.manufacturing_year, v.color,
              v.seating_capacity, v.large_luggage_capacity, v.small_luggage_capacity, v.ac_available, v.status, v.created_at, v.updated_at`;
const SORT: Record<NonNullable<VehicleQueryDto['sortBy']>, string> = {
  createdAt: 'v.created_at', registrationNumber: 'v.registration_number', status: 'v.status', manufacturingYear: 'v.manufacturing_year',
};
/** Editable column per DTO field. Registration, partner, status and photo are deliberately absent. */
const FIELD: Record<keyof UpdateVehicleDto, string> = {
  categoryId: 'vehicle_category_id', serviceAreaId: 'service_area_id', manufacturer: 'manufacturer', model: 'model', manufacturingYear: 'manufacturing_year',
  color: 'color', seatingCapacity: 'seating_capacity', largeLuggageCapacity: 'large_luggage_capacity', smallLuggageCapacity: 'small_luggage_capacity', acAvailable: 'ac_available',
};
const iso = (d: Date | string) => new Date(d).toISOString();
const like = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const notFound = () => new NotFoundException({ message: 'Vehicle not found', code: 'VEHICLE_NOT_FOUND' });

/**
 * Administration of the vehicle registry (platform staff only; no partner self-service).
 *
 *  - registration locks the category row `FOR SHARE` (same contract as the category service's `FOR UPDATE`), so a category cannot
 *    be deactivated or have its capacity range changed between validation and insert
 *  - the category must be ACTIVE for a new vehicle; the seat count must lie in the category's passenger range (driver excluded)
 *  - category activation and commercial operating eligibility are separate: a `compliance_pending` category accepts vehicles
 *    (administrative preparation) but is not offerable to customers; the assignment guard (batch 11.18) must use categoryOfferable()
 *  - registration and approval are separate: a new vehicle is `pending_approval`; `active` needs vehicles:approve and the document gate
 *  - the partner, when given, must not be rejected or suspended; ownership is immutable after registration
 *  - lifecycle moves are table-driven, row-locked, append a vehicle_status_history row, audit, and publish an event; retirement is refused
 *    while future commitments exist, other moves report them and cancel nothing
 *  - nothing is hard-deleted: a retired vehicle keeps its history
 *  - audit values and events hold field names, states and counts only (no registration number, owner name or notes)
 */
@Injectable()
export class AdminVehiclesService {
  private readonly maxPage: number;
  constructor(private readonly ds: DataSource, private readonly audit: FleetAuditService, private readonly compliance: VehicleComplianceService, config: ConfigService) {
    this.maxPage = Math.min(100, Math.max(1, Number(config.get('ADMIN_LIST_MAX_PAGE_SIZE', 100)) || 100));
  }

  async list(q: VehicleQueryDto): Promise<VehicleListDto> {
    const limit = Math.min(q.limit, this.maxPage);
    const where = ['v.deleted_at IS NULL'];
    const vals: unknown[] = [];
    const bind = (v: unknown) => { vals.push(v); return `$${vals.length}`; };
    if (q.q) {
      const norm = normalizeRegistration(q.q);
      const lit = bind(`%${like(q.q)}%`);
      where.push(`(v.registration_number LIKE ${bind(`%${like(norm)}%`)} OR v.manufacturer ILIKE ${lit} OR v.model ILIKE ${lit})`);
    }
    if (q.status) where.push(`v.status = ${bind(q.status)}`);
    if (q.categoryId) where.push(`v.vehicle_category_id = ${bind(q.categoryId)}`);
    if (q.partnerId) where.push(`v.fleet_partner_id = ${bind(q.partnerId)}`);
    if (q.platformOwned !== undefined) where.push(q.platformOwned ? 'v.fleet_partner_id IS NULL' : 'v.fleet_partner_id IS NOT NULL');
    if (q.serviceAreaId) where.push(`v.service_area_id = ${bind(q.serviceAreaId)}`);
    const from = `FROM vehicles v JOIN vehicle_categories c ON c.id = v.vehicle_category_id WHERE ${where.join(' AND ')}`;
    const dir = (q.sortOrder ?? 'desc') === 'asc' ? 'ASC' : 'DESC';
    const total = Number((await this.ds.query(`SELECT count(*) AS n ${from}`, vals))[0].n);
    const rows = await this.ds.query(
      `SELECT ${COLS}, c.code AS category_code ${from} ORDER BY ${SORT[q.sortBy ?? 'createdAt']} ${dir}, v.id ASC LIMIT ${bind(limit)} OFFSET ${bind((q.page - 1) * limit)}`, vals);
    return paginate(rows.map((r: any) => this.item(r)), total, q.page, limit) as VehicleListDto;
  }

  async get(id: string): Promise<VehicleDetailDto> {
    return this.detail(this.ds.manager, await this.load(this.ds.manager, id, false));
  }

  /** Full compliance evaluation (requirements, document states, administrative and commercial verdicts). Read-only. */
  async complianceReport(id: string): Promise<ComplianceReport> {
    await this.load(this.ds.manager, id, false);
    return this.compliance.evaluate(this.ds, id);
  }

  async history(id: string): Promise<{ items: VehicleStatusHistoryItemDto[] }> {
    await this.load(this.ds.manager, id, false);
    const rows = await this.ds.query(`SELECT id, from_status, to_status, reason, changed_by, occurred_at FROM vehicle_status_history WHERE vehicle_id = $1 ORDER BY occurred_at DESC, id DESC LIMIT 100`, [id]);
    return { items: rows.map((r: any) => ({ id: r.id, fromStatus: r.from_status, toStatus: r.to_status, reason: r.reason, changedBy: r.changed_by, occurredAt: iso(r.occurred_at) })) };
  }

  async register(actor: AuthPrincipal, dto: CreateVehicleDto, ctx: ClientContext): Promise<VehicleDetailDto> {
    const reg = normalizeRegistration(dto.registrationNumber);
    try {
      return await this.ds.transaction(async (m) => {
        // Lock order everywhere: category, then partner, then vehicle.
        const cat = await lockCategoryForVehicle(m, dto.categoryId);
        if (!cat) throw new UnprocessableEntityException({ message: 'Vehicle category not found', code: 'CATEGORY_NOT_FOUND' });
        if (cat.status !== 'active') throw new UnprocessableEntityException({ message: 'Vehicles can only be registered in an active category', code: 'CATEGORY_NOT_ACTIVE' });
        if (!seatingFitsCategory(dto.seatingCapacity, { min: cat.min, max: cat.max })) throw this.seatingError(cat.min, cat.max);
        if (dto.partnerId) await this.requireUsablePartner(m, dto.partnerId);
        if (dto.serviceAreaId) await this.requireServiceArea(m, dto.serviceAreaId);
        const r = (await m.query(
          `INSERT INTO vehicles (registration_number, fleet_partner_id, vehicle_category_id, service_area_id, manufacturer, model, manufacturing_year, color,
                                  seating_capacity, large_luggage_capacity, small_luggage_capacity, ac_available, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'pending_approval') RETURNING ${COLS.replace(/v\./g, '')}`,
          [reg, dto.partnerId ?? null, dto.categoryId, dto.serviceAreaId ?? null, dto.manufacturer, dto.model, dto.manufacturingYear, dto.color ?? null,
            dto.seatingCapacity, dto.largeLuggageCapacity ?? 0, dto.smallLuggageCapacity ?? 0, dto.acAvailable ?? true],
        ))[0];
        await m.query(`INSERT INTO vehicle_status_history (vehicle_id, from_status, to_status, reason, changed_by) VALUES ($1, NULL, 'pending_approval', 'Registered', $2)`, [r.id, actor.userId]);
        await this.audit.record(m, { action: 'fleet.vehicle.registered', actorUserId: actor.userId, entityType: ENTITY, entityId: r.id, ctx,
          after: { status: 'pending_approval', categoryId: dto.categoryId, partnerOwned: !!dto.partnerId, seats: dto.seatingCapacity } });
        await this.audit.publish(m, 'vehicle.registered', ENTITY, r.id, { vehicleId: r.id, categoryId: dto.categoryId, partnerId: dto.partnerId ?? null, status: 'pending_approval' });
        return this.detail(m, r);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  async update(actor: AuthPrincipal, id: string, dto: UpdateVehicleDto, ctx: ClientContext): Promise<VehicleDetailDto> {
    const keys = (Object.keys(FIELD) as (keyof UpdateVehicleDto)[]).filter((k) => dto[k] !== undefined);
    if (!keys.length) throw new BadRequestException({ message: 'No editable field was supplied', code: 'NO_CHANGES' });
    try {
      return await this.ds.transaction(async (m) => {
        const cur = await this.load(m, id, true);
        if (cur.status === 'retired') throw new ConflictException({ message: 'A retired vehicle accepts no changes', code: 'VEHICLE_RETIRED' });
        const changed = keys.filter((k) => (dto[k] ?? null) !== (cur[FIELD[k]] ?? null));
        if (!changed.length) return this.detail(m, cur); // idempotent no-op, no audit noise
        const newCategoryId = dto.categoryId ?? cur.vehicle_category_id;
        const newSeats = dto.seatingCapacity ?? cur.seating_capacity;
        if (changed.includes('categoryId') || changed.includes('seatingCapacity')) {
          const cat = await lockCategoryForVehicle(m, newCategoryId);
          if (!cat) throw new UnprocessableEntityException({ message: 'Vehicle category not found', code: 'CATEGORY_NOT_FOUND' });
          if (changed.includes('categoryId')) {
            if (cat.status !== 'active') throw new UnprocessableEntityException({ message: 'Vehicles can only be moved into an active category', code: 'CATEGORY_NOT_ACTIVE' });
            const c = await vehicleCommitments(m, id);
            if (c.futureBookingAssignments + c.activeStandingAssignments > 0) {
              throw new ConflictException({ message: 'The category of a vehicle with future commitments cannot be changed', code: 'VEHICLE_HAS_COMMITMENTS' });
            }
          }
          if (!seatingFitsCategory(newSeats, { min: cat.min, max: cat.max })) throw this.seatingError(cat.min, cat.max);
        }
        if (dto.serviceAreaId) await this.requireServiceArea(m, dto.serviceAreaId);
        const r = returnedRows<any>(await m.query(
          `UPDATE vehicles SET ${changed.map((k, i) => `${FIELD[k]} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING ${COLS.replace(/v\./g, '')}`,
          [id, ...changed.map((k) => dto[k] ?? null)],
        ))[0];
        await this.audit.record(m, { action: 'fleet.vehicle.updated', actorUserId: actor.userId, entityType: ENTITY, entityId: id, ctx, after: { fields: changed.join(',') } });
        await this.audit.publish(m, 'vehicle.updated', ENTITY, id, { vehicleId: id, fields: changed, categoryId: r.vehicle_category_id });
        return this.detail(m, r);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  /** Generic lifecycle move (never to `active`). A reason is mandatory. */
  async changeStatus(actor: AuthPrincipal, id: string, to: VehicleStatus, reason: string, ctx: ClientContext): Promise<VehicleStatusResultDto> {
    return this.move(actor, id, to, reason, ctx);
  }

  /** Approval / re-activation: needs vehicles:approve (checked by the controller), the category not retired-from, and the document gate. */
  async activate(actor: AuthPrincipal, id: string, reason: string | undefined, ctx: ClientContext): Promise<VehicleStatusResultDto> {
    return this.move(actor, id, 'active', reason ?? null, ctx);
  }

  private async move(actor: AuthPrincipal, id: string, to: VehicleStatus, reason: string | null, ctx: ClientContext): Promise<VehicleStatusResultDto> {
    if (REASON_REQUIRED.includes(to) && !reason) throw new BadRequestException({ message: 'A reason is required', code: 'REASON_REQUIRED' });
    return this.ds.transaction(async (m) => {
      // LOCK ORDER category -> partner -> vehicle (the order of the assignment trigger and of registration). The ids are read unlocked,
      // the category and partner are share-locked, then the vehicle is locked FOR UPDATE and the ids are re-checked: a concurrent
      // partner suspension, category change or reassignment therefore either completes first (and is seen) or waits for this transaction.
      let cur = await this.load(m, id, false);
      if (to === 'active') {
        await lockCategoryForVehicle(m, cur.vehicle_category_id);
        if (cur.fleet_partner_id) await m.query(`SELECT 1 FROM fleet_partners WHERE id = $1 FOR SHARE`, [cur.fleet_partner_id]);
        const locked = await this.load(m, id, true);
        if (locked.vehicle_category_id !== cur.vehicle_category_id || (locked.fleet_partner_id ?? null) !== (cur.fleet_partner_id ?? null)) {
          throw new ConflictException({ message: 'The vehicle changed while it was being activated; retry', code: 'VEHICLE_CHANGED_RETRY' });
        }
        cur = locked;
      } else {
        cur = await this.load(m, id, true);
      }
      const from = cur.status as VehicleStatus;
      if (from === to) throw new ConflictException({ message: `The vehicle is already ${to}`, code: 'VEHICLE_STATUS_UNCHANGED' });
      if (!canMove(from, to)) throw new ConflictException({ message: `A ${from} vehicle cannot become ${to}`, code: 'VEHICLE_TRANSITION_NOT_ALLOWED' });
      const commitments = await vehicleCommitments(m, id);
      if (to === 'retired' && commitments.futureBookingAssignments + commitments.activeStandingAssignments > 0) {
        throw new ConflictException({ message: 'A vehicle with future commitments cannot be retired', code: 'VEHICLE_HAS_COMMITMENTS' });
      }
      if (to === 'active') {
        // Category and partner are share-locked and the vehicle is locked FOR UPDATE (see above); document approvals take the vehicle FOR SHARE, so a document change and this check serialise.
        const report = await this.compliance.evaluate(m, id);
        const b = report.administrative.blockers;
        if (b.includes('CATEGORY_NOT_ACTIVE')) throw new UnprocessableEntityException({ message: 'The vehicle category is not active', code: 'CATEGORY_NOT_ACTIVE' });
        if (b.includes('SEATING_OUT_OF_CATEGORY_RANGE')) throw new UnprocessableEntityException({ message: 'The seating capacity no longer fits the category range', code: 'VEHICLE_SEATING_OUT_OF_RANGE' });
        if (b.includes('PARTNER_NOT_ELIGIBLE')) throw new ConflictException({ message: 'A rejected or suspended partner\'s vehicles cannot be activated', code: 'PARTNER_NOT_ELIGIBLE' });
        if (b.includes('DOCUMENTS_NONCOMPLIANT')) {
          const what = report.documents.filter((d) => d.blocking && !d.compliant).map((d) => `${d.documentTypeCode}: ${d.state}`).join('; ');
          throw new UnprocessableEntityException({ message: `Required vehicle documents are not compliant (${what})`, code: 'VEHICLE_NOT_COMPLIANT' });
        }
      }
      await m.query(`UPDATE vehicles SET status = $2 WHERE id = $1`, [id, to]);
      await m.query(`INSERT INTO vehicle_status_history (vehicle_id, from_status, to_status, reason, changed_by) VALUES ($1,$2,$3,$4,$5)`, [id, from, to, reason, actor.userId]);
      await this.audit.record(m, { action: 'fleet.vehicle.status_changed', actorUserId: actor.userId, entityType: ENTITY, entityId: id, ctx, reason,
        before: { status: from }, after: { status: to, ...commitments } });
      await this.audit.publish(m, 'vehicle.status_changed', ENTITY, id, { vehicleId: id, from, to, ...commitments });
      return { id, from, to, commitments };
    });
  }

  // ───────── helpers ─────────
  private async load(m: EntityManager, id: string, lock: boolean): Promise<any> {
    const r = (await m.query(`SELECT ${COLS} FROM vehicles v WHERE v.id = $1 AND v.deleted_at IS NULL ${lock ? 'FOR UPDATE' : ''}`, [id]))[0];
    if (!r) throw notFound();
    return r;
  }

  private seatingError(min: number | null, max: number): UnprocessableEntityException {
    return new UnprocessableEntityException({ message: `seatingCapacity must be between ${min ?? 1} and ${max} for this category (passengers, driver excluded)`, code: 'SEATING_OUT_OF_CATEGORY_RANGE' });
  }

  private async requireUsablePartner(m: EntityManager, partnerId: string): Promise<void> {
    const p = (await m.query(`SELECT approval_status FROM fleet_partners WHERE id = $1 AND deleted_at IS NULL FOR SHARE`, [partnerId]))[0];
    if (!p) throw new UnprocessableEntityException({ message: 'Fleet partner not found', code: 'PARTNER_NOT_FOUND' });
    if (p.approval_status === 'rejected' || p.approval_status === 'suspended') {
      throw new UnprocessableEntityException({ message: 'A rejected or suspended partner cannot receive new vehicles', code: 'PARTNER_NOT_ELIGIBLE' });
    }
  }

  private async requireServiceArea(m: EntityManager, areaId: string): Promise<void> {
    const a = (await m.query(`SELECT status FROM service_areas WHERE id = $1 AND deleted_at IS NULL`, [areaId]))[0];
    if (!a) throw new UnprocessableEntityException({ message: 'Service area not found', code: 'SERVICE_AREA_NOT_FOUND' });
    if (a.status === 'inactive') throw new UnprocessableEntityException({ message: 'The service area is inactive', code: 'SERVICE_AREA_INACTIVE' });
  }

  private item(r: any): VehicleListItemDto {
    return {
      id: r.id, registrationNumber: r.registration_number, partnerId: r.fleet_partner_id, categoryId: r.vehicle_category_id, categoryCode: r.category_code,
      serviceAreaId: r.service_area_id, manufacturer: r.manufacturer, model: r.model, manufacturingYear: r.manufacturing_year, seatingCapacity: r.seating_capacity,
      status: r.status, createdAt: iso(r.created_at),
    };
  }

  private async detail(m: EntityManager, r: any): Promise<VehicleDetailDto> {
    const id = r.id;
    const cat = (await m.query(
      `SELECT id, code, name, vehicle_class, status, operating_eligibility, min_passenger_capacity, passenger_capacity FROM vehicle_categories WHERE id = $1`, [r.vehicle_category_id]))[0];
    const partner = r.fleet_partner_id ? (await m.query(`SELECT legal_name FROM fleet_partners WHERE id = $1`, [r.fleet_partner_id]))[0] : null;
    const [report, commitments] = await Promise.all([this.compliance.evaluate(m, id), vehicleCommitments(m, id)]);
    return {
      ...this.item({ ...r, category_code: cat.code }),
      color: r.color, largeLuggageCapacity: r.large_luggage_capacity, smallLuggageCapacity: r.small_luggage_capacity, acAvailable: r.ac_available,
      partnerName: partner?.legal_name ?? null,
      category: { id: cat.id, code: cat.code, name: cat.name, vehicleClass: cat.vehicle_class, status: cat.status, operatingEligibility: cat.operating_eligibility,
        minPassengerCapacity: cat.min_passenger_capacity, passengerCapacity: cat.passenger_capacity },
      allowedMoves: movesFrom(r.status), missingDocuments: report.blockingDocumentCodes, commercialEligibility: report.commercial, commitments, updatedAt: iso(r.updated_at),
    };
  }
}
