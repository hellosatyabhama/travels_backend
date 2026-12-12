import { RedisService } from '../../src/infrastructure/redis/redis.service';
import { Client, createAuthApp, device, registerCustomer, STRONG_PASSWORD, TestCtx, uniqueEmail } from '../support/auth-app';

const sidOf = (access: string) => JSON.parse(Buffer.from(access.split('.')[1], 'base64url').toString()).sid as string;

describe('Refresh token rotation', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  it('rotates: new pair issued, old token marked used, parent/replacement linked, one live token per session', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const r = await c.post('/auth/refresh', { refreshToken: reg.refresh });
    expect(r.status).toBe(200);
    expect(r.data.tokens.refreshToken).toBeTruthy();
    expect(r.data.tokens.refreshToken).not.toBe(reg.refresh);
    expect((await c.get('/auth/me', r.data.tokens.accessToken)).status).toBe(200);
    const rows = await ctx.ds.query(`SELECT id, parent_token_id, replaced_by_token_id, used_at FROM refresh_tokens WHERE session_id = $1 ORDER BY issued_at, created_at`, [sidOf(reg.access)]);
    expect(rows).toHaveLength(2);
    const [old, next] = rows[0].used_at ? rows : [rows[1], rows[0]];
    expect(old.replaced_by_token_id).toBe(next.id);
    expect(next.parent_token_id).toBe(old.id);
    expect(rows.filter((x: any) => !x.used_at)).toHaveLength(1);
  });

  it('stores only SHA-256 hashes of refresh tokens and the absolute session expiry is never extended', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const before = (await ctx.ds.query(`SELECT expires_at FROM user_sessions WHERE id=$1`, [sidOf(reg.access)]))[0].expires_at;
    const r = await c.post('/auth/refresh', { refreshToken: reg.refresh });
    const after = (await ctx.ds.query(`SELECT expires_at FROM user_sessions WHERE id=$1`, [sidOf(reg.access)]))[0].expires_at;
    expect(new Date(after).getTime()).toBe(new Date(before).getTime());
    const hashes = (await ctx.ds.query(`SELECT token_hash, expires_at FROM refresh_tokens WHERE session_id=$1`, [sidOf(reg.access)]));
    for (const h of hashes) {
      expect(h.token_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(new Date(h.expires_at).getTime()).toBeLessThanOrEqual(new Date(before).getTime());
    }
    expect(JSON.stringify(hashes)).not.toContain(r.data.tokens.refreshToken);
  });

  it('retry of a just-rotated token inside the grace window returns the SAME successor (no second live token)', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const a = await c.post('/auth/refresh', { refreshToken: reg.refresh });
    const b = await c.post('/auth/refresh', { refreshToken: reg.refresh });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(b.data.tokens.refreshToken).toBe(a.data.tokens.refreshToken);
    const live = await ctx.ds.query(`SELECT 1 FROM refresh_tokens WHERE session_id=$1 AND used_at IS NULL AND revoked_at IS NULL`, [sidOf(reg.access)]);
    expect(live).toHaveLength(1);
    expect((await ctx.ds.query(`SELECT revoked_at FROM user_sessions WHERE id=$1`, [sidOf(reg.access)]))[0].revoked_at).toBeNull();
  });

  it('concurrent refresh with the same token never creates two valid successors', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const results = await Promise.all(Array.from({ length: 8 }, () => new Client(ctx).post('/auth/refresh', { refreshToken: reg.refresh })));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(new Set(results.map((r) => r.data.tokens.refreshToken)).size).toBe(1);
    const rows = await ctx.ds.query(`SELECT used_at FROM refresh_tokens WHERE session_id=$1`, [sidOf(reg.access)]);
    expect(rows).toHaveLength(2);
    expect(rows.filter((x: any) => !x.used_at)).toHaveLength(1);
  });

  it('detects reuse AFTER the grace window: session and tokens revoked, event recorded, even the newest token dies', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const a = await c.post('/auth/refresh', { refreshToken: reg.refresh });
    await new Promise((r) => setTimeout(r, 2300)); // grace is 2 s in the test env
    const replay = await c.post('/auth/refresh', { refreshToken: reg.refresh }); // attacker replays the stolen old token
    expect(replay.status).toBe(401);
    expect((await c.post('/auth/refresh', { refreshToken: a.data.tokens.refreshToken })).status).toBe(401); // legitimate successor is revoked too
    expect((await c.get('/auth/me', a.data.tokens.accessToken)).status).toBe(401);
    const s = (await ctx.ds.query(`SELECT revoked_at, revoked_reason FROM user_sessions WHERE id=$1`, [sidOf(reg.access)]))[0];
    expect(s.revoked_reason).toBe('reuse_detected');
    expect((await ctx.ds.query(`SELECT 1 FROM refresh_tokens WHERE session_id=$1 AND revoked_at IS NULL AND used_at IS NULL`, [sidOf(reg.access)]))).toHaveLength(0);
    const flagged = await ctx.ds.query(`SELECT reuse_detected_at, host(reuse_detected_ip) AS ip FROM refresh_tokens WHERE reuse_detected_at IS NOT NULL AND session_id=$1`, [sidOf(reg.access)]);
    expect(flagged).toHaveLength(1);
    expect((await ctx.ds.query(`SELECT 1 FROM authentication_events WHERE session_id=$1 AND event_type='refresh_reuse_detected'`, [sidOf(reg.access)]))).toHaveLength(1);
    // the user can sign in again (a new session) and other sessions are unaffected
    expect((await new Client(ctx).post('/auth/login', { identifier: reg.email, password: STRONG_PASSWORD })).status).toBe(200);
  });

  it('reuse of a token in one session does not revoke the user\'s other sessions', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const other = await c.post('/auth/login', { identifier: reg.email, password: STRONG_PASSWORD, device: device('ios') });
    await c.post('/auth/refresh', { refreshToken: reg.refresh });
    await new Promise((r) => setTimeout(r, 2300));
    await c.post('/auth/refresh', { refreshToken: reg.refresh });
    expect((await c.get('/auth/me', other.data.tokens.accessToken)).status).toBe(200);
  });

  it('rejects unknown, malformed, expired and revoked refresh tokens', async () => {
    const c = new Client(ctx);
    expect((await c.post('/auth/refresh', { refreshToken: 'x'.repeat(43) })).status).toBe(401);
    expect((await c.post('/auth/refresh', { refreshToken: 'short' })).status).toBe(401);
    expect((await c.post('/auth/refresh', {})).status).toBe(401);
    const reg = await registerCustomer(c);
    await ctx.ds.query(`UPDATE refresh_tokens SET issued_at = now() - interval '2 days', created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE session_id=$1`, [sidOf(reg.access)]);
    expect((await c.post('/auth/refresh', { refreshToken: reg.refresh })).status).toBe(401);
    const reg2 = await registerCustomer(c);
    await ctx.ds.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE session_id=$1`, [sidOf(reg2.access)]);
    expect((await c.post('/auth/refresh', { refreshToken: reg2.refresh })).status).toBe(401);
    const reg3 = await registerCustomer(c);
    await ctx.ds.query(`UPDATE user_sessions SET created_at = now() - interval '40 days', expires_at = now() - interval '1 day' WHERE id=$1`, [sidOf(reg3.access)]);
    expect((await c.post('/auth/refresh', { refreshToken: reg3.refresh })).status).toBe(401);
  });

  it('refuses to refresh for a suspended account', async () => {
    const reg = await registerCustomer(new Client(ctx));
    await ctx.ds.query(`UPDATE users SET status='suspended' WHERE id=$1`, [reg.userId]);
    expect((await new Client(ctx).post('/auth/refresh', { refreshToken: reg.refresh })).status).toBe(401);
  });

  it('rolls the whole rotation back when a step fails (old token stays valid, no orphan successor)', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const redis = ctx.app.get(RedisService).getClient();
    const spy = jest.spyOn(redis, 'set').mockRejectedValueOnce(new Error('redis down'));
    const failed = await c.post('/auth/refresh', { refreshToken: reg.refresh });
    spy.mockRestore();
    expect(failed.status).toBeGreaterThanOrEqual(500);
    const rows = await ctx.ds.query(`SELECT used_at FROM refresh_tokens WHERE session_id=$1`, [sidOf(reg.access)]);
    expect(rows).toHaveLength(1);
    expect(rows[0].used_at).toBeNull();
    expect((await c.post('/auth/refresh', { refreshToken: reg.refresh })).status).toBe(200);
  });

  it('web clients receive the refresh token only as an HttpOnly cookie and must pass the CSRF checks', async () => {
    const c = new Client(ctx);
    const email = uniqueEmail('web');
    const r = await c.post('/auth/customer/register', { displayName: 'W', email, password: STRONG_PASSWORD, device: device('web') });
    expect(r.status).toBe(201);
    expect(r.data.tokens.refreshToken).toBeUndefined();
    const cookie = String(r.headers['set-cookie']);
    expect(cookie).toMatch(/^sb_rt=[A-Za-z0-9_-]{43}; Path=\/v1\/auth; HttpOnly; SameSite=Strict/);
    const raw = /sb_rt=([^;]+)/.exec(cookie)![1];
    const send = (headers: Record<string, string>) => c.call('POST', '/auth/refresh', { body: {}, headers: { cookie: `sb_rt=${raw}`, ...headers } });
    expect((await send({})).status).toBe(403); // no CSRF header, no origin
    expect((await send({ 'x-csrf-protection': '1' })).status).toBe(403); // no origin
    expect((await send({ 'x-csrf-protection': '1', origin: 'https://evil.example' })).status).toBe(403);
    const ok = await send({ 'x-csrf-protection': '1', origin: 'https://admin.example.test' });
    expect(ok.status).toBe(200);
    expect(ok.data.tokens.refreshToken).toBeUndefined();
    expect(String(ok.headers['set-cookie'])).toMatch(/^sb_rt=/);
  });
});

describe('Sessions, logout and revocation', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  it('lists only my active sessions with current marker and sanitised device metadata', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c, { device: { deviceId: 'dev-ABC_123', deviceName: 'Pixel\u0000\n8 <script>', platform: 'android' } });
    const second = await c.post('/auth/login', { identifier: reg.email, password: reg.password, device: device('ios') });
    const list = await c.get('/auth/sessions', second.data.tokens.accessToken);
    expect(list.status).toBe(200);
    expect(list.data).toHaveLength(2);
    expect(list.data.filter((s: any) => s.current)).toHaveLength(1);
    const first = list.data.find((s: any) => !s.current);
    expect(first.deviceName).not.toMatch(/[\u0000\n]/);
    expect(first).not.toHaveProperty('refreshTokenFamilyId');
    expect((await c.get('/auth/sessions/current', second.data.tokens.accessToken)).data.current).toBe(true);
  });

  it('validates device metadata strictly: malformed deviceId is rejected; deviceId is informational, not proof', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const bad = await c.post('/auth/login', { identifier: reg.email, password: reg.password, device: { platform: 'web', deviceId: 'bad id with spaces' } });
    expect(bad.status).toBe(400);
    const ok = await c.post('/auth/login', { identifier: reg.email, password: reg.password, device: { platform: 'web' } });
    expect((await c.get('/auth/sessions/current', ok.data.tokens.accessToken)).data.deviceId).toBeNull();
  });

  it('a user cannot see or revoke another user\'s session (404, nothing changes)', async () => {
    const a = await registerCustomer(new Client(ctx));
    const b = await registerCustomer(new Client(ctx));
    const victim = sidOf(a.access);
    const c = new Client(ctx);
    expect((await c.del(`/auth/sessions/${victim}`, b.access)).status).toBe(404);
    expect((await c.get('/auth/sessions', b.access)).data.map((s: any) => s.id)).not.toContain(victim);
    expect((await c.get('/auth/me', a.access)).status).toBe(200);
  });

  it('revoking a session kills its access token and refresh token at once', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const other = await c.post('/auth/login', { identifier: reg.email, password: reg.password });
    const otherSid = sidOf(other.data.tokens.accessToken);
    expect((await c.del(`/auth/sessions/${otherSid}`, reg.access)).data.revoked).toBe(1);
    expect((await c.get('/auth/me', other.data.tokens.accessToken)).status).toBe(401);
    expect((await c.post('/auth/refresh', { refreshToken: other.data.tokens.refreshToken })).status).toBe(401);
    expect((await c.del(`/auth/sessions/${otherSid}`, reg.access)).data.revoked).toBe(0); // idempotent
    expect((await c.get('/auth/me', reg.access)).status).toBe(200);
  });

  it('revokes all other sessions but keeps the current one', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const s2 = await c.post('/auth/login', { identifier: reg.email, password: reg.password });
    const s3 = await c.post('/auth/login', { identifier: reg.email, password: reg.password });
    const r = await c.del('/auth/sessions/others', s3.data.tokens.accessToken);
    expect(r.data.revoked).toBe(2);
    expect((await c.get('/auth/me', s3.data.tokens.accessToken)).status).toBe(200);
    expect((await c.get('/auth/me', s2.data.tokens.accessToken)).status).toBe(401);
    expect((await c.get('/auth/me', reg.access)).status).toBe(401);
  });

  it('logout is idempotent, revokes server-side, works with only a refresh token, and blocks refresh', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const one = await c.post('/auth/logout', {}, reg.access);
    expect(one.status).toBe(200);
    expect((await c.post('/auth/logout', {}, reg.access)).status).toBe(200);
    expect((await c.post('/auth/refresh', { refreshToken: reg.refresh })).status).toBe(401);
    const reg2 = await registerCustomer(c);
    expect((await c.post('/auth/logout', { refreshToken: reg2.refresh })).status).toBe(200); // expired access token scenario
    expect((await c.get('/auth/me', reg2.access)).status).toBe(401);
    expect((await c.post('/auth/logout', {})).status).toBe(200); // nothing to identify: still idempotent
    expect((await ctx.ds.query(`SELECT count(*)::int n FROM authentication_events WHERE user_id=$1 AND event_type='logout'`, [reg.userId]))[0].n).toBe(1);
  });

  it('logout-all revokes every session and its refresh tokens', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const s2 = await c.post('/auth/login', { identifier: reg.email, password: reg.password });
    expect((await c.post('/auth/logout-all', {}, reg.access)).status).toBe(200);
    expect((await c.get('/auth/me', s2.data.tokens.accessToken)).status).toBe(401);
    expect((await c.post('/auth/refresh', { refreshToken: s2.data.tokens.refreshToken })).status).toBe(401);
    expect((await c.post('/auth/logout-all')).status).toBe(401);
  });

  it('a revoked session cannot obtain new access tokens', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    await ctx.ds.query(`UPDATE user_sessions SET revoked_at=now(), revoked_reason='admin_revoked' WHERE id=$1`, [sidOf(reg.access)]);
    expect((await c.post('/auth/refresh', { refreshToken: reg.refresh })).status).toBe(401);
  });

  it('session activity is written at most once per interval (not on every request)', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const sid = sidOf(reg.access);
    const before = (await ctx.ds.query(`SELECT last_activity_at FROM user_sessions WHERE id=$1`, [sid]))[0].last_activity_at;
    for (let i = 0; i < 5; i++) await c.get('/auth/me', reg.access);
    const after = (await ctx.ds.query(`SELECT last_activity_at FROM user_sessions WHERE id=$1`, [sid]))[0].last_activity_at;
    expect(new Date(after).getTime()).toBe(new Date(before).getTime());
  });
});
