import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { DbFactory } from '../../src/database/factories/db-factory';
import { Client, TestCtx, createAuthApp, registerCustomer, registerDriver } from '../support/auth-app';
import { SchemaValidator } from '../support/openapi-validate';
import { World, api, at, buildWorld, retireWorld, rnd, serviceTypeId, staffToken } from './support';

/**
 * Customer API contract: the generated OpenAPI document must describe EXACTLY what the server sends. Every response of the customer catalogue,
 * search, estimate, quotation and booking operations (and the standard error responses) is produced by the real application and validated against
 * its documented schema, field by field: envelope, nested objects, required properties, nullability, integer money and undocumented fields.
 */
describe('customer API: runtime responses match the OpenAPI contract', () => {
  let ctx: TestCtx; let doc: any; let V: SchemaValidator; let W: World; let admin: any; let cust: any; let other: any; let drv: any; let policyVersion: string;
  const cfg = () => ctx.app.get(ConfigService) as any;
  const call = (token: string | undefined, method: 'GET' | 'POST', url: string, body?: unknown, idem = false) =>
    new Client(ctx).call(method, url, { token, body, headers: idem ? { 'idempotency-key': `k-${randomUUID()}` } : undefined });

  beforeAll(async () => {
    ctx = await createAuthApp();
    doc = SwaggerModule.createDocument(ctx.app, new DocumentBuilder().setTitle('t').setVersion('1').addBearerAuth().build());
    V = new SchemaValidator(doc);
    admin = await staffToken(ctx, 'ADMIN');
    W = await buildWorld(ctx, admin.access, 18);
    const f = new DbFactory(ctx.ds.manager);
    for (let i = 0; i < 3; i++) { const v = await f.vehicle({ categoryId: W.categoryId }); await ctx.ds.query(`UPDATE vehicles SET service_area_id = $2 WHERE id = $1`, [v, W.areaId]); await f.approveRequiredDocuments({ vehicleId: v }); }
    cust = await registerCustomer(new Client(ctx)); other = await registerCustomer(new Client(ctx)); drv = await registerDriver(new Client(ctx));
    cfg().set('PRICING_TAX_MODE', 'none'); cfg().set('PAYMENT_ADVANCE_MODE', 'percent'); cfg().set('PAYMENT_ADVANCE_BPS', '2500'); cfg().set('QUOTE_VALIDITY_MINUTES', '30'); cfg().set('BOOKING_HOLD_MINUTES', '30');
    const A = api(ctx, admin.access);
    const def = await A('POST', '/admin/policies', { code: `T12C_CANC_${rnd()}`, policyType: 'cancellation', name: 'Synthetic cancellation (contract test)' });
    const ver = await A('POST', `/admin/policies/${def.data.id}/versions`, { effectiveFrom: new Date(Date.now() - 86_400_000).toISOString(), rules: [{ minHoursBeforePickup: 0, maxHoursBeforePickup: null, chargeType: 'none', refundableBps: 10000 }] });
    expect((await A('POST', `/admin/policies/versions/${ver.data.id}/publish`, {})).status).toBe(200); policyVersion = ver.data.id;
    expect((await api(ctx, admin.access)('PUT' as any, '/admin/inventory/pools', { serviceAreaId: W.areaId, vehicleCategoryId: W.categoryId, sellableUnits: 3 })).status).toBeLessThan(300);
  }, 240_000);
  afterAll(async () => {
    for (const k of ['PRICING_TAX_MODE', 'PAYMENT_ADVANCE_MODE']) cfg().set(k, 'unconfigured');
    for (const k of ['QUOTE_VALIDITY_MINUTES', 'BOOKING_HOLD_MINUTES', 'PAYMENT_ADVANCE_BPS']) cfg().set(k, '');
    await ctx.ds.query(`UPDATE policy_versions SET status = 'retired', effective_until = GREATEST(now(), effective_from + interval '1 millisecond') WHERE id = $1 AND status = 'published'`, [policyVersion]).catch(() => undefined);
    await retireWorld(ctx, admin.access, W, {}).catch(() => undefined); await ctx.close();
  });

  /** [method, documented path (no /v1), success status] of every operation of the customer commercial and booking contract. */
  const OPERATIONS: Array<[string, string, 200 | 201]> = [
    ['get', '/catalogue/service-types', 200], ['get', '/catalogue/service-areas', 200], ['get', '/catalogue/places', 200], ['get', '/catalogue/packages', 200],
    ['get', '/catalogue/vehicle-categories', 200], ['post', '/search', 200], ['post', '/quotes/estimate', 200], ['post', '/quotes', 201], ['get', '/quotes', 200],
    ['get', '/quotes/{id}', 200], ['post', '/bookings', 201], ['get', '/bookings', 200], ['get', '/bookings/{id}', 200], ['get', '/bookings/{id}/cancellation-preview', 200],
    ['post', '/bookings/{id}/cancel', 200], ['post', '/bookings/{id}/reschedule', 201],
  ];

  describe('documentation structure', () => {
    it.each(OPERATIONS)('%s %s documents the real {success, data, meta} envelope with status %i and no double wrapping', (method, path, status) => {
      const sch = V.responseSchema(method, path, status);
      expect(sch.required).toEqual(['success', 'data', 'meta']);
      expect(sch.properties.success.enum).toEqual([true]);
      expect(V.deref(sch.properties.meta).properties).toHaveProperty('requestId');
      expect(V.deref(sch.properties.meta).properties).toHaveProperty('timestamp');
      const data = sch.properties.data;
      const item = V.deref(data.type === 'array' ? data.items : data);
      expect(item?.properties).toBeDefined();
      expect(item.properties).not.toHaveProperty('success'); // the payload itself is not an envelope
      expect(V.deref(doc.paths[`/v1${path}`][method].responses[String(status === 200 ? 201 : 200)]?.content?.['application/json']?.schema ?? {})).toEqual({}); // only the true status is documented as success
    });

    it('list endpoints document an array in data; paged endpoints document {items, pagination}', () => {
      for (const p of ['/catalogue/service-types', '/catalogue/service-areas', '/catalogue/places', '/catalogue/packages', '/catalogue/vehicle-categories'])
        expect(V.responseSchema('get', p, 200).properties.data.type).toBe('array');
      for (const p of ['/quotes', '/bookings']) {
        const d = V.deref(V.responseSchema('get', p, 200).properties.data);
        expect(Object.keys(d.properties).sort()).toEqual(['items', 'pagination']);
        expect(Object.keys(V.deref(d.properties.pagination).properties).sort()).toEqual(['hasNextPage', 'hasPreviousPage', 'limit', 'page', 'total', 'totalPages']);
      }
    });

    it('every customer operation documents the standard errors it can return in the real {success:false, error, meta} shape', () => {
      const errShape = V.deref(doc.components.schemas.ApiErrorResponse);
      expect(errShape.required).toEqual(['success', 'error', 'meta']);
      expect(V.deref(errShape.properties.error).required).toEqual(['code', 'message']);
      const must: Record<string, number[]> = { '/search': [400, 401, 403, 422, 429], '/quotes/{id}': [400, 401, 403, 404, 429], '/bookings': [400, 401, 403, 404, 409, 422, 429], '/catalogue/places': [400, 401, 403, 404, 429], '/catalogue/service-areas': [401, 403, 429] };
      for (const [path, statuses] of Object.entries(must)) {
        const method = path === '/search' || path === '/bookings' ? 'post' : 'get';
        for (const st of statuses) expect([path, st, doc.paths[`/v1${path}`][method].responses[String(st)]?.content?.['application/json']?.schema?.$ref]).toEqual([path, st, '#/components/schemas/ApiErrorResponse']);
      }
    });

    it('places documents the optional serviceAreaId query parameter; the service-area DTO has exactly the approved fields', () => {
      const param = doc.paths['/v1/catalogue/places'].get.parameters.find((p: any) => p.name === 'serviceAreaId');
      expect(param).toMatchObject({ in: 'query', required: false, schema: { type: 'string' } }); expect(param.description).toMatch(/pickup discovery/i);
      const sa = V.deref(doc.components.schemas.PublicServiceAreaDto);
      expect(Object.keys(sa.properties).sort()).toEqual(['city', 'code', 'id', 'minLeadTimeMinutes', 'name', 'stateName', 'timezone']);
      expect(sa.required.sort()).toEqual(['city', 'code', 'id', 'minLeadTimeMinutes', 'name', 'stateName', 'timezone']);
      expect(Object.keys(V.deref(sa.properties.city).properties).sort()).toEqual(['id', 'name']);
    });

    it('quotation nested objects are typed; estimate and admin catalogue nullable fields declare their real types', () => {
      const quote = V.deref(doc.components.schemas.QuoteDto);
      for (const k of ['serviceType', 'serviceArea']) expect(Object.keys(V.deref(quote.properties[k]).properties).sort()).toEqual(['code', 'id', 'name']);
      const est = V.deref(doc.components.schemas.EstimateResultDto);
      expect(est.properties.distanceKm).toMatchObject({ type: 'number', nullable: true });
      expect(est.properties.durationMinutes).toMatchObject({ type: 'number', nullable: true });
      expect(est.properties.promotionCode).toMatchObject({ type: 'string', nullable: true });
      expect(doc.components.schemas.CityDto.properties.latitude).toMatchObject({ type: 'number', nullable: true });
      expect(doc.components.schemas.CityDto.properties.longitude).toMatchObject({ type: 'number', nullable: true });
      expect(doc.components.schemas.StateDto.properties.code).toMatchObject({ type: 'string', nullable: true });
      expect(doc.components.schemas.StateDto.properties.gstStateCode).toMatchObject({ type: 'string', nullable: true });
    });

    it('every *Minor amount of the customer search, estimate, quotation and booking schemas is documented as an int64 integer with no invented bounds', () => {
      const reachable = V.reachableSchemas(/^\/v1\/(search|quotes|bookings)/);
      const seen: string[] = []; const bad: string[] = [];
      for (const [name, sc] of reachable) for (const [prop, d] of Object.entries<any>(sc.properties ?? {})) {
        if (!prop.endsWith('Minor')) continue;
        seen.push(`${name}.${prop}`);
        if (d.type !== 'integer' || d.format !== 'int64' || d.minimum !== undefined || d.maximum !== undefined || d.pattern) bad.push(`${name}.${prop}: ${JSON.stringify({ type: d.type, format: d.format, minimum: d.minimum, maximum: d.maximum })}`);
      }
      expect(seen.length).toBeGreaterThanOrEqual(25); expect(bad).toEqual([]);
      // a discount line is legitimately negative: its amount carries no minimum
      expect(doc.components.schemas.FareLineDto.properties.amountMinor.minimum).toBeUndefined();
      expect(doc.components.schemas.FareLineDto.properties.amountMinor.description).toMatch(/negative for a discount/);
    });

    it('no property of any commercial or booking schema is an untyped object, and no *Minor amount is a string', () => {
      const reachable = V.reachableSchemas(/^\/v1\/(catalogue|search|quotes|bookings|admin\/(service-types|states|cities|service-areas|places|routes|packages|tariff|promotions|quotes|bookings|policies|inventory))/);
      expect(reachable.size).toBeGreaterThan(40);
      const bare: string[] = []; const money: string[] = [];
      for (const [name, sc] of reachable) for (const [prop, d] of Object.entries<any>(sc.properties ?? {})) {
        if (d.type === 'object' && !d.properties && !d.additionalProperties && !d.$ref && !d.allOf && !d.oneOf && !d.anyOf) bare.push(`${name}.${prop}`);
        if (prop.endsWith('Minor') && !['integer', 'number', 'array'].includes(d.type) && !d.oneOf) money.push(`${name}.${prop}: ${d.type}`); // never a string; the Phase 12 contract allows number
      }
      expect(bare).toEqual([]); expect(money).toEqual([]);
    });
  });

  describe('runtime responses validated against the documented schemas', () => {
    let st: string; let quoteId: string; let bookingId: string;
    const journey = (over: Record<string, unknown> = {}) => ({ serviceTypeId: st, pickupPlaceId: W.pickupId, dropPlaceId: W.dropId, pickupAt: at(96), passengerCount: 3, ...over });
    const expectContract = (method: string, path: string, status: number, r: { status: number; body: any }) => {
      expect(r.status).toBe(status);
      expect(r.body.success).toBe(true); expect(Object.keys(r.body).sort()).toEqual(['data', 'meta', 'success']); expect(Object.keys(r.body.meta).sort()).toEqual(['requestId', 'timestamp']);
      expect(V.validateResponse(method, path, status, r.body)).toEqual([]);
    };

    beforeAll(async () => { st = await serviceTypeId(ctx, 'OUTSTATION_ONE_WAY'); });

    it('catalogue: service types, service areas (bare array), places, packages, vehicle categories', async () => {
      expectContract('get', '/catalogue/service-types', 200, await call(cust.access, 'GET', '/catalogue/service-types'));
      const areas = await call(cust.access, 'GET', '/catalogue/service-areas'); expectContract('get', '/catalogue/service-areas', 200, areas); expect(areas.data.length).toBeGreaterThan(0);
      const places = await call(cust.access, 'GET', `/catalogue/places?serviceAreaId=${W.areaId}`); expectContract('get', '/catalogue/places', 200, places); expect(places.data.length).toBeGreaterThan(0);
      expectContract('get', '/catalogue/packages', 200, await call(cust.access, 'GET', '/catalogue/packages'));
      const cats = await call(cust.access, 'GET', '/catalogue/vehicle-categories'); expectContract('get', '/catalogue/vehicle-categories', 200, cats);
    });

    it('stateless search and estimate (no searchId anywhere)', async () => {
      const s = await call(cust.access, 'POST', '/search', journey()); expectContract('post', '/search', 200, s);
      expect(s.data.items.length).toBeGreaterThan(0); expect(JSON.stringify(s.body)).not.toMatch(/searchId/i);
      expectContract('post', '/quotes/estimate', 200, await call(cust.access, 'POST', '/quotes/estimate', { ...journey(), vehicleCategoryId: W.categoryId }));
      const empty = await call(cust.access, 'POST', '/search', journey({ passengerCount: 16 })); expectContract('post', '/search', 200, empty); // an empty or reasoned result is still a documented success
    });

    it('quotation create, get and list', async () => {
      const c = await call(cust.access, 'POST', '/quotes', { ...journey(), vehicleCategoryId: W.categoryId }); expectContract('post', '/quotes', 201, c); quoteId = c.data.id;
      expectContract('get', '/quotes/{id}', 200, await call(cust.access, 'GET', `/quotes/${quoteId}`));
      const l = await call(cust.access, 'GET', '/quotes'); expectContract('get', '/quotes', 200, l); expect(l.data.items.map((x: any) => x.id)).toContain(quoteId);
    });

    it('booking create, get, list, cancellation preview and cancel', async () => {
      const b = await call(cust.access, 'POST', '/bookings', { quoteId }, true); expectContract('post', '/bookings', 201, b); bookingId = b.data.id;
      expectContract('get', '/bookings/{id}', 200, await call(cust.access, 'GET', `/bookings/${bookingId}`));
      expectContract('get', '/bookings', 200, await call(cust.access, 'GET', '/bookings'));
      expectContract('get', '/bookings/{id}/cancellation-preview', 200, await call(cust.access, 'GET', `/bookings/${bookingId}/cancellation-preview`));
      const cancelled = await call(cust.access, 'POST', `/bookings/${bookingId}/cancel`, { reasonCode: 'customer_request', reasonDetail: 'contract test' }, true); expectContract('post', '/bookings/{id}/cancel', 200, cancelled);
    });

    it('error responses match the documented {success:false, error, meta} shape for 400, 401, 403, 404, 409 and 422', async () => {
      const bodyOf = (r: { body: any }) => r.body;
      const expectError = (method: string, path: string, status: number, r: { status: number; body: any }, code?: string) => {
        expect(r.status).toBe(status); expect(r.body.success).toBe(false);
        expect(V.validate(bodyOf(r), V.responseSchema(method, path, status))).toEqual([]);
        expect(Object.keys(r.body).sort()).toEqual(['error', 'meta', 'success']);
        if (code) expect(r.body.error.code).toBe(code);
      };
      expectError('get', '/quotes/{id}', 401, await call(undefined, 'GET', `/quotes/${quoteId}`));
      expectError('get', '/catalogue/service-areas', 403, await call(drv.access, 'GET', '/catalogue/service-areas'));
      expectError('get', '/quotes/{id}', 400, await call(cust.access, 'GET', '/quotes/not-a-uuid'));
      expectError('get', '/quotes/{id}', 404, await call(other.access, 'GET', `/quotes/${quoteId}`)); // another customer's quotation is not found
      expectError('post', '/search', 422, await call(cust.access, 'POST', '/search', journey({ pickupPlaceId: W.farId })), 'SERVICE_AREA_NOT_COVERED');
      expectError('get', '/catalogue/places', 404, await call(cust.access, 'GET', `/catalogue/places?serviceAreaId=${randomUUID()}`), 'SERVICE_AREA_NOT_FOUND');
      const q2 = (await call(cust.access, 'POST', '/quotes', { ...journey(), vehicleCategoryId: W.categoryId })).data.id;
      expect((await call(cust.access, 'POST', '/bookings', { quoteId: q2 }, true)).status).toBe(201);
      expectError('post', '/bookings', 409, await call(cust.access, 'POST', '/bookings', { quoteId: q2 }, true));
      const validation = await call(cust.access, 'POST', '/search', { serviceTypeId: 'x' }); expectError('post', '/search', 400, validation);
      expect(Array.isArray(validation.body.error.details)).toBe(true);
    });
  });
});
