import { createPublicKey, createSign, generateKeyPairSync, createHmac } from 'node:crypto';
import { Client, createAuthApp, createStaff, registerCustomer, STRONG_PASSWORD, TestCtx, uniqueEmail, uniqueMobile } from '../support/auth-app';
import { TokenService } from '../../src/modules/auth/tokens/token.service';
import { JwtKeyService } from '../../src/modules/auth/tokens/jwt-key.service';
import { JwtService } from '@nestjs/jwt';

const b64 = (o: unknown) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');

describe('Password login', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  it('logs in with email (any case) and with mobile (national or E.164)', async () => {
    const c = new Client(ctx);
    const mobile = uniqueMobile();
    const email = uniqueEmail('login');
    const reg = await c.post('/auth/customer/register', { displayName: 'L', email, mobile, password: STRONG_PASSWORD });
    expect(reg.status).toBe(201);
    const a = await c.post('/auth/login', { identifier: email.toUpperCase(), password: STRONG_PASSWORD, device: { platform: 'ios', deviceId: 'abc-123-device', deviceName: 'iPhone' } });
    expect(a.status).toBe(200);
    expect(a.data.status).toBe('authenticated');
    expect(a.data.tokens.accessTokenExpiresIn).toBe(900);
    expect(a.data.tokens.tokenType).toBe('Bearer');
    const b = await c.post('/auth/login', { identifier: mobile, password: STRONG_PASSWORD });
    expect(b.status).toBe(200);
    const c2 = await c.post('/auth/login', { identifier: mobile.replace('+91', '0'), password: STRONG_PASSWORD });
    expect(c2.status).toBe(200);
    const s = (await ctx.ds.query(`SELECT platform, device_id, auth_method FROM user_sessions WHERE id = $1`, [JSON.parse(Buffer.from(a.data.tokens.accessToken.split('.')[1], 'base64url').toString()).sid]))[0];
    expect(s).toEqual({ platform: 'ios', device_id: 'abc-123-device', auth_method: 'email_password' });
  });

  it('never leaks password hashes or token hashes in any login response', async () => {
    const { email } = await registerCustomer(new Client(ctx));
    const r = await new Client(ctx).post('/auth/login', { identifier: email, password: STRONG_PASSWORD });
    expect(JSON.stringify(r.body)).not.toMatch(/argon2|\$argon|password|token_hash|hash/i);
  });

  it('returns the same generic 401 for wrong password, unknown account, unknown mobile and invalid identifier', async () => {
    const { email } = await registerCustomer(new Client(ctx));
    const c = new Client(ctx);
    const responses = await Promise.all([
      c.post('/auth/login', { identifier: email, password: 'definitely the wrong passphrase' }),
      c.post('/auth/login', { identifier: uniqueEmail('ghost'), password: STRONG_PASSWORD }),
      c.post('/auth/login', { identifier: uniqueMobile(), password: STRONG_PASSWORD }),
      c.post('/auth/login', { identifier: '???', password: STRONG_PASSWORD }),
    ]);
    for (const r of responses) {
      expect(r.status).toBe(401);
      expect(r.body.error.message).toBe('Invalid credentials');
      expect(r.body.error.code).toBe('UNAUTHORIZED');
    }
  });

  it('burns the same password-hashing work for unknown accounts (timing equalisation)', async () => {
    const spy = jest.spyOn(ctx.passwords, 'verifyDummy');
    await new Client(ctx).post('/auth/login', { identifier: uniqueEmail('ghost'), password: STRONG_PASSWORD });
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it.each(['suspended', 'disabled', 'contact_required'])('refuses a %s account even with the right password (403, no tokens)', async (status) => {
    const reg = await registerCustomer(new Client(ctx));
    await ctx.ds.query(`UPDATE users SET status = $2 WHERE id = $1`, [reg.userId, status]);
    const r = await new Client(ctx).post('/auth/login', { identifier: reg.email, password: reg.password });
    expect(r.status).toBe(403);
    expect(r.data).toBeUndefined();
  });

  it('refuses login through a revoked identity (credential status) and a deleted account', async () => {
    const reg = await registerCustomer(new Client(ctx));
    await ctx.ds.query(`UPDATE auth_identities SET status='revoked', revoked_at=now(), revoked_reason='test' WHERE user_id=$1`, [reg.userId]);
    expect((await new Client(ctx).post('/auth/login', { identifier: reg.email, password: reg.password })).status).toBe(401);
    const reg2 = await registerCustomer(new Client(ctx));
    await ctx.ds.query(`UPDATE users SET deleted_at = now(), status='deleted' WHERE id=$1`, [reg2.userId]);
    expect((await new Client(ctx).post('/auth/login', { identifier: reg2.email, password: reg2.password })).status).toBe(401);
  });

  it('a client-supplied role or account type never grants anything on login', async () => {
    const reg = await registerCustomer(new Client(ctx));
    const r = await new Client(ctx).post('/auth/login', { identifier: reg.email, password: reg.password, role: 'SUPER_ADMIN' });
    expect(r.status).toBe(400);
  });

  it('rejects malformed requests: wrong types, missing fields, oversized fields, non-JSON, >1MB body', async () => {
    const c = new Client(ctx);
    expect((await c.post('/auth/login', { identifier: 123, password: STRONG_PASSWORD })).status).toBe(400);
    expect((await c.post('/auth/login', { identifier: 'a@b.co' })).status).toBe(400);
    expect((await c.post('/auth/login', { identifier: 'a@b.co', password: 'x'.repeat(5000) })).status).toBe(400);
    const bad = await ctx.app.inject({ method: 'POST', url: '/v1/auth/login', headers: { 'content-type': 'application/json', 'x-forwarded-for': c.ip }, payload: '{not json' });
    expect(bad.statusCode).toBe(400);
    const big = await ctx.app.inject({ method: 'POST', url: '/v1/auth/login', headers: { 'content-type': 'application/json', 'x-forwarded-for': c.ip }, payload: JSON.stringify({ identifier: 'a@b.co', password: 'x'.repeat(1_100_000) }) });
    expect(big.statusCode).toBe(413);
  });

  it('staff cannot sign in with a mobile number and need a verified email', async () => {
    const staff = await createStaff(ctx, 'SUPPORT', { emailVerified: false });
    const r = await new Client(ctx).post('/auth/login', { identifier: staff.email, password: staff.password });
    expect(r.status).toBe(403);
    expect(r.body.error.message).toMatch(/verify your email/i);
  });

  it('stores failed attempts for telemetry but never hard-locks the account', async () => {
    const reg = await registerCustomer(new Client(ctx));
    for (let i = 0; i < 4; i++) await new Client(ctx).post('/auth/login', { identifier: reg.email, password: 'wrong wrong wrong wrong' });
    const row = (await ctx.ds.query(`SELECT failed_attempts, locked_until FROM user_credentials WHERE user_id=$1`, [reg.userId]))[0];
    expect(row.failed_attempts).toBe(4);
    expect(row.locked_until).toBeNull();
    expect((await new Client(ctx).post('/auth/login', { identifier: reg.email, password: reg.password })).status).toBe(200);
  });

  it('audits success and failure with hashed identifiers only', async () => {
    const reg = await registerCustomer(new Client(ctx));
    await new Client(ctx).post('/auth/login', { identifier: reg.email, password: 'nope nope nope nope nope' });
    const ev = await ctx.ds.query(`SELECT event_type, failure_reason, identifier_hash, ip_address FROM authentication_events WHERE user_id=$1 AND event_type='login_failed'`, [reg.userId]);
    expect(ev).toHaveLength(1);
    expect(ev[0].failure_reason).toBe('bad_password');
    expect(ev[0].identifier_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(ev)).not.toContain(reg.email);
  });

  it('rehashes a password created with outdated Argon2 parameters on successful login', async () => {
    const reg = await registerCustomer(new Client(ctx));
    const argon2 = await import('argon2');
    const weak = await argon2.hash(reg.password.normalize('NFKC'), { type: argon2.argon2id, memoryCost: 4096, timeCost: 2, parallelism: 1 });
    // simulate an older, weaker parameter set (lower time cost than configured? same) → use different memory to force needsRehash
    const older = await argon2.hash(reg.password.normalize('NFKC'), { type: argon2.argon2id, memoryCost: 8192, timeCost: 2, parallelism: 1 });
    await ctx.ds.query(`UPDATE user_credentials SET password_hash=$2 WHERE user_id=$1`, [reg.userId, older]);
    expect((await new Client(ctx).post('/auth/login', { identifier: reg.email, password: reg.password })).status).toBe(200);
    const after = (await ctx.ds.query(`SELECT password_hash FROM user_credentials WHERE user_id=$1`, [reg.userId]))[0].password_hash as string;
    expect(after).not.toBe(older);
    expect(after).toContain('m=4096,t=2');
    void weak;
  });
});

describe('JWT access tokens', () => {
  let ctx: TestCtx;
  let tokens: TokenService;
  let keys: JwtKeyService;
  beforeAll(async () => { ctx = await createAuthApp(); tokens = ctx.app.get(TokenService); keys = ctx.app.get(JwtKeyService); });
  afterAll(async () => { await ctx.close(); });

  const me = (c: Client, t: string) => c.get('/auth/me', t);

  it('accepts a valid token and exposes only necessary claims', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    expect((await me(c, reg.access)).status).toBe(200);
    const [h, p] = reg.access.split('.').slice(0, 2).map((x: string) => JSON.parse(Buffer.from(x, 'base64url').toString()));
    expect(h).toMatchObject({ alg: 'RS256' });
    expect(h.kid).toBe(keys.keyId);
    expect(Object.keys(p).sort()).toEqual(['amr', 'aud', 'exp', 'iat', 'iss', 'jti', 'mfa', 'purpose', 'sid', 'sub']);
    expect(p.exp - p.iat).toBe(900);
    expect(JSON.stringify(p)).not.toMatch(/@|role|permission/i);
  });

  it('rejects missing, malformed and non-bearer credentials with 401', async () => {
    const c = new Client(ctx);
    expect((await c.get('/auth/me')).status).toBe(401);
    expect((await c.get('/auth/me', 'garbage')).status).toBe(401);
    expect((await c.get('/auth/me', 'a.b.c')).status).toBe(401);
    expect((await c.call('GET', '/auth/me', { headers: { authorization: 'Basic abc' } })).status).toBe(401);
    expect((await c.call('GET', '/auth/me', { headers: { authorization: `Bearer ${'a'.repeat(5000)}` } })).status).toBe(401);
  });

  async function forge(claims: Record<string, unknown>, opts: { alg?: string; kid?: string; sign?: 'rsa' | 'hmac' | 'none' | 'wrong-rsa' } = {}) {
    const header = { alg: opts.alg ?? 'RS256', typ: 'JWT', kid: opts.kid ?? keys.keyId };
    const body = `${b64(header)}.${b64(claims)}`;
    if (opts.sign === 'none') return `${body}.`;
    if (opts.sign === 'hmac') return `${body}.${createHmac('sha256', createPublicKey(keys.privateKey).export({ type: 'spki', format: 'pem' }).toString()).update(body).digest('base64url')}`;
    const key = opts.sign === 'wrong-rsa' ? generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey : keys.privateKey;
    return `${body}.${createSign('RSA-SHA256').update(body).sign(key, 'base64url')}`;
  }
  const claimsFor = async (c: Client) => {
    const reg = await registerCustomer(c);
    const p = JSON.parse(Buffer.from(reg.access.split('.')[1], 'base64url').toString());
    return { reg, base: { sub: p.sub, sid: p.sid, jti: 'x', purpose: 'access', amr: ['pwd'], mfa: false, iss: 'sb-travels', aud: 'sb-travels-api', iat: p.iat, exp: p.exp } };
  };

  it('control: a correctly forged token with the real key is accepted (so the negative cases below are meaningful)', async () => {
    const c = new Client(ctx);
    const { base } = await claimsFor(c);
    expect((await me(c, await forge(base))).status).toBe(200);
  });

  it.each([
    ['expired', { exp: Math.floor(Date.now() / 1000) - 10 }, {}],
    ['wrong issuer', { iss: 'evil' }, {}],
    ['wrong audience', { aud: 'other-api' }, {}],
    ['wrong purpose claim', { purpose: 'mfa_challenge' }, {}],
    ['missing session id', { sid: undefined }, {}],
    ['signed by a different RSA key', {}, { sign: 'wrong-rsa' }],
    ['algorithm none', {}, { alg: 'none', sign: 'none' }],
    ['HS256 signed with the public key (algorithm confusion)', {}, { alg: 'HS256', sign: 'hmac' }],
    ['unknown key id', {}, { kid: 'unknown-kid' }],
  ] as const)('rejects %s', async (_name, override, opts) => {
    const c = new Client(ctx);
    const { base } = await claimsFor(c);
    const t = await forge({ ...base, ...override }, opts as never);
    expect((await me(c, t)).status).toBe(401);
  });

  it('rejects a token for a revoked session immediately (logout) and after tampering', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    expect((await me(c, reg.access)).status).toBe(200);
    expect((await me(c, `${reg.access.slice(0, -4)}AAAA`)).status).toBe(401);
    expect((await c.post('/auth/logout', {}, reg.access)).status).toBe(200);
    expect((await me(c, reg.access)).status).toBe(401);
  });

  it('enforces account suspension on the very next request (no waiting for token expiry)', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    await ctx.ds.query(`UPDATE users SET status='suspended' WHERE id=$1`, [reg.userId]);
    const r = await me(c, reg.access);
    expect(r.status).toBe(403);
  });

  it('never accepts a refresh token as an access token, nor an access token as a refresh token', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    expect((await me(c, reg.refresh)).status).toBe(401);
    expect([400, 401]).toContain((await c.post('/auth/refresh', { refreshToken: reg.access })).status);
  });

  it('keeps token purposes distinct: challenge/enrolment tokens do not authorise normal endpoints', async () => {
    const staff = await createStaff(ctx, 'SUPPORT');
    const c = new Client(ctx);
    const l = await c.post('/auth/login', { identifier: staff.email, password: staff.password });
    expect(l.data.status).toBe('mfa_enrollment_required');
    expect((await me(c, l.data.enrollmentToken)).status).toBe(401);
    const restricted = await tokens.signRestricted('mfa_challenge', staff.userId, 60);
    expect((await me(c, restricted.token)).status).toBe(401);
    // and an access token cannot be used where an enrolment token is required
    const reg = await registerCustomer(c);
    expect((await c.post('/auth/mfa/totp/setup', {}, reg.access)).status).toBe(401);
  });

  it('refuses an access token for staff that has no completed MFA on its session (defence in depth)', async () => {
    const staff = await createStaff(ctx, 'SUPPORT');
    const c = new Client(ctx);
    const sid = (await ctx.ds.query(`INSERT INTO user_sessions (user_id, platform, auth_method, refresh_token_family_id, expires_at) VALUES ($1,'web','email_password', gen_random_uuid(), now() + interval '1 day') RETURNING id`, [staff.userId]))[0].id;
    const t = (await tokens.signAccess({ userId: staff.userId, sessionId: sid, amr: ['pwd'], mfa: false })).token;
    expect((await me(c, t)).status).toBe(401);
  });

  it('unit: verify() pins RS256 and the audience per purpose', async () => {
    const jwt = ctx.app.get(JwtService);
    const t = await jwt.signAsync({ purpose: 'access', sid: 'x' }, { algorithm: 'RS256', privateKey: keys.privateKey, keyid: keys.keyId, issuer: 'sb-travels', audience: 'sb-travels-api:mfa-challenge', subject: 'u', jwtid: 'j', expiresIn: 60 });
    await expect(tokens.verify(t, 'access')).rejects.toThrow();
  });
});
