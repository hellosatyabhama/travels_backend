import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 11.2 persistence gaps (forward migration; spec: scripts/db-gen/spec/m02-m04.ts `stored_files`, m05-fleet.ts document tables).
 *
 * 1. stored_files could say "clean" but could not prove WHICH bytes were scanned, by whom, or when. Scan evidence columns are
 *    added (no new table) and a CHECK ties a `clean` verdict to the file's own SHA-256.
 * 2. Nothing stopped a file's identity or verdict from being rewritten after the fact. A trigger makes the file's bytes identity
 *    (key, provider, sha256, size, mime, category) immutable and makes `clean` / `infected` / `skipped` terminal: a changed file
 *    must be a NEW row and therefore a new scan cycle.
 * 3. Nothing stopped one stored file from backing two document records, or a quarantined / unscanned file from backing a
 *    document under review or approved. A trigger on the three document tables enforces: file exists, is live, has the right
 *    category, is referenced by no other document, never changes after insert, and is `clean` (bound to its hash) before the
 *    document may be `under_review` or `approved`. The service validates first for friendly errors; this is the backstop.
 *    A rejected document is allowed in any scan state (an infected upload must be rejectable).
 * Malware scanning (stored_files.scan_status) and administrative verification (document `status`) stay independent columns.
 */
export class DocumentEngine1796002400000 implements MigrationInterface {
  name = 'DocumentEngine1796002400000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE stored_files
        ADD COLUMN scan_engine varchar(60) NULL,
        ADD COLUMN scan_engine_version varchar(120) NULL,
        ADD COLUMN scanned_at timestamptz NULL,
        ADD COLUMN scanned_sha256 char(64) NULL,
        ADD COLUMN scan_attempts integer NOT NULL DEFAULT 0,
        ADD COLUMN scan_next_attempt_at timestamptz NULL,
        ADD COLUMN scan_lease_until timestamptz NULL,
        ADD COLUMN scan_failure_code varchar(60) NULL
    `);
    await q.query(`
      ALTER TABLE stored_files
        ADD CONSTRAINT ck_stored_files_scanned_sha256_fmt CHECK (scanned_sha256 IS NULL OR scanned_sha256 ~ '^[0-9a-f]{64}$'),
        ADD CONSTRAINT ck_stored_files_scan_attempts_nonneg CHECK (scan_attempts >= 0),
        ADD CONSTRAINT ck_stored_files_scan_clean_bound CHECK (scan_status <> 'clean' OR (scanned_at IS NOT NULL AND scanned_sha256 = sha256 AND scan_engine IS NOT NULL)),
        ADD CONSTRAINT ck_stored_files_scan_infected_recorded CHECK (scan_status <> 'infected' OR (scanned_at IS NOT NULL AND scanned_sha256 = sha256)),
        ADD CONSTRAINT ck_stored_files_verified_requires_clean_scan CHECK (verification_status <> 'verified' OR scan_status = 'clean'),
        ADD CONSTRAINT ck_stored_files_documents_never_skip_scan CHECK (category NOT IN ('vehicle_document','driver_document','partner_document') OR scan_status <> 'skipped')
    `);
    await q.query(`
      CREATE INDEX ix_stored_files_scan_due ON stored_files (scan_next_attempt_at) WHERE scan_status IN ('pending','failed') AND deleted_at IS NULL
    `);

    await q.query(`
      CREATE FUNCTION fn_stored_files_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      BEGIN
        IF NEW.storage_provider IS DISTINCT FROM OLD.storage_provider OR NEW.storage_key IS DISTINCT FROM OLD.storage_key
           OR NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
           OR NEW.mime_type IS DISTINCT FROM OLD.mime_type OR NEW.category IS DISTINCT FROM OLD.category THEN
          RAISE EXCEPTION 'stored file identity (location, hash, size, type, category) is immutable' USING ERRCODE = 'check_violation';
        END IF;
        IF OLD.uploaded_by IS NOT NULL AND NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by AND NEW.uploaded_by IS NOT NULL THEN
          RAISE EXCEPTION 'stored file uploader is immutable' USING ERRCODE = 'check_violation';
        END IF;
        IF OLD.scan_status IN ('clean','infected','skipped') AND (
             NEW.scan_status IS DISTINCT FROM OLD.scan_status OR NEW.scanned_sha256 IS DISTINCT FROM OLD.scanned_sha256
             OR NEW.scanned_at IS DISTINCT FROM OLD.scanned_at OR NEW.scan_engine IS DISTINCT FROM OLD.scan_engine) THEN
          RAISE EXCEPTION 'a % scan verdict is final; a changed file needs a new file record and a new scan', OLD.scan_status USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END $$
    `);
    await q.query(`CREATE TRIGGER trg_stored_files_guard BEFORE UPDATE ON stored_files FOR EACH ROW EXECUTE FUNCTION fn_stored_files_guard()`);

    await q.query(`
      CREATE FUNCTION fn_document_file_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      DECLARE f stored_files%ROWTYPE; expected text; n int;
      BEGIN
        IF TG_OP = 'UPDATE' AND NEW.file_id IS DISTINCT FROM OLD.file_id THEN
          RAISE EXCEPTION 'the file of a document cannot be replaced; submit a new document (new scan cycle)' USING ERRCODE = 'check_violation';
        END IF;
        expected := CASE TG_TABLE_NAME WHEN 'vehicle_documents' THEN 'vehicle_document' WHEN 'driver_documents' THEN 'driver_document' ELSE 'partner_document' END;
        IF TG_OP = 'INSERT' THEN
          -- row lock: serialises concurrent attempts to attach the same file (even to different document tables)
          SELECT * INTO f FROM stored_files WHERE id = NEW.file_id FOR UPDATE;
          IF NOT FOUND OR f.deleted_at IS NOT NULL THEN
            RAISE EXCEPTION 'document file does not exist' USING ERRCODE = 'check_violation';
          END IF;
          IF f.category <> expected THEN
            RAISE EXCEPTION 'file category % cannot back a % record', f.category, TG_TABLE_NAME USING ERRCODE = 'check_violation';
          END IF;
          SELECT (SELECT count(*) FROM vehicle_documents WHERE file_id = NEW.file_id)
               + (SELECT count(*) FROM driver_documents WHERE file_id = NEW.file_id)
               + (SELECT count(*) FROM fleet_partner_documents WHERE file_id = NEW.file_id) INTO n;
          IF n > 0 THEN
            RAISE EXCEPTION 'file is already attached to a document' USING ERRCODE = 'unique_violation';
          END IF;
        ELSE
          SELECT * INTO f FROM stored_files WHERE id = NEW.file_id;
        END IF;
        IF NEW.status IN ('under_review','approved') AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
          IF f.scan_status <> 'clean' OR f.scanned_sha256 IS DISTINCT FROM f.sha256 THEN
            RAISE EXCEPTION 'a document cannot be % until its file has a clean scan result for its current content', NEW.status USING ERRCODE = 'check_violation';
          END IF;
        END IF;
        RETURN NEW;
      END $$
    `);
    for (const t of ['vehicle_documents', 'driver_documents', 'fleet_partner_documents']) {
      await q.query(`DROP INDEX ix_${t}_file`);
      await q.query(`CREATE UNIQUE INDEX uq_${t}_file ON ${t} (file_id)`);
      await q.query(`CREATE TRIGGER trg_${t}_file_guard BEFORE INSERT OR UPDATE ON ${t} FOR EACH ROW EXECUTE FUNCTION fn_document_file_guard()`);
    }
  }

  async down(q: QueryRunner): Promise<void> {
    for (const t of ['vehicle_documents', 'driver_documents', 'fleet_partner_documents']) {
      await q.query(`DROP TRIGGER trg_${t}_file_guard ON ${t}`);
      await q.query(`DROP INDEX uq_${t}_file`);
      await q.query(`CREATE INDEX ix_${t}_file ON ${t} (file_id)`);
    }
    await q.query(`DROP FUNCTION fn_document_file_guard()`);
    await q.query(`DROP TRIGGER trg_stored_files_guard ON stored_files`);
    await q.query(`DROP FUNCTION fn_stored_files_guard()`);
    await q.query(`DROP INDEX ix_stored_files_scan_due`);
    await q.query(`
      ALTER TABLE stored_files
        DROP CONSTRAINT ck_stored_files_documents_never_skip_scan, DROP CONSTRAINT ck_stored_files_verified_requires_clean_scan,
        DROP CONSTRAINT ck_stored_files_scan_infected_recorded, DROP CONSTRAINT ck_stored_files_scan_clean_bound,
        DROP CONSTRAINT IF EXISTS ck_stored_files_scan_attempts_nonneg, DROP CONSTRAINT ck_stored_files_scanned_sha256_fmt
    `);
    await q.query(`
      ALTER TABLE stored_files DROP COLUMN scan_failure_code, DROP COLUMN scan_lease_until, DROP COLUMN scan_next_attempt_at,
        DROP COLUMN scan_attempts, DROP COLUMN scanned_sha256, DROP COLUMN scanned_at, DROP COLUMN scan_engine_version, DROP COLUMN scan_engine
    `);
  }
}
