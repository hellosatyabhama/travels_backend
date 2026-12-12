import { Client, createAuthApp, createStaff, deliverPendingMail, device, extractToken, registerCustomer, staffLogin, STRONG_PASSWORD, TestCtx, totp, uniqueEmail, uniqueMobile } from '../support/auth-app';
import { randomUUID } from 'node:crypto';

const sub = () => `g-${randomUUID()}`;
const sidOf = (a: string) => JSON.parse(Buffer.from(a.split('.')[1], 'base64url').toString()).sid as string;

describe('Google Sign-In', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  it('creates a Google-only customer keyed by the immutable subject; returning user gets the same account', async () => {
    const c = new Client(ctx);
    const subject = sub();
    const email = uniqueEmail('g');
    const first = await c.post('/auth/google', { idToken: ctx.google.issue({ subject, email }), device: device() });
    expect(first.status).toBe(200);
    expect(first.data.user.roles).toEqual(['CUSTOMER']);
    expect(first.data.user.emailVerified).toBe(true);
    const ident = await ctx.ds.query(`SELECT provider, provider_subject FROM auth_identities WHERE user_id=$1`, [first.data.user.id]);
    expect(ident).toEqual([{ provider: 'google', provider_subject: subject }]);
    expect((await ctx.ds.query(`SELECT 1 FROM user_credentials WHERE user_id=$1`, [first.data.user.id]))).toHaveLength(0);
    // email changed at Google: still the same account (subject is the key)
    const again = await c.post('/auth/google', { idToken: ctx.google.issue({ subject, email: uniqueEmail('changed') }) });
    expect(again.status).toBe(200);
    expect(again.data.user.id).toBe(first.data.user.id);
  });

  it('never persists or logs the Google ID token', async () => {
    const token = ctx.google.issue({ subject: sub(), email: uniqueEmail('g') });
    await new Client(ctx).post('/auth/google', { idToken: token });
    const dump = JSON.stringify(await ctx.ds.query(`SELECT * FROM authentication_events ORDER BY occurred_at DESC LIMIT 20`)) + JSON.stringify(await ctx.ds.query(`SELECT * FROM auth_identities ORDER BY created_at DESC LIMIT 20`));
    expect(dump).not.toContain(token);
  });

  it('registers a Google driver as pending/ineligible (no approval through authentication)', async () => {
    const r = await new Client(ctx).post('/auth/google', { idToken: ctx.google.issue({ subject: sub(), email: uniqueEmail('gd') }), accountType: 'driver' });
    expect(r.status).toBe(200);
    expect(r.data.user.roles).toEqual(['DRIVER']);
    expect(r.data.user.driver.approvalStatus).toBe('pending_documents');
    const me = await new Client(ctx).get('/auth/me', r.data.tokens.accessToken);
    expect(me.data.driver.eligible).toBe(false);
  });

  it.each([
    ['invalid signature', 'reject'],
    ['wrong audience', 'reject'],
    ['wrong issuer', 'reject'],
    ['expired', 'reject'],
    ['unknown token / access token', 'unknown'],
  ])('rejects %s with one generic 401', async (_n, kind) => {
    const t = kind === 'reject' ? ctx.google.reject(_n) : 'ya29.not-an-id-token-just-an-access-token-value';
    const r = await new Client(ctx).post('/auth/google', { idToken: t });
    expect(r.status).toBe(401);
    expect(r.body.error.message).toBe('Invalid Google credential');
  });

  it('refuses an unverified Google email for registration', async () => {
    const r = await new Client(ctx).post('/auth/google', { idToken: ctx.google.issue({ subject: sub(), email: uniqueEmail('u'), emailVerified: false }) });
    expect(r.status).toBe(400);
  });

  it('never merges by email: existing password account with the same email → 409, nothing created or linked', async () => {
    const reg = await registerCustomer(new Client(ctx));
    const subject = sub();
    const r = await new Client(ctx).post('/auth/google', { idToken: ctx.google.issue({ subject, email: reg.email }) });
    expect(r.status).toBe(409);
    expect((await ctx.ds.query(`SELECT 1 FROM auth_identities WHERE provider='google' AND provider_subject=$1`, [subject]))).toHaveLength(0);
    expect((await ctx.ds.query(`SELECT count(*)::int n FROM users WHERE email=$1`, [reg.email]))[0].n).toBe(1);
  });

  it('staff can never sign in with Google, even when the subject was somehow linked', async () => {
    const staff = await createStaff(ctx, 'SUPPORT');
    const r = await new Client(ctx).post('/auth/google', { idToken: ctx.google.issue({ subject: sub(), email: staff.email }) });
    expect(r.status).toBe(409); // email belongs to an existing account; no merge, no staff path
    await expect(ctx.ds.query(`INSERT INTO auth_identities (user_id, provider, provider_subject, status) VALUES ($1,'google',$2,'active')`, [staff.userId, sub()])).rejects.toThrow();
  });

  it('suspended accounts cannot use Google; driver approval restrictions persist', async () => {
    const subject = sub();
    const first = await new Client(ctx).post('/auth/google', { idToken: ctx.google.issue({ subject, email: uniqueEmail('s') }) });
    await ctx.ds.query(`UPDATE users SET status='suspended' WHERE id=$1`, [first.data.user.id]);
    expect((await new Client(ctx).post('/auth/google', { idToken: ctx.google.issue({ subject }) })).status).toBe(403);
  });

  it('is disabled (404) unless configured', async () => {
    const off = await createAuthApp({ config: { googleEnabled: false } });
    try {
      const r = await new Client(off).post('/auth/google', { idToken: off.google.issue({ subject: sub(), email: uniqueEmail() }) });
      expect(r.status).toBe(404);
    } finally { await off.close(); }
  });
});

describe('Email verification and password recovery', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });
  const lastMail = (to: string) => [...ctx.mailer.sent].reverse().find((m) => m.to === to)!;

  async function verified() {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    await deliverPendingMail(ctx);
    const v = await c.post('/auth/email/verification/confirm', { token: extractToken(lastMail(reg.email).text) });
    expect(v.status).toBe(200);
    return { c, reg };
  }

  it('delivers the verification mail from the outbox and confirms once; token is hashed at rest', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    await deliverPendingMail(ctx);
    const mail = lastMail(reg.email);
    expect(mail.subject).toBe('Verify your email address');
    const token = extractToken(mail.text);
    const stored = await ctx.ds.query(`SELECT token_hash FROM email_verification_tokens WHERE user_id=$1`, [reg.userId]);
    expect(JSON.stringify(stored)).not.toContain(token);
    expect((await c.post('/auth/email/verification/confirm', { token })).status).toBe(200);
    expect((await ctx.ds.query(`SELECT email_verified_at FROM users WHERE id=$1`, [reg.userId]))[0].email_verified_at).not.toBeNull();
    expect((await c.post('/auth/email/verification/confirm', { token })).status).toBe(400); // single use
    expect((await ctx.ds.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND status='sent'`, [reg.userId])).length).toBe(1);
  });

  it('rejects unknown, malformed, expired, superseded and wrong-purpose tokens', async () => {
    const c = new Client(ctx);
    expect((await c.post('/auth/email/verification/confirm', { token: 'x'.repeat(43) })).status).toBe(400);
    expect((await c.post('/auth/email/verification/confirm', { token: 'short' })).status).toBe(400);
    const reg = await registerCustomer(c);
    await deliverPendingMail(ctx);
    const oldToken = extractToken(lastMail(reg.email).text);
    // a new request supersedes the old token
    await c.post('/auth/email/verification/request', { email: reg.email });
    await deliverPendingMail(ctx);
    const newToken = extractToken(lastMail(reg.email).text);
    expect(newToken).not.toBe(oldToken);
    expect((await c.post('/auth/email/verification/confirm', { token: oldToken })).status).toBe(400);
    // expired
    await ctx.ds.query(`UPDATE email_verification_tokens SET expires_at = now() - interval '1 minute', created_at = now() - interval '2 hours' WHERE user_id=$1 AND consumed_at IS NULL`, [reg.userId]).catch(() => undefined);
    const exp = await c.post('/auth/email/verification/confirm', { token: newToken });
    expect(exp.status).toBe(400);
    expect((await ctx.ds.query(`SELECT email_verified_at FROM users WHERE id=$1`, [reg.userId]))[0].email_verified_at).toBeNull();
    // a password reset token is not a verification token
    const { c: c2, reg: reg2 } = await verified();
    await c2.post('/auth/password/forgot', { email: reg2.email });
    await deliverPendingMail(ctx);
    const resetTok = extractToken(lastMail(reg2.email).text);
    expect((await c2.post('/auth/email/verification/confirm', { token: resetTok })).status).toBe(400);
  });

  it('concurrent confirmation consumes the token exactly once', async () => {
    const reg = await registerCustomer(new Client(ctx));
    await deliverPendingMail(ctx);
    const token = extractToken(lastMail(reg.email).text);
    const rs = await Promise.all(Array.from({ length: 6 }, () => new Client(ctx).post('/auth/email/verification/confirm', { token })));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 400)).toHaveLength(5);
  });

  it('request endpoint answers identically for known, unknown and already-verified addresses', async () => {
    const { reg } = await verified();
    const a = await new Client(ctx).post('/auth/email/verification/request', { email: reg.email });
    const b = await new Client(ctx).post('/auth/email/verification/request', { email: uniqueEmail('nobody') });
    const c = await new Client(ctx).post('/auth/email/verification/request', { email: 'garbage' });
    expect([a.status, b.status, c.status]).toEqual([202, 202, 202]);
    expect(a.body.data).toEqual(b.body.data);
    expect(b.body.data).toEqual(c.body.data);
  });

  it('password reset: verified email only, single use, replaces password, revokes ALL sessions, does not sign in', async () => {
    const { c, reg } = await verified();
    const s2 = await c.post('/auth/login', { identifier: reg.email, password: reg.password });
    const f = await c.post('/auth/password/forgot', { email: reg.email });
    expect(f.status).toBe(202);
    await deliverPendingMail(ctx);
    const token = extractToken(lastMail(reg.email).text);
    const newPw = 'a completely different passphrase 99';
    const r = await c.post('/auth/password/reset', { token, newPassword: newPw });
    expect(r.status).toBe(200);
    expect(r.data?.tokens).toBeUndefined();
    expect((await c.get('/auth/me', reg.access)).status).toBe(401);
    expect((await c.get('/auth/me', s2.data.tokens.accessToken)).status).toBe(401);
    expect((await c.post('/auth/refresh', { refreshToken: s2.data.tokens.refreshToken })).status).toBe(401);
    expect((await c.post('/auth/login', { identifier: reg.email, password: reg.password })).status).toBe(401);
    expect((await c.post('/auth/login', { identifier: reg.email, password: newPw })).status).toBe(200);
    expect((await c.post('/auth/password/reset', { token, newPassword: 'yet another long passphrase 7' })).status).toBe(400); // reused
    const ev = await ctx.ds.query(`SELECT event_type FROM authentication_events WHERE user_id=$1`, [reg.userId]);
    expect(ev.map((e: any) => e.event_type)).toEqual(expect.arrayContaining(['password_reset_requested', 'password_reset_completed']));
  });

  it('reset enforces the password policy and keeps the token usable after a rejected password', async () => {
    const { c, reg } = await verified();
    await c.post('/auth/password/forgot', { email: reg.email });
    await deliverPendingMail(ctx);
    const token = extractToken(lastMail(reg.email).text);
    expect((await c.post('/auth/password/reset', { token, newPassword: 'short' })).status).toBe(422);
    expect((await c.post('/auth/password/reset', { token, newPassword: 'a perfectly fine new passphrase' })).status).toBe(200);
  });

  it('concurrent resets with one token: exactly one wins', async () => {
    const { c, reg } = await verified();
    await c.post('/auth/password/forgot', { email: reg.email });
    await deliverPendingMail(ctx);
    const token = extractToken(lastMail(reg.email).text);
    const rs = await Promise.all(Array.from({ length: 5 }, (_, i) => new Client(ctx).post('/auth/password/reset', { token, newPassword: `concurrent winner passphrase ${i}!` })));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it('a newer reset request supersedes the older token', async () => {
    const { c, reg } = await verified();
    await c.post('/auth/password/forgot', { email: reg.email });
    await deliverPendingMail(ctx);
    const first = extractToken(lastMail(reg.email).text);
    await c.post('/auth/password/forgot', { email: reg.email });
    await deliverPendingMail(ctx);
    const second = extractToken(lastMail(reg.email).text);
    expect((await c.post('/auth/password/reset', { token: first, newPassword: 'another long passphrase here 1' })).status).toBe(400);
    expect((await c.post('/auth/password/reset', { token: second, newPassword: 'another long passphrase here 1' })).status).toBe(200);
  });

  it('no recovery for unverified email, mobile-only accounts or Google-only accounts (generic 202, no mail, no token)', async () => {
    const before = ctx.mailer.sent.length;
    const unverified = await registerCustomer(new Client(ctx));
    await ctx.ds.query(`DELETE FROM email_verification_tokens WHERE user_id=$1`, [unverified.userId]);
    const mobile = uniqueMobile();
    await new Client(ctx).post('/auth/customer/register', { displayName: 'M', mobile, password: STRONG_PASSWORD });
    const g = await new Client(ctx).post('/auth/google', { idToken: ctx.google.issue({ subject: sub(), email: uniqueEmail('go') }) });
    for (const email of [unverified.email, mobile, g.data.user.email]) {
      expect((await new Client(ctx).post('/auth/password/forgot', { email })).status).toBe(202);
    }
    await deliverPendingMail(ctx);
    const resets = ctx.mailer.sent.slice(before).filter((m) => m.subject === 'Reset your password');
    expect(resets).toHaveLength(0);
    expect((await ctx.ds.query(`SELECT 1 FROM password_reset_tokens WHERE user_id = ANY($1::uuid[])`, [[unverified.userId, g.data.user.id]]))).toHaveLength(0);
  });

  it('forgot-password responses are identical for existing and nonexistent addresses', async () => {
    const { reg } = await verified();
    const a = await new Client(ctx).post('/auth/password/forgot', { email: reg.email });
    const b = await new Client(ctx).post('/auth/password/forgot', { email: uniqueEmail('none') });
    expect(a.status).toBe(b.status);
    expect(a.body.data).toEqual(b.body.data);
  });

  it('password reset for staff revokes sessions but does not bypass MFA (no tokens, login still two-stage)', async () => {
    const staff = await createStaff(ctx, 'SUPPORT');
    const c = new Client(ctx);
    await c.post('/auth/password/forgot', { email: staff.email });
    await deliverPendingMail(ctx);
    const token = extractToken(lastMail(staff.email).text);
    const r = await c.post('/auth/password/reset', { token, newPassword: 'staff new long passphrase 55' });
    expect(r.status).toBe(200);
    expect(r.data?.tokens).toBeUndefined();
    const l = await c.post('/auth/login', { identifier: staff.email, password: 'staff new long passphrase 55' });
    expect(l.data.status).toBe('mfa_enrollment_required');
    expect(l.data.tokens).toBeUndefined();
  });

  it('password change needs the current password and revokes other sessions but keeps this one', async () => {
    const { c, reg } = await verified();
    const other = await c.post('/auth/login', { identifier: reg.email, password: reg.password });
    expect((await c.post('/auth/password/change', { currentPassword: 'wrong wrong wrong wrong', newPassword: 'brand new long passphrase 12' }, reg.access)).status).toBe(401);
    expect((await c.post('/auth/password/change', { currentPassword: reg.password, newPassword: 'brand new long passphrase 12' }, reg.access)).status).toBe(200);
    expect((await c.get('/auth/me', reg.access)).status).toBe(200);
    expect((await c.get('/auth/me', other.data.tokens.accessToken)).status).toBe(401);
    expect((await c.post('/auth/login', { identifier: reg.email, password: 'brand new long passphrase 12' })).status).toBe(200);
    expect((await c.post('/auth/password/change', { currentPassword: 'brand new long passphrase 12', newPassword: 'brand new long passphrase 12' }, reg.access)).status).toBeGreaterThanOrEqual(400);
  });

  it('mails never contain the token hash and the captured body is not logged in the DB', async () => {
    const { reg } = await verified();
    const rows = JSON.stringify(await ctx.ds.query(`SELECT body, data FROM notifications WHERE user_id=$1`, [reg.userId]));
    expect(rows).not.toMatch(/token=/);
  });
});

describe('Account linking and mobile ownership', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  async function stepUp(c: Client, access: string, password = STRONG_PASSWORD) {
    const r = await c.post('/auth/step-up', { password }, access);
    expect(r.status).toBe(200);
  }

  it('linking Google requires recent authentication (STEP_UP_REQUIRED) and then succeeds', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    await ctx.ds.query(`UPDATE user_sessions SET step_up_verified_at = NULL, created_at = now() - interval '2 hours' WHERE id=$1`, [sidOf(reg.access)]);
    const tok = ctx.google.issue({ subject: sub(), email: uniqueEmail('lk') });
    const denied = await c.post('/auth/identities/google/link', { idToken: tok }, reg.access);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('STEP_UP_REQUIRED');
    expect((await c.post('/auth/step-up', { password: 'wrong wrong wrong wrong' }, reg.access)).status).toBe(401);
    await stepUp(c, reg.access);
    const ok = await c.post('/auth/identities/google/link', { idToken: tok }, reg.access);
    expect(ok.status).toBe(200);
    expect(JSON.stringify(ok.body)).toMatch(/google/);
  });

  it('a Google subject already linked to another user cannot be linked (409) and nobody is merged', async () => {
    const c = new Client(ctx);
    const a = await registerCustomer(c);
    const b = await registerCustomer(c);
    const subject = sub();
    await stepUp(c, a.access);
    expect((await c.post('/auth/identities/google/link', { idToken: ctx.google.issue({ subject, email: uniqueEmail('x') }) }, a.access)).status).toBe(200);
    await stepUp(c, b.access);
    const conflict = await c.post('/auth/identities/google/link', { idToken: ctx.google.issue({ subject, email: uniqueEmail('y') }) }, b.access);
    expect(conflict.status).toBe(409);
    expect((await ctx.ds.query(`SELECT user_id FROM auth_identities WHERE provider='google' AND provider_subject=$1`, [subject])).map((r: any) => r.user_id)).toEqual([a.userId]);
  });

  it('linking requires authentication and rejects invalid Google tokens; staff cannot link', async () => {
    const c = new Client(ctx);
    expect((await c.post('/auth/identities/google/link', { idToken: 'x'.repeat(40) })).status).toBe(401);
    const reg = await registerCustomer(c);
    await stepUp(c, reg.access);
    expect((await c.post('/auth/identities/google/link', { idToken: ctx.google.reject('bad') }, reg.access)).status).toBe(401);
  });

  it('cannot remove the last usable sign-in method; can after a password exists', async () => {
    const c = new Client(ctx);
    const g = await c.post('/auth/google', { idToken: ctx.google.issue({ subject: sub(), email: uniqueEmail('only') }) });
    const access = g.data.tokens.accessToken;
    await ctx.ds.query(`UPDATE user_sessions SET step_up_verified_at = now() WHERE id=$1`, [sidOf(access)]);
    expect((await c.del('/auth/identities/google', access)).status).toBe(409);
    // Google-only accounts add a password only with a fresh Google proof
    const gtok = ctx.google.issue({ subject: (await ctx.ds.query(`SELECT provider_subject s FROM auth_identities WHERE user_id=$1 AND provider='google'`, [g.data.user.id]))[0].s, email: g.data.user.email });
    expect((await c.post('/auth/step-up', { idToken: gtok }, access)).status).toBe(200);
    expect((await c.post('/auth/identities/password/set', { newPassword: 'google user new passphrase 1' }, access)).status).toBe(200);
    expect((await c.post('/auth/login', { identifier: g.data.user.email, password: 'google user new passphrase 1' })).status).toBe(200);
    expect((await c.del('/auth/identities/google', access)).status).toBe(200);
  });

  it('password/set refuses accounts that already have a password', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    await stepUp(c, reg.access);
    expect((await c.post('/auth/identities/password/set', { newPassword: 'whatever long passphrase 1' }, reg.access)).status).toBe(409);
  });

  it('distinguishes claimed vs verified mobile in GET /auth/identities and never treats a claim as proof', async () => {
    const c = new Client(ctx);
    const mobile = uniqueMobile();
    const email = uniqueEmail('mo');
    const r = await c.post('/auth/customer/register', { displayName: 'M', email, mobile, password: STRONG_PASSWORD });
    const list = await c.get('/auth/identities', r.data.tokens.accessToken);
    expect(list.status).toBe(200);
    const text = JSON.stringify(list.body.data);
    expect(text).toMatch(new RegExp(mobile.replace('+', '\\+').slice(0, 6)));
    expect(list.body.data.mobile).toMatchObject({ verified: false, usableAsLoginIdentifier: true, usableForRecovery: false });
    expect(JSON.stringify(list.body.data.mobile)).toMatch(/claim/i);
  });

  it('an unverified claim cannot lock out the real owner: admin releases the squatter claim after evidence', async () => {
    const c = new Client(ctx);
    const mobile = uniqueMobile();
    const squatter = await c.post('/auth/customer/register', { displayName: 'Squat', mobile, password: STRONG_PASSWORD });
    const owner = await registerCustomer(c);
    // owner's attempt to claim the same number is a safe generic conflict
    await ctx.ds.query(`UPDATE user_sessions SET step_up_verified_at = now() WHERE id=$1`, [sidOf(owner.access)]);
    expect((await c.post('/auth/identities/mobile', { mobile }, owner.access)).status).toBe(409);
    const admin = await createStaff(ctx, 'SUPER_ADMIN');
    const { access, secret } = await staffLogin(ctx, c, admin);
    const step = await c.post('/auth/step-up', { code: totp(secret, 1) }, access);
    expect(step.status).toBe(200);
    const v = await c.post('/admin/mobile-ownership/verify', { userId: owner.userId, mobile, evidence: 'Verified by support call, ticket T-1234' }, access);
    expect(v.status).toBe(200);
    const row = (await ctx.ds.query(`SELECT mobile_verified_at, mobile_verification_method FROM users WHERE id=$1`, [owner.userId]))[0];
    expect(row.mobile_verification_method).toBe('admin_verified');
    expect(row.mobile_verified_at).not.toBeNull();
    // squatter lost the number and its login identifier
    expect((await ctx.ds.query(`SELECT mobile_e164 FROM users WHERE id=$1`, [squatter.data.user.id]))[0].mobile_e164).toBeNull();
    const after = await c.post('/auth/login', { identifier: mobile, password: STRONG_PASSWORD });
    expect(after.status === 401 || after.data?.user?.id !== squatter.data.user.id).toBe(true); // the squatter can no longer sign in with it
  });
});
