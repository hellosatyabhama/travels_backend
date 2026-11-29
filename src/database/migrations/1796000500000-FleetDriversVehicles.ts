// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.4)
import { MigrationInterface, QueryRunner } from 'typeorm';

export class FleetDriversVehicles1796000500000 implements MigrationInterface {
  name = 'FleetDriversVehicles1796000500000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE fleet_partners (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        partner_type TEXT NOT NULL,
        legal_name VARCHAR(200) NOT NULL,
        trade_name VARCHAR(200),
        gstin VARCHAR(15),
        pan VARCHAR(10),
        contact_name VARCHAR(150) NOT NULL,
        contact_email CITEXT,
        contact_phone VARCHAR(16) NOT NULL,
        operational_status TEXT NOT NULL DEFAULT 'inactive',
        approval_status TEXT NOT NULL DEFAULT 'pending',
        self_service_enabled BOOLEAN NOT NULL DEFAULT false,
        approved_by UUID,
        approved_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_fleet_partners PRIMARY KEY (id),
        CONSTRAINT fk_fleet_partners_approved_by FOREIGN KEY (approved_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_fleet_partners_partner_type CHECK (partner_type IN ('individual', 'business')),
        CONSTRAINT ck_fleet_partners_contact_phone_fmt CHECK (contact_phone ~ '^\\+[1-9][0-9]{7,14}$'),
        CONSTRAINT ck_fleet_partners_operational_status CHECK (operational_status IN ('inactive', 'active', 'suspended')),
        CONSTRAINT ck_fleet_partners_approval_status CHECK (approval_status IN ('pending', 'approved', 'rejected', 'suspended')),
        CONSTRAINT ck_fleet_partners_gstin_format CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
        CONSTRAINT ck_fleet_partners_pan_format CHECK (pan IS NULL OR pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
        CONSTRAINT ck_fleet_partners_approved_has_actor CHECK (approval_status <> 'approved' OR (approved_at IS NOT NULL AND approved_by IS NOT NULL)),
        CONSTRAINT ck_fleet_partners_active_requires_approval CHECK (operational_status <> 'active' OR approval_status = 'approved')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_fleet_partners_gstin_live ON fleet_partners (gstin) WHERE gstin IS NOT NULL AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_fleet_partners_approval ON fleet_partners (approval_status) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_fleet_partners_approved_by_fk ON fleet_partners (approved_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_fleet_partners_updated_at BEFORE UPDATE ON fleet_partners FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE fleet_partners IS 'MASTER: Fleet operators (individual or business). Self-service portal is a future phase.'
    `);
    await queryRunner.query(`
      CREATE TABLE fleet_partner_users (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        partner_id UUID NOT NULL,
        user_id UUID NOT NULL,
        membership_role TEXT NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_fleet_partner_users PRIMARY KEY (id),
        CONSTRAINT fk_fleet_partner_users_partner_id FOREIGN KEY (partner_id) REFERENCES fleet_partners (id) ON DELETE RESTRICT,
        CONSTRAINT fk_fleet_partner_users_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_fleet_partner_users_membership_role CHECK (membership_role IN ('owner', 'manager', 'staff'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_fleet_partner_users_partner_user ON fleet_partner_users (partner_id, user_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_fleet_partner_users_user ON fleet_partner_users (user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_fleet_partner_users_updated_at BEFORE UPDATE ON fleet_partner_users FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE fleet_partner_users IS 'ASSOCIATION: Membership of platform users in a fleet partner organisation.'
    `);
    await queryRunner.query(`
      CREATE TABLE fleet_partner_addresses (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        partner_id UUID NOT NULL,
        address_type TEXT NOT NULL,
        line1 VARCHAR(200) NOT NULL,
        line2 VARCHAR(200),
        city VARCHAR(100) NOT NULL,
        state_name VARCHAR(100),
        postal_code VARCHAR(12),
        country_code CHAR(2) NOT NULL DEFAULT 'IN',
        location geometry(Point,4326),
        is_primary BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_fleet_partner_addresses PRIMARY KEY (id),
        CONSTRAINT fk_fleet_partner_addresses_partner_id FOREIGN KEY (partner_id) REFERENCES fleet_partners (id) ON DELETE RESTRICT,
        CONSTRAINT ck_fleet_partner_addresses_address_type CHECK (address_type IN ('registered', 'operating', 'billing')),
        CONSTRAINT ck_fleet_partner_addresses_location_fmt CHECK (ST_X(location) BETWEEN -180 AND 180 AND ST_Y(location) BETWEEN -90 AND 90)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_fleet_partner_addresses_one_primary_per_type ON fleet_partner_addresses (partner_id, address_type) WHERE is_primary AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX gx_fleet_partner_addresses_location ON fleet_partner_addresses USING gist (location) WHERE location IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_fleet_partner_addresses_updated_at BEFORE UPDATE ON fleet_partner_addresses FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE fleet_partner_addresses IS 'MASTER: Registered / operating / billing addresses of a partner.'
    `);
    await queryRunner.query(`
      CREATE TABLE document_types (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        code VARCHAR(60) NOT NULL,
        owner_type TEXT NOT NULL,
        name VARCHAR(150) NOT NULL,
        requires_expiry BOOLEAN NOT NULL DEFAULT true,
        is_required BOOLEAN NOT NULL DEFAULT true,
        blocks_assignment_when_expired BOOLEAN NOT NULL DEFAULT true,
        reminder_days_before_expiry INTEGER,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_document_types PRIMARY KEY (id),
        CONSTRAINT ck_document_types_owner_type CHECK (owner_type IN ('vehicle', 'driver', 'fleet_partner')),
        CONSTRAINT ck_document_types_status CHECK (status IN ('active', 'inactive'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_document_types_code ON document_types (code)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_document_types_updated_at BEFORE UPDATE ON document_types FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE document_types IS 'CONFIGURATION: Document type catalogue (registration, insurance, licence ...). Seeded reference data.'
    `);
    await queryRunner.query(`
      CREATE TABLE vehicles (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        registration_number VARCHAR(20) NOT NULL,
        fleet_partner_id UUID,
        vehicle_category_id UUID NOT NULL,
        service_area_id UUID,
        manufacturer VARCHAR(80) NOT NULL,
        model VARCHAR(80) NOT NULL,
        manufacturing_year SMALLINT NOT NULL,
        color VARCHAR(40),
        seating_capacity SMALLINT NOT NULL,
        large_luggage_capacity SMALLINT NOT NULL DEFAULT 0,
        small_luggage_capacity SMALLINT NOT NULL DEFAULT 0,
        ac_available BOOLEAN NOT NULL DEFAULT true,
        status TEXT NOT NULL DEFAULT 'pending_approval',
        primary_photo_file_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_vehicles PRIMARY KEY (id),
        CONSTRAINT fk_vehicles_fleet_partner_id FOREIGN KEY (fleet_partner_id) REFERENCES fleet_partners (id) ON DELETE RESTRICT,
        CONSTRAINT fk_vehicles_vehicle_category_id FOREIGN KEY (vehicle_category_id) REFERENCES vehicle_categories (id) ON DELETE RESTRICT,
        CONSTRAINT fk_vehicles_service_area_id FOREIGN KEY (service_area_id) REFERENCES service_areas (id) ON DELETE RESTRICT,
        CONSTRAINT fk_vehicles_primary_photo_file_id FOREIGN KEY (primary_photo_file_id) REFERENCES stored_files (id) ON DELETE SET NULL,
        CONSTRAINT ck_vehicles_large_luggage_capacity_nonneg CHECK (large_luggage_capacity >= 0),
        CONSTRAINT ck_vehicles_small_luggage_capacity_nonneg CHECK (small_luggage_capacity >= 0),
        CONSTRAINT ck_vehicles_status CHECK (status IN ('pending_approval', 'active', 'inactive', 'maintenance', 'suspended', 'retired')),
        CONSTRAINT ck_vehicles_registration_format CHECK (registration_number ~ '^[A-Z0-9]{6,20}$'),
        CONSTRAINT ck_vehicles_year_range CHECK (manufacturing_year BETWEEN 1990 AND 2100),
        CONSTRAINT ck_vehicles_seating_range CHECK (seating_capacity BETWEEN 4 AND 16)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_vehicles_registration_live ON vehicles (registration_number) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicles_partner_status ON vehicles (fleet_partner_id, status) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicles_area_category_status ON vehicles (service_area_id, vehicle_category_id, status) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicles_vehicle_category_id_fk ON vehicles (vehicle_category_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicles_primary_photo_file_id_fk ON vehicles (primary_photo_file_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_vehicles_updated_at BEFORE UPDATE ON vehicles FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE vehicles IS 'MASTER: Concrete vehicles. Document validity is derived from approved vehicle_documents.'
    `);
    await queryRunner.query(`
      CREATE TABLE vehicle_documents (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        vehicle_id UUID NOT NULL,
        document_type_id UUID NOT NULL,
        document_number VARCHAR(100),
        file_id UUID NOT NULL,
        issued_on DATE,
        expires_on DATE,
        status TEXT NOT NULL DEFAULT 'uploaded',
        reviewed_by UUID,
        reviewed_at TIMESTAMPTZ,
        rejection_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_vehicle_documents PRIMARY KEY (id),
        CONSTRAINT fk_vehicle_documents_vehicle_id FOREIGN KEY (vehicle_id) REFERENCES vehicles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_vehicle_documents_document_type_id FOREIGN KEY (document_type_id) REFERENCES document_types (id) ON DELETE RESTRICT,
        CONSTRAINT fk_vehicle_documents_file_id FOREIGN KEY (file_id) REFERENCES stored_files (id) ON DELETE RESTRICT,
        CONSTRAINT fk_vehicle_documents_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_vehicle_documents_status CHECK (status IN ('uploaded', 'under_review', 'approved', 'rejected', 'expired', 'superseded')),
        CONSTRAINT ck_vehicle_documents_validity_order CHECK (expires_on IS NULL OR issued_on IS NULL OR expires_on >= issued_on),
        CONSTRAINT ck_vehicle_documents_review_complete CHECK (status NOT IN ('approved','rejected') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
        CONSTRAINT ck_vehicle_documents_rejection_has_reason CHECK (status <> 'rejected' OR rejection_reason IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_vehicle_documents_one_approved_per_type ON vehicle_documents (vehicle_id, document_type_id) WHERE status = 'approved'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicle_documents_owner_status ON vehicle_documents (vehicle_id, status)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicle_documents_expiry ON vehicle_documents (expires_on) WHERE status = 'approved' AND expires_on IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicle_documents_file ON vehicle_documents (file_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicle_documents_document_type_id_fk ON vehicle_documents (document_type_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicle_documents_reviewed_by_fk ON vehicle_documents (reviewed_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_vehicle_documents_updated_at BEFORE UPDATE ON vehicle_documents FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE vehicle_documents IS 'MASTER: Vehicle compliance documents (registration, insurance, fitness, permit).'
    `);
    await queryRunner.query(`
      CREATE TABLE fleet_partner_documents (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        partner_id UUID NOT NULL,
        document_type_id UUID NOT NULL,
        document_number VARCHAR(100),
        file_id UUID NOT NULL,
        issued_on DATE,
        expires_on DATE,
        status TEXT NOT NULL DEFAULT 'uploaded',
        reviewed_by UUID,
        reviewed_at TIMESTAMPTZ,
        rejection_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_fleet_partner_documents PRIMARY KEY (id),
        CONSTRAINT fk_fleet_partner_documents_partner_id FOREIGN KEY (partner_id) REFERENCES fleet_partners (id) ON DELETE RESTRICT,
        CONSTRAINT fk_fleet_partner_documents_document_type_id FOREIGN KEY (document_type_id) REFERENCES document_types (id) ON DELETE RESTRICT,
        CONSTRAINT fk_fleet_partner_documents_file_id FOREIGN KEY (file_id) REFERENCES stored_files (id) ON DELETE RESTRICT,
        CONSTRAINT fk_fleet_partner_documents_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_fleet_partner_documents_status CHECK (status IN ('uploaded', 'under_review', 'approved', 'rejected', 'expired', 'superseded')),
        CONSTRAINT ck_fleet_partner_documents_validity_order CHECK (expires_on IS NULL OR issued_on IS NULL OR expires_on >= issued_on),
        CONSTRAINT ck_fleet_partner_documents_review_complete CHECK (status NOT IN ('approved','rejected') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
        CONSTRAINT ck_fleet_partner_documents_rejection_has_reason CHECK (status <> 'rejected' OR rejection_reason IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_fleet_partner_documents_one_approved_per_type ON fleet_partner_documents (partner_id, document_type_id) WHERE status = 'approved'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_fleet_partner_documents_owner_status ON fleet_partner_documents (partner_id, status)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_fleet_partner_documents_expiry ON fleet_partner_documents (expires_on) WHERE status = 'approved' AND expires_on IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_fleet_partner_documents_file ON fleet_partner_documents (file_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_fleet_partner_documents_document_type_id_fk ON fleet_partner_documents (document_type_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_fleet_partner_documents_reviewed_by_fk ON fleet_partner_documents (reviewed_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_fleet_partner_documents_updated_at BEFORE UPDATE ON fleet_partner_documents FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE fleet_partner_documents IS 'MASTER: Partner KYC / business documents.'
    `);
    await queryRunner.query(`
      CREATE TABLE vehicle_status_history (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        vehicle_id UUID NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        reason TEXT,
        changed_by UUID,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_vehicle_status_history PRIMARY KEY (id),
        CONSTRAINT fk_vehicle_status_history_vehicle_id FOREIGN KEY (vehicle_id) REFERENCES vehicles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_vehicle_status_history_changed_by FOREIGN KEY (changed_by) REFERENCES users (id) ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicle_status_history_vehicle_time ON vehicle_status_history (vehicle_id, occurred_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicle_status_history_changed_by_fk ON vehicle_status_history (changed_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_vehicle_status_history_append_only BEFORE UPDATE OR DELETE ON vehicle_status_history FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE vehicle_status_history IS 'HISTORICAL: Append-only vehicle status transitions.'
    `);
    await queryRunner.query(`
      CREATE TABLE vehicle_maintenance_records (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        vehicle_id UUID NOT NULL,
        maintenance_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'scheduled',
        scheduled_start TIMESTAMPTZ NOT NULL,
        scheduled_end TIMESTAMPTZ NOT NULL,
        completed_at TIMESTAMPTZ,
        odometer_km NUMERIC(10,1),
        cost_minor BIGINT,
        description TEXT,
        created_by UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_vehicle_maintenance_records PRIMARY KEY (id),
        CONSTRAINT fk_vehicle_maintenance_records_vehicle_id FOREIGN KEY (vehicle_id) REFERENCES vehicles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_vehicle_maintenance_records_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_vehicle_maintenance_records_maintenance_type CHECK (maintenance_type IN ('routine_service', 'repair', 'accident_repair', 'inspection', 'tyre', 'other')),
        CONSTRAINT ck_vehicle_maintenance_records_status CHECK (status IN ('scheduled', 'in_progress', 'completed', 'cancelled')),
        CONSTRAINT ck_vehicle_maintenance_records_cost_minor_fmt CHECK (cost_minor >= 0),
        CONSTRAINT ck_vehicle_maintenance_records_window_order CHECK (scheduled_end > scheduled_start)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicle_maintenance_records_vehicle_status ON vehicle_maintenance_records (vehicle_id, status)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicle_maintenance_records_schedule ON vehicle_maintenance_records (scheduled_start) WHERE status IN ('scheduled','in_progress')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicle_maintenance_records_created_by_fk ON vehicle_maintenance_records (created_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_vehicle_maintenance_records_updated_at BEFORE UPDATE ON vehicle_maintenance_records FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE vehicle_maintenance_records IS 'TRANSACTIONAL: Maintenance work; scheduled windows are mirrored as availability_blocks (kind=maintenance).'
    `);
    await queryRunner.query(`
      CREATE TABLE driver_profiles (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        fleet_partner_id UUID,
        licence_number_encrypted TEXT NOT NULL,
        licence_number_hash CHAR(64) NOT NULL,
        licence_number_last4 VARCHAR(4) NOT NULL,
        licence_class VARCHAR(30),
        licence_issued_on DATE,
        licence_valid_until DATE NOT NULL,
        approval_status TEXT NOT NULL DEFAULT 'pending_documents',
        eligibility_status TEXT NOT NULL DEFAULT 'ineligible',
        eligibility_reason VARCHAR(200),
        availability_status TEXT NOT NULL DEFAULT 'offline',
        default_vehicle_id UUID,
        rating_average NUMERIC(3,2),
        rating_count INTEGER NOT NULL DEFAULT 0,
        date_of_birth DATE,
        approved_by UUID,
        approved_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_driver_profiles PRIMARY KEY (id),
        CONSTRAINT fk_driver_profiles_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_driver_profiles_fleet_partner_id FOREIGN KEY (fleet_partner_id) REFERENCES fleet_partners (id) ON DELETE RESTRICT,
        CONSTRAINT fk_driver_profiles_default_vehicle_id FOREIGN KEY (default_vehicle_id) REFERENCES vehicles (id) ON DELETE SET NULL,
        CONSTRAINT fk_driver_profiles_approved_by FOREIGN KEY (approved_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_driver_profiles_licence_number_hash_fmt CHECK (licence_number_hash ~ '^[0-9a-f]{64}$'),
        CONSTRAINT ck_driver_profiles_approval_status CHECK (approval_status IN ('pending_documents', 'under_review', 'approved', 'changes_requested', 'suspended', 'rejected')),
        CONSTRAINT ck_driver_profiles_eligibility_status CHECK (eligibility_status IN ('ineligible', 'eligible')),
        CONSTRAINT ck_driver_profiles_availability_status CHECK (availability_status IN ('offline', 'online')),
        CONSTRAINT ck_driver_profiles_rating_count_nonneg CHECK (rating_count >= 0),
        CONSTRAINT ck_driver_profiles_rating_range CHECK (rating_average IS NULL OR rating_average BETWEEN 1 AND 5),
        CONSTRAINT ck_driver_profiles_eligible_requires_approval CHECK (eligibility_status <> 'eligible' OR approval_status = 'approved'),
        CONSTRAINT ck_driver_profiles_approved_has_actor CHECK (approval_status <> 'approved' OR (approved_at IS NOT NULL AND approved_by IS NOT NULL))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_driver_profiles_user_id ON driver_profiles (user_id)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_driver_profiles_licence_hash_live ON driver_profiles (licence_number_hash) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_profiles_partner ON driver_profiles (fleet_partner_id) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_profiles_dispatchable ON driver_profiles (availability_status, eligibility_status) WHERE deleted_at IS NULL AND eligibility_status = 'eligible'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_profiles_default_vehicle_id_fk ON driver_profiles (default_vehicle_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_profiles_approved_by_fk ON driver_profiles (approved_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_driver_profiles_updated_at BEFORE UPDATE ON driver_profiles FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE driver_profiles IS 'MASTER: Driver domain profile. Approval/eligibility is independent of authentication status.'
    `);
    await queryRunner.query(`
      CREATE TABLE driver_documents (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        driver_id UUID NOT NULL,
        document_type_id UUID NOT NULL,
        document_number VARCHAR(100),
        file_id UUID NOT NULL,
        issued_on DATE,
        expires_on DATE,
        status TEXT NOT NULL DEFAULT 'uploaded',
        reviewed_by UUID,
        reviewed_at TIMESTAMPTZ,
        rejection_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_driver_documents PRIMARY KEY (id),
        CONSTRAINT fk_driver_documents_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_driver_documents_document_type_id FOREIGN KEY (document_type_id) REFERENCES document_types (id) ON DELETE RESTRICT,
        CONSTRAINT fk_driver_documents_file_id FOREIGN KEY (file_id) REFERENCES stored_files (id) ON DELETE RESTRICT,
        CONSTRAINT fk_driver_documents_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_driver_documents_status CHECK (status IN ('uploaded', 'under_review', 'approved', 'rejected', 'expired', 'superseded')),
        CONSTRAINT ck_driver_documents_validity_order CHECK (expires_on IS NULL OR issued_on IS NULL OR expires_on >= issued_on),
        CONSTRAINT ck_driver_documents_review_complete CHECK (status NOT IN ('approved','rejected') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
        CONSTRAINT ck_driver_documents_rejection_has_reason CHECK (status <> 'rejected' OR rejection_reason IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_driver_documents_one_approved_per_type ON driver_documents (driver_id, document_type_id) WHERE status = 'approved'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_documents_owner_status ON driver_documents (driver_id, status)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_documents_expiry ON driver_documents (expires_on) WHERE status = 'approved' AND expires_on IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_documents_file ON driver_documents (file_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_documents_document_type_id_fk ON driver_documents (document_type_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_documents_reviewed_by_fk ON driver_documents (reviewed_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_driver_documents_updated_at BEFORE UPDATE ON driver_documents FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE driver_documents IS 'MASTER: Driver documents (licence, ID, police verification ...).'
    `);
    await queryRunner.query(`
      CREATE TABLE driver_status_history (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        driver_id UUID NOT NULL,
        status_type TEXT NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        reason TEXT,
        changed_by UUID,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_driver_status_history PRIMARY KEY (id),
        CONSTRAINT fk_driver_status_history_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_driver_status_history_changed_by FOREIGN KEY (changed_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_driver_status_history_status_type CHECK (status_type IN ('approval', 'eligibility', 'availability'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_status_history_driver_time ON driver_status_history (driver_id, occurred_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_status_history_changed_by_fk ON driver_status_history (changed_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_driver_status_history_append_only BEFORE UPDATE OR DELETE ON driver_status_history FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE driver_status_history IS 'HISTORICAL: Append-only driver approval/eligibility transitions.'
    `);
    await queryRunner.query(`
      CREATE TABLE driver_vehicle_assignments (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        driver_id UUID NOT NULL,
        vehicle_id UUID NOT NULL,
        starts_at TIMESTAMPTZ NOT NULL,
        ends_at TIMESTAMPTZ,
        valid_during TSTZRANGE GENERATED ALWAYS AS (tstzrange(starts_at,ends_at,'[)')) STORED,
        status TEXT NOT NULL DEFAULT 'active',
        assigned_by UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_driver_vehicle_assignments PRIMARY KEY (id),
        CONSTRAINT fk_driver_vehicle_assignments_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_driver_vehicle_assignments_vehicle_id FOREIGN KEY (vehicle_id) REFERENCES vehicles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_driver_vehicle_assignments_assigned_by FOREIGN KEY (assigned_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_driver_vehicle_assignments_status CHECK (status IN ('active', 'ended')),
        CONSTRAINT ck_driver_vehicle_assignments_window_order CHECK (ends_at IS NULL OR ends_at > starts_at),
        CONSTRAINT ex_driver_vehicle_assignments_driver_no_overlap EXCLUDE USING gist (driver_id WITH =, valid_during WITH &&) WHERE (status = 'active'),
        CONSTRAINT ex_driver_vehicle_assignments_vehicle_no_overlap EXCLUDE USING gist (vehicle_id WITH =, valid_during WITH &&) WHERE (status = 'active')
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_vehicle_assignments_vehicle ON driver_vehicle_assignments (vehicle_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_vehicle_assignments_driver_id_fk ON driver_vehicle_assignments (driver_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_vehicle_assignments_assigned_by_fk ON driver_vehicle_assignments (assigned_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_driver_vehicle_assignments_updated_at BEFORE UPDATE ON driver_vehicle_assignments FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE driver_vehicle_assignments IS 'ASSOCIATION: Standing driver-to-vehicle assignments. No overlapping active assignment per driver or vehicle.'
    `);
    await queryRunner.query(`
      CREATE TABLE driver_availability (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        driver_id UUID NOT NULL,
        day_of_week SMALLINT NOT NULL,
        start_time TIME NOT NULL,
        end_time TIME NOT NULL,
        valid_from DATE NOT NULL,
        valid_until DATE,
        validity DATERANGE GENERATED ALWAYS AS (daterange(valid_from,valid_until,'[]')) STORED,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_driver_availability PRIMARY KEY (id),
        CONSTRAINT fk_driver_availability_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE CASCADE,
        CONSTRAINT ck_driver_availability_dow_range CHECK (day_of_week BETWEEN 0 AND 6),
        CONSTRAINT ck_driver_availability_time_order CHECK (end_time > start_time),
        CONSTRAINT ck_driver_availability_validity_order CHECK (valid_until IS NULL OR valid_until >= valid_from),
        CONSTRAINT ex_driver_availability_one_window_per_day EXCLUDE USING gist (driver_id WITH =, day_of_week WITH =, validity WITH &&)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_availability_driver_id_fk ON driver_availability (driver_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_driver_availability_updated_at BEFORE UPDATE ON driver_availability FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE driver_availability IS 'CONFIGURATION: Recurring weekly working windows in local (Asia/Kolkata) time. Overnight windows are split.'
    `);
    await queryRunner.query(`
      CREATE TABLE availability_blocks (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        vehicle_id UUID,
        driver_id UUID,
        resource_id UUID GENERATED ALWAYS AS (COALESCE(vehicle_id,driver_id)) STORED,
        kind TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        starts_at TIMESTAMPTZ NOT NULL,
        ends_at TIMESTAMPTZ NOT NULL,
        period TSTZRANGE GENERATED ALWAYS AS (tstzrange(starts_at,ends_at,'[)')) STORED,
        expires_at TIMESTAMPTZ,
        booking_id UUID,
        maintenance_record_id UUID,
        reason TEXT,
        created_by UUID,
        released_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_availability_blocks PRIMARY KEY (id),
        CONSTRAINT fk_availability_blocks_vehicle_id FOREIGN KEY (vehicle_id) REFERENCES vehicles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_availability_blocks_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_availability_blocks_maintenance_record_id FOREIGN KEY (maintenance_record_id) REFERENCES vehicle_maintenance_records (id) ON DELETE SET NULL,
        CONSTRAINT fk_availability_blocks_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_availability_blocks_kind CHECK (kind IN ('hold', 'booked', 'buffer', 'maintenance', 'operator_block', 'leave', 'temporary_unavailability')),
        CONSTRAINT ck_availability_blocks_status CHECK (status IN ('active', 'released', 'expired')),
        CONSTRAINT ck_availability_blocks_one_resource CHECK (num_nonnulls(vehicle_id, driver_id) = 1),
        CONSTRAINT ck_availability_blocks_window_order CHECK (ends_at > starts_at),
        CONSTRAINT ck_availability_blocks_hold_has_expiry CHECK (kind <> 'hold' OR expires_at IS NOT NULL),
        CONSTRAINT ck_availability_blocks_booking_kinds_need_booking CHECK (kind NOT IN ('hold','booked','buffer') OR booking_id IS NOT NULL),
        CONSTRAINT ck_availability_blocks_released_consistent CHECK ((status = 'active') = (released_at IS NULL)),
        CONSTRAINT ex_availability_blocks_no_overlap EXCLUDE USING gist (resource_id WITH =, (COALESCE(booking_id, id)) WITH <>, period WITH &&) WHERE (status = 'active')
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_availability_blocks_vehicle_period ON availability_blocks (vehicle_id, starts_at) WHERE vehicle_id IS NOT NULL AND status = 'active'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_availability_blocks_driver_period ON availability_blocks (driver_id, starts_at) WHERE driver_id IS NOT NULL AND status = 'active'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_availability_blocks_booking ON availability_blocks (booking_id) WHERE booking_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_availability_blocks_expiring_holds ON availability_blocks (expires_at) WHERE kind = 'hold' AND status = 'active'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_availability_blocks_maintenance_record_id_fk ON availability_blocks (maintenance_record_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_availability_blocks_created_by_fk ON availability_blocks (created_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_availability_blocks_updated_at BEFORE UPDATE ON availability_blocks FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE availability_blocks IS 'TRANSACTIONAL: Single calendar of concrete resource (vehicle/driver) occupancy: holds, bookings, buffers, maintenance, leave. Exclusion constraint prevents double booking.'
    `);
    await queryRunner.query(`
      CREATE TABLE document_verifications (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        vehicle_document_id UUID,
        driver_document_id UUID,
        partner_document_id UUID,
        action TEXT NOT NULL,
        performed_by UUID,
        reason TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_document_verifications PRIMARY KEY (id),
        CONSTRAINT fk_document_verifications_vehicle_document_id FOREIGN KEY (vehicle_document_id) REFERENCES vehicle_documents (id) ON DELETE RESTRICT,
        CONSTRAINT fk_document_verifications_driver_document_id FOREIGN KEY (driver_document_id) REFERENCES driver_documents (id) ON DELETE RESTRICT,
        CONSTRAINT fk_document_verifications_partner_document_id FOREIGN KEY (partner_document_id) REFERENCES fleet_partner_documents (id) ON DELETE RESTRICT,
        CONSTRAINT fk_document_verifications_performed_by FOREIGN KEY (performed_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_document_verifications_action CHECK (action IN ('submitted', 'review_started', 'approved', 'rejected', 'changes_requested', 'expired', 'superseded')),
        CONSTRAINT ck_document_verifications_one_subject CHECK (num_nonnulls(vehicle_document_id, driver_document_id, partner_document_id) = 1)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_document_verifications_vehicle_doc ON document_verifications (vehicle_document_id) WHERE vehicle_document_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_document_verifications_driver_doc ON document_verifications (driver_document_id) WHERE driver_document_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_document_verifications_partner_doc ON document_verifications (partner_document_id) WHERE partner_document_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_document_verifications_performed_by_fk ON document_verifications (performed_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_document_verifications_append_only BEFORE UPDATE OR DELETE ON document_verifications FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE document_verifications IS 'AUDIT: Append-only review trail for vehicle, driver and partner documents (explicit FKs, no polymorphism).'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS document_verifications CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS availability_blocks CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS driver_availability CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS driver_vehicle_assignments CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS driver_status_history CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS driver_documents CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS driver_profiles CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS vehicle_maintenance_records CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS vehicle_status_history CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS fleet_partner_documents CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS vehicle_documents CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS vehicles CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS document_types CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS fleet_partner_addresses CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS fleet_partner_users CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS fleet_partners CASCADE
    `);
  }
}
