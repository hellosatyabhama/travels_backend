import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 9 persistence gaps (forward migration; spec: scripts/db-gen/spec m01 + m05).
 *
 *  1. driver_profiles: a driver registers (identity + pending profile) BEFORE onboarding supplies
 *     licence data, so the licence columns become nullable. They stay all-or-none, and a profile
 *     cannot enter review/approval without a licence (database backstop for the onboarding phase).
 *  2. authentication_events: event types needed by registration, Google sign-in, email verification,
 *     password set, recovery code regeneration, administrator provisioning, authorization failures
 *     and role changes. Previously these could only be stored under a misleading type.
 */
export class AuthPhase91796002000000 implements MigrationInterface {
  name = 'AuthPhase91796002000000';

  private readonly baseTypes = [
    'login_succeeded', 'login_failed', 'logout', 'token_refreshed', 'refresh_reuse_detected', 'password_changed',
    'password_reset_requested', 'password_reset_completed', 'email_verified', 'mfa_enrolled', 'mfa_verified', 'mfa_failed',
    'mfa_reset', 'recovery_code_used', 'session_revoked', 'account_locked', 'account_linked', 'account_unlinked',
    'contact_claim_released', 'contact_verified', 'step_up_succeeded', 'step_up_failed',
  ];
  private readonly addedTypes = [
    'registration_completed', 'google_authenticated', 'email_verification_requested', 'password_set',
    'recovery_codes_regenerated', 'account_provisioned', 'authorization_denied', 'role_changed',
  ];
  private list(types: string[]): string {
    return types.map((t) => `'${t}'`).join(', ');
  }

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE driver_profiles ALTER COLUMN licence_number_encrypted DROP NOT NULL`);
    await queryRunner.query(`ALTER TABLE driver_profiles ALTER COLUMN licence_number_hash DROP NOT NULL`);
    await queryRunner.query(`ALTER TABLE driver_profiles ALTER COLUMN licence_number_last4 DROP NOT NULL`);
    await queryRunner.query(`ALTER TABLE driver_profiles ALTER COLUMN licence_valid_until DROP NOT NULL`);
    await queryRunner.query(`
      ALTER TABLE driver_profiles ADD CONSTRAINT ck_driver_profiles_licence_all_or_none CHECK ((licence_number_encrypted IS NULL) = (licence_number_hash IS NULL) AND (licence_number_hash IS NULL) = (licence_number_last4 IS NULL))
    `);
    await queryRunner.query(`
      ALTER TABLE driver_profiles ADD CONSTRAINT ck_driver_profiles_review_requires_licence CHECK (approval_status IN ('pending_documents','changes_requested','rejected','suspended') OR (licence_number_hash IS NOT NULL AND licence_valid_until IS NOT NULL))
    `);
    await queryRunner.query(`ALTER TABLE authentication_events DROP CONSTRAINT ck_authentication_events_event_type`);
    await queryRunner.query(`
      ALTER TABLE authentication_events ADD CONSTRAINT ck_authentication_events_event_type CHECK (event_type IN (${this.list([...this.baseTypes, ...this.addedTypes])}))
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE authentication_events DROP CONSTRAINT ck_authentication_events_event_type`);
    await queryRunner.query(`
      ALTER TABLE authentication_events ADD CONSTRAINT ck_authentication_events_event_type CHECK (event_type IN (${this.list(this.baseTypes)}))
    `);
    await queryRunner.query(`ALTER TABLE driver_profiles DROP CONSTRAINT ck_driver_profiles_review_requires_licence`);
    await queryRunner.query(`ALTER TABLE driver_profiles DROP CONSTRAINT ck_driver_profiles_licence_all_or_none`);
    await queryRunner.query(`ALTER TABLE driver_profiles ALTER COLUMN licence_valid_until SET NOT NULL`);
    await queryRunner.query(`ALTER TABLE driver_profiles ALTER COLUMN licence_number_last4 SET NOT NULL`);
    await queryRunner.query(`ALTER TABLE driver_profiles ALTER COLUMN licence_number_hash SET NOT NULL`);
    await queryRunner.query(`ALTER TABLE driver_profiles ALTER COLUMN licence_number_encrypted SET NOT NULL`);
  }
}
