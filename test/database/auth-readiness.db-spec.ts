import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { ARGON, dbError, inTx, q } from './support/helpers';
import { sha256 } from '../../src/database/factories/db-factory';

describe('authentication schema readiness (Phase 9 persistence)', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  const identity = (m: any, user: string, provider: string, subject: string) =>
    q(m, `INSERT INTO auth_identities (user_id, provider, provider_subject) VALUES ($1,$2,$3) RETURNING id`, [user, provider, subject]);

  describe('Google identities', () => {
    it('link by immutable provider subject, and are available only to customers and drivers', () =>
      inTx(ds, async (m, f) => {
        const customer = await f.user();
        const driver = await f.user({ accountType: 'driver' });
        const staff = await f.staff();
        const partner = await f.user({ accountType: 'fleet_partner' });
        await identity(m, customer, 'google', 'sub-customer');
        await identity(m, driver, 'google', 'sub-driver');
        await dbError(m, () => identity(m, staff, 'google', 'sub-staff'), /not available for staff accounts/);
        await dbError(m, () => identity(m, partner, 'google', 'sub-partner'), /not available for fleet_partner accounts/);
      }));

    it('are never linked by matching email: the subject cannot move and is the only key', () =>
      inTx(ds, async (m, f) => {
        const a = await f.user({ email: 'same@example.test' });
        const b = await f.user({ email: 'other@example.test' });
        const id = (await identity(m, a, 'google', 'sub-1'))[0].id;
        await dbError(m, () => q(m, `UPDATE auth_identities SET provider_subject = 'sub-2' WHERE id = $1`, [id]), /immutable/);
        await dbError(m, () => q(m, `UPDATE auth_identities SET user_id = $2 WHERE id = $1`, [id, b]), /immutable/);
        await dbError(m, () => identity(m, b, 'google', 'sub-1'), /uq_auth_identities_subject_active/);
        const cols = await q(m, `SELECT column_name FROM information_schema.columns WHERE table_name = 'auth_identities'`);
        expect(cols.map((c: any) => c.column_name)).not.toContain('email');
      }));

    it('grants no operational privileges: a Google-created driver has no profile and no roles', () =>
      inTx(ds, async (m, f) => {
        const u = await f.user({ accountType: 'driver', source: 'google' });
        await identity(m, u, 'google', 'sub-driver-2');
        expect((await q(m, `SELECT count(*)::int n FROM driver_profiles WHERE user_id = $1`, [u]))[0].n).toBe(0);
        expect((await q(m, `SELECT count(*)::int n FROM user_roles WHERE user_id = $1`, [u]))[0].n).toBe(0);
      }));
  });

  describe('email and mobile identifiers', () => {
    it('normalises email through citext and requires the identity subject to mirror the claimed email', () =>
      inTx(ds, async (m, f) => {
        const u = await f.user({ email: 'Mixed.Case@Example.TEST' });
        await dbError(m, () => identity(m, u, 'email_password', 'Mixed.Case@Example.TEST'), /ck_auth_identities_email_subject_lower|must equal/);
        await dbError(m, () => identity(m, u, 'email_password', 'someone.else@example.test'), /must equal the account email/);
        await expect(identity(m, u, 'email_password', 'mixed.case@example.test')).resolves.toBeDefined();
      }));

    it('requires the mobile identity subject to mirror the account mobile in E.164 form', () =>
      inTx(ds, async (m, f) => {
        const u = await f.user({ mobile: '+919822233344' });
        await dbError(m, () => identity(m, u, 'mobile_password', '+919800000000'), /must equal the account mobile/);
        await expect(identity(m, u, 'mobile_password', '+919822233344')).resolves.toBeDefined();
      }));

    it('records the proof level of a verified mobile and rejects an unexplained verification', () =>
      inTx(ds, async (m, f) => {
        const u = await f.user({ email: null, mobile: '+919833344455' });
        await dbError(m, () => q(m, `UPDATE users SET mobile_verified_at = now() WHERE id = $1`, [u]), /ck_users_mobile_verification_pair/);
        await dbError(m, () => q(m, `UPDATE users SET mobile_verified_at = now(), mobile_verification_method = 'carrier_lookup' WHERE id = $1`, [u]), /ck_users_mobile_verification_method/);
        await q(m, `UPDATE users SET mobile_verified_at = now(), mobile_verification_method = 'admin_verified' WHERE id = $1`, [u]);
      }));

    it('refuses to carry a verification over to a different email or mobile', () =>
      inTx(ds, async (m, f) => {
        const u = await f.user({ email: 'verified@example.test', mobile: '+919844455566' });
        await q(m, `UPDATE users SET email_verified_at = now(), mobile_verified_at = now(), mobile_verification_method = 'admin_verified' WHERE id = $1`, [u]);
        await dbError(m, () => q(m, `UPDATE users SET email = 'attacker@example.test' WHERE id = $1`, [u]), /verified email cannot change/);
        await dbError(m, () => q(m, `UPDATE users SET mobile_e164 = '+919800000009' WHERE id = $1`, [u]), /verified mobile cannot change/);
        await q(m, `UPDATE users SET email = 'new@example.test', email_verified_at = NULL WHERE id = $1`, [u]);
      }));
  });

  describe('mobile number squatting and conflict resolution', () => {
    it('lets only one live account claim a number', () =>
      inTx(ds, async (m, f) => {
        await f.user({ email: null, mobile: '+919855566677' });
        await dbError(m, () => f.user({ email: null, mobile: '+919855566677' }), /uq_users_mobile_live/);
      }));

    it('supports releasing an unverified claim: identity revoked, number released, account kept in contact_required', () =>
      inTx(ds, async (m, f) => {
        const squatter = await f.user({ email: null, mobile: '+919866677788' });
        const identityId = (await identity(m, squatter, 'mobile_password', '+919866677788'))[0].id;
        await dbError(m, () => q(m, `UPDATE users SET mobile_e164 = NULL WHERE id = $1`, [squatter]), /ck_users_contact_present/);
        await q(m, `UPDATE auth_identities SET status = 'revoked', revoked_at = now(), revoked_reason = 'superseded_by_verified_owner' WHERE id = $1`, [identityId]);
        await q(m, `UPDATE users SET mobile_e164 = NULL, status = 'contact_required' WHERE id = $1`, [squatter]);
        const owner = await f.user({ email: null, mobile: '+919866677788' });
        await q(m, `UPDATE users SET mobile_verified_at = now(), mobile_verification_method = 'admin_verified' WHERE id = $1`, [owner]);
        await expect(identity(m, owner, 'mobile_password', '+919866677788')).resolves.toBeDefined();
        const row = (await q(m, `SELECT status, mobile_e164 FROM users WHERE id = $1`, [squatter]))[0];
        expect(row).toEqual({ status: 'contact_required', mobile_e164: null });
        await expect(q(m, `INSERT INTO authentication_events (user_id, event_type) VALUES ($1,'contact_claim_released')`, [squatter])).resolves.toBeDefined();
      }));

    it('never lets a mobile number, verified or not, be used for password recovery', () =>
      inTx(ds, async (m, f) => {
        const mobileOnly = await f.user({ email: null, mobile: '+919877788899' });
        await q(m, `UPDATE users SET mobile_verified_at = now(), mobile_verification_method = 'admin_verified' WHERE id = $1`, [mobileOnly]);
        await dbError(m, () => q(m, `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '1 hour')`, [mobileOnly, sha256('t')]), /requires a verified email/);
      }));
  });

  describe('email verification and password recovery tokens', () => {
    it('issues recovery only to accounts with a verified email, and stores only token hashes', () =>
      inTx(ds, async (m, f) => {
        const u = await f.user({ email: 'recover@example.test' });
        const reset = (hash: string) => q(m, `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '1 hour')`, [u, hash]);
        await dbError(m, () => reset(sha256('a')), /requires a verified email/);
        await q(m, `UPDATE users SET email_verified_at = now() WHERE id = $1`, [u]);
        await dbError(m, () => reset('plaintext-token'), /token_hash_fmt/);
        await reset(sha256('a'));
        await dbError(m, () => reset(sha256('a')), /uq_password_reset_tokens_token_hash/);
      }));

    it('binds a verification token to the email currently claimed by the account', () =>
      inTx(ds, async (m, f) => {
        const u = await f.user({ email: 'claimed@example.test' });
        const issue = (email: string) => q(m, `INSERT INTO email_verification_tokens (user_id, email, token_hash, expires_at) VALUES ($1,$2,$3, now() + interval '1 day')`, [u, email, sha256(email)]);
        await dbError(m, () => issue('someone.else@example.test'), /does not match the account email/);
        await expect(issue('claimed@example.test')).resolves.toBeDefined();
      }));
  });

  describe('credential, session and MFA persistence', () => {
    it('keeps Argon2id-only hashes and no plaintext columns in the identity tables', () =>
      inTx(ds, async (m, f) => {
        const u = await f.user();
        await dbError(m, () => q(m, `INSERT INTO user_credentials (user_id, password_hash) VALUES ($1,'$2b$10$bcrypt')`, [u]), /argon2id/);
        await q(m, `INSERT INTO user_credentials (user_id, password_hash) VALUES ($1,$2)`, [u, ARGON]);
        const suspicious = await q(m, `SELECT table_name, column_name FROM information_schema.columns
           WHERE table_schema='public' AND table_name IN ('user_credentials','refresh_tokens','mfa_recovery_codes','password_reset_tokens','email_verification_tokens','user_mfa')
             AND column_name ~* '(plain|cleartext|raw_)'`);
        expect(suspicious).toEqual([]);
      }));

    it('consumes a recovery code once and exposes the refresh-token family for reuse detection', () =>
      inTx(ds, async (m, f) => {
        const staff = await f.staff();
        const mfa = (await q(m, `INSERT INTO user_mfa (user_id, encrypted_secret, encryption_key_version) VALUES ($1,'v1:x',1) RETURNING id`, [staff]))[0].id;
        const code = (await q(m, `INSERT INTO mfa_recovery_codes (user_mfa_id, code_hash) VALUES ($1,$2) RETURNING id`, [mfa, sha256('c1')]))[0].id;
        await q(m, `UPDATE mfa_recovery_codes SET consumed_at = now() WHERE id = $1`, [code]);
        expect((await q(m, `SELECT count(*)::int n FROM mfa_recovery_codes WHERE user_mfa_id = $1 AND consumed_at IS NULL`, [mfa]))[0].n).toBe(0);
        const u = await f.user();
        const s = (await q(m, `INSERT INTO user_sessions (user_id, device_id, platform, auth_method, expires_at) VALUES ($1,'d','android','email_password', now() + interval '1 day') RETURNING refresh_token_family_id`, [u]))[0];
        const fam = await q(m, `SELECT refresh_token_family_id FROM user_sessions WHERE refresh_token_family_id = $1`, [s.refresh_token_family_id]);
        expect(fam).toHaveLength(1);
      }));
  });

  describe('fleet partner identity consistency', () => {
    const setup = async (m: any, f: any) => {
      const user = await f.user({ accountType: 'fleet_partner' });
      const partner = (await q(m, `INSERT INTO fleet_partners (partner_type, legal_name, contact_name, contact_phone) VALUES ('business','P','C','+919800000002') RETURNING id`))[0].id;
      const role = (await q(m, `SELECT id FROM roles WHERE code = 'FLEET_PARTNER'`))[0].id;
      return { user, partner, role };
    };

    it('requires an active membership before a partner-scoped role can be granted', () =>
      inTx(ds, async (m, f) => {
        const { user, partner, role } = await setup(m, f);
        const grant = () => q(m, `INSERT INTO user_roles (user_id, role_id, partner_id) VALUES ($1,$2,$3)`, [user, role, partner]);
        await dbError(m, grant, /requires an active partner membership/);
        await q(m, `INSERT INTO fleet_partner_users (partner_id, user_id, membership_role, is_active) VALUES ($1,$2,'manager', false)`, [partner, user]);
        await dbError(m, grant, /requires an active partner membership/);
        await q(m, `UPDATE fleet_partner_users SET is_active = true WHERE user_id = $1`, [user]);
        await expect(grant()).resolves.toBeDefined();
      }));

    it('blocks ending a membership while a partner-scoped role is active, and allows it after revocation', () =>
      inTx(ds, async (m, f) => {
        const { user, partner, role } = await setup(m, f);
        await q(m, `INSERT INTO fleet_partner_users (partner_id, user_id, membership_role) VALUES ($1,$2,'owner')`, [partner, user]);
        await q(m, `INSERT INTO user_roles (user_id, role_id, partner_id) VALUES ($1,$2,$3)`, [user, role, partner]);
        await dbError(m, () => q(m, `UPDATE fleet_partner_users SET is_active = false WHERE user_id = $1`, [user]), /revoke partner-scoped roles/);
        await dbError(m, () => q(m, `DELETE FROM fleet_partner_users WHERE user_id = $1`, [user]), /revoke partner-scoped roles/);
        await q(m, `UPDATE user_roles SET revoked_at = now() WHERE user_id = $1`, [user]);
        await q(m, `UPDATE fleet_partner_users SET is_active = false WHERE user_id = $1`, [user]);
      }));

    it('allows only fleet_partner accounts as members', () =>
      inTx(ds, async (m, f) => {
        const { partner } = await setup(m, f);
        const customer = await f.user();
        await dbError(m, () => q(m, `INSERT INTO fleet_partner_users (partner_id, user_id, membership_role) VALUES ($1,$2,'staff')`, [partner, customer]), /requires a fleet_partner account/);
      }));
  });
});
