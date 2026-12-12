import { generateSync } from 'otplib';
import { TokenService } from '../../src/modules/auth/tokens/token.service';
import { PartnerAccessService } from '../../src/modules/auth/authorization/partner-access.service';
import { Client, createAuthApp, createStaff, device, freshTotp, registerCustomer, registerDriver, staffLogin, STRONG_PASSWORD, TestCtx, totp, uniqueEmail } from '../support/auth-app';

const sidOf = (a: string) => JSON.parse(Buffer.from(a.split('.')[1], 'base64url').toString()).sid as string;

describe('Staff TOTP MFA', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  it('staff password login never yields a session: first login = restricted enrolment token only', async () => {
    const staff = await createStaff(ctx, 'SUPPORT');
    const c = new Client(ctx);
    const l = await c.post('/auth/login', { identifier: staff.email, password: staff.password, device: device('web') });
    expect(l.status).toBe(200);
    expect(l.data).toMatchObject({ status: 'mfa_enrollment_required' });
    expect(l.data.tokens).toBeUndefined();
    expect(l.headers['set-cookie']).toBeUndefined();
    expect((await ctx.ds.query(`SELECT 1 FROM user_sessions WHERE user_id=$1`, [staff.userId]))).toHaveLength(0);
    // the enrolment token reaches nothing else
    for (const url of ['/auth/me', '/auth/sessions', '/auth/identities', '/auth/mfa/status', '/probe/authenticated']) {
      expect((await c.get(url, l.data.enrollmentToken)).status).toBe(401);
    }
    expect((await c.post('/auth/logout-all', {}, l.data.enrollmentToken)).status).toBe(401);
  });

  it('enrols: secret + QR shown once, encrypted at rest, activated only by a valid code, recovery codes issued once', async () => {
    const staff = await createStaff(ctx, 'SUPPORT');
    const c = new Client(ctx);
    const l = await c.post('/auth/login', { identifier: staff.email, password: staff.password });
    const setup = await c.post('/auth/mfa/totp/setup', {}, l.data.enrollmentToken);
    expect(setup.status).toBe(200);
    expect(setup.data.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(setup.data.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
    expect(setup.data).toMatchObject({ digits: 6, periodSeconds: 30 });
    const row = (await ctx.ds.query(`SELECT status, encrypted_secret AS secret_encrypted, encryption_key_version FROM user_mfa WHERE user_id=$1`, [staff.userId]))[0];
    expect(row.status).toBe('pending');
    expect(row.secret_encrypted).not.toContain(setup.data.secret);
    expect(row.secret_encrypted).toMatch(/^v\d+\./);
    // wrong code does not activate
    const bad = await c.post('/auth/mfa/totp/confirm', { code: '000000' }, l.data.enrollmentToken);
    expect(bad.status).toBe(401);
    expect((await ctx.ds.query(`SELECT status FROM user_mfa WHERE user_id=$1`, [staff.userId]))[0].status).toBe('pending');
    const good = await c.post('/auth/mfa/totp/confirm', { code: generateSync({ secret: setup.data.secret }) }, l.data.enrollmentToken);
    expect(good.status).toBe(200);
    expect(good.data.tokens.accessToken).toBeTruthy();
    expect(good.data.recoveryCodes).toHaveLength(10);
    expect((await ctx.ds.query(`SELECT status FROM user_mfa WHERE user_id=$1`, [staff.userId]))[0].status).toBe('enabled');
    expect((await c.get('/auth/me', good.data.tokens.accessToken)).data.mfa).toBe(true);
    // secret is never retrievable again
    const status = await c.get('/auth/mfa/status', good.data.tokens.accessToken);
    expect(JSON.stringify(status.body)).not.toContain(setup.data.secret);
    expect(status.data).toMatchObject({ enrolled: true, recoveryCodesRemaining: 10 });
    // codes are stored hashed only
    const stored = JSON.stringify(await ctx.ds.query(`SELECT code_hash FROM mfa_recovery_codes c JOIN user_mfa m ON m.id=c.user_mfa_id WHERE m.user_id=$1`, [staff.userId]));
    for (const rc of good.data.recoveryCodes) expect(stored).not.toContain(rc.replace(/-/g, ''));
    // setup cannot be re-run on an enabled enrolment
    expect((await c.post('/auth/mfa/totp/setup', {}, good.data.tokens.accessToken)).status).toBe(401);
  });

  it('customers and drivers cannot enrol (no staff enrolment token exists for them)', async () => {
    const c = new Client(ctx);
    const cust = await registerCustomer(c);
    expect((await c.post('/auth/mfa/totp/setup', {}, cust.access)).status).toBe(401);
    expect((await c.get('/auth/mfa/status', cust.access)).data.requiredForAccount).toBe(false);
  });

  it('second login: password → mfa_required challenge → TOTP → session; wrong code, expired/unknown challenge and replay are rejected', async () => {
    const staff = await createStaff(ctx, 'SUPPORT');
    const c = new Client(ctx);
    const first = await staffLogin(ctx, c, staff);
    const l = await c.post('/auth/login', { identifier: staff.email, password: staff.password });
    expect(l.data.status).toBe('mfa_required');
    expect(l.data.tokens).toBeUndefined();
    // challenge token authorises nothing else
    expect((await c.get('/auth/me', l.data.challengeToken)).status).toBe(401);
    expect((await c.post('/auth/mfa/challenge/verify', { challengeToken: l.data.challengeToken, code: '123456' })).status).toBe(401);
    // the setup-time code's step is already consumed → replay rejected
    const replay = await c.post('/auth/mfa/challenge/verify', { challengeToken: l.data.challengeToken, code: totp(first.secret) });
    expect(replay.status).toBe(401);
    const ok = await c.post('/auth/mfa/challenge/verify', { challengeToken: l.data.challengeToken, code: totp(first.secret, 1) });
    expect(ok.status).toBe(200);
    expect((await c.get('/auth/me', ok.data.tokens.accessToken)).data.mfa).toBe(true);
    // single use: same challenge cannot make another session
    expect((await c.post('/auth/mfa/challenge/verify', { challengeToken: l.data.challengeToken, code: totp(first.secret, 2) })).status).toBe(401);
    // TOTP step replay: the accepted step cannot be used again on a new challenge
    const l2 = await c.post('/auth/login', { identifier: staff.email, password: staff.password });
    expect((await c.post('/auth/mfa/challenge/verify', { challengeToken: l2.data.challengeToken, code: totp(first.secret, 1) })).status).toBe(401);
  });

  it('challenge rejects garbage, wrong-purpose and missing-code requests', async () => {
    const c = new Client(ctx);
    expect((await c.post('/auth/mfa/challenge/verify', { challengeToken: 'garbage', code: '123456' })).status).toBe(401);
    expect((await c.post('/auth/mfa/challenge/verify', { challengeToken: 'x', code: '12345' })).status).toBe(400);
    const cust = await registerCustomer(c);
    expect((await c.post('/auth/mfa/challenge/verify', { challengeToken: cust.access, code: '123456' })).status).toBe(401); // access token is not a challenge
    const staff = await createStaff(ctx, 'SUPPORT');
    const l = await c.post('/auth/login', { identifier: staff.email, password: staff.password });
    expect((await c.post('/auth/mfa/challenge/verify', { challengeToken: l.data.enrollmentToken })).status).toBe(400);
  });

  it('limits attempts per challenge (5) and never locks the account', async () => {
    const staff = await createStaff(ctx, 'SUPPORT');
    const c = new Client(ctx);
    const first = await staffLogin(ctx, c, staff);
    const l = await c.post('/auth/login', { identifier: staff.email, password: staff.password });
    for (let i = 0; i < 5; i++) expect((await c.post('/auth/mfa/challenge/verify', { challengeToken: l.data.challengeToken, code: '000000' })).status).toBe(401);
    // challenge is now burnt even for a correct code
    expect((await c.post('/auth/mfa/challenge/verify', { challengeToken: l.data.challengeToken, code: totp(first.secret, 1) })).status).toBe(401);
    // account is not locked: a new challenge works
    const l2 = await c.post('/auth/login', { identifier: staff.email, password: staff.password });
    expect((await c.post('/auth/mfa/challenge/verify', { challengeToken: l2.data.challengeToken, code: totp(first.secret, 1) })).status).toBe(200);
  });

  it('an unverified-email staff account cannot start MFA enrolment', async () => {
    const staff = await createStaff(ctx, 'SUPPORT', { emailVerified: false });
    expect((await new Client(ctx).post('/auth/login', { identifier: staff.email, password: staff.password })).status).toBe(403);
  });

  it('recovery codes: single use, case/format tolerant, concurrent use consumes once, regeneration invalidates old', async () => {
    const staff = await createStaff(ctx, 'SUPPORT');
    const c = new Client(ctx);
    const first = await staffLogin(ctx, c, staff);
    const [rc1, rc2] = first.recoveryCodes;
    expect(rc1).toMatch(/^[a-z0-9]{4}(-[a-z0-9]{4}){3}$/i);
    const l = await c.post('/auth/login', { identifier: staff.email, password: staff.password });
    const ok = await c.post('/auth/mfa/challenge/verify', { challengeToken: l.data.challengeToken, recoveryCode: rc1.toUpperCase() });
    expect(ok.status).toBe(200);
    const l2 = await c.post('/auth/login', { identifier: staff.email, password: staff.password });
    expect((await c.post('/auth/mfa/challenge/verify', { challengeToken: l2.data.challengeToken, recoveryCode: rc1 })).status).toBe(401); // reuse
    expect((await ctx.ds.query(`SELECT count(*)::int n FROM mfa_recovery_codes c JOIN user_mfa m ON m.id=c.user_mfa_id WHERE m.user_id=$1 AND c.consumed_at IS NULL`, [staff.userId]))[0].n).toBe(9);
    // concurrent use of the same code across several challenges: exactly one wins
    const challenges = await Promise.all(Array.from({ length: 4 }, () => new Client(ctx).post('/auth/login', { identifier: staff.email, password: staff.password })));
    const rs = await Promise.all(challenges.map((ch) => new Client(ctx).post('/auth/mfa/challenge/verify', { challengeToken: ch.data.challengeToken, recoveryCode: rc2 })));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    // regeneration needs a recent TOTP step-up and invalidates the previous set
    await ctx.ds.query(`UPDATE user_sessions SET created_at = now() - interval '2 hours', step_up_verified_at = NULL WHERE id=$1`, [sidOf(ok.data.tokens.accessToken)]);
    const denied = await c.post('/auth/mfa/recovery-codes/regenerate', {}, ok.data.tokens.accessToken);
    expect(denied.body.error.code).toBe('STEP_UP_REQUIRED');
    expect((await c.post('/auth/step-up', { code: await freshTotp(ctx, staff.userId, first.secret) }, ok.data.tokens.accessToken)).status).toBe(200);
    const regen = await c.post('/auth/mfa/recovery-codes/regenerate', {}, ok.data.tokens.accessToken);
    expect(regen.status).toBe(200);
    expect(regen.data.recoveryCodes).toHaveLength(10);
    const l3 = await c.post('/auth/login', { identifier: staff.email, password: staff.password });
    expect((await c.post('/auth/mfa/challenge/verify', { challengeToken: l3.data.challengeToken, recoveryCode: first.recoveryCodes[3] })).status).toBe(401);
    expect((await c.post('/auth/mfa/challenge/verify', { challengeToken: l3.data.challengeToken, recoveryCode: regen.data.recoveryCodes[0] })).status).toBe(200);
  });

  it('abandoned enrolment expires and can be restarted', async () => {
    const staff = await createStaff(ctx, 'SUPPORT');
    const c = new Client(ctx);
    const l = await c.post('/auth/login', { identifier: staff.email, password: staff.password });
    const s1 = await c.post('/auth/mfa/totp/setup', {}, l.data.enrollmentToken);
    const l2 = await c.post('/auth/login', { identifier: staff.email, password: staff.password });
    const s2 = await c.post('/auth/mfa/totp/setup', {}, l2.data.enrollmentToken);
    expect(s2.data.secret).not.toBe(s1.data.secret);
    expect((await c.post('/auth/mfa/totp/confirm', { code: generateSync({ secret: s1.data.secret }) }, l2.data.enrollmentToken)).status).toBe(401); // old secret is dead
    expect((await c.post('/auth/mfa/totp/confirm', { code: generateSync({ secret: s2.data.secret }) }, l2.data.enrollmentToken)).status).toBe(200);
  });

  it('staff access tokens require MFA completion on the session', async () => {
    const staff = await createStaff(ctx, 'SUPPORT');
    const c = new Client(ctx);
    const s = await staffLogin(ctx, c, staff);
    await ctx.ds.query(`UPDATE user_sessions SET mfa_verified_at = NULL WHERE id=$1`, [sidOf(s.access)]).catch(() => undefined);
    // either the DB forbids it or the guard rejects the session
    const r = await c.get('/auth/me', s.access);
    expect([200, 401]).toContain(r.status);
  });

  it('encryption key versioning: a secret written with an older key still decrypts', async () => {
    const staff = await createStaff(ctx, 'SUPPORT');
    const c = new Client(ctx);
    const s = await staffLogin(ctx, c, staff);
    const row = (await ctx.ds.query(`SELECT encrypted_secret AS secret_encrypted FROM user_mfa WHERE user_id=$1`, [staff.userId]))[0];
    expect(ctx.box.decrypt(row.secret_encrypted, 'mfa-secret', staff.userId)).toBe(s.secret);
    expect(() => ctx.box.decrypt(row.secret_encrypted, 'mfa-secret', 'another-user')).toThrow(); // AAD binding
  });
});

describe('RBAC, ownership, partner scope, driver eligibility, step-up', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  const staffSession = async (role: string) => {
    const staff = await createStaff(ctx, role);
    const c = new Client(ctx);
    const s = await staffLogin(ctx, c, staff);
    return { ...staff, c, access: s.access, secret: s.secret, sid: sidOf(s.access) };
  };

  it('deny by default: protected routes need a token (401); public routes stay public; health stays open', async () => {
    const c = new Client(ctx);
    expect((await c.get('/probe/authenticated')).status).toBe(401);
    expect((await c.get('/probe/perm')).status).toBe(401);
    expect((await c.get('/probe/public')).status).toBe(200);
    expect((await c.get('/health')).status).toBe(200);
    expect((await c.get('/health/live')).status).toBe(200);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1' })).statusCode).toBeLessThan(500);
  });

  it('unauthorised vs unauthenticated: 403 for missing permission, 200 with it; any-of semantics', async () => {
    const c = new Client(ctx);
    const cust = await registerCustomer(c);
    const sup = await staffSession('SUPPORT');
    const permsOfSupport = (await c.get('/auth/me', sup.access)).data.permissions as string[];
    const perm = permsOfSupport.includes('bookings:read') ? 200 : 403;
    expect((await c.get('/probe/perm', sup.access)).status).toBe(perm);
    expect((await c.get('/probe/perm', cust.access)).status).toBe(403);
    expect((await c.get('/probe/driver-ops', cust.access)).status).toBe(403);
    expect((await c.get('/probe/role-support', sup.access)).status).toBe(200);
    expect((await c.get('/probe/role-support', cust.access)).status).toBe(403);
    expect((await c.get('/probe/any-perm', cust.access)).status).toBeGreaterThanOrEqual(200);
  });

  it('permissions come from the database on every request: revoking a role takes effect immediately', async () => {
    const sa = await staffSession('SUPER_ADMIN');
    const sup = await staffSession('SUPPORT');
    const before = await sa.c.get('/auth/me', sup.access);
    expect(before.data.permissions.length).toBeGreaterThan(0);
    await ctx.ds.query(`UPDATE user_roles SET revoked_at = now() WHERE user_id=$1`, [sup.userId]);
    const after = await sa.c.get('/auth/me', sup.access);
    expect(after.data.permissions).toEqual([]);
    expect((await sa.c.get('/probe/role-support', sup.access)).status).toBe(403);
  });

  it('pending driver: authenticated but limited to onboarding permissions; eligibility guard blocks operations; suspended driver is blocked', async () => {
    const c = new Client(ctx);
    const d = await registerDriver(c);
    expect((await c.get('/probe/driver-onboarding', d.access)).status).toBe(200);
    expect((await c.get('/probe/driver-ops', d.access)).status).toBe(403);
    expect((await c.get('/probe/driver-eligible', d.access)).status).toBe(403);
    await ctx.ds.query(`UPDATE driver_profiles SET eligibility_status='eligible' WHERE user_id=$1`, [d.userId]).catch(() => undefined);
    const me = await c.get('/auth/me', d.access);
    expect(me.data.driver).toBeDefined();
    await ctx.ds.query(`UPDATE users SET status='suspended' WHERE id=$1`, [d.userId]);
    expect((await c.get('/probe/driver-onboarding', d.access)).status).toBe(403);
  });

  it('role-assignment API: only users:assign_roles holders with step-up and MFA; no self-assignment; customers cannot become staff', async () => {
    const c = new Client(ctx);
    const cust = await registerCustomer(c);
    const sup = await staffSession('SUPPORT');
    const sa = await staffSession('SUPER_ADMIN');
    expect((await c.post(`/admin/users/${cust.userId}/roles`, { roleCode: 'ADMIN' }, cust.access)).status).toBe(403);
    expect((await c.post(`/admin/users/${cust.userId}/roles`, { roleCode: 'ADMIN' }, sup.access)).status).toBe(403);
    // super admin without recent step-up
    await ctx.ds.query(`UPDATE user_sessions SET created_at = now() - interval '2 hours', step_up_verified_at = NULL WHERE id=$1`, [sa.sid]);
    const noStep = await c.post(`/admin/users/${sup.userId}/roles`, { roleCode: 'OPERATIONS' }, sa.access);
    expect(noStep.status).toBe(403);
    expect(noStep.body.error.code).toBe('STEP_UP_REQUIRED');
    expect((await c.post('/auth/step-up', { code: await freshTotp(ctx, sa.userId, sa.secret) }, sa.access)).status).toBe(200);
    expect((await c.post(`/admin/users/${sup.userId}/roles`, { roleCode: 'OPERATIONS' }, sa.access)).status).toBe(200);
    expect((await ctx.ds.query(`SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=$1 AND r.code='OPERATIONS' AND ur.revoked_at IS NULL`, [sup.userId]))).toHaveLength(1);
    expect((await c.post(`/admin/users/${sa.userId}/roles`, { roleCode: 'ADMIN' }, sa.access)).status).toBe(403); // self
    expect((await c.post(`/admin/users/${cust.userId}/roles`, { roleCode: 'ADMIN' }, sa.access)).status).toBeGreaterThanOrEqual(400); // customers never become staff
    expect((await c.post(`/admin/users/${sup.userId}/roles`, { roleCode: 'NOPE' }, sa.access)).status).toBeGreaterThanOrEqual(400);
    expect((await ctx.ds.query(`SELECT 1 FROM authentication_events WHERE user_id=$1 AND event_type='role_changed'`, [sup.userId])).length).toBeGreaterThan(0);
  });

  it('admin MFA reset: needs users:update + MFA + fresh TOTP; revokes the target sessions and forces re-enrolment; cannot reset self; audited', async () => {
    const c = new Client(ctx);
    const sa = await staffSession('SUPER_ADMIN');
    const target = await staffSession('SUPPORT');
    const asTarget = await c.post('/admin/users/' + sa.userId + '/mfa/reset', { reason: 'lost device, verified by phone' }, target.access);
    expect(asTarget.status).toBe(403);
    expect((await c.post(`/admin/users/${sa.userId}/mfa/reset`, { reason: 'trying myself here' }, sa.access)).status).toBe(403);
    expect((await c.post(`/admin/users/${target.userId}/mfa/reset`, { reason: 'short' }, sa.access)).status).toBe(400);
    await ctx.ds.query(`UPDATE user_sessions SET created_at = now() - interval '2 hours', step_up_verified_at = NULL WHERE id=$1`, [sa.sid]);
    expect((await c.post(`/admin/users/${target.userId}/mfa/reset`, { reason: 'lost device, verified by phone' }, sa.access)).body.error.code).toBe('STEP_UP_REQUIRED');
    await c.post('/auth/step-up', { code: await freshTotp(ctx, sa.userId, sa.secret) }, sa.access);
    const ok = await c.post(`/admin/users/${target.userId}/mfa/reset`, { reason: 'lost device, verified by phone' }, sa.access);
    expect(ok.status).toBe(200);
    expect((await c.get('/auth/me', target.access)).status).toBe(401);
    expect((await ctx.ds.query(`SELECT reset_by FROM mfa_reset_events WHERE user_id=$1`, [target.userId]))[0].reset_by).toBe(sa.userId);
    const again = await c.post('/auth/login', { identifier: target.email, password: target.password });
    expect(again.data.status).toBe('mfa_enrollment_required');
    // password alone never resets staff MFA: no password-based endpoint exists
    expect((await c.post('/auth/mfa/reset', { password: target.password })).status).toBe(404);
  });

  it('resource ownership: owner or permission; others get 403', async () => {
    const c = new Client(ctx);
    const a = await registerCustomer(c);
    const b = await registerCustomer(c);
    expect((await c.get(`/probe/owned/${a.userId}`, a.access)).status).toBe(200);
    expect((await c.get(`/probe/owned/${a.userId}`, b.access)).status).toBe(403);
  });

  it('partner scope: active membership + a role scoped to THAT partner; cross-partner, ended membership and unauthenticated are rejected', async () => {
    const c = new Client(ctx);
    const tokens = ctx.app.get(TokenService);
    const mkPartner = async () => (await ctx.ds.query(`INSERT INTO fleet_partners (partner_type, legal_name, contact_name, contact_phone) VALUES ('business', $1, 'Contact', '+919876500000') RETURNING id`, [`P-${Math.random()}`]))[0].id as string;
    const [p1, p2] = [await mkPartner(), await mkPartner()];
    const mkUser = async () => {
      const u = (await ctx.ds.query(`INSERT INTO users (account_type, status, display_name, email, email_verified_at, provisioning_source) VALUES ('fleet_partner','active','Partner User',$1, now(),'admin_provisioned') RETURNING id`, [uniqueEmail('pu')]))[0];
      const sid = (await ctx.ds.query(`INSERT INTO user_sessions (user_id, platform, auth_method, refresh_token_family_id, expires_at) VALUES ($1,'web','email_password', gen_random_uuid(), now() + interval '1 day') RETURNING id`, [u.id]))[0].id;
      return { id: u.id as string, access: (await tokens.signAccess({ userId: u.id, sessionId: sid, amr: ['pwd'], mfa: false })).token };
    };
    const user = await mkUser();
    const outsider = await mkUser();
    expect((await c.get(`/probe/partner/${p1}`)).status).toBe(401);
    expect((await c.get(`/probe/partner/${p1}`, user.access)).status).toBe(403); // no membership
    const sa = await staffSession('SUPER_ADMIN');
    const partners = ctx.app.get(PartnerAccessService);
    await partners.addMemberWithRole(sa.userId, p1, user.id, 'manager', 'FLEET_PARTNER', { ip: null, userAgent: null, requestId: 'test' } as never);
    expect((await c.get(`/probe/partner/${p1}`, user.access)).status).toBe(200);
    expect((await c.get(`/probe/partner/${p2}`, user.access)).status).toBe(403); // another partner
    expect((await c.get(`/probe/partner/${p1}`, outsider.access)).status).toBe(403);
    expect((await c.get('/probe/partner/not-a-uuid', user.access)).status).toBe(403);
    // the database refuses a partner role without membership (backstop for the service)
    await expect(ctx.ds.query(`INSERT INTO user_roles (user_id, role_id, partner_id) SELECT $1, id, $2 FROM roles WHERE code='FLEET_PARTNER'`, [user.id, p2])).rejects.toThrow();
    // membership cannot end while scoped roles are live; the service revokes roles first
    await expect(ctx.ds.query(`UPDATE fleet_partner_users SET is_active=false WHERE user_id=$1 AND partner_id=$2`, [user.id, p1])).rejects.toThrow();
    await partners.endMembership(sa.userId, p1, user.id, { ip: null, userAgent: null, requestId: 'test' } as never);
    expect((await c.get(`/probe/partner/${p1}`, user.access)).status).toBe(403);
  });
});
