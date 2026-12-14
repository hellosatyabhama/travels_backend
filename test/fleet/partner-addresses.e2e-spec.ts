import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { auditRows, eventsOf, partnerBody, staffToken } from './support';

const addr = (over: Record<string, unknown> = {}) => ({ addressType: 'operating', line1: '12 Example Street', city: 'Bengaluru', ...over });

describe('admin partner addresses (Phase 11.6)', () => {
  let ctx: TestCtx;
  let admin: Awaited<ReturnType<typeof staffToken>>;
  let ops: Awaited<ReturnType<typeof staffToken>>;
  let dispatcher: Awaited<ReturnType<typeof staffToken>>;

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN');
    ops = await staffToken(ctx, 'OPERATIONS');
    dispatcher = await staffToken(ctx, 'DISPATCHER');
  });
  afterAll(async () => { await ctx.close(); });

  const partner = async () => (await new Client(ctx).call('POST', '/admin/partners', { token: admin.access, body: partnerBody() })).data.id as string;
  const call = (who: { access: string } | null, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', pid: string, suffix = '', body?: unknown) =>
    new Client(ctx).call(method, `/admin/partners/${pid}/addresses${suffix}`, { token: who?.access, body });

  it('creates, lists, updates and soft-deletes with audit and events carrying no address text', async () => {
    const pid = await partner();
    const c = await call(admin, 'POST', pid, '', addr({ line2: 'Floor 2', postalCode: '560 001', stateName: 'Karnataka', latitude: 12.9716, longitude: 77.5946, isPrimary: true }));
    expect(c.status).toBe(201);
    expect(c.data).toMatchObject({ partnerId: pid, addressType: 'operating', postalCode: '560 001', countryCode: 'IN', latitude: 12.9716, longitude: 77.5946, isPrimary: true });
    // PostGIS order: x = longitude, SRID 4326
    const raw = (await ctx.ds.query(`SELECT ST_X(location) x, ST_Y(location) y, ST_SRID(location) srid FROM fleet_partner_addresses WHERE id = $1`, [c.data.id]))[0];
    expect(raw).toEqual({ x: 77.5946, y: 12.9716, srid: 4326 });
    expect((await call(admin, 'GET', pid)).data.items).toHaveLength(1);

    const u = await call(admin, 'PATCH', pid, `/${c.data.id}`, { city: 'Mysuru', latitude: null, longitude: null });
    expect(u.status).toBe(200);
    expect(u.data).toMatchObject({ city: 'Mysuru', latitude: null, longitude: null });
    expect((await call(admin, 'PATCH', pid, `/${c.data.id}`, { city: 'Mysuru' })).status).toBe(200); // no-op: no extra audit

    expect((await call(admin, 'DELETE', pid, `/${c.data.id}`)).status).toBe(204);
    expect((await call(admin, 'GET', pid)).data.items).toHaveLength(0);
    expect((await call(admin, 'DELETE', pid, `/${c.data.id}`)).status).toBe(404);
    expect((await ctx.ds.query(`SELECT deleted_at FROM fleet_partner_addresses WHERE id = $1`, [c.data.id]))[0].deleted_at).not.toBeNull();

    const actions = (await auditRows(ctx, c.data.id)).map((a: any) => a.action);
    expect(actions).toEqual(['fleet.partner_address.created', 'fleet.partner_address.updated', 'fleet.partner_address.removed']);
    const blob = JSON.stringify([await auditRows(ctx, c.data.id), await eventsOf(ctx, pid)]);
    expect(blob).not.toMatch(/Example Street|Floor 2|560 001|Mysuru|77\.5946|12\.9716/);
    expect((await eventsOf(ctx, pid)).filter((e: any) => e.event_type === 'fleet.partner.address_changed')).toHaveLength(3);
  });

  it('keeps exactly one primary per type, demoting the previous one atomically; types are independent', async () => {
    const pid = await partner();
    const a = (await call(admin, 'POST', pid, '', addr({ isPrimary: true }))).data;
    const b = (await call(admin, 'POST', pid, '', addr({ line1: 'Second Road', isPrimary: true }))).data;
    const other = (await call(admin, 'POST', pid, '', addr({ addressType: 'billing', isPrimary: true }))).data;
    expect((await call(admin, 'GET', pid)).data.items.filter((i: any) => i.isPrimary).map((i: any) => i.id).sort()).toEqual([b.id, other.id].sort());
    await call(admin, 'PATCH', pid, `/${a.id}`, { isPrimary: true });
    const prim = (await ctx.ds.query(`SELECT id FROM fleet_partner_addresses WHERE partner_id = $1 AND address_type = 'operating' AND is_primary AND deleted_at IS NULL`, [pid]));
    expect(prim.map((r: any) => r.id)).toEqual([a.id]);
  });

  it('serialises concurrent primary changes: never two primaries, never a 500', async () => {
    const pid = await partner();
    const ids = [] as string[];
    for (let i = 0; i < 4; i++) ids.push((await call(admin, 'POST', pid, '', addr({ line1: `Road ${i}` }))).data.id);
    const res = await Promise.all(ids.map((id) => call(admin, 'PATCH', pid, `/${id}`, { isPrimary: true })));
    for (const r of res) expect([200, 409]).toContain(r.status);
    const n = (await ctx.ds.query(`SELECT count(*)::int n FROM fleet_partner_addresses WHERE partner_id = $1 AND is_primary AND deleted_at IS NULL`, [pid]))[0].n;
    expect(n).toBe(1);
  });

  it('validates input and refuses fields a client must not set', async () => {
    const pid = await partner();
    for (const bad of [
      addr({ addressType: 'home' }), addr({ line1: 'x' }), addr({ city: '' }), addr({ countryCode: 'India' }), addr({ postalCode: '!!' }),
      addr({ latitude: 91, longitude: 10 }), addr({ latitude: 10, longitude: 181 }), addr({ latitude: 10 }), addr({ longitude: 10 }),
      addr({ partnerId: '00000000-0000-0000-0000-000000000000' }), addr({ id: '00000000-0000-0000-0000-000000000000' }), addr({ createdAt: '2020-01-01' }),
    ]) {
      const r = await call(admin, 'POST', pid, '', bad);
      expect(r.status).toBe(400);
    }
    expect((await call(admin, 'PATCH', pid, '/00000000-0000-4000-8000-000000000000', {})).status).toBe(400); // no editable field
    expect((await call(admin, 'PATCH', pid, '/00000000-0000-4000-8000-000000000000', { addressType: 'billing' })).status).toBe(400); // immutable
  });

  it('enforces partner ownership: an address id of another partner is 404 on read-modify-delete', async () => {
    const p1 = await partner(); const p2 = await partner();
    const a = (await call(admin, 'POST', p1, '', addr())).data;
    expect((await call(admin, 'PATCH', p2, `/${a.id}`, { city: 'Elsewhere' })).status).toBe(404);
    expect((await call(admin, 'DELETE', p2, `/${a.id}`)).status).toBe(404);
    expect((await call(admin, 'GET', p2)).data.items).toHaveLength(0);
    expect((await ctx.ds.query(`SELECT city FROM fleet_partner_addresses WHERE id = $1`, [a.id]))[0].city).toBe('Bengaluru');
    expect((await call(admin, 'GET', '00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await call(admin, 'POST', '00000000-0000-4000-8000-000000000000', '', addr())).status).toBe(404);
  });

  it('blocks writes for a rejected partner but still lists its addresses', async () => {
    const pid = await partner();
    const a = (await call(admin, 'POST', pid, '', addr())).data;
    const rej = await new Client(ctx).call('POST', `/admin/partners/${pid}/reject`, { token: admin.access, body: { reason: 'Documents could not be verified' } });
    expect(rej.status).toBe(200);
    for (const r of [await call(admin, 'POST', pid, '', addr()), await call(admin, 'PATCH', pid, `/${a.id}`, { city: 'X1' }), await call(admin, 'DELETE', pid, `/${a.id}`)]) {
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('PARTNER_REJECTED');
    }
    expect((await call(admin, 'GET', pid)).data.items).toHaveLength(1);
  });

  it('authorizes: OPERATIONS reads only; DISPATCHER, customers and anonymous are refused', async () => {
    const pid = await partner();
    const a = (await call(admin, 'POST', pid, '', addr())).data;
    expect((await call(ops, 'GET', pid)).status).toBe(200);
    expect((await call(ops, 'POST', pid, '', addr())).status).toBe(403);
    expect((await call(ops, 'PATCH', pid, `/${a.id}`, { city: 'Nope' })).status).toBe(403);
    expect((await call(ops, 'DELETE', pid, `/${a.id}`)).status).toBe(403);
    expect((await call(dispatcher, 'GET', pid)).status).toBe(403);
    expect((await call(null, 'GET', pid)).status).toBe(401);
    const cust = await registerCustomer(new Client(ctx));
    expect((await new Client(ctx).call('GET', `/admin/partners/${pid}/addresses`, { token: cust.access })).status).toBe(403);
  });
});
