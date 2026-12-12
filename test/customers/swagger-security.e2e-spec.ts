import { Client, createAuthApp, registerCustomer, TestCtx } from '../support/auth-app';
import { staffToken } from './support';

const ROUTES: [string, string][] = [
  ['get', '/v1/me'], ['patch', '/v1/me'], ['post', '/v1/me/profile-picture'], ['get', '/v1/me/profile-picture'], ['delete', '/v1/me/profile-picture'],
  ['get', '/v1/me/addresses'], ['post', '/v1/me/addresses'], ['get', '/v1/me/addresses/{addressId}'], ['patch', '/v1/me/addresses/{addressId}'], ['delete', '/v1/me/addresses/{addressId}'], ['patch', '/v1/me/addresses/{addressId}/default'],
  ['get', '/v1/me/preferences'], ['patch', '/v1/me/preferences'], ['get', '/v1/me/privacy'], ['patch', '/v1/me/privacy'],
  ['get', '/v1/me/emergency-contacts'], ['post', '/v1/me/emergency-contacts'], ['patch', '/v1/me/emergency-contacts/{contactId}'], ['delete', '/v1/me/emergency-contacts/{contactId}'],
  ['get', '/v1/me/consents'], ['post', '/v1/me/consents'], ['post', '/v1/me/consents/{consentId}/withdraw'], ['get', '/v1/me/legal-acceptances'], ['post', '/v1/me/legal-acceptances'],
  ['get', '/v1/public/legal-documents'], ['get', '/v1/public/legal-documents/{type}'],
  ['post', '/v1/me/deactivate'], ['post', '/v1/me/deletion-request'], ['get', '/v1/me/deletion-request'], ['delete', '/v1/me/deletion-request'],
  ['get', '/v1/admin/customers'], ['get', '/v1/admin/customers/{customerId}'], ['patch', '/v1/admin/customers/{customerId}/status'],
];

describe('customer API documentation and cross-cutting security', () => {
  let ctx: TestCtx; let doc: any;
  beforeAll(async () => { ctx = await createAuthApp(); doc = (await ctx.app.inject({ method: 'GET', url: '/docs-json' })).json(); });
  afterAll(async () => { await ctx.close(); });

  it('documents every customer endpoint with summary, description, tags and typed responses', () => {
    for (const [m, p] of ROUTES) {
      const op = doc.paths[p]?.[m];
      expect([p, m, !!op]).toEqual([p, m, true]);
      expect([p, m, !!op.summary]).toEqual([p, m, true]);
      expect(op.tags?.length).toBeGreaterThan(0);
      const ok = op.responses['200'] ?? op.responses['201'];
      if (!(p.endsWith('/profile-picture') && m === 'get')) expect([p, m, JSON.stringify(ok?.content ?? {})]).not.toEqual([p, m, '{}']);
    }
    for (const [m, p] of ROUTES.filter(([, p]) => p.startsWith('/v1/me') || p.startsWith('/v1/admin'))) expect([p, m, JSON.stringify(doc.paths[p][m].security ?? [])]).not.toEqual([p, m, '[]']);
    const text = JSON.stringify(doc);
    for (const r of new Set([...text.matchAll(/#\/components\/schemas\/([A-Za-z0-9_.-]+)/g)].map((m) => m[1]))) expect(doc.components.schemas[r]).toBeDefined();
    expect(doc.paths['/v1/me/profile-picture'].post.requestBody.content['multipart/form-data']).toBeDefined();
  });

  it('every /me and /admin route rejects anonymous callers (deny by default)', async () => {
    const c = new Client(ctx);
    const id = '00000000-0000-4000-8000-000000000000';
    for (const [m, p] of ROUTES.filter(([, p]) => !p.startsWith('/v1/public'))) {
      const url = p.replace('/v1', '').replace(/\{[a-zA-Z]+\}/g, id).replace('{type}', 'privacy_policy');
      const r = await c.call(m.toUpperCase() as 'GET', url, { body: ['get', 'delete'].includes(m) ? undefined : {} });
      expect([m, p, r.status]).toEqual([m, p, 401]);
    }
    expect((await c.get('/public/legal-documents')).status).toBe(200); // explicitly public
  });

  it('responses never carry credentials, hashes, tokens or private storage details', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const s = await staffToken(ctx, 'SUPER_ADMIN');
    const cid = (await c.get('/me', reg.access)).data.customerId;
    const bodies = [
      await c.get('/me', reg.access), await c.get('/me/addresses', reg.access), await c.get('/me/preferences', reg.access), await c.get('/me/privacy', reg.access),
      await c.get('/me/consents', reg.access), await c.get('/admin/customers', s.access), await c.get(`/admin/customers/${cid}`, s.access),
    ].map((r) => JSON.stringify(r.body));
    for (const b of bodies) expect(b).not.toMatch(/argon2|password_hash|passwordHash|\$argon|refresh_?token|totp|secret|storage_key|storageKey|BEGIN .*KEY/i);
  });

  it('request correlation ids are present and error bodies stay generic', async () => {
    const c = new Client(ctx);
    const r = await c.get('/me/addresses/not-a-uuid', (await registerCustomer(c)).access);
    expect(r.body.meta.requestId).toBeTruthy();
    expect(JSON.stringify(r.body)).not.toMatch(/SELECT|constraint|stack|at .*\.ts/);
  });

  it('a malformed or oversized JSON body is rejected without side effects', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const bad = await ctx.app.inject({ method: 'PATCH', url: '/v1/me', headers: { authorization: `Bearer ${reg.access}`, 'content-type': 'application/json', 'x-forwarded-for': c.ip }, payload: '{"displayName":' });
    expect(bad.statusCode).toBe(400);
    const big = await ctx.app.inject({ method: 'PATCH', url: '/v1/me', headers: { authorization: `Bearer ${reg.access}`, 'content-type': 'application/json', 'x-forwarded-for': c.ip }, payload: JSON.stringify({ displayName: 'x'.repeat(5 * 1024 * 1024) }) });
    expect([400, 413]).toContain(big.statusCode);
    expect((await c.get('/me', reg.access)).data.displayName).toBe('Test Customer');
  });

  it('customer self-service routes are rate limited per caller', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const codes: number[] = [];
    for (let i = 0; i < 8; i++) codes.push((await c.post('/me/deactivate', { confirmation: 'x' }, reg.access)).status);
    expect(codes).toContain(429);
  });
});
