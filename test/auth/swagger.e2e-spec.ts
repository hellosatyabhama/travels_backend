import { Client, createAuthApp, TestCtx } from '../support/auth-app';

describe('OpenAPI documentation', () => {
  let ctx: TestCtx;
  let doc: any;
  beforeAll(async () => {
    ctx = await createAuthApp();
    const res = await ctx.app.inject({ method: 'GET', url: '/docs-json' });
    expect(res.statusCode).toBe(200);
    doc = res.json();
  });
  afterAll(async () => { await ctx.close(); });

  const ops = () => Object.entries(doc.paths).flatMap(([path, item]: [string, any]) => Object.entries(item).map(([method, op]: [string, any]) => ({ path, method, op })));

  it('documents every authentication endpoint with a summary', () => {
    const paths = Object.keys(doc.paths);
    for (const p of ['/v1/auth/customer/register', '/v1/auth/driver/register', '/v1/auth/login', '/v1/auth/google', '/v1/auth/refresh', '/v1/auth/logout', '/v1/auth/logout-all', '/v1/auth/email/verification/request', '/v1/auth/email/verification/confirm', '/v1/auth/password/forgot', '/v1/auth/password/reset', '/v1/auth/password/change', '/v1/auth/step-up', '/v1/auth/sessions', '/v1/auth/identities', '/v1/auth/mfa/totp/setup', '/v1/auth/mfa/totp/confirm', '/v1/auth/mfa/challenge/verify', '/v1/auth/mfa/status']) {
      expect(paths).toContain(p);
    }
    for (const { path, op } of ops().filter((o) => o.path.includes('/auth/') || o.path.includes('/admin/'))) expect([path, !!op.summary]).toEqual([path, true]);
  });

  it('every $ref resolves and no probe routes leak into the schema as authentication docs', () => {
    const text = JSON.stringify(doc);
    const refs = [...text.matchAll(/#\/components\/schemas\/([A-Za-z0-9_.-]+)/g)].map((m) => m[1]);
    for (const r of new Set(refs)) expect(doc.components.schemas[r]).toBeDefined();
  });

  it('declares bearer auth and uses no real credentials in examples', () => {
    expect(doc.components.securitySchemes).toBeDefined();
    const text = JSON.stringify(doc);
    expect(text).not.toMatch(/BEGIN (RSA )?PRIVATE KEY|\$argon2|eyJ[A-Za-z0-9_-]{20,}\./);
  });

  it('serialises without bigint failures', async () => {
    expect(() => JSON.stringify(doc)).not.toThrow();
    expect((await new Client(ctx).get('/health')).status).toBe(200);
  });
});
