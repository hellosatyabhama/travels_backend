import './env';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { TestCtx, createAuthApp } from '../support/auth-app';

/** Phase 16 contract over the GENERATED OpenAPI document (not over route decorators): what is documented, what it requires, and what it must never offer. */
describe('OpenAPI contract of tracking (Phase 16)', () => {
  let ctx: TestCtx; let doc: any;
  beforeAll(async () => { ctx = await createAuthApp(); doc = SwaggerModule.createDocument(ctx.app, new DocumentBuilder().setTitle('t').setVersion('1').addBearerAuth().build()); });
  afterAll(async () => { await ctx.close(); });

  const E: Array<[string, string, string | null]> = [ // method, path, required permission
    ['get', '/driver/tracking/consent-notice', 'tracking:share'], ['get', '/driver/trips/{id}/tracking', 'tracking:share'], ['post', '/driver/trips/{id}/tracking/start', 'tracking:share'],
    ['post', '/driver/trips/{id}/tracking/privacy-stop', 'tracking:share'], ['post', '/driver/trips/{id}/locations', 'tracking:share'],
    ['get', '/trips/booking/{bookingId}/tracking', 'tracking:read'],
    ['get', '/admin/tracking/trips', 'tracking:read'], ['get', '/admin/tracking/trips/{tripId}', 'tracking:read'], ['get', '/admin/tracking/trips/{tripId}/history', 'tracking:history'],
    ['post', '/admin/tracking/trips/{tripId}/close', 'tracking:manage'], ['post', '/admin/tracking/trips/{tripId}/approve-resume', 'tracking:manage'],
    ['get', '/admin/tracking/maintenance', 'tracking:manage'], ['post', '/admin/tracking/maintenance/partitions', 'tracking:manage'],
  ];
  const op = (m: string, p: string) => doc.paths[`/v1${p}`]?.[m] ?? doc.paths[p]?.[m];
  // /probe/* belongs to the test harness (ProbeModule), never to the application, so it is not counted
  const all = () => Object.entries<any>(doc.paths).filter(([p]) => !p.startsWith('/v1/probe')).flatMap(([p, ops]) => Object.keys(ops).filter((m) => ['get', 'post', 'put', 'patch', 'delete'].includes(m)).map((m) => `${m} ${p.replace(/^\/v1/, '')}`));

  it('parses, and counts every operation of the application (real document)', () => {
    const paths = Object.keys(doc.paths).filter((p) => !p.startsWith('/v1/probe')).length; const ops = all().length;
    const tracking = all().filter((k) => E.some(([m, p]) => k === `${m} ${p}`));
    // eslint-disable-next-line no-console
    console.log(`OPENAPI paths=${paths} operations=${ops} tracking=${tracking.length}`);
    expect(tracking).toHaveLength(E.length);
    expect(ops).toBe(352 + E.length + 23 + 75 + 1); // the Phase 15 baseline, the Phase 16 operations, the 23 Phase 17 notification operations, the 75 Phase 18 finance operations and GET /catalogue/service-areas (post-Phase 18 customer integration)
  });

  it('documents every tracking endpoint with a summary, a tag, bearer security and a typed success response', () => {
    const problems: string[] = [];
    for (const [m, p] of E) {
      const o = op(m, p);
      if (!o) { problems.push(`${m} ${p}: missing`); continue; }
      if (!o.summary) problems.push(`${m} ${p}: no summary`);
      if (!o.tags?.length) problems.push(`${m} ${p}: no tag`);
      if (!JSON.stringify(o.security ?? []).includes('bearer')) problems.push(`${m} ${p}: not bearer-protected`);
      const ok = Object.entries<any>(o.responses ?? {}).find(([c]) => /^2/.test(c));
      const sch = ok?.[1].content?.['application/json']?.schema;
      if (!(sch && (sch.$ref || sch.type || sch.allOf))) problems.push(`${m} ${p}: success response has no schema`);
    }
    expect(problems).toEqual([]);
  });

  it('documents, for every operation, the permission it needs, whether it needs step-up, and the disabled-mode answer of the driver operations', () => {
    const stepUp = new Set(['post /admin/tracking/trips/{tripId}/close', 'post /admin/tracking/trips/{tripId}/approve-resume', 'post /admin/tracking/maintenance/partitions']);
    const problems: string[] = [];
    for (const [m, p, perm] of E) {
      const o = op(m, p); if (!o) continue;
      if (o['x-required-permission'] !== perm) problems.push(`${m} ${p}: permission ${o['x-required-permission']} != ${perm}`);
      if (o['x-step-up'] !== stepUp.has(`${m} ${p}`)) problems.push(`${m} ${p}: step-up flag ${o['x-step-up']}`);
      if (!o.responses?.['401'] || !o.responses?.['403']) problems.push(`${m} ${p}: 401/403 not documented`);
      if (perm === 'tracking:share' && !/TRACKING_DISABLED/.test(JSON.stringify(o.responses?.['409'] ?? {}))) problems.push(`${m} ${p}: disabled-mode 409 not documented`);
    }
    expect(problems).toEqual([]);
  });

  it('lists no undocumented tracking route', () => {
    const known = new Set(E.map(([m, p]) => `${m} ${p}`));
    expect(all().filter((k) => /\/tracking|\/locations/.test(k)).filter((k) => !known.has(k))).toEqual([]);
  });

  it('never accepts an owner, a trip or a vehicle from a client, and keeps the customer projection narrow', () => {
    const props = (n: string) => Object.keys(doc.components.schemas[n]?.properties ?? {});
    for (const n of ['StartTrackingDto', 'PrivacyStopDto', 'IngestLocationsDto', 'TrackingReasonDto']) expect(props(n).filter((k) => /^(driver|vehicle|assignment|trip|user|account)/i.test(k))).toEqual([]);
    expect(props('CustomerTrackingDto').sort()).toEqual(['position', 'serverTime', 'staleAfterSeconds', 'state', 'tripId']);
    expect(props('TrackedPositionDto').filter((k) => /driver|vehicle|device|session|flag|speed/i.test(k))).toEqual([]);
    expect(props('ConsentNoticeDto').sort()).toEqual(['content', 'effectiveFrom', 'id', 'title', 'version']);
  });

  it('describes no distance, ETA or route (those are deferred decisions)', () => {
    const text = JSON.stringify(Object.fromEntries(Object.entries<any>(doc.paths).filter(([p]) => /tracking|locations/.test(p))));
    expect(text).not.toMatch(/\beta\b|estimated.arrival|distanceKm|routeDistance|polyline/i);
  });
});
