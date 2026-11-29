// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.13)
import { MigrationInterface, QueryRunner } from 'typeorm';

export class Notifications1796001400000 implements MigrationInterface {
  name = 'Notifications1796001400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE notification_templates (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        code VARCHAR(80) NOT NULL,
        event_type VARCHAR(100) NOT NULL,
        channel TEXT NOT NULL,
        name VARCHAR(150) NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_notification_templates PRIMARY KEY (id),
        CONSTRAINT ck_notification_templates_channel CHECK (channel IN ('in_app', 'email', 'push', 'sms', 'whatsapp')),
        CONSTRAINT ck_notification_templates_status CHECK (status IN ('active', 'inactive'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_notification_templates_code_channel ON notification_templates (code, channel)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_notification_templates_event ON notification_templates (event_type, channel)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_notification_templates_updated_at BEFORE UPDATE ON notification_templates FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE notification_templates IS 'CONFIGURATION: Template definitions per event and channel. Seeded definitions; content lives in versions.'
    `);
    await queryRunner.query(`
      CREATE TABLE notification_template_versions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        template_id UUID NOT NULL,
        version_number INTEGER NOT NULL,
        language VARCHAR(10) NOT NULL DEFAULT 'en',
        subject VARCHAR(255),
        body TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        published_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_notification_template_versions PRIMARY KEY (id),
        CONSTRAINT fk_notification_template_versions_template_id FOREIGN KEY (template_id) REFERENCES notification_templates (id) ON DELETE RESTRICT,
        CONSTRAINT ck_notification_template_versions_version_number_pos CHECK (version_number > 0),
        CONSTRAINT ck_notification_template_versions_status CHECK (status IN ('draft', 'published', 'retired')),
        CONSTRAINT ck_notification_template_versions_published_has_timestamp CHECK (status <> 'published' OR published_at IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_notification_template_versions_template_language_version ON notification_template_versions (template_id, language, version_number)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_notification_template_versions_one_published ON notification_template_versions (template_id, language) WHERE status = 'published'
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_notification_template_versions_updated_at BEFORE UPDATE ON notification_template_versions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_notification_template_versions_locked BEFORE UPDATE OR DELETE ON notification_template_versions FOR EACH ROW EXECUTE FUNCTION fn_forbid_locked_change('published', 'retired', 'updated_at')
    `);
    await queryRunner.query(`
      COMMENT ON TABLE notification_template_versions IS 'CONFIGURATION: Localised, versioned template bodies. At most one published version per template and language.'
    `);
    await queryRunner.query(`
      CREATE TABLE notifications (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        event_type VARCHAR(100) NOT NULL,
        channel TEXT NOT NULL,
        template_version_id UUID,
        title VARCHAR(255),
        body TEXT NOT NULL,
        data JSONB NOT NULL DEFAULT '{}'::jsonb,
        status TEXT NOT NULL DEFAULT 'pending',
        scheduled_for TIMESTAMPTZ,
        sent_at TIMESTAMPTZ,
        read_at TIMESTAMPTZ,
        dedupe_key VARCHAR(200),
        booking_id UUID,
        trip_id UUID,
        outbox_event_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_notifications PRIMARY KEY (id),
        CONSTRAINT fk_notifications_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_notifications_template_version_id FOREIGN KEY (template_version_id) REFERENCES notification_template_versions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_notifications_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_notifications_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_notifications_outbox_event_id FOREIGN KEY (outbox_event_id) REFERENCES outbox_events (id) ON DELETE SET NULL,
        CONSTRAINT ck_notifications_channel CHECK (channel IN ('in_app', 'email', 'push', 'sms', 'whatsapp')),
        CONSTRAINT ck_notifications_status CHECK (status IN ('pending', 'scheduled', 'sent', 'delivered', 'failed', 'cancelled'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_notifications_dedupe_key ON notifications (dedupe_key)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_notifications_inbox ON notifications (user_id, created_at DESC) WHERE channel = 'in_app'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_notifications_unread ON notifications (user_id) WHERE channel = 'in_app' AND read_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_notifications_dispatchable ON notifications (scheduled_for, created_at) WHERE status IN ('pending','scheduled')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_notifications_booking ON notifications (booking_id) WHERE booking_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_notifications_outbox ON notifications (outbox_event_id) WHERE outbox_event_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_notifications_template_version_id_fk ON notifications (template_version_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_notifications_trip_id_fk ON notifications (trip_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_notifications_updated_at BEFORE UPDATE ON notifications FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE notifications IS 'TRANSACTIONAL: Notification instances per recipient and channel. dedupe_key prevents duplicate sends.'
    `);
    await queryRunner.query(`
      CREATE TABLE notification_delivery_attempts (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        notification_id UUID NOT NULL,
        attempt_number INTEGER NOT NULL,
        provider VARCHAR(40) NOT NULL,
        provider_reference VARCHAR(150),
        status TEXT NOT NULL,
        error_code VARCHAR(100),
        error_message TEXT,
        attempted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_notification_delivery_attempts PRIMARY KEY (id),
        CONSTRAINT fk_notification_delivery_attempts_notification_id FOREIGN KEY (notification_id) REFERENCES notifications (id) ON DELETE RESTRICT,
        CONSTRAINT ck_notification_delivery_attempts_attempt_number_pos CHECK (attempt_number > 0),
        CONSTRAINT ck_notification_delivery_attempts_status CHECK (status IN ('queued', 'sent', 'delivered', 'failed', 'bounced'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_notification_delivery_attempts_notification_attempt ON notification_delivery_attempts (notification_id, attempt_number)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_notification_delivery_attempts_failed ON notification_delivery_attempts (attempted_at) WHERE status = 'failed'
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_notification_delivery_attempts_provider_reference ON notification_delivery_attempts (provider, provider_reference) WHERE provider_reference IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_notification_delivery_attempts_updated_at BEFORE UPDATE ON notification_delivery_attempts FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE notification_delivery_attempts IS 'TRANSACTIONAL: Per-attempt delivery results and provider references (safe retries).'
    `);
    await queryRunner.query(`
      CREATE TABLE notification_preferences (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        event_category VARCHAR(60) NOT NULL,
        channel TEXT NOT NULL,
        is_enabled BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_notification_preferences PRIMARY KEY (id),
        CONSTRAINT fk_notification_preferences_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_notification_preferences_channel CHECK (channel IN ('in_app', 'email', 'push', 'sms', 'whatsapp'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_notification_preferences_user_category_channel ON notification_preferences (user_id, event_category, channel)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_notification_preferences_updated_at BEFORE UPDATE ON notification_preferences FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE notification_preferences IS 'CONFIGURATION: Per-user channel preferences by event category.'
    `);
    await queryRunner.query(`
      CREATE TABLE device_tokens (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        platform TEXT NOT NULL,
        token TEXT NOT NULL,
        device_id VARCHAR(200),
        app_version VARCHAR(40),
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        revoked_at TIMESTAMPTZ,
        revoked_reason VARCHAR(100),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_device_tokens PRIMARY KEY (id),
        CONSTRAINT fk_device_tokens_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_device_tokens_platform CHECK (platform IN ('android', 'ios', 'web')),
        CONSTRAINT ck_device_tokens_token_length CHECK (length(token) >= 20),
        CONSTRAINT ck_device_tokens_revocation_pair CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_device_tokens_token_active ON device_tokens (token) WHERE revoked_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_device_tokens_user_active ON device_tokens (user_id) WHERE revoked_at IS NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_device_tokens_updated_at BEFORE UPDATE ON device_tokens FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE device_tokens IS 'MASTER: Registered push device tokens; revoked rather than deleted.'
    `);
    await queryRunner.query(`
      CREATE TABLE notification_events (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        notification_id UUID NOT NULL,
        event_type TEXT NOT NULL,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        CONSTRAINT pk_notification_events PRIMARY KEY (id),
        CONSTRAINT fk_notification_events_notification_id FOREIGN KEY (notification_id) REFERENCES notifications (id) ON DELETE RESTRICT,
        CONSTRAINT ck_notification_events_event_type CHECK (event_type IN ('created', 'queued', 'sent', 'delivered', 'opened', 'clicked', 'failed', 'read', 'bounced'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_notification_events_notification_time ON notification_events (notification_id, occurred_at)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_notification_events_append_only BEFORE UPDATE OR DELETE ON notification_events FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE notification_events IS 'EVENT: Append-only lifecycle events of a notification (queued, delivered, opened ...).'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS notification_events CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS device_tokens CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS notification_preferences CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS notification_delivery_attempts CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS notifications CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS notification_template_versions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS notification_templates CASCADE
    `);
  }
}
