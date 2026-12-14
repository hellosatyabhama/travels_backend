import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 11.20: the booking-assignment guard also refuses a NEW assignment that overlaps an ACTIVE operator block, leave, temporary
 * unavailability or maintenance window of its driver or vehicle (availability_blocks kinds maintenance, operator_block, leave,
 * temporary_unavailability; hold / booked / buffer belong to the booking flow). Creating such a block is, symmetrically, refused by the
 * application while a live commitment overlaps it (staff reassign first). Both sides serialise on the driver / vehicle row lock.
 * Spec: scripts/db-gen/spec/m14-m16.ts fn_check_assignment_eligibility. No existing commitment is touched.
 */
export class AssignmentAvailabilityGuard1796003700000 implements MigrationInterface {
  name = 'AssignmentAvailabilityGuard1796003700000';

  async up(q: QueryRunner): Promise<void> {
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
        -- availability (11.20): an ACTIVE operator block, leave, temporary unavailability or maintenance window on the driver or the vehicle refuses a
        -- new assignment that overlaps it. (hold / booked / buffer belong to the booking flow and are not read here.) The block linked to this very
        -- assignment, if any, is not a conflict.
        IF EXISTS (SELECT 1 FROM availability_blocks ab
                    WHERE ab.status = 'active' AND ab.kind IN ('maintenance', 'operator_block', 'leave', 'temporary_unavailability')
                      AND (ab.vehicle_id = NEW.vehicle_id OR ab.driver_id = NEW.driver_id)
                      AND ab.period && tstzrange(NEW.starts_at, NEW.ends_at, '[)')
                      AND ab.id IS DISTINCT FROM NEW.driver_block_id AND ab.id IS DISTINCT FROM NEW.vehicle_block_id) THEN
          RAISE EXCEPTION 'driver % or vehicle % is unavailable during this period (availability block)', NEW.driver_id, NEW.vehicle_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    // restore the Phase 11.18 body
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
  }
}
