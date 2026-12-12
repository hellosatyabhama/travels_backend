import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 10 persistence gap (forward migration; spec: scripts/db-gen/spec/m02-m04.ts, customer_profiles).
 *
 * A customer's profile picture is a private stored file (stored_files.category = 'profile_photo') but nothing
 * pointed from the customer to it. A single nullable reference is added instead of a new table:
 *  - ON DELETE SET NULL: removing a file row can never delete the profile.
 *  - the partial unique index guarantees one file is never the picture of two customers, which is what lets
 *    the replacement flow delete the previous file safely (it is referenced by nobody else).
 */
export class CustomerPhase101796002100000 implements MigrationInterface {
  name = 'CustomerPhase101796002100000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE customer_profiles ADD COLUMN profile_photo_file_id uuid NULL`);
    await queryRunner.query(`
      ALTER TABLE customer_profiles ADD CONSTRAINT fk_customer_profiles_profile_photo_file_id FOREIGN KEY (profile_photo_file_id) REFERENCES stored_files (id) ON DELETE SET NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_customer_profiles_profile_photo_file ON customer_profiles (profile_photo_file_id) WHERE profile_photo_file_id IS NOT NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX uq_customer_profiles_profile_photo_file`);
    await queryRunner.query(`ALTER TABLE customer_profiles DROP CONSTRAINT fk_customer_profiles_profile_photo_file_id`);
    await queryRunner.query(`ALTER TABLE customer_profiles DROP COLUMN profile_photo_file_id`);
  }
}
