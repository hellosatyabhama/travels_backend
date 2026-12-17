import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 17 (notifications and communication): forward-only; no applied migration is touched. Extends the Phase 8 notification tables instead of
 * creating competing ones.
 *  - notifications: `managed` marks rows owned by the Phase 17 pipeline (authentication e-mail rows, written by the auth module, stay unmanaged and are never
 *    claimed by a delivery worker); delivery lifecycle columns (attempt counter, next attempt, lease, last error code, manual retry counter); classification and
 *    category; an expanded status set; a transition + immutability trigger so a rendered message can never change and a terminal state is final.
 *  - notification_delivery_attempts: two more attempt outcomes (`accepted`, `unknown`).
 *  - notification_template_versions: provider template reference + authorship.
 *  - device_tokens: the raw push token is replaced by an encrypted envelope + tail + keyed blind index (SensitiveDataService field `device_token.token`);
 *    uniqueness moves to the blind index; the row is linked to the authentication session it was registered from.
 *  - notification_event_ledger: one row per outbox event the orchestrator has handled (the durable, idempotent "this event was processed" record).
 * Prerequisite for the device_tokens change: legacy plaintext tokens cannot be encrypted in SQL, so any still-active plaintext token is REVOKED (reason
 * `migrated_plaintext`); the app registers a fresh token at next launch. No API wrote this table before Phase 17.
 * The revert is refused once Phase 17 data exists.
 */
export class NotificationPlatform1796004400000 implements MigrationInterface {
  name = 'NotificationPlatform1796004400000';

  public async up(q: QueryRunner): Promise<void> {
    // ------------------------------------------------------------------ notifications
    await q.query(`ALTER TABLE notifications
      ADD COLUMN managed BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN classification VARCHAR(20),
      ADD COLUMN category VARCHAR(40),
      ADD COLUMN locale VARCHAR(10),
      ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN manual_retry_count INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN next_attempt_at TIMESTAMPTZ,
      ADD COLUMN locked_until TIMESTAMPTZ,
      ADD COLUMN last_error_code VARCHAR(100),
      ADD COLUMN suppressed_reason VARCHAR(100)`);
    await q.query(`ALTER TABLE notifications DROP CONSTRAINT ck_notifications_status`);
    await q.query(`ALTER TABLE notifications ADD CONSTRAINT ck_notifications_status CHECK (status IN
      ('pending','scheduled','queued','processing','sent','delivered','retry_scheduled','failed','delivery_unknown','suppressed','cancelled'))`);
    await q.query(`ALTER TABLE notifications
      ADD CONSTRAINT ck_notifications_classification CHECK (classification IS NULL OR classification IN ('transactional','operational','security','safety','marketing')),
      ADD CONSTRAINT ck_notifications_attempt_count_nonneg CHECK (attempt_count >= 0),
      ADD CONSTRAINT ck_notifications_manual_retry_count_nonneg CHECK (manual_retry_count >= 0),
      ADD CONSTRAINT ck_notifications_read_in_app_only CHECK (read_at IS NULL OR channel = 'in_app'),
      ADD CONSTRAINT ck_notifications_retry_has_next CHECK (status <> 'retry_scheduled' OR next_attempt_at IS NOT NULL),
      ADD CONSTRAINT ck_notifications_managed_has_classification CHECK (NOT managed OR (classification IS NOT NULL AND category IS NOT NULL AND dedupe_key IS NOT NULL))`);
    // inbox: category filter + keyset-friendly ordering; the old inbox/unread indexes stay (they serve the unfiltered list and the count)
    await q.query(`CREATE INDEX ix_notifications_inbox_category ON notifications (user_id, category, created_at DESC, id DESC) WHERE channel = 'in_app'`);
    await q.query(`CREATE INDEX ix_notifications_delivery_due ON notifications (channel, next_attempt_at NULLS FIRST, created_at)
                     WHERE managed AND channel <> 'in_app' AND status IN ('pending','queued','retry_scheduled')`);
    await q.query(`CREATE INDEX ix_notifications_processing_lease ON notifications (locked_until) WHERE managed AND status = 'processing'`);
    await q.query(`CREATE INDEX ix_notifications_attention ON notifications (updated_at DESC) WHERE managed AND status IN ('failed','delivery_unknown')`);

    await q.query(`
      CREATE FUNCTION fn_check_notification_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      DECLARE ok boolean;
      BEGIN
        IF NOT OLD.managed THEN RETURN NEW; END IF; -- authentication e-mail rows keep their Phase 9 behaviour
        IF NEW.managed IS DISTINCT FROM OLD.managed OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.channel IS DISTINCT FROM OLD.channel
           OR NEW.dedupe_key IS DISTINCT FROM OLD.dedupe_key OR NEW.title IS DISTINCT FROM OLD.title OR NEW.body IS DISTINCT FROM OLD.body
           OR NEW.data IS DISTINCT FROM OLD.data OR NEW.event_type IS DISTINCT FROM OLD.event_type OR NEW.template_version_id IS DISTINCT FROM OLD.template_version_id
           OR NEW.classification IS DISTINCT FROM OLD.classification OR NEW.outbox_event_id IS DISTINCT FROM OLD.outbox_event_id THEN
          RAISE EXCEPTION 'a rendered notification is immutable (only delivery state and read state change)' USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF NEW.read_at IS DISTINCT FROM OLD.read_at AND OLD.read_at IS NOT NULL THEN
          RAISE EXCEPTION 'read_at is set once' USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF NEW.status = OLD.status THEN RETURN NEW; END IF;
        ok := CASE OLD.status
          WHEN 'pending'          THEN NEW.status IN ('queued','processing','suppressed','cancelled','failed','delivered')
          WHEN 'scheduled'        THEN NEW.status IN ('pending','cancelled')
          WHEN 'queued'           THEN NEW.status IN ('pending','processing','suppressed','cancelled')
          WHEN 'processing'       THEN NEW.status IN ('sent','delivered','retry_scheduled','failed','delivery_unknown','suppressed','cancelled')
          WHEN 'retry_scheduled'  THEN NEW.status IN ('pending','queued','processing','suppressed','cancelled')
          WHEN 'sent'             THEN NEW.status IN ('delivered','failed')
          WHEN 'failed'           THEN NEW.status IN ('pending')
          WHEN 'delivery_unknown' THEN NEW.status IN ('pending','delivered','failed')
          ELSE false END;
        IF NOT ok THEN
          RAISE EXCEPTION 'notification status transition % -> % is not permitted', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END $$`);
    await q.query(`CREATE TRIGGER trg_notifications_transition BEFORE UPDATE ON notifications FOR EACH ROW EXECUTE FUNCTION fn_check_notification_transition()`);

    // ------------------------------------------------------------------ delivery attempts
    await q.query(`ALTER TABLE notification_delivery_attempts DROP CONSTRAINT ck_notification_delivery_attempts_status`);
    await q.query(`ALTER TABLE notification_delivery_attempts ADD CONSTRAINT ck_notification_delivery_attempts_status CHECK (status IN
      ('queued','accepted','sent','delivered','failed','bounced','unknown'))`);

    // ------------------------------------------------------------------ template versions
    await q.query(`ALTER TABLE notification_template_versions
      ADD COLUMN provider_template_ref VARCHAR(150),
      ADD COLUMN created_by UUID,
      ADD COLUMN published_by UUID,
      ADD CONSTRAINT fk_notification_template_versions_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
      ADD CONSTRAINT fk_notification_template_versions_published_by FOREIGN KEY (published_by) REFERENCES users (id) ON DELETE SET NULL`);
    await q.query(`CREATE INDEX ix_notification_template_versions_created_by_fk ON notification_template_versions (created_by) WHERE created_by IS NOT NULL`);
    await q.query(`CREATE INDEX ix_notification_template_versions_published_by_fk ON notification_template_versions (published_by) WHERE published_by IS NOT NULL`);

    // ------------------------------------------------------------------ device tokens
    await q.query(`UPDATE device_tokens SET revoked_at = now(), revoked_reason = 'migrated_plaintext' WHERE revoked_at IS NULL`);
    // Legacy tokens were stored in the clear. They are revoked above and the secret itself is destroyed here (the row, its owner and its history stay): a revoked
    // plaintext token is still a credential that a database dump would leak. Devices re-register on the next app start. Not reversible by design.
    await q.query(`UPDATE device_tokens SET token = 'scrubbed:' || id::text WHERE token IS NOT NULL`);
    await q.query(`ALTER TABLE device_tokens
      ADD COLUMN token_encrypted TEXT,
      ADD COLUMN token_last4 VARCHAR(4),
      ADD COLUMN token_hash CHAR(64),
      ADD COLUMN provider VARCHAR(20) NOT NULL DEFAULT 'fcm',
      ADD COLUMN auth_session_id UUID,
      ADD CONSTRAINT fk_device_tokens_auth_session_id FOREIGN KEY (auth_session_id) REFERENCES user_sessions (id) ON DELETE SET NULL`);
    await q.query(`ALTER TABLE device_tokens ALTER COLUMN token DROP NOT NULL`);
    await q.query(`ALTER TABLE device_tokens DROP CONSTRAINT ck_device_tokens_token_length`);
    await q.query(`DROP INDEX uq_device_tokens_token_active`);
    await q.query(`ALTER TABLE device_tokens
      ADD CONSTRAINT ck_device_tokens_provider CHECK (provider IN ('fcm','apns','webpush')),
      ADD CONSTRAINT ck_device_tokens_protected CHECK (token IS NOT NULL OR (token_encrypted IS NOT NULL AND token_hash IS NOT NULL)),
      ADD CONSTRAINT ck_device_tokens_no_plaintext_for_new CHECK (token IS NULL OR revoked_at IS NOT NULL)`);
    await q.query(`CREATE UNIQUE INDEX uq_device_tokens_hash_active ON device_tokens (token_hash) WHERE revoked_at IS NULL AND token_hash IS NOT NULL`);
    await q.query(`CREATE INDEX ix_device_tokens_auth_session ON device_tokens (auth_session_id) WHERE auth_session_id IS NOT NULL AND revoked_at IS NULL`);
    await q.query(`CREATE UNIQUE INDEX uq_device_tokens_user_device_active ON device_tokens (user_id, device_id) WHERE revoked_at IS NULL AND device_id IS NOT NULL`);

    // ------------------------------------------------------------------ event ledger
    await q.query(`
      CREATE TABLE notification_event_ledger (
        outbox_event_id UUID NOT NULL,
        event_type VARCHAR(150) NOT NULL,
        outcome TEXT NOT NULL,
        notifications_created INTEGER NOT NULL DEFAULT 0,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TIMESTAMPTZ,
        last_error_code VARCHAR(100),
        processed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_notification_event_ledger PRIMARY KEY (outbox_event_id),
        CONSTRAINT fk_notification_event_ledger_outbox_event_id FOREIGN KEY (outbox_event_id) REFERENCES outbox_events (id) ON DELETE CASCADE,
        CONSTRAINT ck_notification_event_ledger_outcome CHECK (outcome IN ('processed','skipped','retry','failed')),
        CONSTRAINT ck_notification_event_ledger_notifications_created_nonneg CHECK (notifications_created >= 0),
        CONSTRAINT ck_notification_event_ledger_attempts_nonneg CHECK (attempts >= 0),
        CONSTRAINT ck_notification_event_ledger_retry_has_next CHECK (outcome <> 'retry' OR next_attempt_at IS NOT NULL)
      )`);
    await q.query(`CREATE INDEX ix_notification_event_ledger_retry ON notification_event_ledger (next_attempt_at) WHERE outcome = 'retry'`);
    await q.query(`CREATE INDEX ix_notification_event_ledger_failed ON notification_event_ledger (updated_at DESC) WHERE outcome = 'failed'`);
    await q.query(`CREATE TRIGGER trg_notification_event_ledger_updated_at BEFORE UPDATE ON notification_event_ledger FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()`);
    await q.query(`COMMENT ON TABLE notification_event_ledger IS 'TRANSACTIONAL: One row per outbox event handled by the notification orchestrator (idempotent processing marker, retry state for poison events).'`);
    // durable activation boundary of the orchestrator (single row): events created before `activated_at` are never turned into notifications
    await q.query(`
      CREATE TABLE notification_orchestrator_state (
        id SMALLINT NOT NULL DEFAULT 1,
        activated_at TIMESTAMPTZ NOT NULL,
        scan_from TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_notification_orchestrator_state PRIMARY KEY (id),
        CONSTRAINT ck_notification_orchestrator_state_singleton CHECK (id = 1),
        CONSTRAINT ck_notification_orchestrator_state_scan_from CHECK (scan_from >= activated_at)
      )`);
    await q.query(`CREATE TRIGGER trg_notification_orchestrator_state_updated_at BEFORE UPDATE ON notification_orchestrator_state FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()`);
    await q.query(`COMMENT ON TABLE notification_orchestrator_state IS 'CONFIGURATION: Single-row activation boundary and scan window of the notification orchestrator (no historical replay).'`);
    // outbox poll for events that still need orchestration
    await q.query(`CREATE INDEX IF NOT EXISTS ix_outbox_events_type_created ON outbox_events (event_type, created_at)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    const n = async (sql: string) => Number((await q.query(sql))[0].n);
    if ((await n(`SELECT count(*) AS n FROM notifications WHERE managed`)) > 0 || (await n(`SELECT count(*) AS n FROM notification_event_ledger`)) > 0
      || (await n(`SELECT count(*) AS n FROM notification_orchestrator_state`)) > 0 || (await n(`SELECT count(*) AS n FROM device_tokens WHERE token_hash IS NOT NULL`)) > 0) {
      throw new Error('Refusing to revert NotificationPlatform: Phase 17 notification, ledger or device-token data exists. Restore from a backup taken before the migration instead.');
    }
    await q.query(`DROP INDEX IF EXISTS ix_outbox_events_type_created`);
    await q.query(`DROP TABLE notification_orchestrator_state`);
    await q.query(`DROP TABLE notification_event_ledger`);
    await q.query(`DROP INDEX uq_device_tokens_user_device_active`);
    await q.query(`DROP INDEX ix_device_tokens_auth_session`);
    await q.query(`DROP INDEX uq_device_tokens_hash_active`);
    await q.query(`ALTER TABLE device_tokens DROP CONSTRAINT ck_device_tokens_no_plaintext_for_new, DROP CONSTRAINT ck_device_tokens_protected, DROP CONSTRAINT ck_device_tokens_provider`);
    await q.query(`ALTER TABLE device_tokens DROP COLUMN auth_session_id, DROP COLUMN provider, DROP COLUMN token_hash, DROP COLUMN token_last4, DROP COLUMN token_encrypted`);
    await q.query(`UPDATE device_tokens SET token = 'reverted-' || id::text || repeat('x', 12) WHERE token IS NULL`);
    await q.query(`ALTER TABLE device_tokens ALTER COLUMN token SET NOT NULL`);
    await q.query(`ALTER TABLE device_tokens ADD CONSTRAINT ck_device_tokens_token_length CHECK (length(token) >= 20)`);
    await q.query(`CREATE UNIQUE INDEX uq_device_tokens_token_active ON device_tokens (token) WHERE revoked_at IS NULL`);
    await q.query(`DROP INDEX ix_notification_template_versions_published_by_fk`);
    await q.query(`DROP INDEX ix_notification_template_versions_created_by_fk`);
    await q.query(`ALTER TABLE notification_template_versions DROP COLUMN published_by, DROP COLUMN created_by, DROP COLUMN provider_template_ref`);
    await q.query(`ALTER TABLE notification_delivery_attempts DROP CONSTRAINT ck_notification_delivery_attempts_status`);
    await q.query(`UPDATE notification_delivery_attempts SET status = 'sent' WHERE status = 'accepted'`);
    await q.query(`UPDATE notification_delivery_attempts SET status = 'failed' WHERE status = 'unknown'`);
    await q.query(`ALTER TABLE notification_delivery_attempts ADD CONSTRAINT ck_notification_delivery_attempts_status CHECK (status IN ('queued','sent','delivered','failed','bounced'))`);
    await q.query(`DROP TRIGGER trg_notifications_transition ON notifications`);
    await q.query(`DROP FUNCTION fn_check_notification_transition()`);
    await q.query(`DROP INDEX ix_notifications_attention`);
    await q.query(`DROP INDEX ix_notifications_processing_lease`);
    await q.query(`DROP INDEX ix_notifications_delivery_due`);
    await q.query(`DROP INDEX ix_notifications_inbox_category`);
    await q.query(`ALTER TABLE notifications DROP CONSTRAINT ck_notifications_managed_has_classification, DROP CONSTRAINT ck_notifications_retry_has_next,
      DROP CONSTRAINT ck_notifications_read_in_app_only, DROP CONSTRAINT ck_notifications_manual_retry_count_nonneg, DROP CONSTRAINT ck_notifications_attempt_count_nonneg,
      DROP CONSTRAINT ck_notifications_classification, DROP CONSTRAINT ck_notifications_status`);
    await q.query(`UPDATE notifications SET status = 'failed' WHERE status IN ('queued','processing','retry_scheduled','delivery_unknown','suppressed')`);
    await q.query(`ALTER TABLE notifications ADD CONSTRAINT ck_notifications_status CHECK (status IN ('pending','scheduled','sent','delivered','failed','cancelled'))`);
    await q.query(`ALTER TABLE notifications DROP COLUMN suppressed_reason, DROP COLUMN last_error_code, DROP COLUMN locked_until, DROP COLUMN next_attempt_at,
      DROP COLUMN manual_retry_count, DROP COLUMN attempt_count, DROP COLUMN locale, DROP COLUMN category, DROP COLUMN classification, DROP COLUMN managed`);
  }
}
