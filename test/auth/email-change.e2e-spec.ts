import { randomUUID } from 'node:crypto';
import { Client, createAuthApp, createStaff, deliverPendingMail, device, extractToken, registerCustomer, staffLogin, STRONG_PASSWORD, TestCtx, totp, uniqueEmail } from '../support/auth-app';
import { AuthAuditService } from '../../src/modules/auth/audit/auth-audit.service';

const ageSession = (ctx: TestCtx, userId: string) => ctx.ds.query(`UPDATE user_sessions SET created_at = now() - interval '2 hours', step_up_verified_at = NULL WHERE user_id = $1`, [userId]);

describe('secure email address change', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp({ rateLimits: { 'email_change_request.user': [50, 3600] } }); });
  afterAll(async () => { await ctx.close(); });

  const mailsTo = (to: string) => ctx.mailer.sent.filter((m) => m.to.toLowerCase() === to.toLowerCase());
  const lastMail = (to: string) => mailsTo(to).at(-1)!;

  /** A customer with a VERIFIED email so that notices are expected. */
  async function verifiedCustomer() {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    await ctx.ds.query(`UPDATE users SET email_verified_at = now() WHERE id = $1`, [reg.userId]);
    return { c, reg };
  }
  const state = async (userId: string) => ({
    user: (await ctx.ds.query(`SELECT email::text AS email, email_verified_at FROM users WHERE id = $1`, [userId]))[0],
    identities: await ctx.ds.query(`SELECT provider, provider_subject, status FROM auth_identities WHERE user_id = $1 ORDER BY provider, status`, [userId]),
  });
  async function requestChange(c: Client, access: string, newEmail: string) {
    const r = await c.post('/auth/email/change/request', { newEmail }, access);
    await deliverPendingMail(ctx);
    return r;
  }

  it('changes the email only after the NEW address confirms; everything is consistent and old sessions die', async () => {
    const { c, reg } = await verifiedCustomer();
    const second = await c.post('/auth/login', { identifier: reg.email, password: reg.password, device: device() });
    const newEmail = uniqueEmail('new');
    const r = await requestChange(c, reg.access, newEmail);
    expect(r.status).toBe(202);
    expect(r.data.message).toMatch(/If the address can be used/);
    // nothing changed yet
    const before = await state(reg.userId);
    expect(before.user.email).toBe(reg.email);
    expect(before.identities).toEqual([{ provider: 'email_password', provider_subject: reg.email, status: 'active' }]);
    expect((await c.get('/me', reg.access)).status).toBe(200);
    // the confirmation goes to the NEW address; the OLD verified address is only warned
    const confirmMail = lastMail(newEmail);
    expect(confirmMail.subject).toBe('Confirm your new email address');
    const notice = lastMail(reg.email);
    expect(notice.text).toMatch(/Nothing has changed yet/);
    expect(notice.text).not.toMatch(/token=|code:/i);
    const token = extractToken(confirmMail.text);
    // wrong token first
    expect((await c.post('/auth/email/change/confirm', { token: 'x'.repeat(43) })).status).toBe(400);
    expect((await ctx.ds.query(`SELECT email::text AS email FROM users WHERE id = $1`, [reg.userId]))[0].email).toBe(reg.email);

    const ok = await c.post('/auth/email/change/confirm', { token });
    expect(ok.status).toBe(200);
    expect(ok.data.sessionsRevoked).toBe(2);
    expect(JSON.stringify(ok.body)).not.toContain(token);

    const after = await state(reg.userId);
    expect(after.user.email).toBe(newEmail);
    expect(after.user.email_verified_at).not.toBeNull();
    expect(after.identities).toEqual([
      { provider: 'email_password', provider_subject: newEmail, status: 'active' },
      { provider: 'email_password', provider_subject: reg.email, status: 'revoked' },
    ]);
    // sessions and refresh tokens are gone
    expect((await c.get('/me', reg.access)).status).toBe(401);
    expect((await c.get('/me', second.data.tokens.accessToken)).status).toBe(401);
    expect((await c.post('/auth/refresh', { refreshToken: reg.refresh })).status).toBe(401);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL`, [reg.userId]))[0].n).toBe(0);
    expect((await ctx.ds.query(`SELECT DISTINCT revoked_reason FROM user_sessions WHERE user_id = $1`, [reg.userId])).map((x: any) => x.revoked_reason)).toEqual(['email_changed']);
    // sign-in: new address works, old one no longer identifies the account
    expect((await c.post('/auth/login', { identifier: newEmail, password: reg.password, device: device() })).status).toBe(200);
    expect((await c.post('/auth/login', { identifier: reg.email, password: reg.password, device: device() })).status).toBe(401);
    // the previous address is told it happened
    await deliverPendingMail(ctx);
    expect(mailsTo(reg.email).some((m) => /was changed/.test(m.text))).toBe(true);
    // audit
    const types = (await ctx.ds.query(`SELECT event_type FROM authentication_events WHERE user_id = $1 AND event_type LIKE 'email_change%' OR (user_id = $1 AND event_type = 'email_changed') ORDER BY occurred_at`, [reg.userId])).map((x: any) => x.event_type);
    expect(types).toEqual(['email_change_requested', 'email_changed']);
  });

  it('tokens: single use, expiry, supersession, binding to the account', async () => {
    const { c, reg } = await verifiedCustomer();
    const e1 = uniqueEmail('one'); const e2 = uniqueEmail('two');
    await requestChange(c, reg.access, e1);
    const t1 = extractToken(lastMail(e1).text);
    await requestChange(c, reg.access, e2); // supersedes the first
    const t2 = extractToken(lastMail(e2).text);
    expect(t1).not.toBe(t2);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM email_change_requests WHERE user_id = $1 AND consumed_at IS NULL`, [reg.userId]))[0].n).toBe(1);
    expect((await c.post('/auth/email/change/confirm', { token: t1 })).status).toBe(400); // superseded
    // expired
    await ctx.ds.query(`UPDATE email_change_requests SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 minute' WHERE user_id = $1 AND consumed_at IS NULL`, [reg.userId]);
    expect((await c.post('/auth/email/change/confirm', { token: t2 })).status).toBe(400);
    expect((await state(reg.userId)).user.email).toBe(reg.email);
    // fresh request, succeeds once, then the token is dead
    const e3 = uniqueEmail('three');
    await requestChange(c, reg.access, e3);
    const t3 = extractToken(lastMail(e3).text);
    expect((await c.post('/auth/email/change/confirm', { token: t3 })).status).toBe(200);
    expect((await c.post('/auth/email/change/confirm', { token: t3 })).status).toBe(400);
    // an email-verification or reset token is not an email-change token
    const other = await verifiedCustomer();
    await other.c.post('/auth/password/forgot', { email: other.reg.email });
    await deliverPendingMail(ctx);
    expect((await other.c.post('/auth/email/change/confirm', { token: extractToken(lastMail(other.reg.email).text) })).status).toBe(400);
    // the stored credential is a hash, never the token
    expect(JSON.stringify(await ctx.ds.query(`SELECT * FROM email_change_requests WHERE user_id = $1`, [reg.userId]))).not.toContain(t3);
  });

  it('a request that is not confirmed in time or after the account email changed elsewhere is useless', async () => {
    const { c, reg } = await verifiedCustomer();
    const e = uniqueEmail('stale');
    await requestChange(c, reg.access, e);
    const token = extractToken(lastMail(e).text);
    // the account email changes through a different path first (current_email binding no longer matches)
    await ctx.ds.query(`UPDATE users SET email = $2, email_verified_at = NULL WHERE id = $1`, [reg.userId, uniqueEmail('other')]);
    expect((await c.post('/auth/email/change/confirm', { token })).status).toBe(400);
    expect((await ctx.ds.query(`SELECT email::text AS email FROM users WHERE id = $1`, [reg.userId]))[0].email).not.toBe(e);
  });

  it('conflicting address: identical response, no mail, no row; a race for the address is lost safely', async () => {
    const { c, reg } = await verifiedCustomer();
    const holder = await registerCustomer(new Client(ctx));
    const free = await c.post('/auth/email/change/request', { newEmail: uniqueEmail('free') }, reg.access);
    const clash = await c.post('/auth/email/change/request', { newEmail: holder.email.toUpperCase() }, reg.access);
    expect(clash.status).toBe(free.status);
    expect(clash.body.data).toEqual(free.body.data);
    await deliverPendingMail(ctx);
    expect(mailsTo(holder.email).filter((m) => /Confirm your new email/.test(m.subject))).toHaveLength(0);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM email_change_requests WHERE user_id = $1 AND consumed_at IS NULL`, [reg.userId]))[0].n).toBe(0);
    expect((await state(holder.userId)).user.email).toBe(holder.email);
    // race: address becomes taken between request and confirmation
    const raced = uniqueEmail('race');
    await requestChange(c, reg.access, raced);
    const token = extractToken(lastMail(raced).text);
    await ctx.ds.query(`INSERT INTO users (account_type, status, display_name, email, provisioning_source) VALUES ('customer','active','Racer',$1,'self_registration')`, [raced]);
    expect((await c.post('/auth/email/change/confirm', { token })).status).toBe(400);
    expect((await state(reg.userId)).user.email).toBe(reg.email);
    // same address and malformed input
    expect((await new Client(ctx).post('/auth/email/change/request', { newEmail: reg.email.toUpperCase() }, reg.access)).status).toBe(422);
    expect((await new Client(ctx).post('/auth/email/change/request', { newEmail: 'not-an-email' }, reg.access)).status).toBe(400);
    expect((await new Client(ctx).post('/auth/email/change/request', { newEmail: 'a@b.test', role: 'ADMIN' }, reg.access)).status).toBe(400);
    expect((await new Client(ctx).post('/auth/email/change/request', { newEmail: uniqueEmail() })).status).toBe(401);
  });

  it('requires recent authentication', async () => {
    const { c, reg } = await verifiedCustomer();
    await ageSession(ctx, reg.userId);
    const r = await c.post('/auth/email/change/request', { newEmail: uniqueEmail('late') }, reg.access);
    expect(r.status).toBe(403); expect(r.body.error.code).toBe('STEP_UP_REQUIRED');
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM email_change_requests WHERE user_id = $1`, [reg.userId]))[0].n).toBe(0);
    expect((await c.post('/auth/step-up', { password: STRONG_PASSWORD }, reg.access)).status).toBe(200);
    expect((await c.post('/auth/email/change/request', { newEmail: uniqueEmail('now') }, reg.access)).status).toBe(202);
  });

  it('concurrent confirmations: exactly one wins and the identity is consistent', async () => {
    const { c, reg } = await verifiedCustomer();
    const e = uniqueEmail('conc');
    await requestChange(c, reg.access, e);
    const token = extractToken(lastMail(e).text);
    const results = await Promise.all([1, 2, 3, 4].map(() => new Client(ctx).post('/auth/email/change/confirm', { token })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 400)).toHaveLength(3);
    const s = await state(reg.userId);
    expect(s.user.email).toBe(e);
    expect(s.identities.filter((i: any) => i.status === 'active')).toEqual([{ provider: 'email_password', provider_subject: e, status: 'active' }]);
  });

  it('concurrent requests for different addresses leave one pending request and no takeover', async () => {
    const { c, reg } = await verifiedCustomer();
    const addrs = [uniqueEmail('p1'), uniqueEmail('p2'), uniqueEmail('p3')];
    const rs = await Promise.all(addrs.map((a) => c.post('/auth/email/change/request', { newEmail: a }, reg.access)));
    expect(rs.every((r) => r.status === 202)).toBe(true);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM email_change_requests WHERE user_id = $1 AND consumed_at IS NULL`, [reg.userId]))[0].n).toBe(1);
    expect((await state(reg.userId)).user.email).toBe(reg.email);
  });

  it('does not touch Google identities and never merges accounts by email', async () => {
    const { c, reg } = await verifiedCustomer();
    const subject = `g-${randomUUID()}`;
    const link = await c.post('/auth/identities/google/link', { idToken: ctx.google.issue({ subject, email: reg.email }) }, reg.access);
    expect(link.status).toBe(200);
    const newEmail = uniqueEmail('g-new');
    await requestChange(c, reg.access, newEmail);
    expect((await c.post('/auth/email/change/confirm', { token: extractToken(lastMail(newEmail).text) })).status).toBe(200);
    const g = await ctx.ds.query(`SELECT user_id, provider_subject, status FROM auth_identities WHERE provider = 'google' AND user_id = $1`, [reg.userId]);
    expect(g).toEqual([{ user_id: reg.userId, provider_subject: subject, status: 'active' }]);
    // the linked Google subject still signs in to the same account
    const again = await new Client(ctx).post('/auth/google', { idToken: ctx.google.issue({ subject, email: reg.email }), device: device() });
    expect(again.status).toBe(200); expect(again.data.user.id).toBe(reg.userId);
    // a different Google subject presenting the NEW address is not merged into the account
    const other = await new Client(ctx).post('/auth/google', { idToken: ctx.google.issue({ subject: `g-${randomUUID()}`, email: newEmail }), device: device() });
    expect(other.status).toBe(409);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM auth_identities WHERE provider = 'google' AND user_id = $1`, [reg.userId]))[0].n).toBe(1);
  });

  it('rolls back completely when any step fails; the token stays usable afterwards', async () => {
    const { c, reg } = await verifiedCustomer();
    const e = uniqueEmail('rb');
    await requestChange(c, reg.access, e);
    const token = extractToken(lastMail(e).text);
    const audit = ctx.app.get(AuthAuditService);
    const real = audit.record.bind(audit);
    const spy = jest.spyOn(audit, 'record').mockImplementation(async (input: any, m?: any) => {
      if (input.type === 'email_changed') throw new Error('boom');
      return real(input, m);
    });
    expect((await c.post('/auth/email/change/confirm', { token })).status).toBe(500);
    spy.mockRestore();
    const s = await state(reg.userId);
    expect(s.user.email).toBe(reg.email);
    expect(s.identities).toEqual([{ provider: 'email_password', provider_subject: reg.email, status: 'active' }]);
    expect((await c.get('/me', reg.access)).status).toBe(200); // sessions untouched
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM email_change_requests WHERE user_id = $1 AND consumed_at IS NULL`, [reg.userId]))[0].n).toBe(1);
    expect((await c.post('/auth/email/change/confirm', { token })).status).toBe(200);
  });

  it('voids pending verification and reset tokens issued for the previous address', async () => {
    const { c, reg } = await verifiedCustomer();
    await c.post('/auth/password/forgot', { email: reg.email });
    await deliverPendingMail(ctx);
    const resetToken = extractToken(lastMail(reg.email).text);
    const e = uniqueEmail('void');
    await requestChange(c, reg.access, e);
    await c.post('/auth/email/change/confirm', { token: extractToken(lastMail(e).text) });
    const r = await new Client(ctx).post('/auth/password/reset', { token: resetToken, newPassword: 'another long passphrase 77' });
    expect(r.status).toBe(400);
  });

  it('keeps tokens and plaintext addresses out of the outbox, notifications, audit and logs', async () => {
    const { c, reg } = await verifiedCustomer();
    const e = uniqueEmail('priv');
    await c.post('/auth/email/change/request', { newEmail: e }, reg.access);
    const pending = JSON.stringify(await ctx.ds.query(`SELECT payload FROM outbox_events WHERE aggregate_id = $1 AND event_type LIKE 'auth.email.email_change%'`, [reg.userId]));
    expect(pending).not.toContain(e); expect(pending).not.toContain(reg.email);
    expect(pending).toContain('recipientCiphertext');
    await deliverPendingMail(ctx);
    const token = extractToken(lastMail(e).text);
    await c.post('/auth/email/change/confirm', { token });
    await deliverPendingMail(ctx);
    const everything = JSON.stringify([
      await ctx.ds.query(`SELECT payload FROM outbox_events WHERE aggregate_id = $1`, [reg.userId]),
      await ctx.ds.query(`SELECT title, body, data FROM notifications WHERE user_id = $1`, [reg.userId]),
      await ctx.ds.query(`SELECT metadata, identifier_hash FROM authentication_events WHERE user_id = $1`, [reg.userId]),
    ]);
    for (const secret of [token, e, reg.email]) expect(everything).not.toContain(secret);
    expect(everything).not.toMatch(/tokenCiphertext|recipientCiphertext/); // scrubbed after delivery
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND event_type LIKE 'auth.email.email_change%' AND status = 'sent'`, [reg.userId]))[0].n).toBe(3);
  });

  it('is rate limited (route limit 5/min per client; per-account policy 3/hour by default)', async () => {
    const { c, reg } = await verifiedCustomer();
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) codes.push((await c.post('/auth/email/change/request', { newEmail: uniqueEmail('rl') }, reg.access)).status);
    expect(codes.slice(0, 5)).toEqual([202, 202, 202, 202, 202]);
    expect(codes).toContain(429);
  });

  it('staff must complete recent MFA step-up and are signed out afterwards (MFA is not bypassed)', async () => {
    const staff = await createStaff(ctx, 'ADMIN');
    const c = new Client(ctx);
    const login = await staffLogin(ctx, c, staff);
    expect(login.access).toBeTruthy();
    await ageSession(ctx, staff.userId);
    const denied = await c.post('/auth/email/change/request', { newEmail: uniqueEmail('staff') }, login.access);
    expect(denied.status).toBe(403); expect(denied.body.error.code).toBe('STEP_UP_REQUIRED');
    // a password alone is not accepted as step-up for staff
    expect((await c.post('/auth/step-up', { password: STRONG_PASSWORD }, login.access)).status).not.toBe(200);
    // after the change the staff login requires MFA again
    const stepUp = await c.post('/auth/step-up', { code: totp(login.secret, 1) }, login.access);
    expect(stepUp.status).toBe(200);
    {
      const e = uniqueEmail('staff-new');
      await requestChange(c, login.access, e);
      expect((await c.post('/auth/email/change/confirm', { token: extractToken(lastMail(e).text) })).status).toBe(200);
      const relogin = await new Client(ctx).post('/auth/login', { identifier: e, password: STRONG_PASSWORD, device: device('web') });
      expect(relogin.data.status).toBe('mfa_required');
      expect(relogin.data.tokens).toBeUndefined();
    }
  });
});
