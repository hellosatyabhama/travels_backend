import { Client, TestCtx, createAuthApp, registerCustomer, registerDriver, uniqueEmail, uniqueMobile } from '../support/auth-app';
import { setStepUp, staffToken } from './support';

describe('customer profile, preferences and privacy', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  it('requires authentication and the customer permission; drivers and staff are refused', async () => {
    const c = new Client(ctx);
    expect((await c.get('/me')).status).toBe(401);
    expect((await c.get('/me', 'not-a-token')).status).toBe(401);
    const drv = await registerDriver(c);
    const r = await c.get('/me', drv.access);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('CUSTOMER_PROFILE_REQUIRED');
    const staff = await staffToken(ctx, 'SUPPORT');
    expect((await c.get('/me', staff.access)).status).toBe(403);
  });

  it('returns the profile with identity + customer data and no credentials or internals', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c, { mobile: uniqueMobile() });
    const r = await c.get('/me', reg.access);
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ userId: reg.userId, email: reg.email, emailVerified: false, mobileVerified: false, accountStatus: 'active', profileStatus: 'active', language: 'en', profilePicture: { available: false } });
    const text = JSON.stringify(r.body);
    expect(text).not.toMatch(/password|hash|argon|storage_key|storageKey|refresh|secret|profile_photo_file_id|deletedAt/i);
  });

  it('has exactly one profile per customer (registration is atomic) and never duplicates it', async () => {
    const reg = await registerCustomer(new Client(ctx));
    const rows = await ctx.ds.query(`SELECT count(*)::int AS n FROM customer_profiles WHERE user_id = $1`, [reg.userId]);
    expect(rows[0].n).toBe(1);
    await ctx.ds.query(`DELETE FROM customer_profiles WHERE user_id = $1`, [reg.userId]); // simulate an inconsistent account
    const c = new Client(ctx);
    expect((await c.get('/me', reg.access)).status).toBe(200); // repaired, idempotent
    expect((await c.get('/me', reg.access)).status).toBe(200);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM customer_profiles WHERE user_id = $1`, [reg.userId]))[0].n).toBe(1);
  });

  it('updates allow-listed fields, normalises input, audits, and moves updatedAt', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const before = (await c.get('/me', reg.access)).data;
    const r = await c.call('PATCH', '/me', { token: reg.access, body: { displayName: '  Asha   Verma \u0000 ', dateOfBirth: '1990-04-21', alternateContactName: 'Ravi', alternateContactPhone: '98765 43211', timezone: 'Asia/Kolkata' } });
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ displayName: 'Asha Verma', dateOfBirth: '1990-04-21', alternateContactName: 'Ravi', alternateContactPhone: '+919876543211' });
    expect(new Date(r.data.updatedAt).getTime()).toBeGreaterThanOrEqual(new Date(before.updatedAt).getTime());
    const audit = await ctx.ds.query(`SELECT action, after_values, actor_user_id FROM audit_logs WHERE action = 'customer.profile.updated' AND entity_id = $1`, [r.data.customerId]);
    expect(audit).toHaveLength(1);
    expect(audit[0].actor_user_id).toBe(reg.userId);
    expect(JSON.stringify(audit[0].after_values)).not.toMatch(/Asha|9876|1990/); // field names only, never personal values
    const cleared = await c.call('PATCH', '/me', { token: reg.access, body: { dateOfBirth: null, alternateContactName: null, alternateContactPhone: null } });
    expect(cleared.data).toMatchObject({ dateOfBirth: null, alternateContactName: null, alternateContactPhone: null });
  });

  it('rejects invalid input and empty updates', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const bad = async (body: unknown) => (await c.call('PATCH', '/me', { token: reg.access, body })).status;
    expect(await bad({})).toBe(400);
    expect(await bad({ displayName: '' })).toBe(400);
    expect(await bad({ displayName: 'x'.repeat(151) })).toBe(400);
    expect(await bad({ dateOfBirth: '2999-01-01' })).toBe(400);
    expect(await bad({ dateOfBirth: '1990-02-31' })).toBe(400);
    expect(await bad({ dateOfBirth: '1800-01-01' })).toBe(400);
    expect(await bad({ alternateContactPhone: 'abc' })).toBe(400);
    expect(await bad({ timezone: 'Mars/Phobos' })).toBe(400);
    expect(await bad({ displayName: 123 })).toBe(400);
    expect(await bad({ displayName: null })).toBe(400);
    expect(await bad({ displayName: '   ' })).toBe(400);
  });

  it('blocks mass assignment: roles, status, verification, ids, contact identifiers', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    const attacks = [
      { roles: ['SUPER_ADMIN'] }, { permissions: ['users:assign_roles'] }, { accountStatus: 'active' }, { status: 'active' }, { profileStatus: 'active' },
      { emailVerified: true }, { emailVerifiedAt: new Date().toISOString() }, { mobileVerified: true }, { email: uniqueEmail('x') }, { mobile: uniqueMobile() },
      { userId: reg.userId }, { customerId: reg.userId }, { password: 'x'.repeat(20) }, { marketingOptIn: true }, { accountType: 'staff' }, { displayName: 'ok', isAdmin: true },
    ];
    for (const body of attacks) expect((await c.call('PATCH', '/me', { token: reg.access, body })).status).toBe(400);
    const u = (await ctx.ds.query(`SELECT account_type, status, email, email_verified_at, mobile_verified_at FROM users WHERE id = $1`, [reg.userId]))[0];
    expect(u).toMatchObject({ account_type: 'customer', status: 'active', email: reg.email, email_verified_at: null, mobile_verified_at: null });
    expect(await ctx.ds.query(`SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 AND r.code <> 'CUSTOMER'`, [reg.userId])).toHaveLength(0);
  });

  it('isolates customers: each token only ever sees its own profile', async () => {
    const a = await registerCustomer(new Client(ctx)); const b = await registerCustomer(new Client(ctx));
    const c = new Client(ctx);
    await c.call('PATCH', '/me', { token: a.access, body: { displayName: 'Alpha Person' } });
    expect((await c.get('/me', b.access)).data.displayName).not.toBe('Alpha Person');
    expect((await c.get('/me', b.access)).data.userId).toBe(b.userId);
  });

  it('refuses suspended and disabled accounts (account status enforced)', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    await ctx.ds.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [reg.userId]);
    expect((await c.get('/me', reg.access)).status).toBe(403);
    await ctx.ds.query(`UPDATE users SET status = 'active' WHERE id = $1`, [reg.userId]);
  });

  it('preferences: defaults, validation, update, and no arbitrary JSON', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    expect((await c.get('/me/preferences', reg.access)).data).toEqual({ language: 'en', defaultTripType: null });
    const r = await c.call('PATCH', '/me/preferences', { token: reg.access, body: { language: 'hi', defaultTripType: 'airport_transfer' } });
    expect(r.data).toEqual({ language: 'hi', defaultTripType: 'airport_transfer' });
    expect((await ctx.ds.query(`SELECT preferred_language FROM users WHERE id = $1`, [reg.userId]))[0].preferred_language).toBe('hi');
    for (const body of [{ language: 'English' }, { language: 'hi_IN' }, { defaultTripType: 'teleport' }, { vehicleCategory: 'SUV' }, { extra: { a: 1 } }, {}]) {
      expect((await c.call('PATCH', '/me/preferences', { token: reg.access, body })).status).toBe(400);
    }
    expect((await c.call('PATCH', '/me/preferences', { token: reg.access, body: { defaultTripType: null } })).data.defaultTripType).toBeNull();
    expect((await c.get('/me/preferences', registerSecond(await registerCustomer(new Client(ctx)))))).toBeDefined();
  });

  it('privacy: opt-in cannot be flipped on, opt-out is immediate; consent and preferences stay separate', async () => {
    const c = new Client(ctx);
    const reg = await registerCustomer(c);
    expect((await c.get('/me/privacy', reg.access)).data).toMatchObject({ marketingOptIn: false, analyticsOptIn: false, locationSharingOptIn: false });
    const on = await c.call('PATCH', '/me/privacy', { token: reg.access, body: { marketingOptIn: true } });
    expect(on.status).toBe(422);
    expect(on.body.error.code).toBe('MARKETING_CONSENT_REQUIRED');
    expect((await c.call('PATCH', '/me/privacy', { token: reg.access, body: { analyticsOptIn: true, locationSharingOptIn: true } })).data).toMatchObject({ analyticsOptIn: true, locationSharingOptIn: true, marketingOptIn: false });
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM consent_records WHERE user_id = $1`, [reg.userId]))[0].n).toBe(0); // flags are not consent records
    expect((await c.call('PATCH', '/me/privacy', { token: reg.access, body: {} })).status).toBe(400);
    expect((await c.get('/me/privacy', reg.access)).data.transactionalMessagesNote).toMatch(/not affected/i);
  });

  it('staff cannot use the self-service profile; admin status change needs step-up (sanity)', async () => {
    const reg = await registerCustomer(new Client(ctx));
    const s = await staffToken(ctx);
    const c = new Client(ctx);
    const cid = (await c.get('/me', reg.access)).data.customerId;
    await ctx.ds.query(`UPDATE user_sessions SET step_up_verified_at = NULL, created_at = now() - interval '2 hours' WHERE user_id = $1`, [s.staff.userId]);
    expect((await c.call('PATCH', `/admin/customers/${cid}/status`, { token: s.access, body: { status: 'suspended', reason: 'sanity check' } })).status).toBe(403);
    await setStepUp(ctx, s.staff.userId);
    expect((await c.call('PATCH', `/admin/customers/${cid}/status`, { token: s.access, body: { status: 'suspended', reason: 'sanity check' } })).status).toBe(200);
  });
});

function registerSecond(r: { access: string }) { return r.access; }
