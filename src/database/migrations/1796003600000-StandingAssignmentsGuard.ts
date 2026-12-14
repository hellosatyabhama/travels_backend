import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 11.18: standing driver-vehicle assignments, one shared pair evaluation, cross-partner protection, D-30 licence-class
 * compatibility architecture and D-41 catalogue-status handling. (Specs: scripts/db-gen/spec/m05-fleet.ts
 * `licence_vehicle_class_rules` and `driver_vehicle_assignments` sql; m14-m16.ts fn_check_assignment_eligibility.)
 *
 *   licence_vehicle_class_rules       approved (licence class -> vehicle class) rules. NOTHING IS SEEDED: official mappings are a business and
 *                                    compliance decision. One active rule per pair and period (exclusion constraint), activation needs an approver.
 *   fn_licence_class_compatible      true only when an active, in-effect rule exists for the driver's licence class and the vehicle class
 *                                    (no rule, no licence class, or an unknown vehicle class = incompatible: fail closed)
 *   fn_assignment_pair_blockers      THE shared evaluation of a (driver, vehicle) pair = driver blockers (11.14) + vehicle blockers (11.11)
 *                                    + PARTNER_MISMATCH (a driver is only paired with a vehicle of the same owner; platform-owned pairs only with
 *                                    platform-owned; every mixed combination is refused) + LICENCE_CLASS_INCOMPATIBLE
 *   fn_check_assignment_eligibility  booking_assignments guard now reads the pair evaluation (NOT the stored eligibility flag), adds the D-41
 *                                    rules (draft category never assignable; inactive category only for an existing CONFIRMED booking; closed
 *                                    bookings take no new assignment) and the booking row to the lock order (last)
 *   fn_check_standing_assignment     the same checks for driver_vehicle_assignments (new active rows only; ending one is never blocked)
 *   fn_sync_driver_default_vehicle   driver_profiles.default_vehicle_id mirrors the driver's current standing assignment (single sync point)
 *
 * Nothing here cancels, ends or rewrites an existing commitment: guards fire for NEW assignments only.
 */
export class StandingAssignmentsGuard1796003600000 implements MigrationInterface {
  name = 'StandingAssignmentsGuard1796003600000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE licence_vehicle_class_rules (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        licence_class VARCHAR(30) NOT NULL,
        vehicle_class TEXT NOT NULL,
        effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
        effective_until DATE,
        status TEXT NOT NULL DEFAULT 'draft',
        source_reference VARCHAR(300),
        approved_by UUID,
        approved_at TIMESTAMPTZ,
        validity daterange GENERATED ALWAYS AS (daterange(effective_from,effective_until,'[]')) STORED,
        scope_key TEXT GENERATED ALWAYS AS ((licence_class||'|'||vehicle_class)) STORED,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_licence_vehicle_class_rules PRIMARY KEY (id),
        CONSTRAINT fk_licence_vehicle_class_rules_approved_by FOREIGN KEY (approved_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_licence_vehicle_class_rules_vehicle_class CHECK (vehicle_class IN ('hatchback', 'sedan', 'suv', 'mpv', 'van', 'tempo_traveller', 'mini_bus', 'motorcycle', 'scooter', 'other')),
        CONSTRAINT ck_licence_vehicle_class_rules_status CHECK (status IN ('draft', 'active', 'retired')),
        CONSTRAINT ck_licence_vehicle_class_rules_effective_order CHECK (effective_until IS NULL OR effective_until >= effective_from),
        CONSTRAINT ck_licence_vehicle_class_rules_normalised_class CHECK (licence_class = upper(btrim(licence_class)) AND length(licence_class) >= 1),
        CONSTRAINT ck_licence_vehicle_class_rules_active_requires_approval CHECK (status <> 'active' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
        CONSTRAINT ex_licence_vehicle_class_rules_one_active_per_pair_period EXCLUDE USING gist (scope_key WITH =, validity WITH &&) WHERE (status = 'active')
      )
    `);
    await q.query(`CREATE INDEX ix_licence_vehicle_class_rules_lookup ON licence_vehicle_class_rules (licence_class, vehicle_class, status)`);
    await q.query(`CREATE INDEX ix_licence_vehicle_class_rules_approved_by_fk ON licence_vehicle_class_rules (approved_by)`);
    await q.query(`CREATE TRIGGER trg_licence_vehicle_class_rules_updated_at BEFORE UPDATE ON licence_vehicle_class_rules FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()`);
    await q.query(`
      CREATE FUNCTION fn_licence_class_compatible(p_driver uuid, p_vehicle_class text, p_on date) RETURNS boolean
      LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
        SELECT p_vehicle_class IS NOT NULL AND EXISTS (
          SELECT 1 FROM driver_profiles dp JOIN licence_vehicle_class_rules r ON r.licence_class = upper(btrim(dp.licence_class))
           WHERE dp.id = p_driver AND dp.licence_class IS NOT NULL AND r.vehicle_class = p_vehicle_class
             AND r.status = 'active' AND r.validity @> p_on)
      $$
    `);
    await q.query(`
      CREATE FUNCTION fn_assignment_pair_blockers(p_driver uuid, p_vehicle uuid, p_doc_on date, p_policy_on date) RETURNS text[]
      LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
      DECLARE
        b text[];
        v record;
        d record;
      BEGIN
        -- the SAME evaluators the application reads: driver (11.14), vehicle (11.11), then the rules that need both sides
        b := fn_driver_eligibility_blockers(p_driver, p_doc_on) || fn_vehicle_assignment_blockers(p_vehicle, p_doc_on, p_policy_on);
        SELECT ve.fleet_partner_id AS partner_id, c.vehicle_class INTO v
          FROM vehicles ve JOIN vehicle_categories c ON c.id = ve.vehicle_category_id WHERE ve.id = p_vehicle AND ve.deleted_at IS NULL;
        IF NOT FOUND THEN RETURN b; END IF;
        SELECT dp.fleet_partner_id AS partner_id INTO d FROM driver_profiles dp WHERE dp.id = p_driver AND dp.deleted_at IS NULL;
        IF NOT FOUND THEN RETURN b; END IF;
        -- D-09 / cross-partner: a driver may only be paired with a vehicle of the SAME owner. Platform-owned (NULL) pairs only with platform-owned;
        -- any mixed combination is undefined and therefore refused.
        IF v.partner_id IS DISTINCT FROM d.partner_id THEN b := array_append(b, 'PARTNER_MISMATCH'); END IF;
        -- D-30: no approved rule for (licence class, vehicle class) means compatibility cannot be established: refuse
        IF NOT fn_licence_class_compatible(p_driver, v.vehicle_class, p_policy_on) THEN b := array_append(b, 'LICENCE_CLASS_INCOMPATIBLE'); END IF;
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
        v_cat_status text;
        v_partner uuid;
        v_found boolean;
        v_driver_partner uuid;
        v_booking_status text;
        v_b text[];
        v_gaps text[];
      BEGIN
        IF NEW.status NOT IN ('offered', 'accepted') THEN
          RETURN NEW;
        END IF;
        -- an existing live commitment that is merely re-saved is not a new assignment
        IF TG_OP = 'UPDATE' AND OLD.status = NEW.status AND OLD.driver_id = NEW.driver_id AND OLD.vehicle_id = NEW.vehicle_id THEN
          RETURN NEW;
        END IF;
        -- LOCK ORDER (same as the application): category -> partner -> vehicle -> vehicle documents -> driver -> driver documents -> booking
        SELECT vehicle_category_id, fleet_partner_id, true INTO v_cat, v_partner, v_found FROM vehicles WHERE id = NEW.vehicle_id;
        IF v_found IS NOT TRUE THEN
          RAISE EXCEPTION 'vehicle % is not active (status %)', NEW.vehicle_id, NULL USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        SELECT status INTO v_cat_status FROM vehicle_categories WHERE id = v_cat FOR SHARE;
        IF v_partner IS NOT NULL THEN
          PERFORM 1 FROM fleet_partners WHERE id = v_partner FOR SHARE;
        END IF;
        PERFORM 1 FROM vehicles WHERE id = NEW.vehicle_id AND vehicle_category_id = v_cat AND fleet_partner_id IS NOT DISTINCT FROM v_partner FOR SHARE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'vehicle % changed while it was being assigned; retry', NEW.vehicle_id USING ERRCODE = 'serialization_failure';
        END IF;
        PERFORM 1 FROM vehicle_documents WHERE vehicle_id = NEW.vehicle_id AND status = 'approved' FOR SHARE;
        SELECT fleet_partner_id INTO v_driver_partner FROM driver_profiles WHERE id = NEW.driver_id FOR SHARE;
        PERFORM 1 FROM driver_documents WHERE driver_id = NEW.driver_id AND status = 'approved' FOR SHARE;
        SELECT booking_status INTO v_booking_status FROM bookings WHERE id = NEW.booking_id FOR SHARE;
        -- checks (statements below see every concurrent decision that committed while the locks above were awaited)
        v_b := fn_assignment_pair_blockers(NEW.driver_id, NEW.vehicle_id, v_trip_end, v_today);
        IF v_b && ARRAY['DRIVER_NOT_FOUND', 'ACCOUNT_NOT_ACTIVE', 'DRIVER_NOT_APPROVED', 'LICENCE_MISSING', 'LICENCE_EXPIRED'] THEN
          RAISE EXCEPTION 'driver % is not operationally eligible: %', NEW.driver_id, array_to_string(v_b, ',') USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF 'VEHICLE_NOT_ACTIVE' = ANY (v_b) OR 'VEHICLE_NOT_FOUND' = ANY (v_b) THEN
          RAISE EXCEPTION 'vehicle % is not active (status %)', NEW.vehicle_id, (SELECT status FROM vehicles WHERE id = NEW.vehicle_id) USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF 'PARTNER_NOT_OPERATIONAL' = ANY (v_b) THEN
          RAISE EXCEPTION 'assignment involves a partner that is not operationally eligible (vehicle %, driver %)', NEW.vehicle_id, NEW.driver_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF 'CATEGORY_COMPLIANCE_PENDING' = ANY (v_b) THEN
          RAISE EXCEPTION 'vehicle % category is not commercially eligible', NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF 'SEATING_OUT_OF_CATEGORY_RANGE' = ANY (v_b) THEN
          RAISE EXCEPTION 'vehicle % seating capacity is outside its category range', NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF 'DOCUMENTS_NONCOMPLIANT' = ANY (v_b) THEN
          v_gaps := fn_vehicle_blocking_gaps(NEW.vehicle_id, v_trip_end, v_today);
          IF cardinality(v_gaps) > 0 THEN
            RAISE EXCEPTION 'vehicle % lacks a valid approved document: %', NEW.vehicle_id, v_gaps[1] USING ERRCODE = 'integrity_constraint_violation';
          END IF;
          v_gaps := fn_driver_blocking_gaps(NEW.driver_id, v_trip_end);
          RAISE EXCEPTION 'driver % lacks a valid approved document: %', NEW.driver_id, COALESCE(v_gaps[1], 'UNKNOWN') USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF 'PARTNER_MISMATCH' = ANY (v_b) THEN
          RAISE EXCEPTION 'driver % and vehicle % do not belong to the same fleet partner', NEW.driver_id, NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF 'LICENCE_CLASS_INCOMPATIBLE' = ANY (v_b) THEN
          RAISE EXCEPTION 'driver % has no approved licence-class rule for vehicle %', NEW.driver_id, NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        -- D-41 catalogue visibility is not operational eligibility: a draft category is never an unrestricted assignment candidate; an
        -- inactive one may still serve an EXISTING confirmed booking (its category was withdrawn from sale after confirmation)
        IF v_cat_status = 'draft' OR (v_cat_status = 'inactive' AND v_booking_status IS DISTINCT FROM 'confirmed') THEN
          RAISE EXCEPTION 'vehicle % category is not available for new assignments', NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF v_booking_status IN ('cancelled', 'expired', 'completed', 'no_show') THEN
          RAISE EXCEPTION 'booking % is closed and cannot receive a new assignment', NEW.booking_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await q.query(`
      CREATE FUNCTION fn_check_standing_assignment() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      DECLARE
        v_doc_on date;
        v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
        v_cat uuid;
        v_cat_status text;
        v_partner uuid;
        v_found boolean;
        v_b text[];
      BEGIN
        IF NEW.status <> 'active' THEN
          RETURN NEW; -- ending an assignment is never blocked
        END IF;
        IF TG_OP = 'UPDATE' AND OLD.status = 'active' AND OLD.driver_id = NEW.driver_id AND OLD.vehicle_id = NEW.vehicle_id THEN
          RETURN NEW; -- re-saving (for example setting its end) an existing commitment is not a new assignment
        END IF;
        v_doc_on := COALESCE((NEW.ends_at AT TIME ZONE 'Asia/Kolkata')::date, v_today);
        -- LOCK ORDER (identical to booking assignments): category -> partner -> vehicle -> vehicle documents -> driver -> driver documents
        SELECT vehicle_category_id, fleet_partner_id, true INTO v_cat, v_partner, v_found FROM vehicles WHERE id = NEW.vehicle_id;
        IF v_found IS NOT TRUE THEN
          RAISE EXCEPTION 'vehicle % does not exist', NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        SELECT status INTO v_cat_status FROM vehicle_categories WHERE id = v_cat FOR SHARE;
        IF v_partner IS NOT NULL THEN
          PERFORM 1 FROM fleet_partners WHERE id = v_partner FOR SHARE;
        END IF;
        PERFORM 1 FROM vehicles WHERE id = NEW.vehicle_id AND vehicle_category_id = v_cat AND fleet_partner_id IS NOT DISTINCT FROM v_partner FOR SHARE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'vehicle % changed while it was being assigned; retry', NEW.vehicle_id USING ERRCODE = 'serialization_failure';
        END IF;
        PERFORM 1 FROM vehicle_documents WHERE vehicle_id = NEW.vehicle_id AND status = 'approved' FOR SHARE;
        PERFORM 1 FROM driver_profiles WHERE id = NEW.driver_id FOR SHARE;
        PERFORM 1 FROM driver_documents WHERE driver_id = NEW.driver_id AND status = 'approved' FOR SHARE;
        v_b := fn_assignment_pair_blockers(NEW.driver_id, NEW.vehicle_id, v_doc_on, v_today);
        IF cardinality(v_b) > 0 THEN
          RAISE EXCEPTION 'assignment refused: %', array_to_string(v_b, ',') USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF v_cat_status <> 'active' THEN
          RAISE EXCEPTION 'assignment refused: CATEGORY_NOT_ACTIVE' USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await q.query(`
      CREATE FUNCTION fn_sync_driver_default_vehicle() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      BEGIN
        -- one authoritative synchronisation: driver_profiles.default_vehicle_id mirrors the driver's CURRENT standing assignment
        IF NEW.status = 'active' AND NEW.starts_at <= now() AND (NEW.ends_at IS NULL OR NEW.ends_at > now()) THEN
          UPDATE driver_profiles SET default_vehicle_id = NEW.vehicle_id WHERE id = NEW.driver_id AND default_vehicle_id IS DISTINCT FROM NEW.vehicle_id;
        ELSE
          UPDATE driver_profiles SET default_vehicle_id = NULL WHERE id = NEW.driver_id AND default_vehicle_id = NEW.vehicle_id
             AND NOT EXISTS (SELECT 1 FROM driver_vehicle_assignments a WHERE a.driver_id = NEW.driver_id AND a.id <> NEW.id AND a.vehicle_id = NEW.vehicle_id AND a.status = 'active'
                                AND a.starts_at <= now() AND (a.ends_at IS NULL OR a.ends_at > now()));
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await q.query(`CREATE TRIGGER trg_driver_vehicle_assignments_guard BEFORE INSERT OR UPDATE OF status, driver_id, vehicle_id ON driver_vehicle_assignments FOR EACH ROW EXECUTE FUNCTION fn_check_standing_assignment()`);
    await q.query(`CREATE TRIGGER trg_driver_vehicle_assignments_default_vehicle AFTER INSERT OR UPDATE ON driver_vehicle_assignments FOR EACH ROW EXECUTE FUNCTION fn_sync_driver_default_vehicle()`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER trg_driver_vehicle_assignments_default_vehicle ON driver_vehicle_assignments`);
    await q.query(`DROP TRIGGER trg_driver_vehicle_assignments_guard ON driver_vehicle_assignments`);
    await q.query(`DROP FUNCTION fn_sync_driver_default_vehicle()`);
    await q.query(`DROP FUNCTION fn_check_standing_assignment()`);
    await q.query(`DROP FUNCTION fn_assignment_pair_blockers(uuid, uuid, date, date)`);
    await q.query(`DROP FUNCTION fn_licence_class_compatible(uuid, text, date)`);
    await q.query(`DROP TABLE licence_vehicle_class_rules`);
    // restore the Phase 11.11 body of the booking guard (the previous migration's function text)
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
}
