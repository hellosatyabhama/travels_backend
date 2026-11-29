// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.1b (dependency: file metadata is referenced by many domains))
import { MigrationInterface, QueryRunner } from 'typeorm';

export class PlatformFiles1796000200000 implements MigrationInterface {
  name = 'PlatformFiles1796000200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE stored_files (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        storage_provider TEXT NOT NULL DEFAULT 'local',
        storage_key VARCHAR(500) NOT NULL,
        original_filename VARCHAR(255) NOT NULL,
        mime_type VARCHAR(150) NOT NULL,
        size_bytes BIGINT NOT NULL,
        sha256 CHAR(64) NOT NULL,
        category TEXT NOT NULL,
        uploaded_by UUID,
        verification_status TEXT NOT NULL DEFAULT 'unverified',
        scan_status TEXT NOT NULL DEFAULT 'pending',
        retention_until TIMESTAMPTZ,
        expires_at TIMESTAMPTZ,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_stored_files PRIMARY KEY (id),
        CONSTRAINT fk_stored_files_uploaded_by FOREIGN KEY (uploaded_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_stored_files_storage_provider CHECK (storage_provider IN ('local', 's3')),
        CONSTRAINT ck_stored_files_size_bytes_pos CHECK (size_bytes > 0),
        CONSTRAINT ck_stored_files_sha256_fmt CHECK (sha256 ~ '^[0-9a-f]{64}$'),
        CONSTRAINT ck_stored_files_category CHECK (category IN ('vehicle_document', 'driver_document', 'partner_document', 'support_attachment', 'trip_receipt', 'invoice_pdf', 'profile_photo', 'vehicle_photo', 'enquiry_attachment', 'cms_asset', 'other')),
        CONSTRAINT ck_stored_files_verification_status CHECK (verification_status IN ('unverified', 'verified', 'rejected')),
        CONSTRAINT ck_stored_files_scan_status CHECK (scan_status IN ('pending', 'clean', 'infected', 'failed', 'skipped')),
        CONSTRAINT ck_stored_files_storage_key_relative CHECK (storage_key !~ '(^/|\\.\\.|^[A-Za-z]:)'),
        CONSTRAINT ck_stored_files_mime_format CHECK (mime_type ~ '^[a-z0-9.+-]+/[a-z0-9.+-]+$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_stored_files_location ON stored_files (storage_provider, storage_key)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_stored_files_sha256 ON stored_files (sha256)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_stored_files_uploader_time ON stored_files (uploaded_by, created_at DESC) WHERE uploaded_by IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_stored_files_category_status ON stored_files (category, scan_status) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_stored_files_expiry ON stored_files (retention_until) WHERE retention_until IS NOT NULL AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_stored_files_updated_at BEFORE UPDATE ON stored_files FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE stored_files IS 'MASTER: Metadata for files held in private storage. Binary content is never stored in PostgreSQL.'
    `);
    await queryRunner.query(`
      CREATE TABLE file_access_records (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        file_id UUID NOT NULL,
        accessed_by UUID,
        access_type TEXT NOT NULL,
        ip_address INET,
        correlation_id VARCHAR(100),
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_file_access_records PRIMARY KEY (id),
        CONSTRAINT fk_file_access_records_file_id FOREIGN KEY (file_id) REFERENCES stored_files (id) ON DELETE RESTRICT,
        CONSTRAINT fk_file_access_records_accessed_by FOREIGN KEY (accessed_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_file_access_records_access_type CHECK (access_type IN ('upload', 'download', 'view', 'delete', 'signed_url_issued'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_file_access_records_file_time ON file_access_records (file_id, occurred_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_file_access_records_user_time ON file_access_records (accessed_by, occurred_at DESC) WHERE accessed_by IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_file_access_records_append_only BEFORE UPDATE OR DELETE ON file_access_records FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE file_access_records IS 'AUDIT: Append-only log of access to stored files (no public paths are ever issued).'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS file_access_records CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS stored_files CASCADE
    `);
  }
}
