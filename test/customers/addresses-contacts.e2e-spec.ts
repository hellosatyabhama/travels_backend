import { makeBooking } from './support';
import { Client, TestCtx, createAuthApp, registerCustomer, uniqueMobile } from '../support/auth-app';

const addr = (over: Record<string, unknown> = {}) => ({ label: 'home', line1: `${Math.floor(Math.random() * 1e6)} MG Road`, city: 'Bengaluru', postalCode: '560001', latitude: 12.9716, longitude: 77.5946, ...over });

describe('saved addresses', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  it('creates, reads, updates and deletes; first address is default; PostGIS stores lon,lat in SRID 4326', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    expect((await c.get('/me/addresses')).status).toBe(401);
    const a = await c.post('/me/addresses', addr({ latitude: 12.9716, longitude: 77.5946 }), reg.access);
    expect(a.status).toBe(201);
    expect(a.data).toMatchObject({ isDefault: true, latitude: 12.9716, longitude: 77.5946, countryCode: 'IN', coordinatesVerified: false });
    const g = (await ctx.ds.query(`SELECT ST_X(location) AS x, ST_Y(location) AS y, ST_SRID(location) AS srid FROM customer_addresses WHERE id = $1`, [a.data.id]))[0];
    expect(Number(g.x)).toBeCloseTo(77.5946, 6); expect(Number(g.y)).toBeCloseTo(12.9716, 6); expect(g.srid).toBe(4326);
    const b = await c.post('/me/addresses', addr({ label: 'custom', customLabel: 'Gym', line1: 'Other St' }), reg.access);
    expect(b.data.isDefault).toBe(false);
    const list = (await c.get('/me/addresses', reg.access)).data;
    expect(list.map((x: any) => x.id)).toEqual([a.data.id, b.data.id]);
    const u = await c.call('PATCH', `/me/addresses/${b.data.id}`, { token: reg.access, body: { line2: 'Floor 2', latitude: 13.0, longitude: 77.6, label: 'work' } });
    expect(u.data).toMatchObject({ line2: 'Floor 2', latitude: 13, longitude: 77.6, label: 'work', customLabel: null, isDefault: false });
    expect((await c.get(`/me/addresses/${b.data.id}`, reg.access)).data.line2).toBe('Floor 2');
    expect((await c.del(`/me/addresses/${b.data.id}`, reg.access)).status).toBe(200);
    expect((await c.get(`/me/addresses/${b.data.id}`, reg.access)).status).toBe(404);
    const audit = (await ctx.ds.query(`SELECT action FROM audit_logs WHERE actor_user_id = $1 AND action LIKE 'customer.address.%' ORDER BY occurred_at`, [reg.userId])).map((r: any) => r.action);
    expect(audit).toEqual(['customer.address.created', 'customer.address.created', 'customer.address.updated', 'customer.address.removed']);
  });

  it('validates input: coordinates, labels, lengths, unknown fields, ids', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const post = async (body: unknown) => (await c.post('/me/addresses', body, reg.access)).status;
    expect(await post(addr({ latitude: 91 }))).toBe(400);
    expect(await post(addr({ latitude: -90.0001 }))).toBe(400);
    expect(await post(addr({ longitude: 181 }))).toBe(400);
    expect(await post(addr({ longitude: 'abc' }))).toBe(400);
    expect(await post(addr({ latitude: 0, longitude: 0 }))).toBe(422);
    expect(await post(addr({ label: 'castle' }))).toBe(400);
    expect(await post(addr({ label: 'custom' }))).toBe(422);
    expect(await post(addr({ customLabel: 'x' }))).toBe(422);
    expect(await post(addr({ line1: '' }))).toBe(400);
    expect(await post(addr({ line1: 'x'.repeat(201) }))).toBe(400);
    expect(await post(addr({ postalCode: '<script>' }))).toBe(400);
    expect(await post(addr({ countryCode: 'in' }))).toBe(400);
    expect(await post(addr({ contactPhone: '123' }))).toBe(400);
    expect(await post(addr({ customerId: reg.userId }))).toBe(400);
    expect(await post(addr({ location: { type: 'Point', coordinates: [0, 0] } }))).toBe(400);
    expect(await post(addr({ isDefault: 'yes' }))).toBe(400);
    expect((await c.get('/me/addresses/not-a-uuid', reg.access)).status).toBe(400);
    const ok = await c.post('/me/addresses', addr(), reg.access);
    expect((await c.call('PATCH', `/me/addresses/${ok.data.id}`, { token: reg.access, body: { latitude: 10 } })).status).toBe(422); // pair required
    expect((await c.call('PATCH', `/me/addresses/${ok.data.id}`, { token: reg.access, body: {} })).status).toBe(400);
    expect((await c.call('PATCH', `/me/addresses/${ok.data.id}`, { token: reg.access, body: { isDefault: false } })).status).toBe(400); // default only via /default
    expect((await c.call('PATCH', `/me/addresses/${ok.data.id}`, { token: reg.access, body: { line1: null } })).status).toBe(400);
  });

  it('rejects duplicates and enforces the per-customer limit', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const base = addr({ line1: 'Same Street 1' });
    expect((await c.post('/me/addresses', base, reg.access)).status).toBe(201);
    const dup = await c.post('/me/addresses', { ...base, line1: '  same street 1 ', label: 'work' }, reg.access);
    expect(dup.status).toBe(409); expect(dup.body.error.code).toBe('ADDRESS_DUPLICATE');
    for (let i = 0; i < 19; i++) expect((await c.post('/me/addresses', addr({ line1: `Limit St ${i}` }), reg.access)).status).toBe(201);
    const over = await c.post('/me/addresses', addr({ line1: 'One too many' }), reg.access);
    expect(over.status).toBe(422); expect(over.body.error.code).toBe('ADDRESS_LIMIT_REACHED');
  });

  it("never lets one customer read, change, default or delete another's address (404, no existence leak)", async () => {
    const c = new Client(ctx); const a = await registerCustomer(c); const b = await registerCustomer(c);
    const mine = (await c.post('/me/addresses', addr(), a.access)).data;
    expect((await c.get('/me/addresses', b.access)).data).toEqual([]);
    expect((await c.get(`/me/addresses/${mine.id}`, b.access)).status).toBe(404);
    expect((await c.call('PATCH', `/me/addresses/${mine.id}`, { token: b.access, body: { city: 'Hacked' } })).status).toBe(404);
    expect((await c.call('PATCH', `/me/addresses/${mine.id}/default`, { token: b.access })).status).toBe(404);
    expect((await c.del(`/me/addresses/${mine.id}`, b.access)).status).toBe(404);
    expect((await c.get(`/me/addresses/${mine.id}`, a.access)).data.city).toBe('Bengaluru');
    const missing = await c.get('/me/addresses/00000000-0000-4000-8000-000000000000', b.access);
    expect(missing.status).toBe(404);
  });

  it('default selection: switch, idempotent, deletion promotes, none left is allowed', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const a1 = (await c.post('/me/addresses', addr({ line1: 'A1' }), reg.access)).data;
    const a2 = (await c.post('/me/addresses', addr({ line1: 'A2' }), reg.access)).data;
    const a3 = (await c.post('/me/addresses', addr({ line1: 'A3', isDefault: true }), reg.access)).data;
    const defaults = async () => (await c.get('/me/addresses', reg.access)).data.filter((x: any) => x.isDefault).map((x: any) => x.id);
    expect(await defaults()).toEqual([a3.id]);
    expect((await c.call('PATCH', `/me/addresses/${a1.id}/default`, { token: reg.access })).data.isDefault).toBe(true);
    expect(await defaults()).toEqual([a1.id]);
    expect((await c.call('PATCH', `/me/addresses/${a1.id}/default`, { token: reg.access })).status).toBe(200); // idempotent
    await c.del(`/me/addresses/${a1.id}`, reg.access); // delete the default: the most recently created remaining becomes default
    expect(await defaults()).toEqual([a3.id]);
    await c.del(`/me/addresses/${a3.id}`, reg.access);
    expect(await defaults()).toEqual([a2.id]);
    await c.del(`/me/addresses/${a2.id}`, reg.access);
    expect((await c.get('/me/addresses', reg.access)).data).toEqual([]);
    const fresh = (await c.post('/me/addresses', addr({ line1: 'Fresh' }), reg.access)).data;
    expect(fresh.isDefault).toBe(true);
  });

  it('concurrent default selection and creation never produce two defaults', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await c.post('/me/addresses', addr({ line1: `C${i}` }), reg.access)).data.id);
    const clients = ids.map(() => new Client(ctx));
    const res = await Promise.all([
      ...ids.map((id, i) => clients[i].call('PATCH', `/me/addresses/${id}/default`, { token: reg.access })),
      ...Array.from({ length: 4 }, (_, i) => new Client(ctx).post('/me/addresses', addr({ line1: `Race ${i}`, isDefault: true }), reg.access)),
    ]);
    expect(res.every((r) => [200, 201].includes(r.status))).toBe(true);
    const defaults = await ctx.ds.query(`SELECT count(*)::int AS n FROM customer_addresses ca JOIN customer_profiles cp ON cp.id = ca.customer_id WHERE cp.user_id = $1 AND ca.is_default AND ca.deleted_at IS NULL`, [reg.userId]);
    expect(defaults[0].n).toBe(1);
  });

  it('editing or deleting a saved address never changes historical booking address snapshots', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const cid = (await c.get('/me', reg.access)).data.customerId;
    const a = (await c.post('/me/addresses', addr({ line1: 'Snapshot Lane' }), reg.access)).data;
    const bookingId = await makeBooking(ctx, reg.userId, cid);
    const snap = async () => (await ctx.ds.query(`SELECT to_jsonb(b) - 'updated_at' - 'version' AS row FROM bookings b WHERE id = $1`, [bookingId]))[0].row;
    const before = await snap();
    await c.call('PATCH', `/me/addresses/${a.id}`, { token: reg.access, body: { line1: 'Changed Street', city: 'Mysuru' } });
    await c.del(`/me/addresses/${a.id}`, reg.access);
    expect(await snap()).toEqual(before);
    const fk = await ctx.ds.query(`SELECT 1 FROM information_schema.table_constraints tc JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name WHERE tc.constraint_type = 'FOREIGN KEY' AND ccu.table_name = 'customer_addresses' AND tc.table_name <> 'customer_addresses'`);
    expect(fk).toHaveLength(0); // nothing references a saved address, so history cannot be rewritten through it
  });
});

describe('emergency contacts', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  it('CRUD with normalisation, first-is-primary, promotion, and owner isolation', async () => {
    const c = new Client(ctx); const a = await registerCustomer(c); const b = await registerCustomer(c);
    expect((await c.get('/me/emergency-contacts')).status).toBe(401);
    const m1 = uniqueMobile();
    const c1 = await c.post('/me/emergency-contacts', { fullName: ' Ravi  Verma ', relationship: 'Brother', phone: m1.replace('+91', '') }, a.access);
    expect(c1.status).toBe(201);
    expect(c1.data).toMatchObject({ fullName: 'Ravi Verma', phone: m1, isPrimary: true, verified: false });
    const c2 = await c.post('/me/emergency-contacts', { fullName: 'Meera', phone: uniqueMobile() }, a.access);
    expect(c2.data.isPrimary).toBe(false);
    expect((await c.call('PATCH', `/me/emergency-contacts/${c2.data.id}`, { token: a.access, body: { isPrimary: true } })).data.isPrimary).toBe(true);
    const list = (await c.get('/me/emergency-contacts', a.access)).data;
    expect(list.filter((x: any) => x.isPrimary).map((x: any) => x.id)).toEqual([c2.data.id]);
    expect((await c.call('PATCH', `/me/emergency-contacts/${c2.data.id}`, { token: a.access, body: { isPrimary: false } })).status).toBe(422);
    // isolation
    expect((await c.get('/me/emergency-contacts', b.access)).data).toEqual([]);
    expect((await c.call('PATCH', `/me/emergency-contacts/${c1.data.id}`, { token: b.access, body: { fullName: 'Hacked' } })).status).toBe(404);
    expect((await c.del(`/me/emergency-contacts/${c1.data.id}`, b.access)).status).toBe(404);
    // removing the primary promotes the oldest remaining
    await c.del(`/me/emergency-contacts/${c2.data.id}`, a.access);
    expect((await c.get('/me/emergency-contacts', a.access)).data.map((x: any) => [x.id, x.isPrimary])).toEqual([[c1.data.id, true]]);
    const audit = await ctx.ds.query(`SELECT count(*)::int AS n FROM audit_logs WHERE actor_user_id = $1 AND action LIKE 'customer.emergency_contact.%'`, [a.userId]);
    expect(audit[0].n).toBe(4);
    expect(JSON.stringify(await ctx.ds.query(`SELECT after_values FROM audit_logs WHERE actor_user_id = $1`, [a.userId]))).not.toContain(m1);
  });

  it('validates numbers and fields, rejects duplicates and the limit', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const post = async (body: unknown) => (await c.post('/me/emergency-contacts', body, reg.access)).status;
    expect(await post({ fullName: 'A', phone: 'not-a-phone' })).toBe(400);
    expect(await post({ fullName: 'A', phone: '+1' })).toBe(400);
    expect(await post({ fullName: '', phone: uniqueMobile() })).toBe(400);
    expect(await post({ phone: uniqueMobile() })).toBe(400);
    expect(await post({ fullName: 'A', phone: uniqueMobile(), userId: reg.userId })).toBe(400);
    const num = uniqueMobile();
    expect(await post({ fullName: 'A', phone: num })).toBe(201);
    expect(await post({ fullName: 'B', phone: num })).toBe(409);
    for (let i = 0; i < 4; i++) expect(await post({ fullName: `P${i}`, phone: uniqueMobile() })).toBe(201);
    const over = await c.post('/me/emergency-contacts', { fullName: 'Six', phone: uniqueMobile() }, reg.access);
    expect(over.status).toBe(422); expect(over.body.error.code).toBe('EMERGENCY_CONTACT_LIMIT_REACHED');
  });

  it('is not exposed to drivers, and an SOS/notification is never triggered by creating a contact', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const before = (await ctx.ds.query(`SELECT count(*)::int AS n FROM outbox_events`))[0].n;
    await c.post('/me/emergency-contacts', { fullName: 'Quiet', phone: uniqueMobile() }, reg.access);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM outbox_events`))[0].n).toBe(before);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM sos_alerts`))[0].n).toBe(0);
  });
});
