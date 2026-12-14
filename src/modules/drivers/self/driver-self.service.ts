import { ConflictException, ForbiddenException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthPrincipal, ClientContext } from '../../auth/auth.types';
import { DocumentConfig } from '../../documents/document.config';
import { DocumentEngineService } from '../../documents/engine/document-engine.service';
import type { DocumentView, SubmitDocumentInput } from '../../documents/engine/document-engine.service';
import { FleetAuditService } from '../../fleet/fleet-audit.service';
import { mapFleetDbError } from '../../fleet/fleet-db-errors';
import { SensitiveDataService } from '../../../infrastructure/sensitive/sensitive-data.service';
import { canSubmitOnboarding, DRIVER_EDITABLE_STATES, isRealDay, normaliseLicenceClass, onboardingState } from '../driver-rules';
import type { ApprovalStatus, EligibilityStatus } from '../driver-rules';
import type { DriverDocumentDto, DriverDocumentRequirementDto, DriverMeDto, DriverVehicleResponseDto, OnboardingProgressDto, SubmitLicenceDto, UpdateDriverProfileDto } from './driver-self.dto';

/** Dates are selected as text (YYYY-MM-DD) in SQL: a JS Date would shift calendar days across the server time zone. */
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);

/**
 * Driver self-service. The driver is ALWAYS resolved from the authenticated session (never from a client-supplied id), so one driver
 * cannot reach another driver's profile, licence or documents. Approval, eligibility, partner and availability are not editable here.
 */
@Injectable()
export class DriverSelfService {
  constructor(
    private readonly ds: DataSource, private readonly audit: FleetAuditService, private readonly docs: DocumentEngineService,
    private readonly sensitive: SensitiveDataService, private readonly cfg: DocumentConfig,
  ) {}

  /** The caller's own driver profile row. 403 for accounts that have none (customers, staff). */
  async resolveDriverId(p: AuthPrincipal, m: EntityManager | DataSource = this.ds): Promise<string> {
    const r = (await m.query(`SELECT id FROM driver_profiles WHERE user_id = $1 AND deleted_at IS NULL`, [p.userId]))[0];
    if (!r) throw new ForbiddenException({ message: 'A driver profile is required', code: 'DRIVER_PROFILE_REQUIRED' });
    return r.id;
  }

  // ───────── profile ─────────
  async me(p: AuthPrincipal): Promise<DriverMeDto> { return this.view(this.ds, p.userId); }

  /** The vehicle of the driver's current standing assignment, or null. Visible even when the vehicle is no longer eligible for new work. */
  async myVehicle(p: AuthPrincipal): Promise<DriverVehicleResponseDto> {
    const driverId = await this.resolveDriverId(p);
    const r = (await this.ds.query(
      `SELECT v.id, v.registration_number, v.manufacturer, v.model, v.seating_capacity, c.name AS category_name, a.starts_at,
              cardinality(fn_vehicle_assignment_blockers(v.id, $2::date, $2::date)) = 0 AS assignable
         FROM driver_vehicle_assignments a JOIN vehicles v ON v.id = a.vehicle_id JOIN vehicle_categories c ON c.id = v.vehicle_category_id
        WHERE a.driver_id = $1 AND a.status = 'active' AND a.starts_at <= now() AND (a.ends_at IS NULL OR a.ends_at > now())
        ORDER BY a.starts_at DESC LIMIT 1`, [driverId, this.cfg.today()]))[0];
    if (!r) return { vehicle: null };
    return { vehicle: { vehicleId: r.id, registrationNumber: r.registration_number, manufacturer: r.manufacturer ?? null, model: r.model ?? null, categoryName: r.category_name, seatingCapacity: r.seating_capacity, assignedSince: new Date(r.starts_at).toISOString(), currentlyAssignable: r.assignable === true } };
  }

  async updateProfile(p: AuthPrincipal, dto: UpdateDriverProfileDto, ctx: ClientContext): Promise<DriverMeDto> {
    if (dto.displayName === undefined && dto.dateOfBirth === undefined) throw new UnprocessableEntityException({ message: 'Nothing to update', code: 'NO_CHANGES' });
    if (dto.dateOfBirth !== undefined && (!isRealDay(dto.dateOfBirth) || dto.dateOfBirth > this.cfg.today())) {
      throw new UnprocessableEntityException({ message: 'dateOfBirth must be a real past date', code: 'INVALID_DATE' });
    }
    try {
      return await this.ds.transaction(async (m) => {
        const d = await this.lockDriver(m, p.userId);
        if (d.approval_status === 'rejected' || d.approval_status === 'suspended') {
          throw new ConflictException({ message: 'This profile can no longer be edited', code: 'DRIVER_PROFILE_LOCKED' });
        }
        const changed: string[] = [];
        if (dto.displayName !== undefined) {
          await m.query(`UPDATE users SET display_name = $2 WHERE id = $1`, [p.userId, dto.displayName.normalize('NFKC').trim().replace(/\s+/g, ' ')]);
          changed.push('displayName');
        }
        if (dto.dateOfBirth !== undefined) {
          await m.query(`UPDATE driver_profiles SET date_of_birth = $2 WHERE id = $1`, [d.id, dto.dateOfBirth]);
          changed.push('dateOfBirth');
        }
        await this.audit.record(m, { action: 'fleet.driver.profile_updated', actorUserId: p.userId, entityType: 'driver_profile', entityId: d.id, after: { fields: changed.join(',') }, ctx });
        return this.view(m, p.userId);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  // ───────── licence ─────────
  async submitLicence(p: AuthPrincipal, dto: SubmitLicenceDto, ctx: ClientContext): Promise<DriverMeDto> {
    const today = this.cfg.today();
    if (!isRealDay(dto.issuedOn) || !isRealDay(dto.validUntil)) throw new UnprocessableEntityException({ message: 'Dates must be real calendar dates (YYYY-MM-DD)', code: 'INVALID_DATE' });
    if (dto.issuedOn > today) throw new UnprocessableEntityException({ message: 'issuedOn cannot be in the future', code: 'INVALID_DATE_RANGE' });
    if (dto.validUntil <= dto.issuedOn) throw new UnprocessableEntityException({ message: 'validUntil must be after issuedOn', code: 'INVALID_DATE_RANGE' });
    if (dto.validUntil < today) throw new UnprocessableEntityException({ message: 'The licence has already expired', code: 'LICENCE_EXPIRED' });
    const klass = normaliseLicenceClass(dto.licenceClass);
    try {
      return await this.ds.transaction(async (m) => {
        const d = await this.lockDriver(m, p.userId);
        if (!(DRIVER_EDITABLE_STATES as readonly string[]).includes(d.approval_status)) {
          throw new ConflictException({ message: 'Licence details can only be changed while onboarding is open; contact support to change them now', code: 'DRIVER_LICENCE_LOCKED' });
        }
        // Encrypt with the record-bound context and derive the blind index from the SAME normalised value (one code path).
        const sec = this.sensitive.protect('driver_profile.licence_number', d.id, dto.licenceNumber);
        await m.query(
          `UPDATE driver_profiles SET licence_number_encrypted = $2, licence_number_hash = $3, licence_number_last4 = $4,
                  licence_class = $5, licence_issued_on = $6, licence_valid_until = $7 WHERE id = $1`,
          [d.id, sec.encrypted, sec.blindIndex, sec.last4 ?? '', klass, dto.issuedOn, dto.validUntil]);
        // Field NAMES only: never the number, its mask, the ciphertext or the blind index.
        await this.audit.record(m, { action: 'fleet.driver.licence_updated', actorUserId: p.userId, entityType: 'driver_profile', entityId: d.id, after: { fields: 'licenceNumber,licenceClass,issuedOn,validUntil' }, ctx });
        return this.view(m, p.userId);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  // ───────── documents ─────────
  async requirements(p: AuthPrincipal): Promise<DriverDocumentRequirementDto[]> {
    const id = await this.resolveDriverId(p);
    return (await this.requirementRows(this.ds, id)).map((r) => ({
      code: r.code, name: r.name, required: r.is_required, requiresExpiry: r.requires_expiry, latestStatus: r.latest_status, latestRejectionReason: r.latest_status === 'rejected' ? r.rejection_reason : null,
    }));
  }

  async listDocuments(p: AuthPrincipal): Promise<DriverDocumentDto[]> {
    const id = await this.resolveDriverId(p);
    return (await this.docs.list('driver', id)).map(toDriverDocument);
  }

  async getDocument(p: AuthPrincipal, documentId: string): Promise<DriverDocumentDto> {
    const id = await this.resolveDriverId(p);
    return toDriverDocument(await this.docs.get('driver', id, documentId)); // the engine filters by owner: another driver's id answers 404
  }

  async uploadDocument(p: AuthPrincipal, input: SubmitDocumentInput, ctx: ClientContext): Promise<DriverDocumentDto> {
    const id = await this.resolveDriverId(p);
    return toDriverDocument(await this.docs.submit('driver', id, input, p, ctx));
  }

  // ───────── onboarding ─────────
  async progress(p: AuthPrincipal): Promise<OnboardingProgressDto> { return (await this.view(this.ds, p.userId)).onboarding; }

  async submitOnboarding(p: AuthPrincipal, ctx: ClientContext): Promise<DriverMeDto> {
    try {
      return await this.ds.transaction(async (m) => {
        const d = await this.lockDriver(m, p.userId);
        if (!(DRIVER_EDITABLE_STATES as readonly string[]).includes(d.approval_status)) {
          throw new ConflictException({ message: 'Onboarding cannot be submitted in the current state', code: 'ONBOARDING_NOT_SUBMITTABLE' });
        }
        const snap = await this.snapshot(m, p.userId);
        if (!canSubmitOnboarding(snap.input)) {
          const i = snap.input; const todo: string[] = [];
          if (!i.profileComplete) todo.push('profile');
          if (!i.licencePresent || i.licenceExpired) todo.push('licence');
          if (i.missingDocuments.length) todo.push(`documents missing: ${i.missingDocuments.join(', ')}`);
          if (i.rejectedDocuments.length) todo.push(`documents rejected: ${i.rejectedDocuments.join(', ')}`);
          throw new UnprocessableEntityException({ message: `Onboarding is incomplete (${todo.join('; ')})`, code: 'ONBOARDING_INCOMPLETE' });
        }
        const from = d.approval_status as string;
        await m.query(`UPDATE driver_profiles SET approval_status = 'under_review' WHERE id = $1`, [d.id]);
        await m.query(`INSERT INTO driver_status_history (driver_id, status_type, from_status, to_status, reason, changed_by) VALUES ($1,'approval',$2,'under_review','submitted by driver',$3)`, [d.id, from, p.userId]);
        await this.audit.record(m, { action: 'fleet.driver.onboarding_submitted', actorUserId: p.userId, entityType: 'driver_profile', entityId: d.id, before: { approvalStatus: from }, after: { approvalStatus: 'under_review' }, ctx });
        await this.audit.publish(m, 'fleet.driver.onboarding_submitted', 'driver_profile', d.id, { driverId: d.id, fromStatus: from });
        return this.view(m, p.userId);
      });
    } catch (e) { return mapFleetDbError(e); }
  }

  // ───────── internals ─────────
  private async lockDriver(m: EntityManager, userId: string): Promise<{ id: string; approval_status: ApprovalStatus }> {
    const d = (await m.query(`SELECT id, approval_status FROM driver_profiles WHERE user_id = $1 AND deleted_at IS NULL FOR UPDATE`, [userId]))[0];
    if (!d) throw new ForbiddenException({ message: 'A driver profile is required', code: 'DRIVER_PROFILE_REQUIRED' });
    return d;
  }

  private async requirementRows(m: EntityManager | DataSource, driverId: string) {
    return (await m.query(
      `SELECT dt.code, dt.name, dt.is_required, dt.requires_expiry, l.status AS latest_status, l.rejection_reason
         FROM document_types dt
         LEFT JOIN LATERAL (
           SELECT e.status, e.rejection_reason FROM (
             SELECT CASE WHEN dd.status = 'approved' AND dd.expires_on IS NOT NULL AND dd.expires_on < $2::date THEN 'expired' ELSE dd.status END AS status,
                    dd.rejection_reason, dd.created_at
               FROM driver_documents dd WHERE dd.driver_id = $1 AND dd.document_type_id = dt.id AND dd.status IN ('approved','under_review','uploaded','rejected','expired')) e
           ORDER BY array_position(ARRAY['approved','under_review','uploaded','rejected','expired']::text[], e.status), e.created_at DESC LIMIT 1) l ON true
        WHERE dt.owner_type = 'driver' AND dt.status = 'active' ORDER BY dt.code`, [driverId, this.cfg.today()])) as Array<{ code: string; name: string; is_required: boolean; requires_expiry: boolean; latest_status: string | null; rejection_reason: string | null }>;
  }

  private async snapshot(m: EntityManager | DataSource, userId: string) {
    const r = (await m.query(
      `SELECT dp.id, dp.approval_status, dp.eligibility_status, dp.eligibility_reason, dp.availability_status, dp.date_of_birth::text AS date_of_birth, dp.licence_number_last4,
              (dp.licence_number_hash IS NOT NULL) AS licence_present, dp.licence_class, dp.licence_issued_on::text AS licence_issued_on, dp.licence_valid_until::text AS licence_valid_until, u.display_name
         FROM driver_profiles dp JOIN users u ON u.id = dp.user_id WHERE dp.user_id = $1 AND dp.deleted_at IS NULL`, [userId]))[0];
    if (!r) throw new ForbiddenException({ message: 'A driver profile is required', code: 'DRIVER_PROFILE_REQUIRED' });
    const reqs = await this.requirementRows(m, r.id);
    const missing = reqs.filter((x) => x.is_required && (x.latest_status === null || x.latest_status === 'expired')).map((x) => x.code);
    const rejected = reqs.filter((x) => x.is_required && x.latest_status === 'rejected').map((x) => x.code);
    const validUntil = day(r.licence_valid_until);
    const input = {
      approval: r.approval_status as ApprovalStatus, eligibility: r.eligibility_status as EligibilityStatus,
      profileComplete: !!(r.display_name && String(r.display_name).trim().length >= 2),
      licencePresent: !!r.licence_present && !!validUntil, licenceExpired: !!validUntil && validUntil < this.cfg.today(),
      missingDocuments: missing, rejectedDocuments: rejected,
    };
    return { row: r, input, validUntil };
  }

  private async view(m: EntityManager | DataSource, userId: string): Promise<DriverMeDto> {
    const { row: r, input, validUntil } = await this.snapshot(m, userId);
    return {
      driverId: r.id, displayName: r.display_name ?? null, dateOfBirth: day(r.date_of_birth),
      approvalStatus: r.approval_status, eligibilityStatus: r.eligibility_status, eligibilityReason: r.eligibility_reason ?? null, availabilityStatus: r.availability_status,
      licence: {
        present: input.licencePresent,
        numberMasked: input.licencePresent ? this.sensitive.mask('driver_profile.licence_number', { last4: r.licence_number_last4 ?? null, present: true }) : null,
        licenceClass: r.licence_class ?? null, issuedOn: day(r.licence_issued_on), validUntil, expired: input.licenceExpired,
      },
      onboarding: {
        state: onboardingState(input), profileComplete: input.profileComplete, licenceComplete: input.licencePresent && !input.licenceExpired,
        missingDocuments: input.missingDocuments, rejectedDocuments: input.rejectedDocuments, canSubmit: canSubmitOnboarding(input),
      },
    };
  }
}

/** The driver sees review outcomes and reasons, never scan internals, hashes or storage details. */
export function toDriverDocument(v: DocumentView): DriverDocumentDto {
  return {
    id: v.id, documentType: v.documentType.code, status: v.status, issuedOn: v.issuedOn, expiresOn: v.expiresOn,
    rejectionReason: v.status === 'rejected' ? v.rejectionReason : null,
    checking: v.status === 'uploaded' && v.scan.status === 'pending', uploadedAt: v.createdAt,
  };
}
