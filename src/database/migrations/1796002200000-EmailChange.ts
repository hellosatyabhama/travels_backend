import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 10.19 persistence gap (forward migration; spec: scripts/db-gen/spec/m01-identity.ts).
 *
 * A pending email change cannot live in email_verification_tokens: that table is bound by trigger to the
 * account's CURRENT address, and the account email must stay unchanged until the NEW address proves
 * ownership. email_change_requests stores the hashed single-use token, the current and requested address,
 * and allows one pending request per user (a new request supersedes the previous one).
 * authentication_events gains email_change_requested / email_changed; user_sessions.revoked_reason gains
 * email_changed (every session is revoked when the account email changes).
 */
export class EmailChange1796002200000 implements MigrationInterface {
  name = 'EmailChange1796002200000';

  private readonly baseTypes = ['login_succeeded', 'login_failed', 'logout', 'token_refreshed', 'refresh_reuse_detected', 'password_changed','password_reset_requested', 'password_reset_completed', 'email_verified', 'mfa_enrolled', 'mfa_verified', 'mfa_failed','mfa_reset', 'recovery_code_used', 'session_revoked', 'account_locked', 'account_linked', 'account_unlinked','contact_claim_released', 'contact_verified', 'step_up_succeeded', 'step_up_failed','registration_completed', 'google_authenticated', 'email_verification_requested', 'password_set','recovery_codes_regenerated', 'account_provisioned', 'authorization_denied', 'role_changed'];
  private readonly reasons = ['logout', 'logout_all', 'password_changed', 'reuse_detected', 'admin_revoked', 'expired', 'mfa_reset'];
  private readonly addedTypes = ['email_change_requested', 'email_changed'];
  private list(types: string[]): string {
    return types.map((t) => `'${t}'`).join(', ');
  }

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE email_change_requests (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        current_email CITEXT NOT NULL,
        new_email CITEXT NOT NULL,
        token_hash CHAR(64) NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        consumed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_email_change_requests PRIMARY KEY (id),
        CONSTRAINT fk_email_change_requests_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT ck_email_change_requests_token_hash_fmt CHECK (token_hash ~ '^[0-9a-f]{64}$'),
        CONSTRAINT ck_email_change_requests_expires_after_created CHECK (expires_at > created_at),
        CONSTRAINT ck_email_change_requests_emails_differ CHECK (current_email <> new_email)
      )
    `);
    await queryRunner.query(`CREATE UNIQUE INDEX uq_email_change_requests_token_hash ON email_change_requests (token_hash)`);
    await queryRunner.query(`CREATE UNIQUE INDEX uq_email_change_requests_one_pending_per_user ON email_change_requests (user_id) WHERE consumed_at IS NULL`);
    await queryRunner.query(`COMMENT ON TABLE email_change_requests IS 'TRANSACTIONAL: Pending email address changes: hashed single-use token bound to the account, its current address and the requested address. The account email changes only when the token is confirmed.'`);
    await queryRunner.query(`ALTER TABLE authentication_events DROP CONSTRAINT ck_authentication_events_event_type`);
    await queryRunner.query(`ALTER TABLE authentication_events ADD CONSTRAINT ck_authentication_events_event_type CHECK (event_type IN (${this.list([...this.baseTypes, ...this.addedTypes])}))`);
    await queryRunner.query(`ALTER TABLE user_sessions DROP CONSTRAINT ck_user_sessions_revoked_reason`);
    await queryRunner.query(`ALTER TABLE user_sessions ADD CONSTRAINT ck_user_sessions_revoked_reason CHECK (revoked_reason IN (${this.list([...this.reasons, 'email_changed'])}))`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`UPDATE user_sessions SET revoked_reason = 'password_changed' WHERE revoked_reason = 'email_changed'`);
    await queryRunner.query(`ALTER TABLE user_sessions DROP CONSTRAINT ck_user_sessions_revoked_reason`);
    await queryRunner.query(`ALTER TABLE user_sessions ADD CONSTRAINT ck_user_sessions_revoked_reason CHECK (revoked_reason IN (${this.list(this.reasons)}))`);
    await queryRunner.query(`ALTER TABLE authentication_events DROP CONSTRAINT ck_authentication_events_event_type`);
    await queryRunner.query(`ALTER TABLE authentication_events ADD CONSTRAINT ck_authentication_events_event_type CHECK (event_type IN (${this.list(this.baseTypes)}))`);
    await queryRunner.query(`DROP TABLE email_change_requests`);
  }
}
