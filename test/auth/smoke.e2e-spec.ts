import { createAuthApp, TestCtx, Client, registerCustomer } from '../support/auth-app';

describe('auth smoke', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  it('registers a customer and calls /auth/me', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    expect(reg.r.status).toBe(201);
    const me = await c.get('/auth/me', reg.access);
    expect(me.status).toBe(200);
    expect(me.data.accountType).toBe('customer');
  });
});
