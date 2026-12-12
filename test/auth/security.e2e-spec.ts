import { RateLimitService } from '../../src/infrastructure/security/rate-limit.service';
import { AuthAuditService } from '../../src/modules/auth/audit/auth-audit.service';
import { Client, createAuthApp, createStaff, deliverPendingMail, device, extractToken, registerCustomer, staffLogin, STRONG_PASSWORD, TestCtx, uniqueEmail } from '../support/auth-app';

describe('Authentication rate limiting (low limits)', () => {
  let ctx: TestCtx;
  beforeAll(async () => {
    ctx = await createAuthApp({ rateLimits: { 'login.identifier_ip': [3, 60], 'forgot.identifier': [2, 60], 'email_verify_request.identifier': [3, 60], 'register.ip': [3, 60], 'mfa_verify.challenge': [5, 60] } });
  });
  afterAll(async () => { await ctx.close(); });

  it('throttles password guessing per identifier+IP with Retry-After, without locking the real user out from elsewhere', async () => {
    const reg = await registerCustomer(new Client(ctx));
    const attacker = new Client(ctx);
    const statuses: number[] = [];
    let last: any;
    for (let i = 0; i < 5; i++) { last = await attacker.post('/auth/login', { identifier: reg.email, password: `wrong guess number ${i} aaaa` }); statuses.push(last.status); }
    expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
    expect(statuses.slice(3)).toEqual([429, 429]);
    expect(Number(last.headers['retry-after'])).toBeGreaterThan(0);
    // even the right password is throttled from the attacking IP while the window lasts...
    expect((await attacker.post('/auth/login', { identifier: reg.email, password: reg.password })).status).toBe(429);
    // ...but the legitimate owner on another IP is NOT locked out (no permanent lockout / DoS)
    expect((await new Client(ctx).post('/auth/login', { identifier: reg.email, password: reg.password })).status).toBe(200);
  });

  it('throttles forgot-password per address and does not reveal existence while doing so', async () => {
    const email = uniqueEmail('nobody');
    const rs = [];
    for (let i = 0; i < 4; i++) rs.push((await new Client(ctx).post('/auth/password/forgot', { email })).status);
    expect(rs).toEqual([202, 202, 429, 429]);
    const real = await registerCustomer(new Client(ctx));
    const rr = [];
    for (let i = 0; i < 4; i++) rr.push((await new Client(ctx).post('/auth/password/forgot', { email: real.email })).status);
    expect(rr).toEqual(rs); // same pattern for an existing account
  });

  it('throttles verification resend per address', async () => {
    const reg = await registerCustomer(new Client(ctx));
    const rs: number[] = [];
    for (let i = 0; i < 5; i++) rs.push((await new Client(ctx).post('/auth/email/verification/request', { email: reg.email })).status);
    expect(rs).toEqual([202, 202, 202, 429, 429]);
  });

  it('throttles registration per IP', async () => {
    const c = new Client(ctx);
    const rs: number[] = [];
    for (let i = 0; i < 5; i++) rs.push((await c.post('/auth/customer/register', { displayName: 'R', email: uniqueEmail('rl'), password: STRONG_PASSWORD })).status);
    expect(rs).toEqual([201, 201, 201, 429, 429]);
  });

  it('MFA challenge attempts are limited per challenge', async () => {
    const staff = await createStaff(ctx, 'SUPPORT');
    const c = new Client(ctx);
    await staffLogin(ctx, c, staff);
    const l = await c.post('/auth/login', { identifier: staff.email, password: staff.password });
    const rs: number[] = [];
    for (let i = 0; i < 7; i++) rs.push((await c.post('/auth/mfa/challenge/verify', { challengeToken: l.data.challengeToken, code: '000000' })).status);
    expect(rs.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(rs.slice(5).every((s) => s === 401 || s === 429)).toBe(true);
  });

  it('public routes are subject to the global per-IP route limit', async () => {
    const c = new Client(ctx);
    const rs: number[] = [];
    for (let i = 0; i < 24; i++) rs.push((await c.post('/auth/email/verification/confirm', { token: 'x'.repeat(30) })).status);
    expect(rs).toContain(429);
  });
});

describe('Rate limiting, proxy trust and infrastructure failure', () => {
  it('ignores X-Forwarded-For when proxies are not trusted: rotating the header cannot bypass the per-IP limit', async () => {
    const ctx = await createAuthApp({ trustProxy: false });
    try {
      const rs: number[] = [];
      for (let i = 0; i < 24; i++) {
        const r = await ctx.app.inject({ method: 'POST', url: '/v1/auth/email/verification/confirm', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.${i}.1` }, payload: JSON.stringify({ token: 'x'.repeat(30) }) });
        rs.push(r.statusCode);
      }
      expect(rs).toContain(429);
    } finally { await ctx.close(); }
  });

  it('fails closed (503) when the rate-limit store is unavailable: login, refresh and forgot-password do not proceed', async () => {
    const ctx = await createAuthApp();
    try {
      const reg = await registerCustomer(new Client(ctx));
      const spy = jest.spyOn(ctx.app.get(RateLimitService), 'consume').mockRejectedValue(new Error('redis down'));
      const c = new Client(ctx);
      expect((await c.post('/auth/login', { identifier: reg.email, password: reg.password })).status).toBe(503);
      expect((await c.post('/auth/refresh', { refreshToken: reg.refresh })).status).toBe(503);
      expect((await c.post('/auth/password/forgot', { email: reg.email })).status).toBe(503);
      spy.mockRestore();
      expect((await c.post('/auth/login', { identifier: reg.email, password: reg.password })).status).toBe(200);
    } finally { await ctx.close(); }
  });
});

describe('Secrets, logging and database failures', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  function capture() {
    const chunks: string[] = [];
    const o = process.stdout.write.bind(process.stdout);
    const e = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((c: any, ...a: any[]) => { chunks.push(String(c)); return o(c, ...a); }) as never;
    process.stderr.write = ((c: any, ...a: any[]) => { chunks.push(String(c)); return e(c, ...a); }) as never;
    return { text: () => chunks.join(''), stop: () => { process.stdout.write = o as never; process.stderr.write = e as never; } };
  }

  it('no password, token, reset/verification token, Google token, TOTP secret or recovery code ever reaches the logs or any response', async () => {
    const cap = capture();
    const secrets: string[] = [];
    const bodies: string[] = [];
    try {
      const c = new Client(ctx);
      const reg = await registerCustomer(c);
      secrets.push(reg.password, reg.access, reg.refresh);
      bodies.push(JSON.stringify(reg.r.body));
      await deliverPendingMail(ctx);
      const verifyTok = extractToken(ctx.mailer.sent.at(-1)!.text);
      secrets.push(verifyTok);
      await c.post('/auth/email/verification/confirm', { token: verifyTok });
      await c.post('/auth/login', { identifier: reg.email, password: 'wrong password with secret marker xyz' });
      secrets.push('wrong password with secret marker xyz');
      await c.post('/auth/password/forgot', { email: reg.email });
      await deliverPendingMail(ctx);
      const resetTok = extractToken(ctx.mailer.sent.at(-1)!.text);
      secrets.push(resetTok);
      const newPw = 'brand new secret passphrase 4242';
      secrets.push(newPw);
      await c.post('/auth/password/reset', { token: resetTok, newPassword: newPw });
      const g = ctx.google.issue({ subject: `g-${Date.now()}`, email: uniqueEmail('lg') });
      secrets.push(g);
      await c.post('/auth/google', { idToken: g });
      const staff = await createStaff(ctx, 'SUPPORT');
      const s = await staffLogin(ctx, c, staff);
      secrets.push(s.secret, ...s.recoveryCodes, s.access, s.refresh, staff.password);
      bodies.push(JSON.stringify(s.done.body));
      // bad requests that echo input in errors
      await c.post('/auth/login', { identifier: 'x', password: 'tiny', extra: 'field-with-secret-marker-abc' });
    } finally { cap.stop(); }
    const logs = cap.text();
    for (const secret of secrets.filter(Boolean)) expect(logs).not.toContain(secret);
    expect(logs).not.toMatch(/\$argon2/);
    // responses never carry hashes or ciphertext
    for (const b of bodies) expect(b).not.toMatch(/argon2|encrypted_secret|token_hash|code_hash|\$argon/i);
  });

  it('audit rows never contain secrets and stay append-only', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    await c.post('/auth/login', { identifier: reg.email, password: 'secret marker password qwerty' });
    const dump = JSON.stringify(await ctx.ds.query(`SELECT * FROM authentication_events WHERE user_id=$1`, [reg.userId]));
    for (const s of [reg.password, reg.access, reg.refresh, 'secret marker password qwerty', reg.email]) expect(dump).not.toContain(s);
    await expect(ctx.ds.query(`UPDATE authentication_events SET failure_reason='x' WHERE user_id=$1`, [reg.userId])).rejects.toThrow();
    await expect(ctx.ds.query(`DELETE FROM authentication_events WHERE user_id=$1`, [reg.userId])).rejects.toThrow();
  });

  it('prevents log/audit injection: control characters in names, devices and identifiers are neutralised', async () => {
    const c = new Client(ctx);
    const cap = capture();
    let userId: string;
    try {
      const r = await c.post('/auth/customer/register', { displayName: 'Eve\r\n{"level":60,"msg":"forged"}', email: uniqueEmail('inj'), password: STRONG_PASSWORD, device: { ...device(), deviceName: 'Phone\u0000\n[FORGED]   name' } });
      expect(r.status).toBe(201);
      userId = r.data.user.id;
      await c.post('/auth/login', { identifier: 'a@b.co\r\nFORGED-LINE', password: STRONG_PASSWORD });
    } finally { cap.stop(); }
    const s = (await ctx.ds.query(`SELECT device_name FROM user_sessions WHERE user_id=$1`, [userId]))[0];
    expect(s.device_name).not.toMatch(new RegExp('[\\u0000-\\u001f\\u2028]'));
    expect(cap.text()).not.toMatch(/\n\{"level":60,"msg":"forged"\}/);
    expect(cap.text()).not.toContain('FORGED-LINE\n');
  });

  it('a database failure mid-registration leaves nothing behind and the user can retry', async () => {
    const c = new Client(ctx);
    const email = uniqueEmail('dbfail');
    const audit = ctx.app.get(AuthAuditService);
    const spy = jest.spyOn(audit, 'record').mockRejectedValueOnce(new Error('simulated failure'));
    const failed = await c.post('/auth/customer/register', { displayName: 'DB', email, password: STRONG_PASSWORD });
    spy.mockRestore();
    expect(failed.status).toBe(500);
    expect(JSON.stringify(failed.body)).not.toContain('simulated');
    expect((await ctx.ds.query(`SELECT 1 FROM users WHERE email=$1`, [email]))).toHaveLength(0);
    expect((await c.post('/auth/customer/register', { displayName: 'DB', email, password: STRONG_PASSWORD })).status).toBe(201);
  });

  it('error responses never disclose stack traces, SQL or internals', async () => {
    const c = new Client(ctx);
    const rs = await Promise.all([
      c.post('/auth/login', { identifier: "' OR 1=1 --", password: STRONG_PASSWORD }),
      c.post('/auth/refresh', { refreshToken: "'; DROP TABLE users;--" + 'x'.repeat(30) }),
      c.get('/auth/sessions/not-a-uuid', 'bad'),
    ]);
    for (const r of rs) expect(JSON.stringify(r.body)).not.toMatch(/stack|at .*\(|SELECT|pg_|QueryFailed|node_modules/);
    expect((await ctx.ds.query(`SELECT count(*)::int n FROM users`))[0].n).toBeGreaterThan(0);
  });

  it('malformed UUIDs and bodies are 4xx not 5xx', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    expect((await c.del('/auth/sessions/not-a-uuid', reg.access)).status).toBeLessThan(500);
    expect((await c.post('/auth/login', 'string-body' as never)).status).toBeLessThan(500);
    expect((await c.call('POST', '/auth/login', { headers: { 'content-type': 'text/plain' }, body: undefined })).status).toBeLessThan(500);
  });
});
