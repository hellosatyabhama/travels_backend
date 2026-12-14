import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 11.11 forward correction of 1796003000000 (applied and locked, therefore not edited): in fn_vehicle_assignment_blockers the
 * expression `b := b || 'CODE'` makes PostgreSQL parse the literal as an array ("malformed array literal") the first time any blocker
 * exists. array_append() is unambiguous. Same signature, same contract; CREATE OR REPLACE keeps the dependent trigger function intact.
 */
export class AssignmentBlockersArrayFix1796003100000 implements MigrationInterface {
  name = 'AssignmentBlockersArrayFix1796003100000';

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
        IF r.cat_status <> 'active' THEN b := array_append(b, 'CATEGORY_NOT_ACTIVE'); END IF;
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
  }

  async down(): Promise<void> {
    // intentionally empty: this only corrects a defect of the previous migration's function; reverting 1796003000000 drops the function.
  }
}
