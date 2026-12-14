import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 12 (catalogue, routes and pricing): database-level guards for the commercial configuration.
 *  - one ACTIVE tariff plan per exact applicability envelope (service type x area x category x route x package, NULL = "any"),
 *    so a quotation can never see two plans of identical specificity
 *  - immutable codes on service types, travel packages and tariff plans (referenced by pricing, search and bookings)
 *  - two ACTIVE service areas cannot share interior area (boundaries may touch); activation is serialised by an advisory lock
 *  - a quote can only be INSERTED for an active, commercially eligible category, an active service area and service type and a
 *    published tariff version (direct writes cannot bypass the application-level D-41 rule)
 * Spec: scripts/db-gen/spec/m02-m04.ts, m06-m07.ts. Nothing is seeded; no existing row is changed.
 */
export class CommercialCatalogue1796003800000 implements MigrationInterface {
  name = 'CommercialCatalogue1796003800000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE UNIQUE INDEX uq_tariff_plans_active_envelope ON tariff_plans (service_type_id, COALESCE(service_area_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(vehicle_category_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(route_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(package_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE status = 'active' AND deleted_at IS NULL`);
    await q.query(`CREATE TRIGGER trg_service_types_code_immutable BEFORE UPDATE ON service_types FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('code')`);
    await q.query(`CREATE TRIGGER trg_travel_packages_code_immutable BEFORE UPDATE ON travel_packages FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('code')`);
    await q.query(`CREATE TRIGGER trg_tariff_plans_code_immutable BEFORE UPDATE ON tariff_plans FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('code')`);
    await q.query(`CREATE FUNCTION fn_check_service_area_overlap() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status = 'active' AND NEW.deleted_at IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('service_area_activation'));
    IF EXISTS (
      SELECT 1 FROM service_areas o
       WHERE o.id <> NEW.id AND o.status = 'active' AND o.deleted_at IS NULL
         AND o.boundary && NEW.boundary AND ST_Relate(o.boundary, NEW.boundary, 'T********')
    ) THEN
      RAISE EXCEPTION 'service area % overlaps another active service area', NEW.code USING ERRCODE = 'exclusion_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$`);
    await q.query(`CREATE TRIGGER trg_service_areas_no_overlap BEFORE INSERT OR UPDATE OF boundary, status, deleted_at ON service_areas FOR EACH ROW EXECUTE FUNCTION fn_check_service_area_overlap()`);
    await q.query(`CREATE FUNCTION fn_check_quote_offerable() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_cat_status text; v_cat_elig text; v_area_status text; v_type_status text; v_tariff_status text;
BEGIN
  SELECT status, operating_eligibility INTO v_cat_status, v_cat_elig FROM vehicle_categories WHERE id = NEW.vehicle_category_id AND deleted_at IS NULL;
  IF v_cat_status IS DISTINCT FROM 'active' OR v_cat_elig IS DISTINCT FROM 'eligible' THEN
    RAISE EXCEPTION 'vehicle category % cannot be quoted (status %, operating eligibility %)', NEW.vehicle_category_id, v_cat_status, v_cat_elig USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT status INTO v_area_status FROM service_areas WHERE id = NEW.service_area_id AND deleted_at IS NULL;
  IF v_area_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'service area % cannot be quoted (status %)', NEW.service_area_id, v_area_status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT status INTO v_type_status FROM service_types WHERE id = NEW.service_type_id;
  IF v_type_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'service type % cannot be quoted (status %)', NEW.service_type_id, v_type_status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT status INTO v_tariff_status FROM tariff_versions WHERE id = NEW.tariff_version_id;
  IF v_tariff_status IS DISTINCT FROM 'published' THEN
    RAISE EXCEPTION 'tariff version % cannot be quoted (status %)', NEW.tariff_version_id, v_tariff_status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`);
    await q.query(`CREATE TRIGGER trg_quotes_offerable BEFORE INSERT ON quotes FOR EACH ROW EXECUTE FUNCTION fn_check_quote_offerable()`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TRIGGER IF EXISTS trg_quotes_offerable ON quotes');
    await q.query('DROP FUNCTION IF EXISTS fn_check_quote_offerable()');
    await q.query('DROP TRIGGER IF EXISTS trg_service_areas_no_overlap ON service_areas');
    await q.query('DROP FUNCTION IF EXISTS fn_check_service_area_overlap()');
    await q.query('DROP TRIGGER IF EXISTS trg_tariff_plans_code_immutable ON tariff_plans');
    await q.query('DROP TRIGGER IF EXISTS trg_travel_packages_code_immutable ON travel_packages');
    await q.query('DROP TRIGGER IF EXISTS trg_service_types_code_immutable ON service_types');
    await q.query('DROP INDEX IF EXISTS uq_tariff_plans_active_envelope');
  }
}
