import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Client, TestCtx, createAuthApp, registerCustomer, registerDriver } from '../support/auth-app';
import { World, api, at, buildWorld, publishCancellationPolicy, rnd, retireWorld, serviceTypeId, square, staffToken } from './support';

/**
 * Customer discovery of coverage: GET /v1/catalogue/service-areas and the optional serviceAreaId filter of GET /v1/catalogue/places.
 * All numbers and names are SYNTHETIC fixtures. Real service areas are business configuration and are never seeded.
 */
describe('customer catalogue: service areas and the places coverage filter', () => {
  let ctx: TestCtx; let admin: Awaited<ReturnType<typeof staffToken>>; let A: ReturnType<typeof api>;
  let W: World; let cust: Awaited<ReturnType<typeof registerCustomer>>; let drv: Awaited<ReturnType<typeof registerDriver>>;
  let restore: () => Promise<void>; let oneWay: string;
  const extraAreas: string[] = [];
  const cfg = () => ctx.app.get(ConfigService) as any;
  const get = (url: string, token = cust.access) => new Client(ctx).call('GET', url, { token });
  const ids = (r: { data: any }) => (r.data as any[]).map((x) => x.id);

  /** A synthetic extra area in its own city, optionally activated; `lon` keeps the squares disjoint (the overlap guard refuses overlaps). */
  async function extraArea(k: number, name: string, activate: boolean) {
    const tag = rnd(); const lon = 60 + k * 4;
    const state = await A('POST', '/admin/states', { name: `T12 State ${tag}` });
    const city = await A('POST', '/admin/cities', { stateId: state.data.id, name: `${name} City ${tag}`, latitude: 10.5, longitude: lon + 0.5 });
    const area = await A('POST', '/admin/service-areas', { cityId: city.data.id, code: `T12X_${tag}`, name: `${name} ${tag}`, boundary: square(lon, 10), minLeadTimeMinutes: 90 });
    expect(area.status).toBe(201);
    if (activate) expect((await A('POST', `/admin/service-areas/${area.data.id}/activate`, {})).status).toBe(200);
    extraAreas.push(area.data.id);
    return { id: area.data.id as string, name: `${name} ${tag}`, code: `T12X_${tag}`, cityName: `${name} City ${tag}`, stateName: `T12 State ${tag}`, lon, tag };
  }

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN'); A = api(ctx, admin.access);
    oneWay = await serviceTypeId(ctx, 'OUTSTATION_ONE_WAY');
    W = await buildWorld(ctx, admin.access, 21);
    cust = await registerCustomer(new Client(ctx)); drv = await registerDriver(new Client(ctx));
    cfg().set('PRICING_TAX_MODE', 'none');
    restore = await publishCancellationPolicy(ctx);
  }, 240_000);
  afterAll(async () => {
    cfg().set('PRICING_TAX_MODE', 'unconfigured');
    await restore?.().catch(() => undefined);
    await retireWorld(ctx, admin.access, W, { areas: extraAreas }).catch(() => undefined);
    await ctx.close();
  });

  describe('GET /catalogue/service-areas', () => {
    it('is authenticated and permission-gated: no token 401; a driver (no quotes:create / catalogue:read) 403; a customer and authorised staff 200', async () => {
      expect((await new Client(ctx).call('GET', '/catalogue/service-areas')).status).toBe(401);
      expect((await get('/catalogue/service-areas', drv.access)).status).toBe(403);
      expect((await get('/catalogue/service-areas')).status).toBe(200);
      expect((await get('/catalogue/service-areas', admin.access)).status).toBe(200);
    });

    it('returns exactly the approved fields and leaks no configuration (no boundary, buffers, status, dates, audit, bookNowEnabled)', async () => {
      const r = await get('/catalogue/service-areas');
      const mine = (r.data as any[]).find((x) => x.id === W.areaId);
      expect(mine).toBeDefined();
      expect(Object.keys(mine).sort()).toEqual(['city', 'code', 'id', 'minLeadTimeMinutes', 'name', 'stateName', 'timezone']);
      expect(Object.keys(mine.city).sort()).toEqual(['id', 'name']);
      expect(mine).toMatchObject({ id: W.areaId, code: W.areaCode, minLeadTimeMinutes: 60, city: { id: W.cityId } });
      expect(typeof mine.timezone).toBe('string'); expect(typeof mine.stateName).toBe('string'); expect(typeof mine.city.name).toBe('string');
      const raw = JSON.stringify(r.body);
      for (const forbidden of ['boundary', 'bookNow', 'preBuffer', 'postBuffer', 'effectiveFrom', 'effectiveUntil', 'status', 'createdAt', 'updatedAt', 'deletedAt', 'polygon', 'coordinates']) expect(raw).not.toContain(forbidden);
    });

    it('lists only areas journey resolution could pick: draft, inactive, deleted, not-yet-effective and expired areas are excluded', async () => {
      const draft = await extraArea(22, 'Draft', false);
      const active = await extraArea(23, 'Active', true);
      const inactive = await extraArea(24, 'Inactive', true); expect((await A('POST', `/admin/service-areas/${inactive.id}/deactivate`, {})).status).toBe(200);
      const deleted = await extraArea(25, 'Deleted', true); await ctx.ds.query(`UPDATE service_areas SET deleted_at = now() WHERE id = $1`, [deleted.id]);
      const future = await extraArea(26, 'Future', true); await ctx.ds.query(`UPDATE service_areas SET effective_from = now() + interval '1 day' WHERE id = $1`, [future.id]);
      const expired = await extraArea(27, 'Expired', true); await ctx.ds.query(`UPDATE service_areas SET effective_from = now() - interval '2 days', effective_until = now() - interval '1 day' WHERE id = $1`, [expired.id]);
      const listed = ids(await get('/catalogue/service-areas'));
      expect(listed).toContain(active.id); expect(listed).toContain(W.areaId);
      for (const x of [draft, inactive, deleted, future, expired]) expect([x.name, listed.includes(x.id)]).toEqual([x.name, false]);
      const it = ((await get('/catalogue/service-areas')).data as any[]).find((x) => x.id === active.id);
      expect(it).toMatchObject({ code: active.code, name: active.name, minLeadTimeMinutes: 90, city: { name: active.cityName }, stateName: active.stateName });
    });

    it('is ordered deterministically by name, code, id and returns a stable sequence', async () => {
      const a = await extraArea(28, 'Zz Order', true); const b = await extraArea(29, 'Aa Order', true);
      const first = (await get('/catalogue/service-areas')).data as any[]; const second = (await get('/catalogue/service-areas')).data as any[];
      expect(first.map((x) => x.id)).toEqual(second.map((x) => x.id));
      expect(first.findIndex((x) => x.id === b.id)).toBeLessThan(first.findIndex((x) => x.id === a.id)); // 'Aa…' before 'Zz…'
    });

    it('an empty catalogue answers an empty data array (not 404, not null)', async () => {
      const active: Array<{ id: string }> = await ctx.ds.query(`SELECT id FROM service_areas WHERE status = 'active' AND deleted_at IS NULL`);
      await ctx.ds.query(`UPDATE service_areas SET status = 'inactive' WHERE id = ANY($1::uuid[])`, [active.map((x) => x.id)]);
      try {
        const r = await get('/catalogue/service-areas');
        expect(r.status).toBe(200); expect(r.body.success).toBe(true); expect(r.body.data).toEqual([]);
      } finally {
        await ctx.ds.query(`UPDATE service_areas SET status = 'active' WHERE id = ANY($1::uuid[])`, [active.map((x) => x.id)]);
      }
      expect(ids(await get('/catalogue/service-areas'))).toContain(W.areaId); // restored
    });

    it('is rate limited at 60 requests per 60 seconds per caller', async () => {
      const burst = await registerCustomer(new Client(ctx)); // a fresh caller, so earlier tests do not count against its window
      const c = new Client(ctx); // one fixed client address and one token for the whole burst
      let blocked = 0; let ok = 0;
      for (let i = 0; i < 64; i++) { const r = await c.call('GET', '/catalogue/service-areas', { token: burst.access }); if (r.status === 429) blocked++; else if (r.status === 200) ok++; }
      expect(ok).toBe(60); expect(blocked).toBe(4);
    }, 60_000);
  });

  describe('GET /catalogue/places?serviceAreaId=', () => {
    let tagPlaces: string; let corner: string;
    beforeAll(async () => {
      // a place exactly on the corner of the area boundary: covered (ST_Covers), exactly like journey resolution
      const tag = rnd(); tagPlaces = `Cov${tag}`;
      const mk = async (name: string, lo: number, la: number, placeType = 'landmark') => (await A('POST', '/admin/places', { placeType, name: `${tagPlaces} ${name}`, latitude: la, longitude: lo, cityId: W.cityId })).data.id as string;
      await mk('Inside', W.lon + 0.25, W.lat + 0.25);
      corner = await mk('Corner', W.lon, W.lat);
      await mk('Outside', W.lon + 2.5, W.lat + 0.5);
      await mk('InsideStation', W.lon + 0.75, W.lat + 0.75, 'railway_station');
    });
    const q = (extra = '') => get(`/catalogue/places?q=${tagPlaces}${extra}`);

    it('without serviceAreaId the behaviour is unchanged: every active place matching the text, inside or outside any area', async () => {
      const r = await q(); expect(r.status).toBe(200);
      expect((r.data as any[]).map((p) => p.name.replace(`${tagPlaces} `, '')).sort((x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0))).toEqual(['Corner', 'Inside', 'InsideStation', 'Outside']);
      expect(Object.keys(r.data[0]).sort()).toEqual(['address', 'id', 'latitude', 'longitude', 'name', 'placeType']);
    });

    it('with serviceAreaId only the places the area covers are returned (boundary points included), others excluded', async () => {
      const r = await q(`&serviceAreaId=${W.areaId}`); expect(r.status).toBe(200);
      expect((r.data as any[]).map((p) => p.name.replace(`${tagPlaces} `, '')).sort((x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0))).toEqual(['Corner', 'Inside', 'InsideStation']);
      expect(ids(r)).toContain(corner);
    });

    it('is consistent with journey coverage resolution: a covered pickup is never refused as SERVICE_AREA_NOT_COVERED, an excluded one always is', async () => {
      const outside = (await q()).data.find((p: any) => p.name.endsWith('Outside')).id;
      const journey = (pickupPlaceId: string) => new Client(ctx).call('POST', '/search', { token: cust.access, body: { serviceTypeId: oneWay, pickupPlaceId, dropPlaceId: W.dropId, pickupAt: at(96), passengerCount: 3 } });
      const covered = await journey(corner); expect(JSON.stringify(covered.body)).not.toContain('SERVICE_AREA_NOT_COVERED'); // fails later (no route) or answers, never on coverage
      const excluded = await journey(outside); expect(excluded.status).toBe(422); expect(JSON.stringify(excluded.body)).toContain('SERVICE_AREA_NOT_COVERED');
    });

    it('combines with q, placeType, cityId and limit; the maximum limit still applies', async () => {
      const station = await q(`&serviceAreaId=${W.areaId}&placeType=railway_station&cityId=${W.cityId}`);
      expect((station.data as any[]).map((p) => p.name.replace(`${tagPlaces} `, ''))).toEqual(['InsideStation']);
      expect((await q(`&serviceAreaId=${W.areaId}&limit=2`)).data).toHaveLength(2);
      expect((await q(`&serviceAreaId=${W.areaId}&cityId=${randomUUID()}`)).data).toEqual([]);
      expect((await q(`&serviceAreaId=${W.areaId}&limit=101`)).status).toBe(400); // the existing DTO cap
      const ordered = (await q(`&serviceAreaId=${W.areaId}`)).data.map((p: any) => p.name); expect(ordered).toEqual([...ordered].sort((x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0)));
    });

    it('an invalid identifier is 400; an unknown, inactive or expired area is 404 SERVICE_AREA_NOT_FOUND', async () => {
      expect((await q('&serviceAreaId=not-a-uuid')).status).toBe(400);
      const unknown = await q(`&serviceAreaId=${randomUUID()}`); expect(unknown.status).toBe(404); expect(unknown.body.error.code).toBe('SERVICE_AREA_NOT_FOUND');
      const gone = await extraArea(20, 'Gone', true); await A('POST', `/admin/service-areas/${gone.id}/deactivate`, {});
      const inactive = await q(`&serviceAreaId=${gone.id}`); expect(inactive.status).toBe(404); expect(inactive.body.error.code).toBe('SERVICE_AREA_NOT_FOUND');
      const draft = await extraArea(19, 'DraftP', false); expect((await q(`&serviceAreaId=${draft.id}`)).status).toBe(404);
    });

    it('treats every filter value as data: injection attempts match nothing, change nothing and are not errors', async () => {
      expect((await q(`&serviceAreaId=${encodeURIComponent("' OR 1=1 --")}`)).status).toBe(400); // not a UUID
      const payload = encodeURIComponent("a' OR '1'='1");
      const withFilter = await get(`/catalogue/places?q=${payload}&serviceAreaId=${W.areaId}`); const without = await get(`/catalogue/places?q=${payload}`);
      expect([withFilter.status, without.status]).toEqual([200, 200]); expect(withFilter.data).toEqual([]); expect(without.data).toEqual([]);
      expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM places`))[0].n).toBeGreaterThan(0);
    });

    it('customer saved addresses never appear, filtered or not', async () => {
      const unique = `PrivateHome${rnd()}`;
      const added = await new Client(ctx).call('POST', '/me/addresses', { token: cust.access, body: { label: 'home', line1: `${unique} Street`, city: 'Testville', postalCode: '560001', latitude: W.lat + 0.3, longitude: W.lon + 0.3 } });
      expect(added.status).toBe(201);
      for (const url of [`/catalogue/places?q=${unique}`, `/catalogue/places?q=${unique}&serviceAreaId=${W.areaId}`, `/catalogue/places?serviceAreaId=${W.areaId}&limit=100`])
        expect(JSON.stringify((await get(url)).body)).not.toContain(unique);
    });

    it('the filter is a pickup-discovery aid, not a booking rule: an outstation journey to a drop OUTSIDE the area still searches successfully', async () => {
      const inArea = ids(await q(`&serviceAreaId=${W.areaId}`));
      expect(inArea).not.toContain(W.dropId); // the drop is outside the area, so the filtered list omits it
      const r = await new Client(ctx).call('POST', '/search', { token: cust.access, body: { serviceTypeId: oneWay, pickupPlaceId: W.pickupId, dropPlaceId: W.dropId, pickupAt: at(96), passengerCount: 3 } });
      expect(r.status).toBe(200); expect(r.data.serviceAreaId).toBe(W.areaId); expect(r.data.items.length).toBeGreaterThan(0);
      // and a client-chosen area is never trusted: search and quote accept no serviceAreaId, and the whitelist rejects one
      const bad = await new Client(ctx).call('POST', '/search', { token: cust.access, body: { serviceTypeId: oneWay, pickupPlaceId: W.pickupId, dropPlaceId: W.dropId, pickupAt: at(96), passengerCount: 3, serviceAreaId: randomUUID() } });
      expect(bad.status).toBe(400);
    });
  });
});
