import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 11.9 / 11.10 forward migration (specs: scripts/db-gen/spec/m05-fleet.ts `vehicle_photos`, `vehicle_document_policies`).
 *
 * vehicle_photos (D-07): the vehicle photo gallery. The AUTHORITATIVE primary-photo state is `vehicle_photos.is_primary` (at most one
 * per vehicle, partial unique index). `vehicles.primary_photo_file_id` (Phase 8) stays as a MIRROR that only the AFTER trigger
 * `trg_vehicle_photos_sync_primary` writes, so the two can never drift. A file can back one photo only (unique file_id) and must be a
 * live `vehicle_photo` file (guard trigger).
 *
 * vehicle_document_policies (D-31): configurable requirement overrides per vehicle class / category / state / city with effective
 * dates. `document_types.is_required` remains the BASELINE; only an ACTIVE (approved) policy overrides it. No statutory content is
 * seeded. At most one active policy per identical scope and overlapping period (exclusion constraint on scope_key + validity).
 *
 * down(): drops both tables and their functions; the gallery and the policies are lost (the stored files stay).
 */
export class VehiclePhotosAndDocumentPolicies1796002800000 implements MigrationInterface {
  name = 'VehiclePhotosAndDocumentPolicies1796002800000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE vehicle_photos (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        vehicle_id UUID NOT NULL,
        file_id UUID NOT NULL,
        position SMALLINT NOT NULL DEFAULT 0,
        is_primary BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_vehicle_photos PRIMARY KEY (id),
        CONSTRAINT uq_vehicle_photos_file_id UNIQUE (file_id),
        CONSTRAINT fk_vehicle_photos_vehicle_id FOREIGN KEY (vehicle_id) REFERENCES vehicles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_vehicle_photos_file_id FOREIGN KEY (file_id) REFERENCES stored_files (id) ON DELETE RESTRICT,
        CONSTRAINT ck_vehicle_photos_position_nonneg CHECK (position >= 0)
      )
    `);
    await q.query(`CREATE UNIQUE INDEX uq_vehicle_photos_one_primary_per_vehicle ON vehicle_photos (vehicle_id) WHERE is_primary`);
    await q.query(`CREATE INDEX ix_vehicle_photos_vehicle_order ON vehicle_photos (vehicle_id, position)`);
    await q.query(`CREATE INDEX ix_vehicle_photos_vehicle_id_fk ON vehicle_photos (vehicle_id)`);
    await q.query(`CREATE TRIGGER trg_vehicle_photos_updated_at BEFORE UPDATE ON vehicle_photos FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()`);
    await q.query(`
      CREATE FUNCTION fn_vehicle_photo_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
         DECLARE f stored_files%ROWTYPE;
         BEGIN
           IF TG_OP = 'UPDATE' AND NEW.file_id IS DISTINCT FROM OLD.file_id THEN
             RAISE EXCEPTION 'the file of a vehicle photo cannot be replaced' USING ERRCODE = 'check_violation';
           END IF;
           IF TG_OP = 'UPDATE' AND NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id THEN
             RAISE EXCEPTION 'a vehicle photo cannot move to another vehicle' USING ERRCODE = 'check_violation';
           END IF;
           IF TG_OP = 'INSERT' THEN
             SELECT * INTO f FROM stored_files WHERE id = NEW.file_id FOR UPDATE;
             IF NOT FOUND OR f.deleted_at IS NOT NULL THEN
               RAISE EXCEPTION 'photo file does not exist' USING ERRCODE = 'check_violation';
             END IF;
             IF f.category <> 'vehicle_photo' THEN
               RAISE EXCEPTION 'file category % cannot back a vehicle photo', f.category USING ERRCODE = 'check_violation';
             END IF;
           END IF;
           RETURN NEW;
         END $$
    `);
    await q.query(`CREATE TRIGGER trg_vehicle_photos_guard BEFORE INSERT OR UPDATE ON vehicle_photos FOR EACH ROW EXECUTE FUNCTION fn_vehicle_photo_guard()`);
    await q.query(`
      CREATE FUNCTION fn_vehicle_photo_sync_primary() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
         BEGIN
           IF TG_OP <> 'INSERT' THEN
             UPDATE vehicles SET primary_photo_file_id = (SELECT file_id FROM vehicle_photos WHERE vehicle_id = OLD.vehicle_id AND is_primary) WHERE id = OLD.vehicle_id;
           END IF;
           IF TG_OP <> 'DELETE' THEN
             UPDATE vehicles SET primary_photo_file_id = (SELECT file_id FROM vehicle_photos WHERE vehicle_id = NEW.vehicle_id AND is_primary) WHERE id = NEW.vehicle_id;
           END IF;
           RETURN NULL;
         END $$
    `);
    await q.query(`CREATE TRIGGER trg_vehicle_photos_sync_primary AFTER INSERT OR UPDATE OR DELETE ON vehicle_photos FOR EACH ROW EXECUTE FUNCTION fn_vehicle_photo_sync_primary()`);

    await q.query(`
      CREATE TABLE vehicle_document_policies (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        document_type_id UUID NOT NULL,
        vehicle_class TEXT,
        vehicle_category_id UUID,
        state_id UUID,
        city_id UUID,
        requirement TEXT NOT NULL,
        effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
        effective_until DATE,
        status TEXT NOT NULL DEFAULT 'draft',
        source_reference VARCHAR(300),
        approved_by UUID,
        approved_at TIMESTAMPTZ,
        validity daterange GENERATED ALWAYS AS (daterange(effective_from,effective_until,'[]')) STORED,
        scope_key TEXT GENERATED ALWAYS AS ((document_type_id::text||'|'||COALESCE(vehicle_category_id::text,'*')||'|'||COALESCE(vehicle_class,'*')||'|'||COALESCE(state_id::text,'*')||'|'||COALESCE(city_id::text,'*'))) STORED,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_vehicle_document_policies PRIMARY KEY (id),
        CONSTRAINT fk_vehicle_document_policies_document_type_id FOREIGN KEY (document_type_id) REFERENCES document_types (id) ON DELETE RESTRICT,
        CONSTRAINT fk_vehicle_document_policies_vehicle_category_id FOREIGN KEY (vehicle_category_id) REFERENCES vehicle_categories (id) ON DELETE RESTRICT,
        CONSTRAINT fk_vehicle_document_policies_state_id FOREIGN KEY (state_id) REFERENCES states (id) ON DELETE RESTRICT,
        CONSTRAINT fk_vehicle_document_policies_city_id FOREIGN KEY (city_id) REFERENCES cities (id) ON DELETE RESTRICT,
        CONSTRAINT fk_vehicle_document_policies_approved_by FOREIGN KEY (approved_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_vehicle_document_policies_vehicle_class CHECK (vehicle_class IN ('hatchback', 'sedan', 'suv', 'mpv', 'van', 'tempo_traveller', 'mini_bus', 'motorcycle', 'scooter', 'other')),
        CONSTRAINT ck_vehicle_document_policies_requirement CHECK (requirement IN ('required', 'optional')),
        CONSTRAINT ck_vehicle_document_policies_status CHECK (status IN ('draft', 'active', 'retired')),
        CONSTRAINT ck_vehicle_document_policies_effective_order CHECK (effective_until IS NULL OR effective_until >= effective_from),
        CONSTRAINT ck_vehicle_document_policies_active_requires_approval CHECK (status <> 'active' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
        CONSTRAINT ex_vehicle_document_policies_one_active_per_scope_period EXCLUDE USING gist (scope_key WITH =, validity WITH &&) WHERE (status = 'active')
      )
    `);
    await q.query(`CREATE INDEX ix_vehicle_document_policies_lookup ON vehicle_document_policies (document_type_id, status)`);
    for (const c of ['document_type_id', 'vehicle_category_id', 'state_id', 'city_id', 'approved_by']) {
      await q.query(`CREATE INDEX ix_vehicle_document_policies_${c}_fk ON vehicle_document_policies (${c})`);
    }
    await q.query(`CREATE TRIGGER trg_vehicle_document_policies_updated_at BEFORE UPDATE ON vehicle_document_policies FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE vehicle_document_policies`);
    await q.query(`DROP TABLE vehicle_photos`);
    await q.query(`DROP FUNCTION fn_vehicle_photo_sync_primary()`);
    await q.query(`DROP FUNCTION fn_vehicle_photo_guard()`);
  }
}
