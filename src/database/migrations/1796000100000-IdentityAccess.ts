// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.1)
import { MigrationInterface, QueryRunner } from 'typeorm';

export class IdentityAccess1796000100000 implements MigrationInterface {
  name = 'IdentityAccess1796000100000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE EXTENSION IF NOT EXISTS postgis
    `);
    await queryRunner.query(`
      CREATE EXTENSION IF NOT EXISTS btree_gist
    `);
    await queryRunner.query(`
      CREATE EXTENSION IF NOT EXISTS pgcrypto
    `);
    await queryRunner.query(`
      CREATE EXTENSION IF NOT EXISTS citext
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        NEW.updated_at := now();
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION '% on % is not permitted: table is append-only / non-deletable', TG_OP, TG_TABLE_NAME
          USING ERRCODE = 'integrity_constraint_violation';
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_forbid_locked_change() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        allowed text[] := TG_ARGV[2:];
      BEGIN
        IF TG_OP = 'DELETE' THEN
          IF OLD.status = TG_ARGV[0] THEN
            RAISE EXCEPTION 'DELETE of % row in status % is not permitted', TG_TABLE_NAME, TG_ARGV[0]
              USING ERRCODE = 'integrity_constraint_violation';
          END IF;
          RETURN OLD;
        END IF;
        IF OLD.status = TG_ARGV[0] THEN
          IF NEW.status <> OLD.status AND NOT (NEW.status = ANY (string_to_array(TG_ARGV[1], ','))) THEN
            RAISE EXCEPTION '% status transition % -> % is not permitted', TG_TABLE_NAME, OLD.status, NEW.status
              USING ERRCODE = 'integrity_constraint_violation';
          END IF;
          IF (to_jsonb(NEW) - allowed - 'status') IS DISTINCT FROM (to_jsonb(OLD) - allowed - 'status') THEN
            RAISE EXCEPTION '% row in status % is immutable', TG_TABLE_NAME, TG_ARGV[0]
              USING ERRCODE = 'integrity_constraint_violation';
          END IF;
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_forbid_child_change_when_locked() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        parent_id uuid;
        parent_status text;
      BEGIN
        IF TG_OP = 'DELETE' THEN
          parent_id := (to_jsonb(OLD) ->> TG_ARGV[1])::uuid;
        ELSE
          parent_id := (to_jsonb(NEW) ->> TG_ARGV[1])::uuid;
        END IF;
        EXECUTE format('SELECT status FROM %I WHERE id = $1', TG_ARGV[0]) INTO parent_status USING parent_id;
        IF parent_status = TG_ARGV[2] THEN
          RAISE EXCEPTION '% of % is not permitted: parent % is %', TG_OP, TG_TABLE_NAME, TG_ARGV[0], TG_ARGV[2]
            USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_forbid_column_change() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        col text;
      BEGIN
        FOREACH col IN ARRAY TG_ARGV LOOP
          IF (to_jsonb(NEW) -> col) IS DISTINCT FROM (to_jsonb(OLD) -> col) THEN
            RAISE EXCEPTION 'column %.% is immutable', TG_TABLE_NAME, col
              USING ERRCODE = 'integrity_constraint_violation';
          END IF;
        END LOOP;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_generate_reference(prefix text, len integer) RETURNS text LANGUAGE plpgsql VOLATILE AS $$
      DECLARE
        alphabet CONSTANT text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
        bytes bytea := gen_random_bytes(len);
        result text := prefix;
        i integer;
      BEGIN
        FOR i IN 0..len - 1 LOOP
          result := result || substr(alphabet, (get_byte(bytes, i) & 31) + 1, 1);
        END LOOP;
        RETURN result;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE TABLE users (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        account_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        display_name VARCHAR(150),
        email CITEXT,
        email_verified_at TIMESTAMPTZ,
        mobile_e164 VARCHAR(16),
        mobile_verified_at TIMESTAMPTZ,
        preferred_language VARCHAR(10) NOT NULL DEFAULT 'en',
        timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
        provisioning_source TEXT NOT NULL,
        provisioned_by UUID,
        last_login_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_users PRIMARY KEY (id),
        CONSTRAINT fk_users_provisioned_by FOREIGN KEY (provisioned_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_users_account_type CHECK (account_type IN ('customer', 'driver', 'staff', 'fleet_partner')),
        CONSTRAINT ck_users_status CHECK (status IN ('pending', 'active', 'suspended', 'disabled', 'deleted')),
        CONSTRAINT ck_users_mobile_e164_fmt CHECK (mobile_e164 ~ '^\\+[1-9][0-9]{7,14}$'),
        CONSTRAINT ck_users_provisioning_source CHECK (provisioning_source IN ('self_registration', 'google', 'admin_provisioned', 'system_bootstrap')),
        CONSTRAINT ck_users_contact_present CHECK (email IS NOT NULL OR mobile_e164 IS NOT NULL),
        CONSTRAINT ck_users_email_format CHECK (email IS NULL OR email ~* '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'),
        CONSTRAINT ck_users_email_verified_needs_email CHECK (email_verified_at IS NULL OR email IS NOT NULL),
        CONSTRAINT ck_users_mobile_verified_needs_mobile CHECK (mobile_verified_at IS NULL OR mobile_e164 IS NOT NULL),
        CONSTRAINT ck_users_staff_admin_provisioned CHECK (account_type <> 'staff' OR provisioning_source IN ('admin_provisioned','system_bootstrap')),
        CONSTRAINT ck_users_language_format CHECK (preferred_language ~ '^[a-z]{2}(-[A-Z]{2})?$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_users_email_live ON users (email) WHERE email IS NOT NULL AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_users_mobile_live ON users (mobile_e164) WHERE mobile_e164 IS NOT NULL AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_users_type_status ON users (account_type, status) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_users_provisioned_by_fk ON users (provisioned_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE users IS 'MASTER: Centralised identity root for customers, drivers, staff and partner users. Holds claimed contact data only; credentials live elsewhere.'
    `);
    await queryRunner.query(`
      CREATE TABLE auth_identities (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        provider TEXT NOT NULL,
        provider_subject VARCHAR(255) NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        verified_at TIMESTAMPTZ,
        revoked_at TIMESTAMPTZ,
        revoked_reason VARCHAR(100),
        last_used_at TIMESTAMPTZ,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_auth_identities PRIMARY KEY (id),
        CONSTRAINT fk_auth_identities_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_auth_identities_provider CHECK (provider IN ('google', 'email_password', 'mobile_password')),
        CONSTRAINT ck_auth_identities_status CHECK (status IN ('pending', 'active', 'revoked')),
        CONSTRAINT ck_auth_identities_email_subject_lower CHECK (provider <> 'email_password' OR provider_subject = lower(provider_subject)),
        CONSTRAINT ck_auth_identities_mobile_subject_e164 CHECK (provider <> 'mobile_password' OR provider_subject ~ '^\\+[1-9][0-9]{7,14}$'),
        CONSTRAINT ck_auth_identities_revoked_consistent CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_auth_identities_subject_active ON auth_identities (provider, provider_subject) WHERE status <> 'revoked'
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_auth_identities_user_provider_active ON auth_identities (user_id, provider) WHERE status <> 'revoked'
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_auth_identities_updated_at BEFORE UPDATE ON auth_identities FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE auth_identities IS 'MASTER: Login methods per user (google, email+password, mobile+password). Google uses the immutable provider subject; accounts are never merged on email alone.'
    `);
    await queryRunner.query(`
      CREATE TABLE user_credentials (
        user_id UUID NOT NULL,
        password_hash TEXT NOT NULL,
        password_algorithm VARCHAR(20) NOT NULL DEFAULT 'argon2id',
        password_changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        must_change_password BOOLEAN NOT NULL DEFAULT false,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_user_credentials PRIMARY KEY (user_id),
        CONSTRAINT fk_user_credentials_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_user_credentials_failed_attempts_nonneg CHECK (failed_attempts >= 0),
        CONSTRAINT ck_user_credentials_hash_is_argon2id CHECK (password_hash LIKE '$argon2id$%'),
        CONSTRAINT ck_user_credentials_algorithm_argon2id CHECK (password_algorithm = 'argon2id')
      )
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_user_credentials_updated_at BEFORE UPDATE ON user_credentials FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE user_credentials IS 'MASTER: Argon2id password hash per user. Absent for Google-only accounts.'
    `);
    await queryRunner.query(`
      CREATE TABLE email_verification_tokens (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        email CITEXT NOT NULL,
        token_hash CHAR(64) NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        consumed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_email_verification_tokens PRIMARY KEY (id),
        CONSTRAINT fk_email_verification_tokens_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_email_verification_tokens_token_hash_fmt CHECK (token_hash ~ '^[0-9a-f]{64}$'),
        CONSTRAINT ck_email_verification_tokens_expires_after_created CHECK (expires_at > created_at)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_email_verification_tokens_token_hash ON email_verification_tokens (token_hash)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_email_verification_tokens_user_pending ON email_verification_tokens (user_id, expires_at) WHERE consumed_at IS NULL
    `);
    await queryRunner.query(`
      COMMENT ON TABLE email_verification_tokens IS 'TRANSACTIONAL: Hashed single-use email verification tokens.'
    `);
    await queryRunner.query(`
      CREATE TABLE password_reset_tokens (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        token_hash CHAR(64) NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        consumed_at TIMESTAMPTZ,
        requested_ip INET,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_password_reset_tokens PRIMARY KEY (id),
        CONSTRAINT fk_password_reset_tokens_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_password_reset_tokens_token_hash_fmt CHECK (token_hash ~ '^[0-9a-f]{64}$'),
        CONSTRAINT ck_password_reset_tokens_expires_after_created CHECK (expires_at > created_at)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_password_reset_tokens_token_hash ON password_reset_tokens (token_hash)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_password_reset_tokens_user_pending ON password_reset_tokens (user_id, expires_at) WHERE consumed_at IS NULL
    `);
    await queryRunner.query(`
      COMMENT ON TABLE password_reset_tokens IS 'TRANSACTIONAL: Hashed single-use password reset tokens.'
    `);
    await queryRunner.query(`
      CREATE TABLE roles (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        code VARCHAR(40) NOT NULL,
        name VARCHAR(100) NOT NULL,
        description TEXT,
        scope TEXT NOT NULL DEFAULT 'platform',
        account_type TEXT NOT NULL,
        is_system BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_roles PRIMARY KEY (id),
        CONSTRAINT ck_roles_scope CHECK (scope IN ('platform', 'partner')),
        CONSTRAINT ck_roles_account_type CHECK (account_type IN ('customer', 'driver', 'staff', 'fleet_partner')),
        CONSTRAINT ck_roles_code_format CHECK (code ~ '^[A-Z][A-Z0-9_]*$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_roles_code ON roles (code)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_roles_updated_at BEFORE UPDATE ON roles FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE roles IS 'CONFIGURATION: RBAC roles. System roles are seeded and immutable by convention.'
    `);
    await queryRunner.query(`
      CREATE TABLE permissions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        code VARCHAR(100) NOT NULL,
        resource VARCHAR(60) NOT NULL,
        action VARCHAR(40) NOT NULL,
        description TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_permissions PRIMARY KEY (id),
        CONSTRAINT ck_permissions_code_format CHECK (code ~ '^[a-z_]+:[a-z_]+$'),
        CONSTRAINT ck_permissions_code_matches_parts CHECK (code = resource || ':' || action)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_permissions_code ON permissions (code)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_permissions_updated_at BEFORE UPDATE ON permissions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE permissions IS 'CONFIGURATION: Granular permission definitions in resource:action form.'
    `);
    await queryRunner.query(`
      CREATE TABLE role_permissions (
        role_id UUID NOT NULL,
        permission_id UUID NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_role_permissions PRIMARY KEY (role_id, permission_id),
        CONSTRAINT fk_role_permissions_role_id FOREIGN KEY (role_id) REFERENCES roles (id) ON DELETE CASCADE,
        CONSTRAINT fk_role_permissions_permission_id FOREIGN KEY (permission_id) REFERENCES permissions (id) ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_role_permissions_permission ON role_permissions (permission_id)
    `);
    await queryRunner.query(`
      COMMENT ON TABLE role_permissions IS 'ASSOCIATION: Role to permission grants.'
    `);
    await queryRunner.query(`
      CREATE TABLE user_roles (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        role_id UUID NOT NULL,
        partner_id UUID,
        granted_by UUID,
        granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        revoked_at TIMESTAMPTZ,
        revoked_by UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_user_roles PRIMARY KEY (id),
        CONSTRAINT fk_user_roles_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT fk_user_roles_role_id FOREIGN KEY (role_id) REFERENCES roles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_user_roles_granted_by FOREIGN KEY (granted_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT fk_user_roles_revoked_by FOREIGN KEY (revoked_by) REFERENCES users (id) ON DELETE SET NULL
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_user_roles_active_assignment ON user_roles (user_id, role_id, COALESCE(partner_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE revoked_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_user_roles_role_active ON user_roles (role_id) WHERE revoked_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_user_roles_partner_id_fk ON user_roles (partner_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_user_roles_granted_by_fk ON user_roles (granted_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_user_roles_revoked_by_fk ON user_roles (revoked_by)
    `);
    await queryRunner.query(`
      COMMENT ON TABLE user_roles IS 'ASSOCIATION: Role assignments. Partner-scoped roles carry partner_id (FK added in cross-domain migration).'
    `);
    await queryRunner.query(`
      CREATE TABLE user_sessions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        device_id VARCHAR(200),
        device_name VARCHAR(150),
        platform TEXT NOT NULL,
        auth_method TEXT NOT NULL,
        ip_address INET,
        user_agent TEXT,
        refresh_token_family_id UUID NOT NULL DEFAULT gen_random_uuid(),
        mfa_verified_at TIMESTAMPTZ,
        step_up_verified_at TIMESTAMPTZ,
        last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        expires_at TIMESTAMPTZ NOT NULL,
        revoked_at TIMESTAMPTZ,
        revoked_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_user_sessions PRIMARY KEY (id),
        CONSTRAINT fk_user_sessions_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_user_sessions_platform CHECK (platform IN ('android', 'ios', 'web', 'other')),
        CONSTRAINT ck_user_sessions_auth_method CHECK (auth_method IN ('google', 'email_password', 'mobile_password')),
        CONSTRAINT ck_user_sessions_revoked_reason CHECK (revoked_reason IN ('logout', 'logout_all', 'password_changed', 'reuse_detected', 'admin_revoked', 'expired', 'mfa_reset')),
        CONSTRAINT ck_user_sessions_expires_after_created CHECK (expires_at > created_at),
        CONSTRAINT ck_user_sessions_revocation_pair CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_user_sessions_refresh_token_family_id ON user_sessions (refresh_token_family_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_user_sessions_user_active ON user_sessions (user_id, last_activity_at) WHERE revoked_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_user_sessions_expires ON user_sessions (expires_at) WHERE revoked_at IS NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_user_sessions_updated_at BEFORE UPDATE ON user_sessions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE user_sessions IS 'TRANSACTIONAL: Device sessions. device_id is client-asserted metadata, NOT cryptographic device binding.'
    `);
    await queryRunner.query(`
      CREATE TABLE refresh_tokens (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        session_id UUID NOT NULL,
        token_hash CHAR(64) NOT NULL,
        parent_token_id UUID,
        replaced_by_token_id UUID,
        issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        revoked_at TIMESTAMPTZ,
        reuse_detected_at TIMESTAMPTZ,
        reuse_detected_ip INET,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_refresh_tokens PRIMARY KEY (id),
        CONSTRAINT fk_refresh_tokens_session_id FOREIGN KEY (session_id) REFERENCES user_sessions (id) ON DELETE CASCADE,
        CONSTRAINT fk_refresh_tokens_parent_token_id FOREIGN KEY (parent_token_id) REFERENCES refresh_tokens (id) ON DELETE SET NULL,
        CONSTRAINT fk_refresh_tokens_replaced_by_token_id FOREIGN KEY (replaced_by_token_id) REFERENCES refresh_tokens (id) ON DELETE SET NULL,
        CONSTRAINT ck_refresh_tokens_token_hash_fmt CHECK (token_hash ~ '^[0-9a-f]{64}$'),
        CONSTRAINT ck_refresh_tokens_expires_after_issued CHECK (expires_at > issued_at)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_refresh_tokens_token_hash ON refresh_tokens (token_hash)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_refresh_tokens_one_live_per_session ON refresh_tokens (session_id) WHERE used_at IS NULL AND revoked_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_refresh_tokens_expires ON refresh_tokens (expires_at) WHERE used_at IS NULL AND revoked_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_refresh_tokens_parent_token_id_fk ON refresh_tokens (parent_token_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_refresh_tokens_replaced_by_token_id_fk ON refresh_tokens (replaced_by_token_id)
    `);
    await queryRunner.query(`
      COMMENT ON TABLE refresh_tokens IS 'TRANSACTIONAL: Rotating refresh tokens (SHA-256 hash only). Reuse of a rotated token is detected via used_at.'
    `);
    await queryRunner.query(`
      CREATE TABLE user_mfa (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        encrypted_secret TEXT NOT NULL,
        encryption_key_version INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        verified_at TIMESTAMPTZ,
        last_accepted_time_step BIGINT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_user_mfa PRIMARY KEY (id),
        CONSTRAINT fk_user_mfa_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_user_mfa_encryption_key_version_pos CHECK (encryption_key_version > 0),
        CONSTRAINT ck_user_mfa_status CHECK (status IN ('pending', 'enabled', 'disabled')),
        CONSTRAINT ck_user_mfa_enabled_requires_verification CHECK (status <> 'enabled' OR verified_at IS NOT NULL),
        CONSTRAINT ck_user_mfa_secret_not_blank CHECK (length(encrypted_secret) > 0)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_user_mfa_user_id ON user_mfa (user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_user_mfa_updated_at BEFORE UPDATE ON user_mfa FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE user_mfa IS 'MASTER: TOTP enrolment. Secret is stored encrypted with a versioned key; never plaintext.'
    `);
    await queryRunner.query(`
      CREATE TABLE mfa_recovery_codes (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_mfa_id UUID NOT NULL,
        code_hash CHAR(64) NOT NULL,
        consumed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_mfa_recovery_codes PRIMARY KEY (id),
        CONSTRAINT fk_mfa_recovery_codes_user_mfa_id FOREIGN KEY (user_mfa_id) REFERENCES user_mfa (id) ON DELETE CASCADE,
        CONSTRAINT ck_mfa_recovery_codes_code_hash_fmt CHECK (code_hash ~ '^[0-9a-f]{64}$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_mfa_recovery_codes_code_hash ON mfa_recovery_codes (code_hash)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_mfa_recovery_codes_unused ON mfa_recovery_codes (user_mfa_id) WHERE consumed_at IS NULL
    `);
    await queryRunner.query(`
      COMMENT ON TABLE mfa_recovery_codes IS 'MASTER: Hashed single-use MFA recovery codes.'
    `);
    await queryRunner.query(`
      CREATE TABLE mfa_reset_events (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        reset_by UUID,
        reason TEXT NOT NULL,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_mfa_reset_events PRIMARY KEY (id),
        CONSTRAINT fk_mfa_reset_events_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_mfa_reset_events_reset_by FOREIGN KEY (reset_by) REFERENCES users (id) ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_mfa_reset_events_user_time ON mfa_reset_events (user_id, occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_mfa_reset_events_reset_by_fk ON mfa_reset_events (reset_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_mfa_reset_events_append_only BEFORE UPDATE OR DELETE ON mfa_reset_events FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE mfa_reset_events IS 'AUDIT: Append-only history of MFA resets.'
    `);
    await queryRunner.query(`
      CREATE TABLE authentication_events (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID,
        session_id UUID,
        event_type TEXT NOT NULL,
        auth_method TEXT,
        identifier_hash CHAR(64),
        ip_address INET,
        user_agent TEXT,
        correlation_id VARCHAR(100),
        failure_reason VARCHAR(100),
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        CONSTRAINT pk_authentication_events PRIMARY KEY (id),
        CONSTRAINT fk_authentication_events_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_authentication_events_session_id FOREIGN KEY (session_id) REFERENCES user_sessions (id) ON DELETE RESTRICT,
        CONSTRAINT ck_authentication_events_event_type CHECK (event_type IN ('login_succeeded', 'login_failed', 'logout', 'token_refreshed', 'refresh_reuse_detected', 'password_changed', 'password_reset_requested', 'password_reset_completed', 'email_verified', 'mfa_enrolled', 'mfa_verified', 'mfa_failed', 'mfa_reset', 'recovery_code_used', 'session_revoked', 'account_locked', 'account_linked', 'step_up_succeeded', 'step_up_failed')),
        CONSTRAINT ck_authentication_events_auth_method CHECK (auth_method IN ('google', 'email_password', 'mobile_password', 'totp', 'recovery_code')),
        CONSTRAINT ck_authentication_events_identifier_hash_fmt CHECK (identifier_hash ~ '^[0-9a-f]{64}$')
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_authentication_events_user_time ON authentication_events (user_id, occurred_at DESC) WHERE user_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_authentication_events_type_time ON authentication_events (event_type, occurred_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_authentication_events_time ON authentication_events (occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_authentication_events_session_id_fk ON authentication_events (session_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_authentication_events_append_only BEFORE UPDATE OR DELETE ON authentication_events FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE authentication_events IS 'AUDIT: Append-only authentication audit trail (logins, failures, MFA, token reuse).'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS authentication_events CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS mfa_reset_events CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS mfa_recovery_codes CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS user_mfa CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS refresh_tokens CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS user_sessions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS user_roles CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS role_permissions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS permissions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS roles CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS password_reset_tokens CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS email_verification_tokens CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS user_credentials CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS auth_identities CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS users CASCADE
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_generate_reference(text, integer)
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_forbid_column_change()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_forbid_child_change_when_locked()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_forbid_locked_change()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_forbid_mutation()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_set_updated_at()
    `);
  }
}
