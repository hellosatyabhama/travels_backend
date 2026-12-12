import { Client, TestCtx, createAuthApp, registerCustomer, uniqueMobile, device } from '../support/auth-app';
import { CustomerAuditService } from '../../src/modules/customers/customer-audit.service';
import { setStepUp, staffToken } from './support';

const ageSession = (ctx: TestCtx, userId: string) => ctx.ds.query(`UPDATE user_sessions SET created_at = now() - interval '2 hours', step_up_verified_at = NULL WHERE user_id = $1`, [userId]);

describe('administrative customer management', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  it('denies by default: anonymous, customers; permission-based for staff', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const cid = (await c.get('/me', reg.access)).data.customerId;
    expect((await c.get('/admin/customers')).status).toBe(401);
    expect((await c.get('/admin/customers', reg.access)).status).toBe(403);
    expect((await c.get(`/admin/customers/${cid}`, reg.access)).status).toBe(403);
    expect((await c.call('PATCH', `/admin/customers/${cid}/status`, { token: reg.access, body: { status: 'suspended', reason: 'self service?' } })).status).toBe(403);
    const support = await staffToken(ctx, 'SUPPORT');
    expect((await c.get('/admin/customers', support.access)).status).toBe(200);
    expect((await c.get(`/admin/customers/${cid}`, support.access)).status).toBe(200);
    expect((await c.call('PATCH', `/admin/customers/${cid}/status`, { token: support.access, body: { status: 'suspended', reason: 'support cannot do this' } })).status).toBe(403);
    const dispatcher = await staffToken(ctx, 'DISPATCHER');
    expect((await c.get('/admin/customers', dispatcher.access)).status).toBe(403);
  });

  it('search, filters, masking, deterministic sorting and bounded pagination', async () => {
    const c = new Client(ctx); const tag = `zq${Math.floor(Math.random() * 1e6)}`;
    const made = [] as Awaited<ReturnType<typeof registerCustomer>>[];
    for (let i = 0; i < 5; i++) made.push(await registerCustomer(c, { displayName: `${tag} Person ${i}`, mobile: uniqueMobile() }));
    await ctx.ds.query(`UPDATE users SET email_verified_at = now() WHERE id = $1`, [made[0].userId]);
    await ctx.ds.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [made[1].userId]);
    const s = await staffToken(ctx, 'ADMIN');
    const list = await c.get(`/admin/customers?q=${tag}&limit=2&page=1&sortBy=displayName&sortOrder=asc`, s.access);
    expect(list.status).toBe(200);
    expect(list.data.pagination).toMatchObject({ page: 1, limit: 2, total: 5, totalPages: 3, hasNextPage: true });
    expect(list.data.items.map((i: any) => i.displayName)).toEqual([`${tag} Person 0`, `${tag} Person 1`]);
    expect((await c.get(`/admin/customers?q=${tag}&limit=2&page=3&sortBy=displayName&sortOrder=asc`, s.access)).data.items.map((i: any) => i.displayName)).toEqual([`${tag} Person 4`]);
    const seen = new Set<string>();
    for (const page of [1, 2, 3]) for (const i of (await c.get(`/admin/customers?q=${tag}&limit=2&page=${page}&sortBy=status`, s.access)).data.items) seen.add(i.customerId);
    expect(seen.size).toBe(5);
    expect(list.data.items[0].email).toMatch(/^.\*\*\*@/);
    expect(list.data.items[0].mobile).toMatch(/\*{6}/);
    expect(JSON.stringify(list.body)).not.toContain(made[0].email);
    expect((await c.get(`/admin/customers?q=${tag}&status=suspended`, s.access)).data.pagination.total).toBe(1);
    expect((await c.get(`/admin/customers?q=${tag}&emailVerified=true`, s.access)).data.pagination.total).toBe(1);
    expect((await c.get(`/admin/customers?q=${tag}&emailVerified=false`, s.access)).data.pagination.total).toBe(4);
    expect((await c.get(`/admin/customers?q=${encodeURIComponent(made[2].email.slice(0, 14))}`, s.access)).data.items.map((i: any) => i.customerId)).toContain((await c.get('/me', made[2].access)).data.customerId);
    const mob = (await ctx.ds.query(`SELECT mobile_e164 FROM users WHERE id = $1`, [made[3].userId]))[0].mobile_e164;
    expect((await c.get(`/admin/customers?q=${encodeURIComponent(mob)}`, s.access)).data.items).toHaveLength(1);
    expect((await c.get(`/admin/customers?q=${tag}&createdFrom=2999-01-01T00:00:00Z`, s.access)).data.pagination.total).toBe(0);
    expect((await c.get(`/admin/customers?q=${tag}&createdFrom=2000-01-01T00:00:00Z&createdTo=2999-01-01T00:00:00Z`, s.access)).data.pagination.total).toBe(5);
    expect((await c.get(`/admin/customers?createdFrom=2999-01-01T00:00:00Z&createdTo=2000-01-01T00:00:00Z`, s.access)).status).toBe(400);
  });

  it('rejects bad queries and resists SQL injection', async () => {
    const c = new Client(ctx); const s = await staffToken(ctx, 'ADMIN');
    for (const qs of ['limit=101', 'limit=0', 'page=0', 'limit=abc', 'sortBy=password_hash', 'sortBy=createdAt;DROP TABLE users', 'sortOrder=sideways', 'status=hacked', 'emailVerified=maybe', 'createdFrom=yesterday', 'q=ab', `q=${'x'.repeat(101)}`, 'unknown=1'])
      expect([qs, (await c.get(`/admin/customers?${qs}`, s.access)).status]).toEqual([qs, 400]);
    for (const q of ["' OR '1'='1", "'; DROP TABLE users; --", '%%%', '___', '\\\\\\', 'a@b.c%', "x' UNION SELECT password_hash FROM user_credentials --"]) {
      const r = await c.get(`/admin/customers?q=${encodeURIComponent(q)}`, s.access);
      expect([q, r.status]).toEqual([q, 200]);
      expect(r.data.items).toEqual([]);
    }
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM users`))[0].n).toBeGreaterThan(0);
  });

  it('detail shows full contact data, excludes secrets, and audits the access', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c, { mobile: uniqueMobile() });
    const cid = (await c.get('/me', reg.access)).data.customerId;
    const s = await staffToken(ctx, 'SUPPORT');
    const d = await c.get(`/admin/customers/${cid}`, s.access);
    expect(d.status).toBe(200);
    expect(d.data).toMatchObject({ customerId: cid, userId: reg.userId, email: reg.email, accountStatus: 'active', savedAddressCount: 0, hasProfilePicture: false, deletionRequested: false });
    expect(JSON.stringify(d.body)).not.toMatch(/password|hash|argon|secret|totp|token|storage|alternate/i);
    const a = await ctx.ds.query(`SELECT actor_user_id FROM audit_logs WHERE action = 'customer.viewed' AND entity_id = $1`, [cid]);
    expect(a).toHaveLength(1); expect(a[0].actor_user_id).toBe(s.staff.userId);
    expect((await c.get('/admin/customers/00000000-0000-4000-8000-000000000000', s.access)).status).toBe(404);
    expect((await c.get('/admin/customers/not-a-uuid', s.access)).status).toBe(400);
  });

  it('status changes: reason, valid transitions, session revocation, history, audit, event; no privilege or verification side doors', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const cid = (await c.get('/me', reg.access)).data.customerId;
    const s = await staffToken(ctx, 'ADMIN');
    const patch = (body: unknown, id = cid) => c.call('PATCH', `/admin/customers/${id}/status`, { token: s.access, body });
    expect((await patch({ status: 'suspended' })).status).toBe(400);
    expect((await patch({ status: 'suspended', reason: 'abc' })).status).toBe(400);
    expect((await patch({ status: 'deleted', reason: 'not an allowed status' })).status).toBe(400);
    expect((await patch({ status: 'suspended', reason: 'valid reason', roles: ['SUPER_ADMIN'] })).status).toBe(400);
    expect((await patch({ status: 'active', reason: 'valid reason', emailVerified: true })).status).toBe(400);
    expect((await patch({ status: 'suspended', reason: 'valid reason' }, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
    const ok = await patch({ status: 'suspended', reason: 'Chargeback investigation 4821' });
    expect(ok.status).toBe(200); expect(ok.data).toMatchObject({ previousStatus: 'active', status: 'suspended', changed: true, sessionsRevoked: 1 });
    expect((await c.get('/me', reg.access)).status).toBe(401);
    expect((await c.post('/auth/login', { identifier: reg.email, password: reg.password, device: device() })).status).toBe(403);
    expect((await patch({ status: 'suspended', reason: 'repeat call is a no-op' })).data.changed).toBe(false);
    expect((await ctx.ds.query(`SELECT profile_status FROM customer_profiles WHERE id = $1`, [cid]))[0].profile_status).toBe('restricted');
    expect((await patch({ status: 'disabled', reason: 'Escalated to closure' })).data.status).toBe('disabled');
    expect((await patch({ status: 'suspended', reason: 'invalid transition' })).status).toBe(409);
    expect((await patch({ status: 'active', reason: 'Resolved, reinstating' })).data).toMatchObject({ status: 'active', sessionsRevoked: 0 });
    expect((await c.post('/auth/login', { identifier: reg.email, password: reg.password, device: device() })).status).toBe(200);
    const hist = await ctx.ds.query(`SELECT from_status, to_status, changed_by FROM customer_status_history WHERE customer_id = $1 ORDER BY occurred_at`, [cid]);
    expect(hist.map((h: any) => `${h.from_status}>${h.to_status}`)).toEqual(['active>suspended', 'suspended>disabled', 'disabled>active']);
    expect(hist.every((h: any) => h.changed_by === s.staff.userId)).toBe(true);
    const audit = await ctx.ds.query(`SELECT actor_roles, reason FROM audit_logs WHERE action = 'customer.status.changed' AND entity_id = $1 ORDER BY occurred_at`, [cid]);
    expect(audit).toHaveLength(3); expect(audit[0].actor_roles).toEqual(['ADMIN']); expect(audit[0].reason).toBe('Chargeback investigation 4821');
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM outbox_events WHERE event_type = 'customer.status.changed' AND aggregate_id = $1`, [cid]))[0].n).toBe(3);
    expect((await ctx.ds.query(`SELECT email_verified_at, mobile_verified_at FROM users WHERE id = $1`, [reg.userId]))[0]).toEqual({ email_verified_at: null, mobile_verified_at: null });
    expect((await ctx.ds.query(`SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1`, [reg.userId])).map((r: any) => r.code)).toEqual(['CUSTOMER']);
  });

  it('status change requires recent step-up authentication', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const cid = (await c.get('/me', reg.access)).data.customerId;
    const s = await staffToken(ctx, 'ADMIN');
    await ageSession(ctx, s.staff.userId);
    const r = await c.call('PATCH', `/admin/customers/${cid}/status`, { token: s.access, body: { status: 'suspended', reason: 'needs step-up first' } });
    expect(r.status).toBe(403); expect(r.body.error.code).toBe('STEP_UP_REQUIRED');
    expect((await ctx.ds.query(`SELECT status FROM users WHERE id = $1`, [reg.userId]))[0].status).toBe('active');
    await setStepUp(ctx, s.staff.userId);
    expect((await c.call('PATCH', `/admin/customers/${cid}/status`, { token: s.access, body: { status: 'suspended', reason: 'now it is fresh' } })).status).toBe(200);
  });

  it('a failing audit write rolls the status change back', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const cid = (await c.get('/me', reg.access)).data.customerId;
    const s = await staffToken(ctx, 'ADMIN');
    const spy = jest.spyOn(ctx.app.get(CustomerAuditService), 'record').mockRejectedValueOnce(new Error('boom'));
    expect((await c.call('PATCH', `/admin/customers/${cid}/status`, { token: s.access, body: { status: 'suspended', reason: 'will roll back' } })).status).toBe(500);
    spy.mockRestore();
    expect((await ctx.ds.query(`SELECT status FROM users WHERE id = $1`, [reg.userId]))[0].status).toBe('active');
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM customer_status_history WHERE customer_id = $1`, [cid]))[0].n).toBe(0);
    expect((await c.get('/me', reg.access)).status).toBe(200);
  });
});
