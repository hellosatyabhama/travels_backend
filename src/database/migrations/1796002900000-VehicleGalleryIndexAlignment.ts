import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 11.9 forward correction of 1796002800000 (that migration is applied and locked, so it is not edited).
 * The architecture guards found two redundant FK indexes (each already the leading column of another index) and the generator spec
 * models "one photo per file" as a unique INDEX, not a table constraint. This aligns the live schema with the spec. Idempotent:
 * every statement tolerates a database where it was already applied by hand.
 */
export class VehicleGalleryIndexAlignment1796002900000 implements MigrationInterface {
  name = 'VehicleGalleryIndexAlignment1796002900000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS ix_vehicle_photos_vehicle_id_fk`); // covered by ix_vehicle_photos_vehicle_order
    await q.query(`DROP INDEX IF EXISTS ix_vehicle_document_policies_document_type_id_fk`); // covered by ix_vehicle_document_policies_lookup
    await q.query(`ALTER TABLE vehicle_photos DROP CONSTRAINT IF EXISTS uq_vehicle_photos_file_id`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_vehicle_photos_file_id ON vehicle_photos (file_id)`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS uq_vehicle_photos_file_id`);
    await q.query(`ALTER TABLE vehicle_photos ADD CONSTRAINT uq_vehicle_photos_file_id UNIQUE (file_id)`);
    await q.query(`CREATE INDEX IF NOT EXISTS ix_vehicle_photos_vehicle_id_fk ON vehicle_photos (vehicle_id)`);
    await q.query(`CREATE INDEX IF NOT EXISTS ix_vehicle_document_policies_document_type_id_fk ON vehicle_document_policies (document_type_id)`);
  }
}
