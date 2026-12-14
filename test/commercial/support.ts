import { createHash, randomUUID } from 'node:crypto';
import { DbFactory } from '../../src/database/factories/db-factory';
import { Client, TestCtx } from '../support/auth-app';

export { staffToken } from '../customers/support';

/** All amounts below are SYNTHETIC test numbers. They are not tariffs and are never seeded. */
export const rnd = () => randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();

export const square = (lon: number, lat: number, size = 1) => ({
  type: 'Polygon' as const,
  coordinates: [[[lon, lat], [lon + size, lat], [lon + size, lat + size], [lon, lat + size], [lon, lat]]],
});

/** One request per call, each from its own client address, so the (real, Redis-backed) per-client rate limits never interfere with a fixture. */
export const api = (ctx: TestCtx, token?: string) =>
  (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown) => new Client(ctx).call(method, url, { token, body });

/** A pickup instant `hours` from now in the +05:30 form the API requires. */
export const at = (hours: number) => {
  const d = new Date(Date.now() + hours * 3_600_000);
  const ist = new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 19);
  return `${ist}+05:30`;
};

export interface World {
  stateId: string; cityId: string; areaId: string; areaCode: string; lon: number; lat: number;
  pickupId: string; dropId: string; farId: string; routeOut: string; routeBack: string | null;
  categoryId: string; planId: string; versionId: string;
}

/**
 * Builds a complete synthetic commercial world THROUGH THE ADMIN API (so it exercises the endpoints): state, city, an active service area around
 * (lon, lat), a pickup place inside it, a drop place outside it, an active one-way route of 100 km, an active category and a published, active tariff.
 * Expected one-way fare: base 10000 + 100 km x 1500 = 160000 paise.
 */
export async function buildWorld(ctx: TestCtx, adminToken: string, k: number, opts: { minLead?: number } = {}): Promise<World> {
  const call = api(ctx, adminToken);
  const tag = rnd();
  const lon = 60 + k * 4; const lat = 10;
  const state = await call('POST', '/admin/states', { name: `T12 State ${tag}` });
  const city = await call('POST', '/admin/cities', { stateId: state.data.id, name: `T12 City ${tag}`, latitude: lat + 0.5, longitude: lon + 0.5 });
  const area = await call('POST', '/admin/service-areas', { cityId: city.data.id, code: `T12_${tag}`, name: `T12 Area ${tag}`, boundary: square(lon, lat), minLeadTimeMinutes: opts.minLead ?? 60 });
  if (area.status !== 201) throw new Error(`area: ${JSON.stringify(area.body)}`);
  const act = await call('POST', `/admin/service-areas/${area.data.id}/activate`, {});
  if (act.status !== 200) throw new Error(`area activate: ${JSON.stringify(act.body)}`);
  const place = async (name: string, lo: number, la: number, placeType = 'landmark') => {
    const r = await call('POST', '/admin/places', { placeType, name: `${name} ${tag}`, latitude: la, longitude: lo, cityId: city.data.id });
    if (r.status !== 201) throw new Error(`place: ${JSON.stringify(r.body)}`);
    return r.data.id as string;
  };
  const pickupId = await place('Pickup', lon + 0.5, lat + 0.5);
  const dropId = await place('Drop', lon + 2.5, lat + 0.5);
  const farId = await place('Far', lon + 3, lat + 3);
  const stOneWay = await serviceTypeId(ctx, 'OUTSTATION_ONE_WAY');
  const route = async (from: string, to: string, km: number, minutes: number) => {
    const r = await call('POST', '/admin/routes', { originPlaceId: from, destinationPlaceId: to, serviceTypeId: undefined, distanceKm: km, durationMinutes: minutes });
    if (r.status !== 201) throw new Error(`route: ${JSON.stringify(r.body)}`);
    const a = await call('POST', `/admin/routes/${r.data.id}/activate`, {});
    if (a.status !== 200) throw new Error(`route activate: ${JSON.stringify(a.body)}`);
    return r.data.id as string;
  };
  const routeOut = await route(pickupId, dropId, 100, 120);
  const categoryId = await new DbFactory(ctx.ds.manager).testCategory();
  const plan = await call('POST', '/admin/tariff-plans', { code: `T12_P_${tag}`, name: 'Synthetic plan', serviceTypeId: stOneWay, vehicleCategoryId: categoryId });
  if (plan.status !== 201) throw new Error(`plan: ${JSON.stringify(plan.body)}`);
  const version = await call('POST', `/admin/tariff-plans/${plan.data.id}/versions`, { effectiveFrom: new Date(Date.now() - 86_400_000).toISOString(), baseFareMinor: 10000, perKmMinor: 1500, tollHandling: 'payable_at_actual', parkingHandling: 'payable_at_actual' });
  if (version.status !== 201) throw new Error(`version: ${JSON.stringify(version.body)}`);
  const pub = await call('POST', `/admin/tariff-versions/${version.data.id}/publish`, {});
  if (pub.status !== 200) throw new Error(`publish: ${JSON.stringify(pub.body)}`);
  const pa = await call('POST', `/admin/tariff-plans/${plan.data.id}/activate`, {});
  if (pa.status !== 200) throw new Error(`plan activate: ${JSON.stringify(pa.body)}`);
  return { stateId: state.data.id, cityId: city.data.id, areaId: area.data.id, areaCode: `T12_${tag}`, lon, lat, pickupId, dropId, farId, routeOut, routeBack: null, categoryId, planId: plan.data.id, versionId: version.data.id };
}

export const serviceTypeId = async (ctx: TestCtx, code: string): Promise<string> => (await ctx.ds.query(`SELECT id FROM service_types WHERE code = $1`, [code]))[0].id;

/** One published cancellation policy version (the schema requires one on every quote). Returns a cleanup function. */
export async function publishCancellationPolicy(ctx: TestCtx): Promise<() => Promise<void>> {
  const tag = rnd();
  const def = (await ctx.ds.query(`INSERT INTO policy_definitions (code, policy_type, name) VALUES ($1,'cancellation',$2) RETURNING id`, [`T12_CANCEL_${tag}`, 'Synthetic cancellation policy'])) [0];
  const v = (await ctx.ds.query(
    `INSERT INTO policy_versions (policy_definition_id, version_number, status, effective_from, published_at, content_sha256) VALUES ($1,1,'published', now() - interval '1 day', now(), $2) RETURNING id`,
    [def.id, createHash('sha256').update(tag).digest('hex')]))[0];
  return async () => { await ctx.ds.query(`UPDATE policy_versions SET status = 'retired', effective_until = now() WHERE id = $1`, [v.id]); };
}

/** Leaves no ACTIVE commercial configuration behind (published rows are immutable, so they are retired, never deleted). */
export async function retireWorld(ctx: TestCtx, adminToken: string, w: World, extra: { routes?: string[]; plans?: string[]; promotions?: string[]; packages?: string[]; areas?: string[] } = {}) {
  const call = api(ctx, adminToken);
  for (const id of extra.promotions ?? []) await call('POST', `/admin/promotions/${id}/expire`, {});
  for (const id of [w.planId, ...(extra.plans ?? [])]) await call('POST', `/admin/tariff-plans/${id}/archive`, {});
  await ctx.ds.query(`UPDATE tariff_versions SET status = 'retired' WHERE status = 'published' AND tariff_plan_id = ANY($1::uuid[])`, [[w.planId, ...(extra.plans ?? [])]]);
  for (const id of [w.routeOut, ...(w.routeBack ? [w.routeBack] : []), ...(extra.routes ?? [])]) await call('POST', `/admin/routes/${id}/deactivate`, {});
  for (const id of extra.packages ?? []) await call('POST', `/admin/packages/${id}/deactivate`, {});
  for (const id of [w.areaId, ...(extra.areas ?? [])]) await call('POST', `/admin/service-areas/${id}/deactivate`, {});
  await ctx.ds.query(`UPDATE vehicle_categories SET status = 'inactive' WHERE id = $1`, [w.categoryId]);
}
