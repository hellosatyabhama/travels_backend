import { Client, createAuthApp, createStaff, registerCustomer, registerDriver, STRONG_PASSWORD, TestCtx, uniqueEmail, uniqueMobile, device } from '../support/auth-app';

describe('Registration (customers and drivers)', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  it('registers a customer: CUSTOMER role only, profile created, tokens returned, hash never exposed', async () => {
    const c = new Client(ctx);
    const { r, email, userId } = await registerCustomer(c);
    expect(r.status).toBe(201);
    expect(r.body.success).toBe(true);
    expect(r.data.user.roles).toEqual(['CUSTOMER']);
    expect(r.data.user.emailVerified).toBe(false);
    expect(JSON.stringify(r.body)).not.toMatch(/argon2|password_hash|passwordHash|token_hash/i);
    const rows = await ctx.ds.query(`SELECT account_type, status, provisioning_source FROM users WHERE id = $1`, [userId]);
    expect(rows[0]).toMatchObject({ account_type: 'customer', status: 'active', provisioning_source: 'self_registration' });
    expect((await ctx.ds.query(`SELECT 1 FROM customer_profiles WHERE user_id = $1`, [userId])).length).toBe(1);
    const ids = await ctx.ds.query(`SELECT provider, provider_subject FROM auth_identities WHERE user_id = $1`, [userId]);
    expect(ids).toEqual([{ provider: 'email_password', provider_subject: email }]);
    const cred = (await ctx.ds.query(`SELECT password_hash FROM user_credentials WHERE user_id = $1`, [userId]))[0];
    expect(cred.password_hash.startsWith('$argon2id$')).toBe(true);
    expect(cred.password_hash).not.toContain(STRONG_PASSWORD);
  });

  it('normalises email (case/whitespace) and mobile (national → E.164) and creates both identities', async () => {
    const c = new Client(ctx);
    const email = uniqueEmail('Mixed.Case');
    const national = `9${Math.floor(100000000 + Math.random() * 899999999)}`;
    const r = await c.post('/auth/customer/register', { displayName: 'Dual', email: `  ${email.toUpperCase()} `, mobile: ` ${national.slice(0, 5)} ${national.slice(5)} `, password: STRONG_PASSWORD, device: device() });
    expect(r.status).toBe(201);
    expect(r.data.user.email).toBe(email.toLowerCase());
    expect(r.data.user.mobile).toBe(`+91${national}`);
    expect(r.data.user.mobileVerified).toBe(false);
    const ids = await ctx.ds.query(`SELECT provider FROM auth_identities WHERE user_id = $1 ORDER BY provider`, [r.data.user.id]);
    expect(ids.map((i: any) => i.provider)).toEqual(['email_password', 'mobile_password']);
  });

  it('registers with mobile only (unverified claim, no email verification queued)', async () => {
    const c = new Client(ctx);
    const r = await c.post('/auth/customer/register', { displayName: 'Mobile Only', mobile: uniqueMobile(), password: STRONG_PASSWORD });
    expect(r.status).toBe(201);
    expect(r.data.user.email).toBeNull();
    expect(r.data.user.mobileVerified).toBe(false);
    expect((await ctx.ds.query(`SELECT 1 FROM email_verification_tokens WHERE user_id = $1`, [r.data.user.id])).length).toBe(0);
  });

  it('queues the verification email through the transactional outbox + notification row without storing the token in clear', async () => {
    const c = new Client(ctx);
    const { userId } = await registerCustomer(c);
    const tok = await ctx.ds.query(`SELECT token_hash FROM email_verification_tokens WHERE user_id = $1`, [userId]);
    expect(tok).toHaveLength(1);
    const ob = await ctx.ds.query(`SELECT payload FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'auth.email.email_verification'`, [userId]);
    expect(ob).toHaveLength(1);
    expect(ob[0].payload.tokenCiphertext).toMatch(/^v1\./);
    const n = await ctx.ds.query(`SELECT channel, status, body, data FROM notifications WHERE user_id = $1`, [userId]);
    expect(n[0]).toMatchObject({ channel: 'email', status: 'pending' });
    expect(JSON.stringify(n[0])).not.toContain(tok[0].token_hash);
  });

  it('rejects duplicate email with one generic 409 and no field disclosure; no partial rows', async () => {
    const c = new Client(ctx);
    const first = await registerCustomer(c);
    const dup = await c.post('/auth/customer/register', { displayName: 'Dup', email: first.email, password: STRONG_PASSWORD });
    expect(dup.status).toBe(409);
    expect(dup.body.error.message).toBe('The registration could not be completed with the supplied details.');
    expect(JSON.stringify(dup.body)).not.toMatch(/email/i);
    const count = await ctx.ds.query(`SELECT count(*)::int AS n FROM users WHERE email = $1`, [first.email]);
    expect(count[0].n).toBe(1);
  });

  it('rejects a duplicate mobile number the same way (claim is not proof, no displacement)', async () => {
    const c = new Client(ctx);
    const mobile = uniqueMobile();
    const a = await c.post('/auth/customer/register', { displayName: 'A', mobile, password: STRONG_PASSWORD });
    expect(a.status).toBe(201);
    const b = await c.post('/auth/customer/register', { displayName: 'B', email: uniqueEmail(), mobile, password: STRONG_PASSWORD });
    expect(b.status).toBe(409);
    // the squatter keeps the number; the second registration left nothing behind
    expect((await ctx.ds.query(`SELECT count(*)::int n FROM users WHERE mobile_e164 = $1`, [mobile]))[0].n).toBe(1);
  });

  it.each([
    ['no contact', { displayName: 'X', password: STRONG_PASSWORD }, 400],
    ['bad email', { displayName: 'X', email: 'not-an-email', password: STRONG_PASSWORD }, 400],
    ['bad mobile', { displayName: 'X', mobile: '12', password: STRONG_PASSWORD }, 400],
    ['short password (14)', { displayName: 'X', email: uniqueEmail(), password: 'abcdefghijklmn' }, 422],
    ['common password', { displayName: 'X', email: uniqueEmail(), password: 'passwordpassword' }, 422],
    ['password contains email local part', { displayName: 'X', email: 'maheshwari.k@example.test', password: 'maheshwari.k is great!' }, 422],
    ['missing name', { email: uniqueEmail(), password: STRONG_PASSWORD }, 400],
    ['oversized password field', { displayName: 'X', email: uniqueEmail(), password: 'a'.repeat(2000) }, 400],
    ['too long password (129)', { displayName: 'X', email: uniqueEmail(), password: `${'long passphrase '.repeat(8)}x` }, 422],
  ])('rejects invalid input: %s', async (_n, body, status) => {
    const r = await new Client(ctx).post('/auth/customer/register', body);
    expect(r.status).toBe(status);
    expect(r.body.success).toBe(false);
  });

  it('never accepts roles, permissions, status or approval fields from the client', async () => {
    const c = new Client(ctx);
    for (const extra of [{ role: 'SUPER_ADMIN' }, { roles: ['ADMIN'] }, { permissions: ['users:update'] }, { status: 'active' }, { approvalStatus: 'approved' }, { accountType: 'staff' }]) {
      const r = await c.post('/auth/customer/register', { displayName: 'Evil', email: uniqueEmail(), password: STRONG_PASSWORD, ...extra });
      expect(r.status).toBe(400);
    }
  });

  it('accepts a 64+ character passphrase with spaces and unicode', async () => {
    const pw = 'ཨོཾ मणि पद्मे हूँ — the quick brown fox jumps over the lazy dog 1234567890';
    expect([...pw].length).toBeGreaterThan(64);
    const r = await new Client(ctx).post('/auth/customer/register', { displayName: 'Long', email: uniqueEmail(), password: pw });
    expect(r.status).toBe(201);
    const login = await new Client(ctx).post('/auth/login', { identifier: r.data.user.email, password: pw });
    expect(login.status).toBe(200);
  });

  it('rolls back everything when a consent reference is invalid (transaction atomicity)', async () => {
    const email = uniqueEmail();
    const r = await new Client(ctx).post('/auth/customer/register', { displayName: 'Rollback', email, password: STRONG_PASSWORD, consents: [{ legalDocumentId: '00000000-0000-4000-8000-000000000000' }] });
    expect(r.status).toBe(400);
    expect((await ctx.ds.query(`SELECT 1 FROM users WHERE email = $1`, [email])).length).toBe(0);
    expect((await ctx.ds.query(`SELECT 1 FROM notifications n WHERE n.user_id NOT IN (SELECT id FROM users)`)).length).toBe(0);
  });

  it('records consent only against real published documents', async () => {
    const doc = (await ctx.ds.query(
      `INSERT INTO legal_documents (doc_type, version, title, content, status, effective_from, published_at) VALUES ('terms_and_conditions', $1, 'Terms', 'text', 'published', now() - interval '1 day', now()) RETURNING id`,
      [`t-${Date.now()}`],
    ))[0];
    const r = await new Client(ctx).post('/auth/customer/register', { displayName: 'Consent', email: uniqueEmail(), password: STRONG_PASSWORD, consents: [{ legalDocumentId: doc.id }] });
    expect(r.status).toBe(201);
    const rec = await ctx.ds.query(`SELECT action, legal_document_id FROM consent_records WHERE user_id = $1`, [r.data.user.id]);
    expect(rec).toEqual([{ action: 'granted', legal_document_id: doc.id }]);
    await ctx.ds.query(`UPDATE legal_documents SET status = 'retired' WHERE id = $1`, [doc.id]).catch(() => undefined);
  });

  it('writes registration + login audit events without secrets', async () => {
    const c = new Client(ctx);
    const { userId, email } = await registerCustomer(c);
    const ev = await ctx.ds.query(`SELECT event_type, identifier_hash, metadata, correlation_id FROM authentication_events WHERE user_id = $1 ORDER BY occurred_at`, [userId]);
    expect(ev.map((e: any) => e.event_type)).toEqual(expect.arrayContaining(['registration_completed', 'email_verification_requested', 'login_succeeded']));
    expect(ev.every((e: any) => e.correlation_id)).toBe(true);
    const text = JSON.stringify(ev);
    expect(text).not.toContain(STRONG_PASSWORD);
    expect(text).not.toContain(email);
    expect(ev.find((e: any) => e.event_type === 'registration_completed').identifier_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  describe('drivers', () => {
    it('creates a pending, ineligible driver profile with only the DRIVER role and onboarding-only permissions', async () => {
      const c = new Client(ctx);
      const d = await registerDriver(c);
      expect(d.r.status).toBe(201);
      expect(d.r.data.user.roles).toEqual(['DRIVER']);
      expect(d.r.data.user.driver).toEqual({ approvalStatus: 'pending_documents', eligibilityStatus: 'ineligible' });
      const p = (await ctx.ds.query(`SELECT approval_status, eligibility_status, licence_number_hash, approved_by FROM driver_profiles WHERE user_id = $1`, [d.userId]))[0];
      expect(p).toMatchObject({ approval_status: 'pending_documents', eligibility_status: 'ineligible', licence_number_hash: null, approved_by: null });
      const h = await ctx.ds.query(`SELECT to_status FROM driver_status_history h JOIN driver_profiles p ON p.id = h.driver_id WHERE p.user_id = $1`, [d.userId]);
      expect(h).toEqual([{ to_status: 'pending_documents' }]);
      const me = await c.get('/auth/me', d.access);
      expect(me.data.permissions.sort()).toEqual(['documents:upload_own', 'profile:manage', 'support:create']);
      expect(me.data.driver.eligible).toBe(false);
    });

    it('does not allow self-approval through registration input', async () => {
      const r = await new Client(ctx).post('/auth/driver/register', { displayName: 'Sneaky', email: uniqueEmail(), password: STRONG_PASSWORD, approvalStatus: 'approved', eligibilityStatus: 'eligible' });
      expect(r.status).toBe(400);
    });
  });

  it('staff cannot self-register: no staff registration route exists', async () => {
    const r = await new Client(ctx).post('/auth/staff/register', { displayName: 'S', email: uniqueEmail(), password: STRONG_PASSWORD });
    expect(r.status).toBe(404);
    void createStaff;
  });
});
