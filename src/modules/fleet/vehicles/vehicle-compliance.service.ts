import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import { seatingFitsCategory } from '../categories/category-rules';

export type RequirementSource = 'baseline' | 'policy';
export type DocumentComplianceState =
  | 'approved' | 'expiring_soon' | 'missing' | 'uploaded' | 'scan_pending' | 'scan_failed' | 'infected' | 'under_review' | 'rejected' | 'expired';

export interface DocumentCompliance {
  documentTypeCode: string;
  documentTypeName: string;
  requirement: 'required' | 'optional';
  /** True when this document type stops activation: required AND (a policy says so, or the baseline marks it assignment-blocking). */
  blocking: boolean;
  source: RequirementSource;
  policyId: string | null;
  state: DocumentComplianceState;
  /** approved and not expired on the evaluation date */
  compliant: boolean;
  expiresOn: string | null;
}

export interface EligibilityVerdict { eligible: boolean; blockers: string[] }

export interface ComplianceReport {
  vehicleId: string;
  evaluatedOn: string;
  documents: DocumentCompliance[];
  /** Codes of the required document types that are not compliant (what blocks activation). */
  blockingDocumentCodes: string[];
  /** May staff activate (approve) the vehicle? Administrative, not commercial. */
  administrative: EligibilityVerdict;
  /** May the vehicle be offered to customers / receive new assignments? Strictly stronger than `administrative`. */
  commercial: EligibilityVerdict;
}

const pad = (n: number) => String(n).padStart(2, '0');
const day = (d: unknown): string | null => (d ? (d instanceof Date ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : String(d).slice(0, 10)) : null);

/**
 * The ONE answer to "is this vehicle compliant?" (decision D-31). Activation consumes it; the commercial verdict is what Phase 13
 * booking/assignment and batch 11.18 must consume.
 *
 * Requirement resolution per vehicle document type:
 *  1. BASELINE = the document type's own flags (`is_required` AND `blocks_assignment_when_expired` blocks). Always applies.
 *  2. A matching ACTIVE (approved) policy whose validity covers the evaluation date REPLACES the baseline for that type. Policies
 *     match on vehicle class, category, state and city (a NULL scope column matches anything). The most specific wins by a fixed
 *     lexicographic order: category, then class, then city, then state. Two active policies with the identical scope and overlapping
 *     validity cannot exist (exclusion constraint), so the result is deterministic and never ambiguous.
 *  3. Unresolved geography (no service area) never relaxes anything: only the unscoped baseline and unscoped policies apply.
 * No statutory requirement is seeded or assumed: until staff approve a policy, the baseline is the behaviour.
 *
 * Document state is read from the existing tables only (scan status lives on stored_files, review state on the document row); a
 * clean scan never counts as approval and approval needs a clean scan (enforced by triggers). Expiry compares calendar dates in the
 * business time zone, exactly like fn_check_assignment_eligibility.
 *
 * Phase 11.11: requirement resolution, the blocking list and the commercial verdict are NOT computed here any more: they are read from
 * the database functions fn_vehicle_effective_requirements / fn_vehicle_blocking_gaps / fn_vehicle_assignment_blockers, the very
 * functions the booking_assignments trigger (fn_check_assignment_eligibility) uses. Application and database cannot drift because there
 * is one implementation. Only the per-document descriptive state and the administrative (activation) verdict are composed here.
 */
@Injectable()
export class VehicleComplianceService {
  constructor(private readonly ds: DataSource, private readonly config: ConfigService) {}

  today(): string {
    return new Date().toLocaleDateString('en-CA', { timeZone: String(this.config.get('BUSINESS_TIMEZONE', 'Asia/Kolkata')) });
  }

  async evaluate(m: EntityManager | DataSource, vehicleId: string, onDate?: string): Promise<ComplianceReport> {
    const date = onDate ?? this.today();
    const v = (await m.query(
      `SELECT v.id, v.status, v.seating_capacity, v.vehicle_category_id, v.fleet_partner_id,
              c.vehicle_class, c.status AS category_status, c.operating_eligibility, c.min_passenger_capacity, c.passenger_capacity,
              ci.id AS city_id, ci.state_id,
              p.approval_status AS partner_approval, p.operational_status AS partner_operational
         FROM vehicles v
         JOIN vehicle_categories c ON c.id = v.vehicle_category_id
         LEFT JOIN service_areas sa ON sa.id = v.service_area_id
         LEFT JOIN cities ci ON ci.id = sa.city_id
         LEFT JOIN fleet_partners p ON p.id = v.fleet_partner_id
        WHERE v.id = $1 AND v.deleted_at IS NULL`, [vehicleId]))[0];
    if (!v) throw new Error('vehicle not found');

    // The effective requirements come from the SAME database function the assignment guard uses (fn_vehicle_effective_requirements):
    // baseline flags + the winning active policy. The application never re-implements precedence.
    const reqs: any[] = await m.query(`SELECT * FROM fn_vehicle_effective_requirements($1, $2::date) ORDER BY code`, [vehicleId, date]);

    const docs = await m.query(
      `SELECT d.document_type_id, d.status, d.expires_on, d.created_at, sf.scan_status, sf.scanned_sha256, sf.sha256
         FROM vehicle_documents d JOIN stored_files sf ON sf.id = d.file_id
        WHERE d.vehicle_id = $1 AND d.status <> 'superseded' ORDER BY d.created_at DESC, d.id`, [vehicleId]);
    const byType = new Map<string, any[]>();
    for (const d of docs) { const a = byType.get(d.document_type_id) ?? []; a.push(d); byType.set(d.document_type_id, a); }

    const documents: DocumentCompliance[] = reqs.map((t: any): DocumentCompliance => {
      const requirement = t.requirement as 'required' | 'optional';
      const blocking = !!t.blocking;
      const list = byType.get(t.document_type_id) ?? [];
      const approved = list.find((d) => d.status === 'approved' && (!d.expires_on || day(d.expires_on)! >= date)
        && d.scan_status === 'clean' && d.scanned_sha256 === d.sha256);
      let state: DocumentComplianceState; let expiresOn: string | null = null;
      if (approved) {
        expiresOn = day(approved.expires_on);
        const soon = t.reminder_days != null && expiresOn
          && (Date.parse(expiresOn) - Date.parse(date)) / 86_400_000 <= Number(t.reminder_days);
        state = soon ? 'expiring_soon' : 'approved';
      } else if (!list.length) {
        state = 'missing';
      } else {
        const d = list[0];
        expiresOn = day(d.expires_on);
        if (d.status === 'expired' || (d.status === 'approved' && d.expires_on && day(d.expires_on)! < date)) state = 'expired';
        else if (d.status === 'approved') state = 'scan_pending'; // approved but not (or no longer) clean and hash-bound: never compliant
        else if (d.status === 'rejected') state = 'rejected';
        else if (d.status === 'under_review') state = 'under_review';
        else if (d.scan_status === 'infected') state = 'infected';
        else if (d.scan_status === 'failed') state = 'scan_failed';
        else if (d.scan_status !== 'clean' || d.scanned_sha256 !== d.sha256) state = 'scan_pending';
        else state = 'uploaded';
      }
      return { documentTypeCode: t.code, documentTypeName: t.name, requirement, blocking, source: t.policy_id ? 'policy' : 'baseline', policyId: t.policy_id ?? null, state,
        compliant: state === 'approved' || state === 'expiring_soon', expiresOn };
    });

    // Authoritative blocking list straight from the shared function (the per-document states above are descriptive).
    const blockingDocumentCodes: string[] = (await m.query(`SELECT fn_vehicle_blocking_gaps($1, $2::date, $2::date) AS gaps`, [vehicleId, date]))[0].gaps;
    const partnerBad = v.fleet_partner_id && (v.partner_approval === 'rejected' || v.partner_approval === 'suspended');
    const seatingOk = seatingFitsCategory(v.seating_capacity, { min: v.min_passenger_capacity, max: v.passenger_capacity });

    const administrative: string[] = [];
    if (v.status === 'retired') administrative.push('VEHICLE_RETIRED');
    if (v.category_status !== 'active') administrative.push('CATEGORY_NOT_ACTIVE');
    if (!seatingOk) administrative.push('SEATING_OUT_OF_CATEGORY_RANGE');
    if (partnerBad) administrative.push('PARTNER_NOT_ELIGIBLE');
    if (blockingDocumentCodes.length) administrative.push('DOCUMENTS_NONCOMPLIANT');

    // Commercial eligibility == what the assignment guard enforces: the same database function, evaluated for today.
    const commercial: string[] = (await m.query(`SELECT fn_vehicle_assignment_blockers($1, $2::date, $2::date) AS b`, [vehicleId, date]))[0].b;
    if (v.status === 'retired' && !commercial.includes('VEHICLE_NOT_ACTIVE')) commercial.push('VEHICLE_NOT_ACTIVE');
    // The assignment guard ignores the catalogue status on purpose (an existing booking must stay fulfillable); OFFERING a vehicle needs an active category.
    if (v.category_status !== 'active' && !commercial.includes('CATEGORY_NOT_ACTIVE')) commercial.push('CATEGORY_NOT_ACTIVE');

    return {
      vehicleId, evaluatedOn: date, documents, blockingDocumentCodes,
      administrative: { eligible: administrative.length === 0, blockers: administrative },
      commercial: { eligible: commercial.length === 0, blockers: commercial },
    };
  }
}
