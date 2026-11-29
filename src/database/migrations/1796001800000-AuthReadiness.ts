import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 9 authentication readiness (hand-written forward migration; SQL blocks are
 * copied verbatim from scripts/db-gen/spec so spec and database stay identical).
 * Rationale: docs/security/authentication-architecture.md
 *
 *  - mobile ownership is a recorded proof level (sms_otp | admin_verified), never implied
 *  - a verified email/mobile cannot be re-pointed without clearing its verification
 *  - identity subjects mirror the account's claimed contact; Google only for customer/driver
 *  - identity user/provider/subject are immutable (relink = revoke + new identity)
 *  - password recovery only for accounts with a verified email
 *  - released unverified claims leave the account in `contact_required`
 *  - partner-scoped roles require an active fleet_partner_users membership (and the reverse guard)
 */
export class AuthReadiness1796001800000 implements MigrationInterface {
  name = 'AuthReadiness1796001800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE users ADD COLUMN mobile_verification_method TEXT
    `);
    await queryRunner.query(`
      ALTER TABLE users ADD CONSTRAINT ck_users_mobile_verification_method CHECK (mobile_verification_method IN ('sms_otp', 'admin_verified'))
    `);
    await queryRunner.query(`
      ALTER TABLE users ADD CONSTRAINT ck_users_mobile_verification_pair CHECK ((mobile_verified_at IS NULL) = (mobile_verification_method IS NULL))
    `);
    await queryRunner.query(`
      ALTER TABLE users DROP CONSTRAINT ck_users_status
    `);
    await queryRunner.query(`
      ALTER TABLE users ADD CONSTRAINT ck_users_status CHECK (status IN ('pending', 'active', 'suspended', 'disabled', 'contact_required', 'deleted'))
    `);
    await queryRunner.query(`
      ALTER TABLE users DROP CONSTRAINT ck_users_contact_present
    `);
    await queryRunner.query(`
      ALTER TABLE users ADD CONSTRAINT ck_users_contact_present CHECK (email IS NOT NULL OR mobile_e164 IS NOT NULL OR status IN ('contact_required', 'deleted'))
    `);
    await queryRunner.query(`
      ALTER TABLE authentication_events DROP CONSTRAINT ck_authentication_events_event_type
    `);
    await queryRunner.query(`
      ALTER TABLE authentication_events ADD CONSTRAINT ck_authentication_events_event_type CHECK (event_type IN ('login_succeeded', 'login_failed', 'logout', 'token_refreshed', 'refresh_reuse_detected', 'password_changed', 'password_reset_requested', 'password_reset_completed', 'email_verified', 'mfa_enrolled', 'mfa_verified', 'mfa_failed', 'mfa_reset', 'recovery_code_used', 'session_revoked', 'account_locked', 'account_linked', 'account_unlinked', 'contact_claim_released', 'contact_verified', 'step_up_succeeded', 'step_up_failed'))
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION fn_check_user_role_assignment() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      DECLARE
        r roles%ROWTYPE;
        v_account_type text;
      BEGIN
        SELECT * INTO r FROM roles WHERE id = NEW.role_id;
        SELECT account_type INTO v_account_type FROM users WHERE id = NEW.user_id;
        IF r.account_type IS DISTINCT FROM v_account_type THEN
          RAISE EXCEPTION 'role % cannot be granted to account type %', r.code, v_account_type USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF (r.scope = 'partner') <> (NEW.partner_id IS NOT NULL) THEN
          RAISE EXCEPTION 'role % requires partner_id exactly when its scope is partner', r.code USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF r.scope = 'partner' AND NEW.revoked_at IS NULL AND NOT EXISTS (
             SELECT 1 FROM fleet_partner_users m WHERE m.partner_id = NEW.partner_id AND m.user_id = NEW.user_id AND m.is_active) THEN
          RAISE EXCEPTION 'partner-scoped role % requires an active partner membership', r.code USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_contact_verification() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      BEGIN
        IF OLD.email_verified_at IS NOT NULL AND NEW.email IS DISTINCT FROM OLD.email
           AND NEW.email_verified_at IS NOT DISTINCT FROM OLD.email_verified_at THEN
          RAISE EXCEPTION 'a verified email cannot change without clearing email_verified_at' USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF OLD.mobile_verified_at IS NOT NULL AND NEW.mobile_e164 IS DISTINCT FROM OLD.mobile_e164
           AND NEW.mobile_verified_at IS NOT DISTINCT FROM OLD.mobile_verified_at THEN
          RAISE EXCEPTION 'a verified mobile cannot change without clearing mobile_verified_at' USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_auth_identity() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      DECLARE
        u users%ROWTYPE;
      BEGIN
        IF NEW.status = 'revoked' THEN
          RETURN NEW;
        END IF;
        SELECT * INTO u FROM users WHERE id = NEW.user_id;
        IF NEW.provider = 'google' AND u.account_type NOT IN ('customer', 'driver') THEN
          RAISE EXCEPTION 'google sign-in is not available for % accounts', u.account_type USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF NEW.provider = 'email_password' AND lower(u.email::text) IS DISTINCT FROM NEW.provider_subject THEN
          RAISE EXCEPTION 'email_password identity subject must equal the account email' USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF NEW.provider = 'mobile_password' AND u.mobile_e164 IS DISTINCT FROM NEW.provider_subject THEN
          RAISE EXCEPTION 'mobile_password identity subject must equal the account mobile number' USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_credential_token() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      DECLARE
        u users%ROWTYPE;
      BEGIN
        SELECT * INTO u FROM users WHERE id = NEW.user_id;
        IF TG_TABLE_NAME = 'password_reset_tokens' THEN
          IF u.email IS NULL OR u.email_verified_at IS NULL THEN
            RAISE EXCEPTION 'password recovery requires a verified email address' USING ERRCODE = 'integrity_constraint_violation';
          END IF;
        ELSIF u.email IS DISTINCT FROM NEW.email THEN
          RAISE EXCEPTION 'verification token email does not match the account email' USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_partner_membership() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      DECLARE
        v_type text;
        v_ending boolean := false;
      BEGIN
        IF TG_OP <> 'DELETE' THEN
          SELECT account_type INTO v_type FROM users WHERE id = NEW.user_id;
          IF v_type IS DISTINCT FROM 'fleet_partner' THEN
            RAISE EXCEPTION 'partner membership requires a fleet_partner account (found %)', v_type USING ERRCODE = 'integrity_constraint_violation';
          END IF;
        END IF;
        IF TG_OP = 'DELETE' THEN
          v_ending := true;
        ELSIF TG_OP = 'UPDATE' THEN
          v_ending := OLD.is_active AND NOT NEW.is_active;
        END IF;
        IF v_ending THEN
          IF EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                      WHERE ur.user_id = OLD.user_id AND ur.partner_id = OLD.partner_id AND ur.revoked_at IS NULL AND r.scope = 'partner') THEN
            RAISE EXCEPTION 'revoke partner-scoped roles before ending the partner membership' USING ERRCODE = 'integrity_constraint_violation';
          END IF;
        END IF;
        IF TG_OP = 'DELETE' THEN
          RETURN OLD;
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_users_contact_verification BEFORE UPDATE OF email, mobile_e164, email_verified_at, mobile_verified_at ON users FOR EACH ROW EXECUTE FUNCTION fn_check_contact_verification()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_auth_identities_check BEFORE INSERT OR UPDATE OF status, user_id, provider, provider_subject ON auth_identities FOR EACH ROW EXECUTE FUNCTION fn_check_auth_identity()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_auth_identities_immutable BEFORE UPDATE ON auth_identities FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('user_id', 'provider', 'provider_subject')
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_email_verification_tokens_check BEFORE INSERT ON email_verification_tokens FOR EACH ROW EXECUTE FUNCTION fn_check_credential_token()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_password_reset_tokens_check BEFORE INSERT ON password_reset_tokens FOR EACH ROW EXECUTE FUNCTION fn_check_credential_token()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_fleet_partner_users_check BEFORE INSERT OR UPDATE OR DELETE ON fleet_partner_users FOR EACH ROW EXECUTE FUNCTION fn_check_partner_membership()
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_fleet_partner_users_check ON fleet_partner_users
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_password_reset_tokens_check ON password_reset_tokens
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_email_verification_tokens_check ON email_verification_tokens
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_auth_identities_immutable ON auth_identities
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_auth_identities_check ON auth_identities
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_users_contact_verification ON users
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_partner_membership()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_credential_token()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_auth_identity()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_contact_verification()
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION fn_check_user_role_assignment() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      DECLARE
        r roles%ROWTYPE;
        v_account_type text;
      BEGIN
        SELECT * INTO r FROM roles WHERE id = NEW.role_id;
        SELECT account_type INTO v_account_type FROM users WHERE id = NEW.user_id;
        IF r.account_type IS DISTINCT FROM v_account_type THEN
          RAISE EXCEPTION 'role % cannot be granted to account type %', r.code, v_account_type USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF (r.scope = 'partner') <> (NEW.partner_id IS NOT NULL) THEN
          RAISE EXCEPTION 'role % requires partner_id exactly when its scope is partner', r.code USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      ALTER TABLE authentication_events DROP CONSTRAINT ck_authentication_events_event_type
    `);
    await queryRunner.query(`
      ALTER TABLE authentication_events ADD CONSTRAINT ck_authentication_events_event_type CHECK (event_type IN ('login_succeeded', 'login_failed', 'logout', 'token_refreshed', 'refresh_reuse_detected', 'password_changed', 'password_reset_requested', 'password_reset_completed', 'email_verified', 'mfa_enrolled', 'mfa_verified', 'mfa_failed', 'mfa_reset', 'recovery_code_used', 'session_revoked', 'account_locked', 'account_linked', 'step_up_succeeded', 'step_up_failed'))
    `);
    await queryRunner.query(`
      ALTER TABLE users DROP CONSTRAINT ck_users_contact_present
    `);
    await queryRunner.query(`
      ALTER TABLE users ADD CONSTRAINT ck_users_contact_present CHECK (email IS NOT NULL OR mobile_e164 IS NOT NULL)
    `);
    await queryRunner.query(`
      ALTER TABLE users DROP CONSTRAINT ck_users_status
    `);
    await queryRunner.query(`
      ALTER TABLE users ADD CONSTRAINT ck_users_status CHECK (status IN ('pending', 'active', 'suspended', 'disabled', 'deleted'))
    `);
    await queryRunner.query(`
      ALTER TABLE users DROP CONSTRAINT ck_users_mobile_verification_pair
    `);
    await queryRunner.query(`
      ALTER TABLE users DROP CONSTRAINT ck_users_mobile_verification_method
    `);
    await queryRunner.query(`
      ALTER TABLE users DROP COLUMN mobile_verification_method
    `);
  }
}
