import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { api, rnd, serviceTypeId, square, staffToken } from './support';

/**
 * Phase 12 batches 12.1-12.5: service types, states and cities, service areas, places, routes and packages.
 * Synthetic data only; nothing is left active.
 */
describe('commercial catalogue administration (Phase 12)', () => {
  let ctx: TestCtx;
  let admin: Awaited<ReturnType<typeof staffToken>>;
  let ops: Awaited<ReturnType<typeof staffToken>>;
  let dispatcher: Awaited<ReturnType<typeof staffToken>>;
  let A: ReturnType<typeof api>;
  const cleanup: Array<() => Promise<unknown>> = [];

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN');
    ops = await staffToken(ctx, 'OPERATIONS');
    dispatcher = await staffToken(ctx, 'DISPATCHER');
    A = api(ctx, admin.access);
  });
  afterAll(async () => { for (const c of cleanup.reverse()) await c().catch(() => undefined); await ctx.close(); });

  let k = 0;
  const lon = () => -170 + (k++) * 4; // western-hemisphere cells (up to 40 per run): no other suite uses them
  async function areaWorld() {
    const tag = rnd(); const lo = lon();
    const st = await A('POST', '/admin/states', { name: `T12 ${tag}` });
    const city = await A('POST', '/admin/cities', { stateId: st.data.id, name: `City ${tag}`, latitude: 10.5, longitude: lo + 0.5 });
    if (city.status !== 201) throw new Error(`city: ${city.status} ${JSON.stringify(city.body)} / state ${st.status} ${JSON.stringify(st.body)}`);
    return { tag, lo, cityId: city.data.id as string };
  }

  describe('service types', () => {
    it('lists the five seeded types, with immutable code and billing basis', async () => {
      const r = await A('GET', '/admin/service-types?limit=50');
      expect(r.status).toBe(200);
      const codes = r.data.items.map((x: any) => x.code);
      for (const c of ['LOCAL_HOURLY', 'AIRPORT_TRANSFER', 'OUTSTATION_ONE_WAY', 'OUTSTATION_ROUND_TRIP', 'MULTI_DAY']) expect(codes).toContain(c);
    });
    it('creates a type inactive, edits only its presentation, and the database refuses a code change', async () => {
      const code = `T12_${rnd()}`;
      const c = await A('POST', '/admin/service-types', { code, name: 'Synthetic', tripType: 'one_way', billingBasis: 'distance' });
      expect(c.status).toBe(201); expect(c.data.status).toBe('inactive');
      expect((await A('PATCH', `/admin/service-types/${c.data.id}`, { name: 'Renamed', displayOrder: 7 })).data.name).toBe('Renamed');
      expect((await A('PATCH', `/admin/service-types/${c.data.id}`, { code: 'OTHER' })).status).toBe(400); // not in the allow-list
      await expect(ctx.ds.query(`UPDATE service_types SET code = 'HACKED' WHERE id = $1`, [c.data.id])).rejects.toThrow();
      expect((await A('POST', '/admin/service-types', { code, name: 'dup', tripType: 'one_way', billingBasis: 'distance' })).status).toBe(409);
    });
    it('rejects an inconsistent trip type and billing basis, and an invalid code', async () => {
      expect((await A('POST', '/admin/service-types', { code: `T12_${rnd()}`, name: 'x1', tripType: 'one_way', billingBasis: 'multi_day' })).status).toBe(422);
      expect((await A('POST', '/admin/service-types', { code: 'lower case!', name: 'x2', tripType: 'one_way', billingBasis: 'distance' })).status).toBe(400);
    });
    it('activates and deactivates with an audit trail and a reason, and refuses a repeated transition', async () => {
      const c = await A('POST', '/admin/service-types', { code: `T12_${rnd()}`, name: 'Cycle', tripType: 'one_way', billingBasis: 'distance' });
      expect((await A('POST', `/admin/service-types/${c.data.id}/activate`, { reason: 'launch test' })).data.status).toBe('active');
      expect((await A('POST', `/admin/service-types/${c.data.id}/activate`, {})).status).toBe(409);
      expect((await A('POST', `/admin/service-types/${c.data.id}/deactivate`, { reason: 'stop' })).data.status).toBe('inactive');
      const rows = await ctx.ds.query(`SELECT action, reason FROM audit_logs WHERE entity_id = $1 ORDER BY occurred_at, id`, [c.data.id]);
      expect(rows.map((x: any) => x.action)).toEqual(['commercial.service_type.created', 'commercial.service_type.activated', 'commercial.service_type.deactivated']);
      expect(rows[1].reason).toBe('launch test');
    });
    it('customers discover only ACTIVE types, and an inactive type disappears from discovery', async () => {
      const cust = await registerCustomer(new Client(ctx));
      const before = await api(ctx, cust.access)('GET', '/catalogue/service-types');
      expect(before.status).toBe(200);
      const code = `T12_${rnd()}`;
      const c = await A('POST', '/admin/service-types', { code, name: 'Hidden', tripType: 'one_way', billingBasis: 'distance' });
      expect((await api(ctx, cust.access)('GET', '/catalogue/service-types')).data.map((x: any) => x.code)).not.toContain(code);
      await A('POST', `/admin/service-types/${c.data.id}/activate`, {});
      expect((await api(ctx, cust.access)('GET', '/catalogue/service-types')).data.map((x: any) => x.code)).toContain(code);
      await A('POST', `/admin/service-types/${c.data.id}/deactivate`, {});
      expect((await api(ctx, cust.access)('GET', '/catalogue/service-types')).data.map((x: any) => x.code)).not.toContain(code);
    });
  });

  describe('service areas', () => {
    it('stores a valid polygon as a MultiPolygon in SRID 4326 and returns GeoJSON', async () => {
      const { tag, lo, cityId } = await areaWorld();
      const r = await A('POST', '/admin/service-areas', { cityId, code: `T12_${tag}`, name: 'Valid', boundary: square(lo, 10) });
      expect(r.status).toBe(201); expect(r.data.status).toBe('draft');
      const d = await A('GET', `/admin/service-areas/${r.data.id}`);
      expect(d.data.boundary.type).toBe('MultiPolygon');
      const g = (await ctx.ds.query(`SELECT ST_SRID(boundary) AS srid, ST_IsValid(boundary) AS ok FROM service_areas WHERE id = $1`, [r.data.id]))[0];
      expect(g).toEqual({ srid: 4326, ok: true });
    });
    it.each([
      ['a bow-tie (self-intersecting) polygon', { type: 'Polygon', coordinates: [[[0, 0], [2, 2], [2, 0], [0, 2], [0, 0]]] }],
      ['an unclosed ring', { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] }],
      ['coordinates out of range (latitude first by mistake)', { type: 'Polygon', coordinates: [[[10, 200], [11, 200], [11, 201], [10, 201], [10, 200]]] }],
      ['a zero-area polygon', { type: 'Polygon', coordinates: [[[5, 5], [6, 5], [7, 5], [5, 5]]] }],
      ['a point', { type: 'Point', coordinates: [1, 1] }],
      ['malformed coordinates', { type: 'Polygon', coordinates: 'nope' }],
    ])('rejects %s with 4xx and stores nothing', async (_n, boundary) => {
      const { tag, cityId } = await areaWorld();
      const r = await A('POST', '/admin/service-areas', { cityId, code: `T12_${tag}`, name: 'Bad', boundary });
      expect([400, 422]).toContain(r.status);
      expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM service_areas WHERE code = $1`, [`T12_${tag}`]))[0].n).toBe(0);
    });
    it('refuses to activate an area that overlaps an active one, allows touching boundaries, and a concurrent pair cannot both activate', async () => {
      const { tag, lo, cityId } = await areaWorld();
      const make = async (n: string, x: number, y: number) => (await A('POST', '/admin/service-areas', { cityId, code: `T12_${tag}_${n}`, name: `Area ${n}`, boundary: square(x, y) })).data.id as string;
      const a = await make('A', lo, 20); const b = await make('B', lo + 0.5, 20.5); const touch = await make('T', lo + 1, 20);
      expect((await A('POST', `/admin/service-areas/${a}/activate`, {})).status).toBe(200);
      const overlap = await A('POST', `/admin/service-areas/${b}/activate`, {});
      expect(overlap.status).toBe(409); expect(JSON.stringify(overlap.body.error)).toContain('SERVICE_AREA_OVERLAP');
      expect((await A('POST', `/admin/service-areas/${touch}/activate`, {})).status).toBe(200); // shares an edge only
      const c1 = await make('C1', lo + 10, 30); const c2 = await make('C2', lo + 10.2, 30.2);
      const both = await Promise.all([A('POST', `/admin/service-areas/${c1}/activate`, {}), A('POST', `/admin/service-areas/${c2}/activate`, {})]);
      expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
      for (const id of [a, touch, c1, c2]) await A('POST', `/admin/service-areas/${id}/deactivate`, {});
    });
    it('the database itself refuses a direct insert of an overlapping active area', async () => {
      const { tag, lo, cityId } = await areaWorld();
      const mk = (n: string) => A('POST', '/admin/service-areas', { cityId, code: `T12_${tag}_${n}`, name: `Area ${n}`, boundary: square(lo, 40) });
      const a = (await mk('A')).data.id; await A('POST', `/admin/service-areas/${a}/activate`, {});
      await expect(ctx.ds.query(`INSERT INTO service_areas (city_id, code, name, boundary, status) VALUES ($1,$2,'x', ST_Multi(ST_MakeEnvelope($3, 40.2, $4, 40.8, 4326)), 'active')`, [cityId, `T12_${tag}_X`, lo + 0.2, lo + 0.8])).rejects.toThrow(/overlaps/);
      await A('POST', `/admin/service-areas/${a}/deactivate`, {});
    });
    it('blocks boundary edits while active and keeps quotations of a deactivated area readable', async () => {
      const { tag, lo, cityId } = await areaWorld();
      const a = (await A('POST', '/admin/service-areas', { cityId, code: `T12_${tag}`, name: 'Edit', boundary: square(lo, 50) })).data.id;
      expect((await A('PATCH', `/admin/service-areas/${a}`, { minLeadTimeMinutes: 90 })).data.minLeadTimeMinutes).toBe(90);
      await A('POST', `/admin/service-areas/${a}/activate`, {});
      expect((await A('PATCH', `/admin/service-areas/${a}`, { boundary: square(lo, 51) })).status).toBe(409);
      expect((await A('POST', `/admin/service-areas/${a}/deactivate`, { reason: 'maintenance' })).data.status).toBe('inactive');
      expect((await A('GET', `/admin/service-areas/${a}`)).status).toBe(200);
    });
    it('validates the effective period', async () => {
      const { tag, lo, cityId } = await areaWorld();
      const r = await A('POST', '/admin/service-areas', { cityId, code: `T12_${tag}`, name: 'Period', boundary: square(lo, 60), effectiveFrom: '2030-01-02T00:00:00Z', effectiveUntil: '2030-01-01T00:00:00Z' });
      expect(r.status).toBe(422);
    });
  });

  describe('places', () => {
    it('creates, searches (case-insensitively, bounded and ordered) and deactivates a place', async () => {
      const { tag, lo, cityId } = await areaWorld();
      const name = `Synthetic Terminal ${tag}`;
      const p = await A('POST', '/admin/places', { placeType: 'bus_station', name, code: `T${tag}`, latitude: 10.2, longitude: lo + 0.2, cityId });
      expect(p.status).toBe(201); expect(p.data.latitude).toBeCloseTo(10.2); expect(p.data.longitude).toBeCloseTo(lo + 0.2);
      const cust = await registerCustomer(new Client(ctx));
      const found = await api(ctx, cust.access)('GET', `/catalogue/places?q=${encodeURIComponent(name.toLowerCase())}`);
      expect(found.data.map((x: any) => x.id)).toEqual([p.data.id]);
      expect(Object.keys(found.data[0]).sort()).toEqual(['address', 'id', 'latitude', 'longitude', 'name', 'placeType']); // nothing else is public
      expect((await A('PATCH', `/admin/places/${p.data.id}`, { isActive: false })).data.isActive).toBe(false);
      expect((await api(ctx, cust.access)('GET', `/catalogue/places?q=${encodeURIComponent(tag)}`)).data).toEqual([]);
      expect((await api(ctx, cust.access)('GET', `/catalogue/places?limit=1000`)).status).toBe(400);
    });
    it('rejects invalid coordinates and duplicate codes', async () => {
      expect((await A('POST', '/admin/places', { placeType: 'landmark', name: 'Bad lat', latitude: 95, longitude: 10 })).status).toBe(400);
      expect((await A('POST', '/admin/places', { placeType: 'landmark', name: 'Bad lon', latitude: 10, longitude: 190 })).status).toBe(400);
      const code = `D${rnd()}`;
      expect((await A('POST', '/admin/places', { placeType: 'airport', name: 'One', code, latitude: 1, longitude: 1 })).status).toBe(201);
      expect((await A('POST', '/admin/places', { placeType: 'airport', name: 'Two', code, latitude: 1, longitude: 1 })).status).toBe(409);
      expect((await A('PATCH', `/admin/places/${(await A('POST', '/admin/places', { placeType: 'landmark', name: 'Half', latitude: 1, longitude: 1 })).data.id}`, { latitude: 3 })).status).toBe(422);
    });
    it('exposes no customer saved address through the public place search', async () => {
      const cust = await registerCustomer(new Client(ctx));
      const cols = (await ctx.ds.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'places'`)).map((x: any) => x.column_name);
      expect(cols).not.toContain('customer_id'); expect(cols).not.toContain('user_id'); // a place belongs to nobody
      expect((await api(ctx, cust.access)('GET', '/catalogue/places')).status).toBe(200);
    });
  });

  describe('routes', () => {
    async function twoPlaces() {
      const { tag, lo, cityId } = await areaWorld();
      const p = async (n: string, x: number) => (await A('POST', '/admin/places', { placeType: 'landmark', name: `${n} ${tag}`, latitude: 10.5, longitude: x, cityId })).data.id as string;
      return { a: await p('A', lo + 0.1), b: await p('B', lo + 1.1), c: await p('C', lo + 2.1) };
    }
    it('creates a draft, activates it, treats the reverse as a separate route and refuses a duplicate active pair', async () => {
      const { a, b } = await twoPlaces();
      const st = await serviceTypeId(ctx, 'OUTSTATION_ONE_WAY');
      const r = await A('POST', '/admin/routes', { originPlaceId: a, destinationPlaceId: b, serviceTypeId: st, distanceKm: 250.5, durationMinutes: 300 });
      expect(r.status).toBe(201); expect(r.data.status).toBe('draft'); expect(r.data.distanceKm).toBe(250.5);
      expect((await A('POST', `/admin/routes/${r.data.id}/activate`, {})).data.status).toBe('active');
      const dup = await A('POST', '/admin/routes', { originPlaceId: a, destinationPlaceId: b, serviceTypeId: st, distanceKm: 251, durationMinutes: 301 });
      expect(dup.status).toBe(201); // a draft duplicate may exist...
      const dupAct = await A('POST', `/admin/routes/${dup.data.id}/activate`, {});
      expect(dupAct.status).toBe(409); expect(JSON.stringify(dupAct.body.error)).toContain('ROUTE_EXISTS'); // ...but never two ACTIVE ones
      const back = await A('POST', '/admin/routes', { originPlaceId: b, destinationPlaceId: a, serviceTypeId: st, distanceKm: 262, durationMinutes: 320 });
      expect(back.status).toBe(201); expect(back.data.distanceKm).toBe(262); // the reverse carries its own distance, never a copy
      for (const id of [r.data.id, back.data.id]) await A('POST', `/admin/routes/${id}/deactivate`, {});
    });
    it.each([
      ['equal endpoints', (a: string) => ({ originPlaceId: a, destinationPlaceId: a, distanceKm: 10, durationMinutes: 10 }), 422],
      ['zero distance', (a: string, b: string) => ({ originPlaceId: a, destinationPlaceId: b, distanceKm: 0, durationMinutes: 10 }), 400],
      ['negative distance', (a: string, b: string) => ({ originPlaceId: a, destinationPlaceId: b, distanceKm: -5, durationMinutes: 10 }), 400],
      ['more than two decimals', (a: string, b: string) => ({ originPlaceId: a, destinationPlaceId: b, distanceKm: 10.123, durationMinutes: 10 }), 400],
      ['zero duration', (a: string, b: string) => ({ originPlaceId: a, destinationPlaceId: b, distanceKm: 10, durationMinutes: 0 }), 400],
      ['a client-supplied price', (a: string, b: string) => ({ originPlaceId: a, destinationPlaceId: b, distanceKm: 10, durationMinutes: 10, totalMinor: 1 }), 400],
    ])('rejects %s', async (_n, mk, status) => {
      const { a, b } = await twoPlaces();
      expect((await A('POST', '/admin/routes', (mk as any)(a, b))).status).toBe(status);
    });
    it('cannot activate when a place is inactive, nor change distance while active, and validates dates', async () => {
      const { a, b, c } = await twoPlaces();
      const r = await A('POST', '/admin/routes', { originPlaceId: a, destinationPlaceId: b, distanceKm: 10, durationMinutes: 30 });
      await A('PATCH', `/admin/places/${b}`, { isActive: false });
      expect((await A('POST', `/admin/routes/${r.data.id}/activate`, {})).status).toBe(422);
      await A('PATCH', `/admin/places/${b}`, { isActive: true });
      expect((await A('POST', `/admin/routes/${r.data.id}/activate`, {})).status).toBe(200);
      expect((await A('PATCH', `/admin/routes/${r.data.id}`, { distanceKm: 11 })).status).toBe(409);
      expect((await A('POST', '/admin/routes', { originPlaceId: a, destinationPlaceId: c, distanceKm: 10, durationMinutes: 30, effectiveFrom: '2031-01-02T00:00:00Z', effectiveUntil: '2031-01-01T00:00:00Z' })).status).toBe(422);
      await A('POST', `/admin/routes/${r.data.id}/deactivate`, {});
    });
  });

  describe('travel packages', () => {
    it('creates, activates and exposes a package to customers only while active; distance services take none', async () => {
      const hourly = await serviceTypeId(ctx, 'LOCAL_HOURLY'); const oneWay = await serviceTypeId(ctx, 'OUTSTATION_ONE_WAY');
      const code = `T12_PK_${rnd()}`;
      const p = await A('POST', '/admin/packages', { code, name: 'Synthetic 3h', serviceTypeId: hourly, includedHours: 3 });
      expect(p.status).toBe(201); expect(p.data.status).toBe('draft');
      expect((await A('POST', '/admin/packages', { code: `T12_PK_${rnd()}`, name: 'Wrong', serviceTypeId: oneWay, includedHours: 3 })).status).toBe(422);
      expect((await A('POST', '/admin/packages', { code: `T12_PK_${rnd()}`, name: 'Empty', serviceTypeId: hourly })).status).toBe(201);
      const cust = await registerCustomer(new Client(ctx));
      expect((await api(ctx, cust.access)('GET', `/catalogue/packages?serviceTypeId=${hourly}`)).data.map((x: any) => x.code)).not.toContain(code);
      expect((await A('POST', `/admin/packages/${p.data.id}/activate`, {})).data.status).toBe('active');
      expect((await A('PATCH', `/admin/packages/${p.data.id}`, { includedHours: 5 })).status).toBe(409);
      expect((await api(ctx, cust.access)('GET', `/catalogue/packages?serviceTypeId=${hourly}`)).data.map((x: any) => x.code)).toContain(code);
      await A('POST', `/admin/packages/${p.data.id}/deactivate`, {});
      expect((await api(ctx, cust.access)('GET', `/catalogue/packages?serviceTypeId=${hourly}`)).data.map((x: any) => x.code)).not.toContain(code);
      await expect(ctx.ds.query(`UPDATE travel_packages SET code = 'X' WHERE id = $1`, [p.data.id])).rejects.toThrow();
    });
    it('refuses to activate a package without any inclusion', async () => {
      const hourly = await serviceTypeId(ctx, 'LOCAL_HOURLY');
      const p = await A('POST', '/admin/packages', { code: `T12_PK_${rnd()}`, name: 'Empty', serviceTypeId: hourly });
      expect((await A('POST', `/admin/packages/${p.data.id}/activate`, {})).status).toBe(422);
    });
  });

  describe('authorization', () => {
    it('lets operations READ but not write, and gives dispatchers, drivers and customers nothing', async () => {
      const o = api(ctx, ops.access); const d = api(ctx, dispatcher.access);
      expect((await o('GET', '/admin/service-areas')).status).toBe(200);
      expect((await o('POST', '/admin/places', { placeType: 'landmark', name: 'Nope', latitude: 1, longitude: 1 })).status).toBe(403);
      expect((await o('POST', '/admin/service-types', { code: 'NOPE_X', name: 'Nope', tripType: 'one_way', billingBasis: 'distance' })).status).toBe(403);
      expect((await d('GET', '/admin/routes')).status).toBe(403);
      const cust = await registerCustomer(new Client(ctx));
      expect((await api(ctx, cust.access)('GET', '/admin/service-areas')).status).toBe(403);
      expect((await api(ctx, cust.access)('POST', '/admin/places', { placeType: 'landmark', name: 'Nope', latitude: 1, longitude: 1 })).status).toBe(403);
      expect((await api(ctx)('GET', '/catalogue/service-types')).status).toBe(401);
    });
    it('requires a recent authentication to activate or deactivate', async () => {
      const fresh = await staffToken(ctx, 'ADMIN');
      await ctx.ds.query(`UPDATE user_sessions SET created_at = now() - interval '2 hours', step_up_verified_at = NULL WHERE user_id = $1`, [fresh.staff.userId]);
      const c = await A('POST', '/admin/service-types', { code: `T12_${rnd()}`, name: 'Step', tripType: 'one_way', billingBasis: 'distance' });
      const r = await api(ctx, fresh.access)('POST', `/admin/service-types/${c.data.id}/activate`, {});
      expect(r.status).toBe(403); expect(r.body.error.code).toBe('STEP_UP_REQUIRED');
    });
  });
});
