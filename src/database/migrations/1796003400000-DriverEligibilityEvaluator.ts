import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 11.14: the single, shared evaluation of DRIVER operational eligibility (the database guard and the application read the same
 * functions, so they cannot drift; the stored eligibility_status is only a cache of this evaluation, refreshed inside the transactions
 * that change its inputs).
 *
 *   fn_driver_document_valid(driver, type, on, ignore_expiry)  approved, unexpired on `on`, file scanned clean and bound to its hash
 *   fn_driver_blocking_gaps(driver, on)                        codes of required document types that are not satisfied
 *   fn_driver_eligibility_blockers(driver, on)                 every driver-side blocker code (empty = eligible)
 *
 * Blocker codes: DRIVER_NOT_FOUND, ACCOUNT_NOT_ACTIVE, DRIVER_NOT_APPROVED, LICENCE_MISSING, LICENCE_EXPIRED, PARTNER_NOT_OPERATIONAL,
 * DOCUMENTS_NONCOMPLIANT. Licence-class/vehicle compatibility (D-30) is per vehicle and is evaluated by the assignment guard (11.18).
 * A type whose blocks_assignment_when_expired flag is false is checked for approval but its expiry date is ignored (existing flag semantics).
 */
export class DriverEligibilityEvaluator1796003400000 implements MigrationInterface {
  name = 'DriverEligibilityEvaluator1796003400000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE FUNCTION fn_driver_document_valid(p_driver uuid, p_type uuid, p_on date, p_ignore_expiry boolean) RETURNS boolean
      LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
        SELECT EXISTS (
          SELECT 1 FROM driver_documents dd JOIN stored_files sf ON sf.id = dd.file_id
           WHERE dd.driver_id = p_driver AND dd.document_type_id = p_type AND dd.status = 'approved'
             AND (p_ignore_expiry OR dd.expires_on IS NULL OR dd.expires_on >= p_on)
             AND sf.scan_status = 'clean' AND sf.scanned_sha256 = sf.sha256 AND sf.deleted_at IS NULL)
      $$
    `);
    await q.query(`
      CREATE FUNCTION fn_driver_blocking_gaps(p_driver uuid, p_on date) RETURNS text[]
      LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
        SELECT COALESCE(array_agg(dt.code ORDER BY dt.code), ARRAY[]::text[])
          FROM document_types dt
         WHERE dt.owner_type = 'driver' AND dt.status = 'active' AND dt.is_required
           AND NOT fn_driver_document_valid(p_driver, dt.id, p_on, NOT dt.blocks_assignment_when_expired)
      $$
    `);
    await q.query(`
      CREATE FUNCTION fn_driver_eligibility_blockers(p_driver uuid, p_on date) RETURNS text[]
      LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
      DECLARE
        r record;
        b text[] := ARRAY[]::text[];
      BEGIN
        SELECT dp.approval_status, dp.fleet_partner_id, dp.licence_number_hash IS NOT NULL AS has_licence, dp.licence_valid_until, u.status AS user_status
          INTO r
          FROM driver_profiles dp JOIN users u ON u.id = dp.user_id
         WHERE dp.id = p_driver AND dp.deleted_at IS NULL;
        IF NOT FOUND THEN RETURN ARRAY['DRIVER_NOT_FOUND']; END IF;
        IF r.user_status <> 'active' THEN b := array_append(b, 'ACCOUNT_NOT_ACTIVE'); END IF;
        IF r.approval_status <> 'approved' THEN b := array_append(b, 'DRIVER_NOT_APPROVED'); END IF;
        IF NOT r.has_licence OR r.licence_valid_until IS NULL THEN
          b := array_append(b, 'LICENCE_MISSING');
        ELSIF r.licence_valid_until < p_on THEN
          b := array_append(b, 'LICENCE_EXPIRED');
        END IF;
        IF r.fleet_partner_id IS NOT NULL AND NOT EXISTS (
             SELECT 1 FROM fleet_partners fp WHERE fp.id = r.fleet_partner_id AND fp.deleted_at IS NULL
                AND fp.approval_status = 'approved' AND fp.operational_status = 'active') THEN
          b := array_append(b, 'PARTNER_NOT_OPERATIONAL');
        END IF;
        IF cardinality(fn_driver_blocking_gaps(p_driver, p_on)) > 0 THEN b := array_append(b, 'DOCUMENTS_NONCOMPLIANT'); END IF;
        RETURN b;
      END
      $$
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP FUNCTION IF EXISTS fn_driver_eligibility_blockers`);
    await q.query(`DROP FUNCTION IF EXISTS fn_driver_blocking_gaps`);
    await q.query(`DROP FUNCTION IF EXISTS fn_driver_document_valid`);
  }
}
