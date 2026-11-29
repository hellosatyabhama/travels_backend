import { DataSource } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { ARGON, dbError, inTx, q } from './support/helpers';
import { sha256, rnd } from '../../src/database/factories/db-factory';
import { UserCredential } from '../../src/modules/users/entities';
import { UserMfa } from '../../src/modules/auth/entities';

describe('identity and access database invariants', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  it('enforces case-insensitive unique email among live users and frees it after soft delete', () =>
    inTx(ds, async (m, f) => {
      await f.user({ email: 'Rider@Example.com' });
      await dbError(m, () => f.user({ email: 'rider@example.COM' }), /uq_users_email_live/);
      await q(m, `UPDATE users SET deleted_at = now() WHERE email = 'rider@example.com'`);
      await expect(f.user({ email: 'rider@example.com' })).resolves.toBeTruthy();
    }));

  it('validates email shape, E.164 mobile format and mobile uniqueness', () =>
    inTx(ds, async (m, f) => {
      await dbError(m, () => f.user({ email: 'not-an-email' }), /ck_users_email_format/);
      await dbError(m, () => f.user({ email: null, mobile: '9876543210' }), /mobile_e164_fmt/);
      await f.user({ email: null, mobile: '+919876543210' });
      await dbError(m, () => f.user({ email: null, mobile: '+919876543210' }), /uq_users_mobile_live/);
      await dbError(m, () => f.user({ email: null, mobile: null }), /ck_users_contact_present/);
    }));

  it('never lets self-registration or Google create staff accounts', () =>
    inTx(ds, async (m, f) => {
      await dbError(m, () => f.user({ accountType: 'staff', source: 'self_registration' }), /ck_users_staff_admin_provisioned/);
      await dbError(m, () => f.user({ accountType: 'staff', source: 'google' }), /ck_users_staff_admin_provisioned/);
      await expect(f.user({ accountType: 'staff', source: 'system_bootstrap' })).resolves.toBeTruthy();
    }));

  it('supports several authentication methods per user and prevents duplicate provider subjects', () =>
    inTx(ds, async (m, f) => {
      const a = await f.user({ mobile: '+919811122233' });
      const b = await f.user();
      const ins = (user: string, provider: string, subject: string) =>
        q(m, `INSERT INTO auth_identities (user_id, provider, provider_subject) VALUES ($1,$2,$3)`, [user, provider, subject]);
      await ins(a, 'google', 'google-sub-1');
      const aEmail = (await q(m, `SELECT lower(email::text) AS e FROM users WHERE id = $1`, [a]))[0].e;
      await ins(a, 'email_password', aEmail);
      await ins(a, 'mobile_password', '+919811122233');
      const n = await q(m, `SELECT count(*)::int n FROM auth_identities WHERE user_id = $1`, [a]);
      expect(n[0].n).toBe(3);
      await dbError(m, () => ins(b, 'google', 'google-sub-1'), /uq_auth_identities_subject_active/);
      await dbError(m, () => ins(a, 'google', 'google-sub-2'), /uq_auth_identities_user_provider_active/);
      await dbError(m, () => ins(b, 'email_password', 'Mixed@Case.test'), /ck_auth_identities_email_subject_lower|must equal the account email/);
      await dbError(m, () => ins(b, 'mobile_password', '98111'), /ck_auth_identities_mobile_subject_e164|must equal the account mobile/);
      // revoking releases the identifier for reassignment (no automatic merge)
      await q(m, `UPDATE auth_identities SET status='revoked', revoked_at=now(), revoked_reason='superseded' WHERE provider_subject='google-sub-1'`);
      await expect(ins(b, 'google', 'google-sub-1')).resolves.toBeDefined();
    }));

  it('allows Google-only users without a password row and rejects non-Argon2id hashes', () =>
    inTx(ds, async (m, f) => {
      const u = await f.user({ source: 'google' });
      await q(m, `INSERT INTO auth_identities (user_id, provider, provider_subject) VALUES ($1,'google','g-' || $2)`, [u, rnd(8)]);
      const cred = await q(m, `SELECT 1 FROM user_credentials WHERE user_id = $1`, [u]);
      expect(cred).toHaveLength(0);
      await dbError(m, () => q(m, `INSERT INTO user_credentials (user_id, password_hash) VALUES ($1, 'hunter2')`, [u]), /ck_user_credentials_hash_is_argon2id/);
      await q(m, `INSERT INTO user_credentials (user_id, password_hash) VALUES ($1, $2)`, [u, ARGON]);
    }));

  it('excludes sensitive columns from default ORM selection', () =>
    inTx(ds, async (m, f) => {
      const u = await f.user();
      await q(m, `INSERT INTO user_credentials (user_id, password_hash) VALUES ($1, $2)`, [u, ARGON]);
      const repo = m.getRepository(UserCredential);
      const plain = await repo.findOneBy({ userId: u });
      expect(plain).toBeTruthy();
      expect((plain as any).passwordHash).toBeUndefined();
      const withHash = await repo.createQueryBuilder('c').addSelect('c.passwordHash').where('c.userId = :u', { u }).getOne();
      expect(withHash!.passwordHash).toBe(ARGON);
    }));

  it('keeps role assignments unique while active and blocks privilege escalation across account types', () =>
    inTx(ds, async (m, f) => {
      const customer = await f.user();
      const staff = await f.staff();
      const role = async (code: string) => (await q(m, `SELECT id FROM roles WHERE code = $1`, [code]))[0].id;
      const grant = (user: string, code: string, partner: string | null = null) =>
        role(code).then((id) => q(m, `INSERT INTO user_roles (user_id, role_id, partner_id) VALUES ($1,$2,$3)`, [user, id, partner]));
      expect((await q(m, `SELECT count(*)::int n FROM roles WHERE is_system`))[0].n).toBe(9);
      await grant(customer, 'CUSTOMER');
      await dbError(m, () => grant(customer, 'CUSTOMER'), /uq_user_roles_active_assignment/);
      await dbError(m, () => grant(customer, 'ADMIN'), /cannot be granted to account type customer/);
      await dbError(m, () => grant(customer, 'SUPER_ADMIN'), /cannot be granted/);
      await grant(staff, 'FINANCE');
      await dbError(m, () => grant(staff, 'CUSTOMER'), /cannot be granted/);
      await q(m, `UPDATE user_roles SET revoked_at = now() WHERE user_id = $1`, [customer]);
      await grant(customer, 'CUSTOMER');
    }));

  it('requires a partner for partner-scoped roles (FK enforced after cross-domain migration)', () =>
    inTx(ds, async (m, f) => {
      const u = await f.user({ accountType: 'fleet_partner' });
      const role = (await q(m, `SELECT id FROM roles WHERE code='FLEET_PARTNER'`))[0].id;
      await dbError(m, () => q(m, `INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)`, [u, role]), /requires partner_id/);
      await dbError(m, () => q(m, `INSERT INTO user_roles (user_id, role_id, partner_id) VALUES ($1,$2,gen_random_uuid())`, [u, role]), /fk_user_roles_partner_id|requires an active partner membership/);
      const p = (await q(m, `INSERT INTO fleet_partners (partner_type, legal_name, contact_name, contact_phone) VALUES ('business','Acme Travels','Owner','+919800000001') RETURNING id`))[0].id;
      await dbError(m, () => q(m, `INSERT INTO user_roles (user_id, role_id, partner_id) VALUES ($1,$2,$3)`, [u, role, p]), /requires an active partner membership/);
      await q(m, `INSERT INTO fleet_partner_users (partner_id, user_id, membership_role) VALUES ($1,$2,'owner')`, [p, u]);
      await q(m, `INSERT INTO user_roles (user_id, role_id, partner_id) VALUES ($1,$2,$3)`, [u, role, p]);
    }));

  it('persists sessions with refresh-token rotation, single live token and reuse detection data', () =>
    inTx(ds, async (m, f) => {
      const u = await f.user();
      const s = (await q(m,
        `INSERT INTO user_sessions (user_id, device_id, device_name, platform, auth_method, expires_at)
         VALUES ($1,'dev-1','Pixel','android','email_password', now() + interval '30 days') RETURNING id, refresh_token_family_id`, [u]))[0];
      expect(s.refresh_token_family_id).toBeTruthy();
      const t1h = sha256('t1');
      const t1 = (await q(m, `INSERT INTO refresh_tokens (session_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '30 days') RETURNING id`, [s.id, t1h]))[0].id;
      await dbError(m, () => q(m, `INSERT INTO refresh_tokens (session_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '30 days')`, [s.id, sha256('t2')]), /uq_refresh_tokens_one_live_per_session/);
      await dbError(m, () => q(m, `INSERT INTO refresh_tokens (session_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '1 day')`, [s.id, 'plaintext-token']), /ck_refresh_tokens_token_hash_fmt/);
      // rotate: mark the old token used, insert its child
      await q(m, `UPDATE refresh_tokens SET used_at = now() WHERE id = $1`, [t1]);
      const t2 = (await q(m, `INSERT INTO refresh_tokens (session_id, token_hash, parent_token_id, expires_at) VALUES ($1,$2,$3, now() + interval '30 days') RETURNING id`, [s.id, sha256('t2'), t1]))[0].id;
      await q(m, `UPDATE refresh_tokens SET replaced_by_token_id = $2 WHERE id = $1`, [t1, t2]);
      // duplicate hash across any session is impossible
      await dbError(m, () => q(m, `INSERT INTO refresh_tokens (session_id, token_hash, expires_at, used_at) VALUES ($1,$2, now() + interval '1 day', now())`, [s.id, t1h]), /uq_refresh_tokens_token_hash/);
      // reuse detection: record the replay on the already-used token and revoke the family
      await q(m, `UPDATE refresh_tokens SET reuse_detected_at = now(), reuse_detected_ip = '203.0.113.9' WHERE id = $1`, [t1]);
      await dbError(m, () => q(m, `UPDATE user_sessions SET revoked_at = now() WHERE id = $1`, [s.id]), /ck_user_sessions_revocation_pair/);
      await q(m, `UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'reuse_detected' WHERE id = $1`, [s.id]);
    }));

  it('stores MFA secrets encrypted, hides them by default, and keeps recovery codes unique and hashed', () =>
    inTx(ds, async (m, f) => {
      const staff = await f.staff();
      await dbError(m, () => q(m, `INSERT INTO user_mfa (user_id, encrypted_secret, encryption_key_version, status) VALUES ($1,'v1:abc',1,'enabled')`, [staff]), /ck_user_mfa_enabled_requires_verification/);
      const mfa = (await q(m, `INSERT INTO user_mfa (user_id, encrypted_secret, encryption_key_version) VALUES ($1,'v1:ciphertext',1) RETURNING id`, [staff]))[0].id;
      await dbError(m, () => q(m, `INSERT INTO user_mfa (user_id, encrypted_secret, encryption_key_version) VALUES ($1,'v1:other',1)`, [staff]), /uq_user_mfa_user_id/);
      await q(m, `UPDATE user_mfa SET status='enabled', verified_at=now(), last_accepted_time_step=58000000 WHERE id=$1`, [mfa]);
      const h = sha256('recovery-1');
      await q(m, `INSERT INTO mfa_recovery_codes (user_mfa_id, code_hash) VALUES ($1,$2)`, [mfa, h]);
      await dbError(m, () => q(m, `INSERT INTO mfa_recovery_codes (user_mfa_id, code_hash) VALUES ($1,$2)`, [mfa, h]), /uq_mfa_recovery_codes_code_hash/);
      await dbError(m, () => q(m, `INSERT INTO mfa_recovery_codes (user_mfa_id, code_hash) VALUES ($1,'ABCD-EFGH')`, [mfa]), /code_hash_fmt/);
      const plain = await m.getRepository(UserMfa).findOneBy({ userId: staff });
      expect((plain as any).encryptedSecret).toBeUndefined();
      expect(plain!.lastAcceptedTimeStep).toBe(58000000n);
    }));

  it('keeps authentication events and MFA reset history append-only', () =>
    inTx(ds, async (m, f) => {
      const u = await f.user();
      const staff = await f.staff();
      const ev = (await q(m, `INSERT INTO authentication_events (user_id, event_type, auth_method) VALUES ($1,'login_succeeded','email_password') RETURNING id`, [u]))[0].id;
      await dbError(m, () => q(m, `UPDATE authentication_events SET event_type='login_failed' WHERE id=$1`, [ev]), /append-only/);
      await dbError(m, () => q(m, `DELETE FROM authentication_events WHERE id=$1`, [ev]), /append-only/);
      const r = (await q(m, `INSERT INTO mfa_reset_events (user_id, reset_by, reason) VALUES ($1,$2,'lost device') RETURNING id`, [u, staff]))[0].id;
      await dbError(m, () => q(m, `DELETE FROM mfa_reset_events WHERE id=$1`, [r]), /append-only/);
    }));
});
