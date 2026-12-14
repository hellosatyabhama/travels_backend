import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 11.11 forward migration: ONE authoritative evaluation of vehicle assignability, shared by the database guard and the application.
 * (Specs: scripts/db-gen/spec/m05-fleet.ts `vehicle_document_policies` sql, m14-m16.ts `fn_check_assignment_eligibility`.)
 *
 * New read-only functions (STABLE, pinned search_path, no side effects, no locks):
 *   fn_vehicle_effective_requirements(vehicle, policy_on)   baseline document-type flags + the winning ACTIVE policy per type
 *   fn_vehicle_document_valid(vehicle, type, on)            approved, not expired on `on`, file scanned clean and bound to its hash
 *   fn_vehicle_blocking_gaps(vehicle, doc_on, policy_on)    codes of blocking requirements that are not satisfied
 *   fn_vehicle_assignment_blockers(vehicle, doc_on, policy_on)  every vehicle-side blocker code (empty = assignable)
 *
 * Policy precedence (identical to the application, which now READS this function): a matching active policy replaces the baseline for
 * its document type; among several the most specific wins by the fixed order category > class > city > state, then id. Two policies of
 * identical scope cannot overlap in time (exclusion constraint), so the order is total for any one vehicle and date.
 *
 * fn_check_assignment_eligibility (trigger on booking_assignments) is replaced:
 *   - it now uses the shared evaluation (relaxing AND tightening policies are enforced), requires an operationally eligible partner
 *     (approval approved AND operational active AND not deleted; D-19), a commercially eligible active category (D-29), seating inside
 *     the category range and a clean-scanned approved document;
 *   - it takes SHARE locks in the order category -> partner -> vehicle -> vehicle documents -> driver, which conflict with the writers
 *     that change those rows (all of which take the row FOR UPDATE / update it), so an assignment cannot interleave with a partner
 *     suspension, a vehicle deactivation, a category eligibility change or a document decision;
 *   - re-saving a live assignment unchanged (same status, driver and vehicle) is NOT re-validated: existing commitments are never
 *     stranded. A new assignment, a driver/vehicle change (reassignment) and offered -> accepted ARE validated.
 * Nothing is cancelled, deleted or rewritten by any of this.
 */
export class AssignmentGuardAlignment1796003000000 implements MigrationInterface {
  name = 'AssignmentGuardAlignment1796003000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE FUNCTION fn_vehicle_effective_requirements(p_vehicle uuid, p_on date)
      RETURNS TABLE (document_type_id uuid, code text, name text, requirement text, blocking boolean, policy_id uuid, reminder_days integer)
      LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
        WITH v AS (
          SELECT ve.id, ve.vehicle_category_id AS category_id, c.vehicle_class, ci.id AS city_id, ci.state_id
            FROM vehicles ve
            JOIN vehicle_categories c ON c.id = ve.vehicle_category_id
            LEFT JOIN service_areas sa ON sa.id = ve.service_area_id
            LEFT JOIN cities ci ON ci.id = sa.city_id
           WHERE ve.id = p_vehicle AND ve.deleted_at IS NULL
        ), pol AS (
          SELECT DISTINCT ON (p.document_type_id) p.document_type_id AS type_id, p.id AS pid, p.requirement AS req
            FROM vehicle_document_policies p, v
           WHERE p.status = 'active' AND p.validity @> p_on
             AND (p.vehicle_category_id IS NULL OR p.vehicle_category_id = v.category_id)
             AND (p.vehicle_class IS NULL OR p.vehicle_class = v.vehicle_class)
             AND (p.state_id IS NULL OR p.state_id = v.state_id)
             AND (p.city_id IS NULL OR p.city_id = v.city_id)
           ORDER BY p.document_type_id, (p.vehicle_category_id IS NOT NULL) DESC, (p.vehicle_class IS NOT NULL) DESC,
                    (p.city_id IS NOT NULL) DESC, (p.state_id IS NOT NULL) DESC, p.id
        )
        SELECT dt.id, dt.code, dt.name,
               CASE WHEN pol.pid IS NOT NULL THEN pol.req WHEN dt.is_required THEN 'required' ELSE 'optional' END,
               CASE WHEN pol.pid IS NOT NULL THEN pol.req = 'required' ELSE (dt.is_required AND dt.blocks_assignment_when_expired) END,
               pol.pid, dt.reminder_days_before_expiry
          FROM document_types dt
          LEFT JOIN pol ON pol.type_id = dt.id
         WHERE dt.owner_type = 'vehicle' AND dt.status = 'active' AND EXISTS (SELECT 1 FROM v)
      $$
    `);
    await q.query(`
      CREATE FUNCTION fn_vehicle_document_valid(p_vehicle uuid, p_type uuid, p_on date) RETURNS boolean
      LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
        SELECT EXISTS (
          SELECT 1 FROM vehicle_documents vd JOIN stored_files sf ON sf.id = vd.file_id
           WHERE vd.vehicle_id = p_vehicle AND vd.document_type_id = p_type AND vd.status = 'approved'
             AND (vd.expires_on IS NULL OR vd.expires_on >= p_on)
             AND sf.scan_status = 'clean' AND sf.scanned_sha256 = sf.sha256 AND sf.deleted_at IS NULL)
      $$
    `);
    await q.query(`
      CREATE FUNCTION fn_vehicle_blocking_gaps(p_vehicle uuid, p_doc_on date, p_policy_on date) RETURNS text[]
      LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
        SELECT COALESCE(array_agg(r.code ORDER BY r.code), ARRAY[]::text[])
          FROM fn_vehicle_effective_requirements(p_vehicle, p_policy_on) r
         WHERE r.blocking AND NOT fn_vehicle_document_valid(p_vehicle, r.document_type_id, p_doc_on)
      $$
    `);
    await q.query(`
      CREATE FUNCTION fn_vehicle_assignment_blockers(p_vehicle uuid, p_doc_on date, p_policy_on date) RETURNS text[]
      LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
      DECLARE
        r record;
        b text[] := ARRAY[]::text[];
      BEGIN
        SELECT ve.status, ve.seating_capacity, ve.fleet_partner_id, c.status AS cat_status, c.operating_eligibility AS cat_eligibility,
               c.min_passenger_capacity AS pmin, c.passenger_capacity AS pmax
          INTO r
          FROM vehicles ve JOIN vehicle_categories c ON c.id = ve.vehicle_category_id
         WHERE ve.id = p_vehicle AND ve.deleted_at IS NULL;
        IF NOT FOUND THEN RETURN ARRAY['VEHICLE_NOT_FOUND']; END IF;
        IF r.status <> 'active' THEN b := b || 'VEHICLE_NOT_ACTIVE'; END IF;
        IF r.cat_status <> 'active' THEN b := b || 'CATEGORY_NOT_ACTIVE'; END IF;
        IF r.cat_eligibility <> 'eligible' THEN b := b || 'CATEGORY_COMPLIANCE_PENDING'; END IF;
        IF r.seating_capacity < COALESCE(r.pmin, 1) OR r.seating_capacity > r.pmax THEN b := b || 'SEATING_OUT_OF_CATEGORY_RANGE'; END IF;
        IF r.fleet_partner_id IS NOT NULL AND NOT EXISTS (
             SELECT 1 FROM fleet_partners fp WHERE fp.id = r.fleet_partner_id AND fp.deleted_at IS NULL
                AND fp.approval_status = 'approved' AND fp.operational_status = 'active') THEN
          b := b || 'PARTNER_NOT_OPERATIONAL';
        END IF;
        IF cardinality(fn_vehicle_blocking_gaps(p_vehicle, p_doc_on, p_policy_on)) > 0 THEN b := b || 'DOCUMENTS_NONCOMPLIANT'; END IF;
        RETURN b;
      END
      $$
    `);
    await q.query(`
      CREATE OR REPLACE FUNCTION fn_check_assignment_eligibility() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      DECLARE
        v_trip_end date := (NEW.ends_at AT TIME ZONE 'Asia/Kolkata')::date;
        v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
        v_cat uuid;
        v_partner uuid;
        v_found boolean;
        v_driver_eligible text;
        v_b text[];
        v_gaps text[];
        v_missing text;
      BEGIN
        IF NEW.status NOT IN ('offered', 'accepted') THEN
          RETURN NEW;
        END IF;
        -- an existing live commitment that is merely re-saved is not a new assignment
        IF TG_OP = 'UPDATE' AND OLD.status = NEW.status AND OLD.driver_id = NEW.driver_id AND OLD.vehicle_id = NEW.vehicle_id THEN
          RETURN NEW;
        END IF;
        -- LOCK ORDER (same as the application): category -> partner -> vehicle -> vehicle documents -> driver
        SELECT vehicle_category_id, fleet_partner_id, true INTO v_cat, v_partner, v_found FROM vehicles WHERE id = NEW.vehicle_id;
        IF v_found IS NOT TRUE THEN
          RAISE EXCEPTION 'vehicle % is not active (status %)', NEW.vehicle_id, NULL USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        PERFORM 1 FROM vehicle_categories WHERE id = v_cat FOR SHARE;
        IF v_partner IS NOT NULL THEN
          PERFORM 1 FROM fleet_partners WHERE id = v_partner FOR SHARE;
        END IF;
        PERFORM 1 FROM vehicles WHERE id = NEW.vehicle_id AND vehicle_category_id = v_cat AND fleet_partner_id IS NOT DISTINCT FROM v_partner FOR SHARE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'vehicle % changed while it was being assigned; retry', NEW.vehicle_id USING ERRCODE = 'serialization_failure';
        END IF;
        PERFORM 1 FROM vehicle_documents WHERE vehicle_id = NEW.vehicle_id AND status = 'approved' FOR SHARE;
        SELECT eligibility_status INTO v_driver_eligible FROM driver_profiles WHERE id = NEW.driver_id FOR SHARE;
        -- checks (statements below see every concurrent decision that committed while the locks above were awaited)
        IF v_driver_eligible IS DISTINCT FROM 'eligible' THEN
          RAISE EXCEPTION 'driver % is not operationally eligible', NEW.driver_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        v_b := fn_vehicle_assignment_blockers(NEW.vehicle_id, v_trip_end, v_today);
        IF 'VEHICLE_NOT_ACTIVE' = ANY (v_b) OR 'VEHICLE_NOT_FOUND' = ANY (v_b) THEN
          RAISE EXCEPTION 'vehicle % is not active (status %)', NEW.vehicle_id, (SELECT status FROM vehicles WHERE id = NEW.vehicle_id) USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF 'PARTNER_NOT_OPERATIONAL' = ANY (v_b) THEN
          RAISE EXCEPTION 'vehicle % belongs to a partner that is not operationally eligible', NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF 'CATEGORY_NOT_ACTIVE' = ANY (v_b) OR 'CATEGORY_COMPLIANCE_PENDING' = ANY (v_b) THEN
          RAISE EXCEPTION 'vehicle % category is not commercially eligible', NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF 'SEATING_OUT_OF_CATEGORY_RANGE' = ANY (v_b) THEN
          RAISE EXCEPTION 'vehicle % seating capacity is outside its category range', NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF 'DOCUMENTS_NONCOMPLIANT' = ANY (v_b) THEN
          v_gaps := fn_vehicle_blocking_gaps(NEW.vehicle_id, v_trip_end, v_today);
          RAISE EXCEPTION 'vehicle % lacks a valid approved document: %', NEW.vehicle_id, v_gaps[1] USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        PERFORM 1 FROM driver_documents WHERE driver_id = NEW.driver_id AND status = 'approved' FOR SHARE;
        SELECT dt.code INTO v_missing FROM document_types dt
         WHERE dt.status = 'active' AND dt.is_required AND dt.blocks_assignment_when_expired AND dt.owner_type = 'driver'
           AND NOT EXISTS (SELECT 1 FROM driver_documents dd WHERE dd.driver_id = NEW.driver_id AND dd.document_type_id = dt.id
                            AND dd.status = 'approved' AND (dd.expires_on IS NULL OR dd.expires_on >= v_trip_end))
         LIMIT 1;
        IF v_missing IS NOT NULL THEN
          RAISE EXCEPTION 'driver % lacks a valid approved document: %', NEW.driver_id, v_missing USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    // restore the Phase 8 body exactly (baseline flags only, no partner/category checks, no locks)
    await q.query(`
      CREATE OR REPLACE FUNCTION fn_check_assignment_eligibility() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      DECLARE
        v_trip_end date := (NEW.ends_at AT TIME ZONE 'Asia/Kolkata')::date;
        v_driver_eligible text;
        v_vehicle_status text;
        v_missing text;
      BEGIN
        IF NEW.status NOT IN ('offered', 'accepted') THEN
          RETURN NEW;
        END IF;
        SELECT eligibility_status INTO v_driver_eligible FROM driver_profiles WHERE id = NEW.driver_id;
        IF v_driver_eligible IS DISTINCT FROM 'eligible' THEN
          RAISE EXCEPTION 'driver % is not operationally eligible', NEW.driver_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        SELECT status INTO v_vehicle_status FROM vehicles WHERE id = NEW.vehicle_id;
        IF v_vehicle_status IS DISTINCT FROM 'active' THEN
          RAISE EXCEPTION 'vehicle % is not active (status %)', NEW.vehicle_id, v_vehicle_status USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        SELECT dt.code INTO v_missing FROM document_types dt
         WHERE dt.status = 'active' AND dt.is_required AND dt.blocks_assignment_when_expired AND dt.owner_type = 'vehicle'
           AND NOT EXISTS (SELECT 1 FROM vehicle_documents vd WHERE vd.vehicle_id = NEW.vehicle_id AND vd.document_type_id = dt.id
                            AND vd.status = 'approved' AND (vd.expires_on IS NULL OR vd.expires_on >= v_trip_end))
         LIMIT 1;
        IF v_missing IS NOT NULL THEN
          RAISE EXCEPTION 'vehicle % lacks a valid approved document: %', NEW.vehicle_id, v_missing USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        SELECT dt.code INTO v_missing FROM document_types dt
         WHERE dt.status = 'active' AND dt.is_required AND dt.blocks_assignment_when_expired AND dt.owner_type = 'driver'
           AND NOT EXISTS (SELECT 1 FROM driver_documents dd WHERE dd.driver_id = NEW.driver_id AND dd.document_type_id = dt.id
                            AND dd.status = 'approved' AND (dd.expires_on IS NULL OR dd.expires_on >= v_trip_end))
         LIMIT 1;
        IF v_missing IS NOT NULL THEN
          RAISE EXCEPTION 'driver % lacks a valid approved document: %', NEW.driver_id, v_missing USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await q.query(`DROP FUNCTION fn_vehicle_assignment_blockers(uuid, date, date)`);
    await q.query(`DROP FUNCTION fn_vehicle_blocking_gaps(uuid, date, date)`);
    await q.query(`DROP FUNCTION fn_vehicle_document_valid(uuid, uuid, date)`);
    await q.query(`DROP FUNCTION fn_vehicle_effective_requirements(uuid, date)`);
  }
}
