import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 11 (decision D-29): separate CATEGORY ACTIVATION from COMMERCIAL OPERATING ELIGIBILITY. Forward migration;
 * spec: scripts/db-gen/spec/m02-m04.ts `vehicle_categories`.
 *
 * `status = active` means staff may register vehicles in the category (administrative preparation). It cannot also mean
 * "customers may book it", because commercial two-wheeler passenger transport must not be assumed lawful everywhere. A second
 * axis is stored: `operating_eligibility` = `eligible` | `compliance_pending`.
 *  - `compliance_pending`: vehicles and drivers can be prepared, but the category is NOT offered for customer bookings or new
 *    assignments until staff record that jurisdiction-specific compliance was verified (audited, step-up, reason).
 *  - consumers (Phase 12 search/booking, assignment guard from 11.18) must require status = 'active' AND
 *    operating_eligibility = 'eligible'.
 * Default `eligible` keeps every existing category unchanged. Existing two-wheeler categories (class motorcycle or scooter,
 * e.g. BIKE and SCOOTY) are set to `compliance_pending`; nothing is asserted about any statute.
 * down() drops the column (the verification state is lost).
 */
export class CategoryOperatingEligibility1796002700000 implements MigrationInterface {
  name = 'CategoryOperatingEligibility1796002700000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE vehicle_categories ADD COLUMN operating_eligibility text NOT NULL DEFAULT 'eligible'`);
    await q.query(`ALTER TABLE vehicle_categories ADD CONSTRAINT ck_vehicle_categories_operating_eligibility CHECK (operating_eligibility IN ('eligible','compliance_pending'))`);
    await q.query(`UPDATE vehicle_categories SET operating_eligibility = 'compliance_pending' WHERE vehicle_class IN ('motorcycle','scooter')`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE vehicle_categories DROP CONSTRAINT ck_vehicle_categories_operating_eligibility`);
    await q.query(`ALTER TABLE vehicle_categories DROP COLUMN operating_eligibility`);
  }
}
