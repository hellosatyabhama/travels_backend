// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.2)
import { MigrationInterface, QueryRunner } from 'typeorm';

export class CustomersConsent1796000300000 implements MigrationInterface {
  name = 'CustomersConsent1796000300000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE legal_documents (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        doc_type TEXT NOT NULL,
        version VARCHAR(30) NOT NULL,
        language VARCHAR(10) NOT NULL DEFAULT 'en',
        title VARCHAR(200) NOT NULL,
        content TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        effective_from TIMESTAMPTZ NOT NULL,
        effective_until TIMESTAMPTZ,
        published_at TIMESTAMPTZ,
        published_by UUID,
        content_sha256 CHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_legal_documents PRIMARY KEY (id),
        CONSTRAINT fk_legal_documents_published_by FOREIGN KEY (published_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_legal_documents_doc_type CHECK (doc_type IN ('terms_and_conditions', 'privacy_policy', 'cancellation_refund_policy', 'marketing_consent', 'location_consent', 'driver_agreement')),
        CONSTRAINT ck_legal_documents_status CHECK (status IN ('draft', 'published', 'retired')),
        CONSTRAINT ck_legal_documents_content_sha256_fmt CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
        CONSTRAINT ck_legal_documents_effective_order CHECK (effective_until IS NULL OR effective_until > effective_from),
        CONSTRAINT ck_legal_documents_published_has_timestamp CHECK (status <> 'published' OR published_at IS NOT NULL),
        CONSTRAINT ex_legal_documents_no_overlapping_published EXCLUDE USING gist (doc_type WITH =, language WITH =, tstzrange(effective_from, effective_until, '[)') WITH &&) WHERE (status = 'published')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_legal_documents_doc_version ON legal_documents (doc_type, language, version)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_legal_documents_published_by_fk ON legal_documents (published_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_legal_documents_updated_at BEFORE UPDATE ON legal_documents FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_legal_documents_locked BEFORE UPDATE OR DELETE ON legal_documents FOR EACH ROW EXECUTE FUNCTION fn_forbid_locked_change('published', 'retired', 'effective_until', 'updated_at')
    `);
    await queryRunner.query(`
      COMMENT ON TABLE legal_documents IS 'MASTER: Versioned legal texts (terms, privacy, cancellation policy, consents). Reused by CMS policy pages.'
    `);
    await queryRunner.query(`
      CREATE TABLE customer_profiles (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        profile_status TEXT NOT NULL DEFAULT 'active',
        alternate_contact_name VARCHAR(150),
        alternate_contact_phone VARCHAR(16),
        date_of_birth DATE,
        marketing_opt_in BOOLEAN NOT NULL DEFAULT false,
        deletion_requested_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_customer_profiles PRIMARY KEY (id),
        CONSTRAINT fk_customer_profiles_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_customer_profiles_profile_status CHECK (profile_status IN ('active', 'restricted', 'closed')),
        CONSTRAINT ck_customer_profiles_alternate_contact_phone_fmt CHECK (alternate_contact_phone ~ '^\\+[1-9][0-9]{7,14}$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_customer_profiles_user_id ON customer_profiles (user_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_customer_profiles_status ON customer_profiles (profile_status) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_customer_profiles_updated_at BEFORE UPDATE ON customer_profiles FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE customer_profiles IS 'MASTER: Customer domain profile linked 1:1 to a centralised user. No credentials stored here.'
    `);
    await queryRunner.query(`
      CREATE TABLE customer_status_history (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        customer_id UUID NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        reason TEXT,
        changed_by UUID,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_customer_status_history PRIMARY KEY (id),
        CONSTRAINT fk_customer_status_history_customer_id FOREIGN KEY (customer_id) REFERENCES customer_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_customer_status_history_changed_by FOREIGN KEY (changed_by) REFERENCES users (id) ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_customer_status_history_customer_time ON customer_status_history (customer_id, occurred_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_customer_status_history_changed_by_fk ON customer_status_history (changed_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_customer_status_history_append_only BEFORE UPDATE OR DELETE ON customer_status_history FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE customer_status_history IS 'HISTORICAL: Append-only history of customer account status changes.'
    `);
    await queryRunner.query(`
      CREATE TABLE customer_preferences (
        customer_id UUID NOT NULL,
        language VARCHAR(10) NOT NULL DEFAULT 'en',
        analytics_opt_in BOOLEAN NOT NULL DEFAULT false,
        location_sharing_opt_in BOOLEAN NOT NULL DEFAULT false,
        default_trip_type TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_customer_preferences PRIMARY KEY (customer_id),
        CONSTRAINT fk_customer_preferences_customer_id FOREIGN KEY (customer_id) REFERENCES customer_profiles (id) ON DELETE CASCADE,
        CONSTRAINT ck_customer_preferences_default_trip_type CHECK (default_trip_type IN ('one_way', 'round_trip', 'hourly_rental', 'multi_day', 'airport_transfer'))
      )
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_customer_preferences_updated_at BEFORE UPDATE ON customer_preferences FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE customer_preferences IS 'CONFIGURATION: Language and privacy preferences. Notification channel preferences live in notification_preferences.'
    `);
    await queryRunner.query(`
      CREATE TABLE account_deletion_requests (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        status TEXT NOT NULL DEFAULT 'requested',
        requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        scheduled_for TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        decided_by UUID,
        reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_account_deletion_requests PRIMARY KEY (id),
        CONSTRAINT fk_account_deletion_requests_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_account_deletion_requests_decided_by FOREIGN KEY (decided_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_account_deletion_requests_status CHECK (status IN ('requested', 'scheduled', 'completed', 'rejected', 'cancelled'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_account_deletion_requests_one_open_per_user ON account_deletion_requests (user_id) WHERE status IN ('requested','scheduled')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_account_deletion_requests_status_time ON account_deletion_requests (status, requested_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_account_deletion_requests_decided_by_fk ON account_deletion_requests (decided_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_account_deletion_requests_updated_at BEFORE UPDATE ON account_deletion_requests FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE account_deletion_requests IS 'TRANSACTIONAL: Account deletion / erasure requests (CUS-10), subject to record-retention obligations.'
    `);
    await queryRunner.query(`
      CREATE TABLE consent_records (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        legal_document_id UUID NOT NULL,
        action TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'app',
        ip_address INET,
        user_agent TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_consent_records PRIMARY KEY (id),
        CONSTRAINT fk_consent_records_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_consent_records_legal_document_id FOREIGN KEY (legal_document_id) REFERENCES legal_documents (id) ON DELETE RESTRICT,
        CONSTRAINT ck_consent_records_action CHECK (action IN ('granted', 'withdrawn')),
        CONSTRAINT ck_consent_records_source CHECK (source IN ('app', 'web', 'admin', 'import'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_consent_records_user_doc_time ON consent_records (user_id, legal_document_id, occurred_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_consent_records_document ON consent_records (legal_document_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_consent_records_append_only BEFORE UPDATE OR DELETE ON consent_records FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE consent_records IS 'AUDIT: Append-only consent grants and withdrawals against a specific legal document version.'
    `);
    await queryRunner.query(`
      CREATE TABLE customer_addresses (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        customer_id UUID NOT NULL,
        label TEXT NOT NULL,
        custom_label VARCHAR(60),
        line1 VARCHAR(200) NOT NULL,
        line2 VARCHAR(200),
        landmark VARCHAR(200),
        city VARCHAR(100) NOT NULL,
        state_name VARCHAR(100),
        postal_code VARCHAR(12),
        country_code CHAR(2) NOT NULL DEFAULT 'IN',
        location geometry(Point,4326) NOT NULL,
        place_ref VARCHAR(200),
        contact_name VARCHAR(150),
        contact_phone VARCHAR(16),
        is_default BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_customer_addresses PRIMARY KEY (id),
        CONSTRAINT fk_customer_addresses_customer_id FOREIGN KEY (customer_id) REFERENCES customer_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT ck_customer_addresses_label CHECK (label IN ('home', 'work', 'airport', 'hotel', 'custom')),
        CONSTRAINT ck_customer_addresses_location_fmt CHECK (ST_X(location) BETWEEN -180 AND 180 AND ST_Y(location) BETWEEN -90 AND 90),
        CONSTRAINT ck_customer_addresses_contact_phone_fmt CHECK (contact_phone ~ '^\\+[1-9][0-9]{7,14}$'),
        CONSTRAINT ck_customer_addresses_custom_label_required CHECK (label <> 'custom' OR custom_label IS NOT NULL),
        CONSTRAINT ck_customer_addresses_country_code_upper CHECK (country_code ~ '^[A-Z]{2}$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_customer_addresses_one_default_per_customer ON customer_addresses (customer_id) WHERE is_default AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_customer_addresses_customer_live ON customer_addresses (customer_id) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX gx_customer_addresses_location ON customer_addresses USING gist (location)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_customer_addresses_updated_at BEFORE UPDATE ON customer_addresses FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE customer_addresses IS 'MASTER: Saved customer addresses with validated coordinates.'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS customer_addresses CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS consent_records CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS account_deletion_requests CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS customer_preferences CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS customer_status_history CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS customer_profiles CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS legal_documents CASCADE
    `);
  }
}
