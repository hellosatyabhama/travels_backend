import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 11.11 forward correction (1796003000000 / 1796003100000 are applied and locked, so they are not edited).
 * The assignment guard must NOT require the category's catalogue `status` to be 'active': that flag controls whether a category is
 * OFFERED to customers (D-04), and a booking that already exists for a category that was later hidden must still be fulfillable.
 * What D-29 restricts is `operating_eligibility`, and that stays enforced (CATEGORY_COMPLIANCE_PENDING). Removing CATEGORY_NOT_ACTIVE from
 * fn_vehicle_assignment_blockers (and the trigger's dead branch) also keeps every existing fixture valid: all seeded categories are draft.
 * The application's commercial verdict ("may be OFFERED") adds CATEGORY_NOT_ACTIVE on top of the assignment blockers.
 */
export class AssignmentGuardCategoryScope1796003200000 implements MigrationInterface {
  name = 'AssignmentGuardCategoryScope1796003200000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE OR REPLACE FUNCTION fn_vehicle_assignment_blockers(p_vehicle uuid, p_doc_on date, p_policy_on date) RETURNS text[]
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
        IF r.status <> 'active' THEN b := array_append(b, 'VEHICLE_NOT_ACTIVE'); END IF;
        IF r.cat_eligibility <> 'eligible' THEN b := array_append(b, 'CATEGORY_COMPLIANCE_PENDING'); END IF;
        IF r.seating_capacity < COALESCE(r.pmin, 1) OR r.seating_capacity > r.pmax THEN b := array_append(b, 'SEATING_OUT_OF_CATEGORY_RANGE'); END IF;
        IF r.fleet_partner_id IS NOT NULL AND NOT EXISTS (
             SELECT 1 FROM fleet_partners fp WHERE fp.id = r.fleet_partner_id AND fp.deleted_at IS NULL
                AND fp.approval_status = 'approved' AND fp.operational_status = 'active') THEN
          b := array_append(b, 'PARTNER_NOT_OPERATIONAL');
        END IF;
        IF cardinality(fn_vehicle_blocking_gaps(p_vehicle, p_doc_on, p_policy_on)) > 0 THEN b := array_append(b, 'DOCUMENTS_NONCOMPLIANT'); END IF;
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
        IF 'CATEGORY_COMPLIANCE_PENDING' = ANY (v_b) THEN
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

  async down(): Promise<void> {
    // intentionally empty: corrects the previous migrations' function bodies; reverting 1796003000000 restores the Phase 8 trigger.
  }
}
