// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.14)
import { MigrationInterface, QueryRunner } from 'typeorm';

export class AdministrationAuditCms1796001500000 implements MigrationInterface {
  name = 'AdministrationAuditCms1796001500000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE audit_logs (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        actor_user_id UUID,
        actor_roles TEXT[] NOT NULL DEFAULT '{}'::text[],
        action VARCHAR(100) NOT NULL,
        entity_type VARCHAR(100) NOT NULL,
        entity_id VARCHAR(100),
        correlation_id VARCHAR(100),
        before_values JSONB,
        after_values JSONB,
        reason TEXT,
        ip_address INET,
        user_agent TEXT,
        request_method VARCHAR(10),
        request_path VARCHAR(500),
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_audit_logs PRIMARY KEY (id),
        CONSTRAINT fk_audit_logs_actor_user_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_audit_logs_no_secrets_before CHECK (before_values IS NULL OR NOT (before_values ?| ARRAY['password','password_hash','token','refresh_token','access_token','secret','totp_secret','otp','api_key','card_number','cvv'])),
        CONSTRAINT ck_audit_logs_no_secrets_after CHECK (after_values IS NULL OR NOT (after_values ?| ARRAY['password','password_hash','token','refresh_token','access_token','secret','totp_secret','otp','api_key','card_number','cvv']))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_audit_logs_entity_time ON audit_logs (entity_type, entity_id, occurred_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_audit_logs_actor_time ON audit_logs (actor_user_id, occurred_at DESC) WHERE actor_user_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_audit_logs_time ON audit_logs (occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_audit_logs_correlation ON audit_logs (correlation_id) WHERE correlation_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE audit_logs IS 'AUDIT: Append-only administrative/sensitive-action audit trail. Top-level secret keys are rejected by CHECK. entity_id is deliberately not a FK (audited rows may be anywhere).'
    `);
    await queryRunner.query(`
      CREATE TABLE system_settings (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        setting_key VARCHAR(120) NOT NULL,
        scope TEXT NOT NULL,
        service_area_id UUID,
        value_type TEXT NOT NULL,
        is_feature_flag BOOLEAN NOT NULL DEFAULT false,
        description TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_system_settings PRIMARY KEY (id),
        CONSTRAINT fk_system_settings_service_area_id FOREIGN KEY (service_area_id) REFERENCES service_areas (id) ON DELETE RESTRICT,
        CONSTRAINT ck_system_settings_scope CHECK (scope IN ('global', 'service_area')),
        CONSTRAINT ck_system_settings_value_type CHECK (value_type IN ('string', 'integer', 'boolean', 'decimal', 'json')),
        CONSTRAINT ck_system_settings_scope_matches_area CHECK ((scope = 'global' AND service_area_id IS NULL) OR (scope = 'service_area' AND service_area_id IS NOT NULL)),
        CONSTRAINT ck_system_settings_no_secret_names CHECK (setting_key !~* '(secret|password|token|api_?key|private_key)'),
        CONSTRAINT ck_system_settings_key_format CHECK (setting_key ~ '^[a-z0-9_.]+$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_system_settings_key_scope ON system_settings (setting_key, COALESCE(service_area_id, '00000000-0000-0000-0000-000000000000'::uuid))
    `);
    await queryRunner.query(`
      CREATE INDEX ix_system_settings_service_area_id_fk ON system_settings (service_area_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_system_settings_updated_at BEFORE UPDATE ON system_settings FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE system_settings IS 'CONFIGURATION: Typed configuration keys and feature flags. Application secrets are rejected by CHECK.'
    `);
    await queryRunner.query(`
      CREATE TABLE setting_versions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        setting_id UUID NOT NULL,
        version_number INTEGER NOT NULL,
        value JSONB NOT NULL,
        effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
        effective_until TIMESTAMPTZ,
        validity TSTZRANGE GENERATED ALWAYS AS (tstzrange(effective_from,effective_until,'[)')) STORED,
        changed_by UUID,
        reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_setting_versions PRIMARY KEY (id),
        CONSTRAINT fk_setting_versions_setting_id FOREIGN KEY (setting_id) REFERENCES system_settings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_setting_versions_changed_by FOREIGN KEY (changed_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_setting_versions_version_number_pos CHECK (version_number > 0),
        CONSTRAINT ck_setting_versions_effective_order CHECK (effective_until IS NULL OR effective_until > effective_from),
        CONSTRAINT ex_setting_versions_no_overlap EXCLUDE USING gist (setting_id WITH =, validity WITH &&)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_setting_versions_setting_version ON setting_versions (setting_id, version_number)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_setting_versions_changed_by_fk ON setting_versions (changed_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_setting_versions_append_only BEFORE UPDATE OR DELETE ON setting_versions FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE setting_versions IS 'HISTORICAL: Append-only effective-dated values of a setting. Non-overlapping validity per setting.'
    `);
    await queryRunner.query(`
      CREATE TABLE cms_pages (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        slug VARCHAR(150) NOT NULL,
        page_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_cms_pages PRIMARY KEY (id),
        CONSTRAINT ck_cms_pages_page_type CHECK (page_type IN ('static', 'faq', 'policy', 'landing', 'service', 'fleet')),
        CONSTRAINT ck_cms_pages_status CHECK (status IN ('draft', 'published', 'archived')),
        CONSTRAINT ck_cms_pages_slug_format CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_cms_pages_slug_live ON cms_pages (slug) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_cms_pages_updated_at BEFORE UPDATE ON cms_pages FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE cms_pages IS 'MASTER: CMS page shells (slug + type). Content lives in versions.'
    `);
    await queryRunner.query(`
      CREATE TABLE cms_page_versions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        page_id UUID NOT NULL,
        version_number INTEGER NOT NULL,
        language VARCHAR(10) NOT NULL DEFAULT 'en',
        title VARCHAR(200) NOT NULL,
        body TEXT,
        legal_document_id UUID,
        status TEXT NOT NULL DEFAULT 'draft',
        seo JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_by UUID,
        published_by UUID,
        published_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_cms_page_versions PRIMARY KEY (id),
        CONSTRAINT fk_cms_page_versions_page_id FOREIGN KEY (page_id) REFERENCES cms_pages (id) ON DELETE RESTRICT,
        CONSTRAINT fk_cms_page_versions_legal_document_id FOREIGN KEY (legal_document_id) REFERENCES legal_documents (id) ON DELETE RESTRICT,
        CONSTRAINT fk_cms_page_versions_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT fk_cms_page_versions_published_by FOREIGN KEY (published_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_cms_page_versions_version_number_pos CHECK (version_number > 0),
        CONSTRAINT ck_cms_page_versions_status CHECK (status IN ('draft', 'published', 'retired')),
        CONSTRAINT ck_cms_page_versions_content_present CHECK (body IS NOT NULL OR legal_document_id IS NOT NULL),
        CONSTRAINT ck_cms_page_versions_published_has_timestamp CHECK (status <> 'published' OR published_at IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_cms_page_versions_page_language_version ON cms_page_versions (page_id, language, version_number)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_cms_page_versions_one_published ON cms_page_versions (page_id, language) WHERE status = 'published'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_cms_page_versions_legal_document_id_fk ON cms_page_versions (legal_document_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_cms_page_versions_created_by_fk ON cms_page_versions (created_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_cms_page_versions_published_by_fk ON cms_page_versions (published_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_cms_page_versions_updated_at BEFORE UPDATE ON cms_page_versions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_cms_page_versions_locked BEFORE UPDATE OR DELETE ON cms_page_versions FOR EACH ROW EXECUTE FUNCTION fn_forbid_locked_change('published', 'retired', 'updated_at')
    `);
    await queryRunner.query(`
      COMMENT ON TABLE cms_page_versions IS 'HISTORICAL: Versioned page content. Policy pages may reference a legal document instead of duplicating text.'
    `);
    await queryRunner.query(`
      CREATE TABLE enquiries (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        enquiry_number VARCHAR(20) NOT NULL DEFAULT fn_generate_reference('EQ',8),
        full_name VARCHAR(150) NOT NULL,
        email CITEXT,
        phone VARCHAR(16),
        service_type_id UUID,
        pickup_text VARCHAR(300),
        drop_text VARCHAR(300),
        travel_date DATE,
        passenger_count SMALLINT,
        message TEXT,
        source TEXT NOT NULL DEFAULT 'website',
        status TEXT NOT NULL DEFAULT 'new',
        assigned_to UUID,
        converted_booking_id UUID,
        ip_address INET,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_enquiries PRIMARY KEY (id),
        CONSTRAINT fk_enquiries_service_type_id FOREIGN KEY (service_type_id) REFERENCES service_types (id) ON DELETE RESTRICT,
        CONSTRAINT fk_enquiries_assigned_to FOREIGN KEY (assigned_to) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT fk_enquiries_converted_booking_id FOREIGN KEY (converted_booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT ck_enquiries_phone_fmt CHECK (phone ~ '^\\+[1-9][0-9]{7,14}$'),
        CONSTRAINT ck_enquiries_source CHECK (source IN ('website', 'app', 'phone', 'walk_in')),
        CONSTRAINT ck_enquiries_status CHECK (status IN ('new', 'contacted', 'quoted', 'converted', 'closed', 'spam')),
        CONSTRAINT ck_enquiries_contact_present CHECK (email IS NOT NULL OR phone IS NOT NULL),
        CONSTRAINT ck_enquiries_passengers_positive CHECK (passenger_count IS NULL OR passenger_count > 0),
        CONSTRAINT ck_enquiries_converted_has_booking CHECK (status <> 'converted' OR converted_booking_id IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_enquiries_enquiry_number ON enquiries (enquiry_number)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_enquiries_queue ON enquiries (status, created_at) WHERE status IN ('new','contacted','quoted')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_enquiries_assignee ON enquiries (assigned_to) WHERE assigned_to IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_enquiries_service_type_id_fk ON enquiries (service_type_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_enquiries_converted_booking_id_fk ON enquiries (converted_booking_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_enquiries_updated_at BEFORE UPDATE ON enquiries FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE enquiries IS 'TRANSACTIONAL: Public travel enquiries captured from website/app/phone.'
    `);
    await queryRunner.query(`
      CREATE TABLE enquiry_status_history (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        enquiry_id UUID NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        note TEXT,
        follow_up_at TIMESTAMPTZ,
        changed_by UUID,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_enquiry_status_history PRIMARY KEY (id),
        CONSTRAINT fk_enquiry_status_history_enquiry_id FOREIGN KEY (enquiry_id) REFERENCES enquiries (id) ON DELETE RESTRICT,
        CONSTRAINT fk_enquiry_status_history_changed_by FOREIGN KEY (changed_by) REFERENCES users (id) ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_enquiry_status_history_enquiry_time ON enquiry_status_history (enquiry_id, occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_enquiry_status_history_follow_up ON enquiry_status_history (follow_up_at) WHERE follow_up_at IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_enquiry_status_history_changed_by_fk ON enquiry_status_history (changed_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_enquiry_status_history_append_only BEFORE UPDATE OR DELETE ON enquiry_status_history FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE enquiry_status_history IS 'HISTORICAL: Append-only follow-up and status history of an enquiry.'
    `);
    await queryRunner.query(`
      CREATE TABLE administrative_notes (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        author_user_id UUID NOT NULL,
        booking_id UUID,
        customer_id UUID,
        driver_id UUID,
        vehicle_id UUID,
        fleet_partner_id UUID,
        support_ticket_id UUID,
        note TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_administrative_notes PRIMARY KEY (id),
        CONSTRAINT fk_administrative_notes_author_user_id FOREIGN KEY (author_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_administrative_notes_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_administrative_notes_customer_id FOREIGN KEY (customer_id) REFERENCES customer_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_administrative_notes_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_administrative_notes_vehicle_id FOREIGN KEY (vehicle_id) REFERENCES vehicles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_administrative_notes_fleet_partner_id FOREIGN KEY (fleet_partner_id) REFERENCES fleet_partners (id) ON DELETE RESTRICT,
        CONSTRAINT fk_administrative_notes_support_ticket_id FOREIGN KEY (support_ticket_id) REFERENCES support_tickets (id) ON DELETE RESTRICT,
        CONSTRAINT ck_administrative_notes_one_subject CHECK (num_nonnulls(booking_id, customer_id, driver_id, vehicle_id, fleet_partner_id, support_ticket_id) = 1)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_administrative_notes_booking ON administrative_notes (booking_id) WHERE booking_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_administrative_notes_customer ON administrative_notes (customer_id) WHERE customer_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_administrative_notes_driver ON administrative_notes (driver_id) WHERE driver_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_administrative_notes_vehicle ON administrative_notes (vehicle_id) WHERE vehicle_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_administrative_notes_partner ON administrative_notes (fleet_partner_id) WHERE fleet_partner_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_administrative_notes_ticket ON administrative_notes (support_ticket_id) WHERE support_ticket_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_administrative_notes_author_user_id_fk ON administrative_notes (author_user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_administrative_notes_append_only BEFORE UPDATE OR DELETE ON administrative_notes FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE administrative_notes IS 'HISTORICAL: Staff-only notes attached to exactly one explicit subject (no polymorphic references).'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS administrative_notes CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS enquiry_status_history CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS enquiries CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS cms_page_versions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS cms_pages CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS setting_versions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS system_settings CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS audit_logs CASCADE
    `);
  }
}
