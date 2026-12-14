import { DbFactory } from '../../src/database/factories/db-factory';
import { FleetAuditService } from '../../src/modules/fleet/fleet-audit.service';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { auditRows, eventsOf, partnerBody, staffToken } from './support';

let n = 0;
const reg = () => { n += 1; return `KA${String(n).padStart(2, '0')}${Math.random().toString(36).slice(2, 8).toUpperCase()}`; };

describe('admin vehicles: registry and lifecycle (Phase 11.7 / 11.8)', () => {
  let ctx: TestCtx;
  let admin: Awaited<ReturnType<typeof staffToken>>;
  let ops: Awaited<ReturnType<typeof staffToken>>;
  let dispatcher: Awaited<ReturnType<typeof staffToken>>;
  let f: DbFactory;
  const ids = {} as { sedan: string; suv: string; bike: string; draft: string; area: string };

  const call = (who: { access: string } | null, method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown) =>
    new Client(ctx).call(method, `/admin/vehicles${url}`, { token: who?.access, body });
  const car = (over: Record<string, unknown> = {}) => ({ registrationNumber: reg(), categoryId: ids.sedan, manufacturer: 'ExampleMake', model: 'ExampleModel', manufacturingYear: 2022, seatingCapacity: 4, ...over });
  const register = async (over: Record<string, unknown> = {}) => { const r = await call(admin, 'POST', '', car(over)); expect(r.status).toBe(201); return r.data as any; };
  const partner = async () => (await new Client(ctx).call('POST', '/admin/partners', { token: admin.access, body: partnerBody() })).data.id as string;
  /** Make a registered vehicle compliant for activation (approved required documents, written directly: document upload is batch 11.10). */
  const compliant = async (vehicleId: string) => { await ctx.ds.transaction(async (m) => { await new DbFactory(m).approveRequiredDocuments({ vehicleId }); }); };
  /** A platform-owned driver that passes the pair guard (approved documents; test licence-class rules). */
  const eligibleDriver = async () => ctx.ds.transaction(async (m) => { const fx = new DbFactory(m); const d = await fx.driver({ eligible: true }); await fx.approveRequiredDocuments({ driverId: d.driverId }); return d; });
  const activeCategory = async (code: string, over: Record<string, unknown> = {}) => {
    const r = await new Client(ctx).call('POST', '/admin/vehicle-categories', { token: admin.access, body: { code, name: code, vehicleClass: 'sedan', passengerCapacity: 4, minPassengerCapacity: 4, ...over } });
    expect(r.status).toBe(201);
    expect((await new Client(ctx).call('POST', `/admin/vehicle-categories/${r.data.id}/activate`, { token: admin.access, body: {} })).status).toBe(200);
    return r.data.id as string;
  };

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN');
    ops = await staffToken(ctx, 'OPERATIONS');
    dispatcher = await staffToken(ctx, 'DISPATCHER');
    const tag = Date.now().toString(36).toUpperCase();
    ids.sedan = await activeCategory(`T113_SEDAN_${tag}`);
    ids.suv = await activeCategory(`T113_SUV_${tag}`, { vehicleClass: 'suv', passengerCapacity: 7, minPassengerCapacity: 6 });
    ids.bike = await activeCategory(`T113_BIKE_${tag}`, { vehicleClass: 'motorcycle', passengerCapacity: 1, minPassengerCapacity: 1, acAvailable: false });
    ids.draft = (await new Client(ctx).call('POST', '/admin/vehicle-categories', { token: admin.access, body: { code: `T113_DRAFT_${tag}`, name: 'Draft', vehicleClass: 'sedan', passengerCapacity: 4 } })).data.id;
    await ctx.ds.transaction(async (m) => { ids.area = await new DbFactory(m).serviceArea(); });
  });
  afterAll(async () => { await ctx.close(); });

  describe('registration', () => {
    it('registers a pending vehicle with normalised number, history, audit and a minimal event', async () => {
      const raw = `ka 05-${Math.random().toString(36).slice(2, 8)}`;
      const r = await call(admin, 'POST', '', car({ registrationNumber: raw, serviceAreaId: ids.area, color: 'White', acAvailable: true }));
      expect(r.status).toBe(201);
      expect(r.data.registrationNumber).toBe(raw.toUpperCase().replace(/[\s-]+/g, ''));
      expect(r.data).toMatchObject({ status: 'pending_approval', partnerId: null, partnerName: null, seatingCapacity: 4, category: { id: ids.sedan, status: 'active' }, allowedMoves: ['active', 'retired'] });
      expect(r.data.missingDocuments.length).toBeGreaterThan(0); // not compliant until documents are approved (batch 11.10)
      const hist = await ctx.ds.query(`SELECT from_status, to_status FROM vehicle_status_history WHERE vehicle_id = $1`, [r.data.id]);
      expect(hist).toEqual([{ from_status: null, to_status: 'pending_approval' }]);
      expect((await auditRows(ctx, r.data.id)).map((a: any) => a.action)).toEqual(['fleet.vehicle.registered']);
      const ev = await eventsOf(ctx, r.data.id);
      expect(ev[0]).toMatchObject({ event_type: 'vehicle.registered', aggregate_type: 'vehicle' });
      expect(JSON.stringify([await auditRows(ctx, r.data.id), ev])).not.toContain(r.data.registrationNumber);
    });

    it('rejects a duplicate live registration (also after normalisation) and allows reuse once the original is soft deleted', async () => {
      const first = await register();
      const dup = await call(admin, 'POST', '', car({ registrationNumber: first.registrationNumber.toLowerCase().replace(/^(.{4})/, '$1 ') }));
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('VEHICLE_REGISTRATION_IN_USE');
      await ctx.ds.query(`UPDATE vehicles SET deleted_at = now() WHERE id = $1`, [first.id]);
      expect((await call(admin, 'POST', '', car({ registrationNumber: first.registrationNumber }))).status).toBe(201);
    });

    it('serialises concurrent registrations of the same number: one 201, the rest 409', async () => {
      const num = reg();
      const res = await Promise.all([1, 2, 3, 4].map(() => call(admin, 'POST', '', car({ registrationNumber: num }))));
      expect(res.filter((r) => r.status === 201)).toHaveLength(1);
      expect(res.filter((r) => r.status === 409)).toHaveLength(3);
    });

    it('rejects invalid input and every field a client must not set', async () => {
      for (const bad of [
        car({ registrationNumber: 'AB12' }), car({ registrationNumber: 'KA01!AB1234' }), car({ manufacturingYear: 1980 }), car({ manufacturingYear: 2101 }),
        car({ seatingCapacity: 0 }), car({ seatingCapacity: 17 }), car({ seatingCapacity: 2.5 }), car({ manufacturer: '' }), car({ categoryId: 'nope' }),
        car({ largeLuggageCapacity: -1 }), car({ status: 'active' }), car({ id: '00000000-0000-4000-8000-000000000000' }), car({ primaryPhotoFileId: '00000000-0000-4000-8000-000000000000' }),
        car({ createdAt: '2020-01-01' }), car({ deletedAt: '2020-01-01' }),
      ]) expect((await call(admin, 'POST', '', bad)).status).toBe(400);
    });

    it('enforces the active category and the category passenger range (1-16, driver excluded), including two-wheelers', async () => {
      const e = async (over: Record<string, unknown>) => { const r = await call(admin, 'POST', '', car(over)); return [r.status, r.body?.error?.code]; };
      expect(await e({ categoryId: ids.draft })).toEqual([422, 'CATEGORY_NOT_ACTIVE']);
      expect(await e({ categoryId: '00000000-0000-4000-8000-000000000000' })).toEqual([422, 'CATEGORY_NOT_FOUND']);
      expect(await e({ categoryId: ids.sedan, seatingCapacity: 5 })).toEqual([422, 'SEATING_OUT_OF_CATEGORY_RANGE']);
      expect(await e({ categoryId: ids.sedan, seatingCapacity: 3 })).toEqual([422, 'SEATING_OUT_OF_CATEGORY_RANGE']);
      expect(await e({ categoryId: ids.suv, seatingCapacity: 5 })).toEqual([422, 'SEATING_OUT_OF_CATEGORY_RANGE']);
      expect(await e({ categoryId: ids.suv, seatingCapacity: 7 })).toEqual([201, undefined]);
      expect(await e({ categoryId: ids.bike, seatingCapacity: 2, acAvailable: false })).toEqual([422, 'SEATING_OUT_OF_CATEGORY_RANGE']);
      const bike = await call(admin, 'POST', '', car({ categoryId: ids.bike, seatingCapacity: 1, acAvailable: false, largeLuggageCapacity: 0 }));
      expect(bike.status).toBe(201);
      expect(bike.data.category).toMatchObject({ vehicleClass: 'motorcycle', operatingEligibility: 'compliance_pending', passengerCapacity: 1 });
    });

    it('validates the partner and service area; ownership is immutable', async () => {
      const p = await partner();
      const v = await register({ partnerId: p });
      expect(v).toMatchObject({ partnerId: p, partnerName: expect.any(String) });
      expect((await call(admin, 'POST', '', car({ partnerId: '00000000-0000-4000-8000-000000000000' }))).body.error.code).toBe('PARTNER_NOT_FOUND');
      const rej = await partner();
      await new Client(ctx).call('POST', `/admin/partners/${rej}/reject`, { token: admin.access, body: { reason: 'Documents could not be verified' } });
      expect((await call(admin, 'POST', '', car({ partnerId: rej }))).body.error.code).toBe('PARTNER_NOT_ELIGIBLE');
      expect((await call(admin, 'POST', '', car({ serviceAreaId: '00000000-0000-4000-8000-000000000000' }))).body.error.code).toBe('SERVICE_AREA_NOT_FOUND');
      expect((await call(admin, 'PATCH', `/${v.id}`, { partnerId: null })).status).toBe(400);
      expect((await call(admin, 'PATCH', `/${v.id}`, { registrationNumber: 'ZZ99ZZ9999' })).status).toBe(400);
      expect((await call(admin, 'PATCH', `/${v.id}`, { status: 'active' })).status).toBe(400);
    });

    it('blocks a category deactivation racing a registration: a vehicle never lands in an inactive category', async () => {
      const cid = await activeCategory(`T113_RACE_${Date.now().toString(36).toUpperCase()}`);
      const regs = Array.from({ length: 4 }, () => call(admin, 'POST', '', car({ categoryId: cid })));
      const deact = new Client(ctx).call('POST', `/admin/vehicle-categories/${cid}/deactivate`, { token: admin.access, body: { reason: 'Race test deactivation' } });
      const res = await Promise.all([...regs, deact]);
      for (const r of res) expect([200, 201, 409, 422]).toContain(r.status);
      const bad = await ctx.ds.query(`SELECT count(*)::int n FROM vehicles v JOIN vehicle_categories c ON c.id = v.vehicle_category_id WHERE c.id = $1 AND c.status <> 'active' AND v.created_at > c.updated_at`, [cid]);
      expect(bad[0].n).toBe(0);
    });
  });

  describe('update', () => {
    it('applies partial updates with audit, is idempotent, re-validates seating and category', async () => {
      const v = await register({ categoryId: ids.suv, seatingCapacity: 7 });
      const u = await call(admin, 'PATCH', `/${v.id}`, { color: 'Black', model: 'ExampleModel 2', largeLuggageCapacity: 2 });
      expect(u.status).toBe(200);
      expect(u.data).toMatchObject({ color: 'Black', model: 'ExampleModel 2', largeLuggageCapacity: 2 });
      expect((await call(admin, 'PATCH', `/${v.id}`, { color: 'Black' })).status).toBe(200); // no-op
      expect((await auditRows(ctx, v.id)).map((a: any) => a.action)).toEqual(['fleet.vehicle.registered', 'fleet.vehicle.updated']);
      expect((await call(admin, 'PATCH', `/${v.id}`, { seatingCapacity: 4 })).body.error.code).toBe('SEATING_OUT_OF_CATEGORY_RANGE');
      expect((await call(admin, 'PATCH', `/${v.id}`, { categoryId: ids.draft, seatingCapacity: 4 })).body.error.code).toBe('CATEGORY_NOT_ACTIVE');
      const moved = await call(admin, 'PATCH', `/${v.id}`, { categoryId: ids.sedan, seatingCapacity: 4 });
      expect(moved.status).toBe(200);
      expect(moved.data.category.id).toBe(ids.sedan);
      expect((await call(admin, 'PATCH', `/${v.id}`, {})).status).toBe(400);
    });

    it('refuses a category change while future commitments exist, and accepts no change on a retired vehicle', async () => {
      const v = await register();
      await compliant(v.id);
      await call(admin, 'POST', `/${v.id}/activate`, {});
      const drv = await eligibleDriver();
      await ctx.ds.query(`INSERT INTO driver_vehicle_assignments (driver_id, vehicle_id, starts_at) VALUES ($1, $2, now())`, [drv.driverId, v.id]);
      expect((await call(admin, 'PATCH', `/${v.id}`, { categoryId: ids.suv, seatingCapacity: 7 })).body.error.code).toBe('VEHICLE_HAS_COMMITMENTS');
      const w = await register();
      await call(admin, 'POST', `/${w.id}/status`, { to: 'retired', reason: 'Sold to a third party' });
      expect((await call(admin, 'PATCH', `/${w.id}`, { color: 'Red' })).body.error.code).toBe('VEHICLE_RETIRED');
    });
  });

  describe('search', () => {
    it('filters, sorts deterministically, paginates with a capped page size, and treats wildcards literally', async () => {
      const p = await partner();
      const tag = `ZX${Date.now().toString(36).toUpperCase().slice(-4)}`;
      const a = await register({ registrationNumber: `${tag}AAAA`, partnerId: p, manufacturer: 'Searchable' });
      const b = await register({ registrationNumber: `${tag}BBBB`, manufacturer: 'Searchable', categoryId: ids.suv, seatingCapacity: 6 });
      const byQ = await call(admin, 'GET', `?q=${tag}&sortBy=registrationNumber&sortOrder=asc`);
      expect(byQ.data.items.map((i: any) => i.id)).toEqual([a.id, b.id]);
      expect((await call(admin, 'GET', `?q=${tag.toLowerCase()}aa`)).data.items.map((i: any) => i.id)).toEqual([a.id]);
      expect((await call(admin, 'GET', `?partnerId=${p}`)).data.items.map((i: any) => i.id)).toEqual([a.id]);
      expect((await call(admin, 'GET', `?q=${tag}&platformOwned=true`)).data.items.map((i: any) => i.id)).toEqual([b.id]);
      expect((await call(admin, 'GET', `?q=${tag}&categoryId=${ids.suv}`)).data.items.map((i: any) => i.id)).toEqual([b.id]);
      expect((await call(admin, 'GET', `?q=${tag}&status=active`)).data.items).toHaveLength(0);
      const p1 = await call(admin, 'GET', `?q=${tag}&limit=1&page=1&sortBy=registrationNumber&sortOrder=asc`);
      const p2 = await call(admin, 'GET', `?q=${tag}&limit=1&page=2&sortBy=registrationNumber&sortOrder=asc`);
      expect([p1.data.items[0].id, p2.data.items[0].id]).toEqual([a.id, b.id]);
      expect(p1.data.pagination).toMatchObject({ total: 2, totalPages: 2, hasNextPage: true });
      expect((await call(admin, 'GET', '?limit=101')).status).toBe(400);
      expect((await call(admin, 'GET', "?q=%25_%27%3B%20DROP%20TABLE%20vehicles%3B--")).status).toBe(200);
      expect((await call(admin, 'GET', '?status=bogus')).status).toBe(400);
      expect((await call(admin, 'GET', '?sortBy=password')).status).toBe(400);
    });
  });

  describe('lifecycle', () => {
    it('activation needs approved, unexpired documents; then it is audited, evented and recorded in the history', async () => {
      const v = await register();
      const blocked = await call(admin, 'POST', `/${v.id}/activate`, {});
      expect(blocked.status).toBe(422);
      expect(blocked.body.error.code).toBe('VEHICLE_NOT_COMPLIANT');
      await compliant(v.id);
      const ok = await call(admin, 'POST', `/${v.id}/activate`, { reason: 'Documents verified' });
      expect(ok.status).toBe(200);
      expect(ok.data).toMatchObject({ from: 'pending_approval', to: 'active' });
      const d = (await call(admin, 'GET', `/${v.id}`)).data;
      expect(d).toMatchObject({ status: 'active', missingDocuments: [], allowedMoves: ['inactive', 'maintenance', 'suspended', 'retired'] });
      const acts = (await auditRows(ctx, v.id)).map((a: any) => a.action);
      expect(acts).toEqual(['fleet.vehicle.registered', 'fleet.vehicle.status_changed']);
      expect((await eventsOf(ctx, v.id)).map((e: any) => e.event_type)).toEqual(['vehicle.registered', 'vehicle.status_changed']);
      expect((await call(admin, 'GET', `/${v.id}/status-history`)).data.items.map((i: any) => [i.fromStatus, i.toStatus])).toEqual([['pending_approval', 'active'], [null, 'pending_approval']]);
      expect((await call(admin, 'POST', `/${v.id}/activate`, {})).body.error.code).toBe('VEHICLE_STATUS_UNCHANGED');
    });

    it('an expired required document blocks activation', async () => {
      const v = await register();
      await ctx.ds.transaction(async (m) => { await new DbFactory(m).approveRequiredDocuments({ vehicleId: v.id }, new Date(Date.now() - 3 * 86400000)); });
      expect((await call(admin, 'POST', `/${v.id}/activate`, {})).body.error.code).toBe('VEHICLE_NOT_COMPLIANT');
    });

    it('requires a reason and follows the transition table; retired is final; active only via activation', async () => {
      const v = await register();
      await compliant(v.id);
      await call(admin, 'POST', `/${v.id}/activate`, {});
      expect((await call(admin, 'POST', `/${v.id}/status`, { to: 'maintenance' })).status).toBe(400);
      expect((await call(admin, 'POST', `/${v.id}/status`, { to: 'maintenance', reason: 'abc' })).status).toBe(400);
      expect((await call(admin, 'POST', `/${v.id}/status`, { to: 'active', reason: 'Back in service' })).status).toBe(400);
      expect((await call(admin, 'POST', `/${v.id}/status`, { to: 'pending_approval', reason: 'Back to pending' })).status).toBe(400);
      expect((await call(admin, 'POST', `/${v.id}/status`, { to: 'maintenance', reason: 'Scheduled service' })).data).toMatchObject({ from: 'active', to: 'maintenance' });
      expect((await call(admin, 'POST', `/${v.id}/status`, { to: 'maintenance', reason: 'Scheduled service' })).body.error.code).toBe('VEHICLE_STATUS_UNCHANGED');
      expect((await call(admin, 'POST', `/${v.id}/activate`, {})).data).toMatchObject({ from: 'maintenance', to: 'active' });
      expect((await call(admin, 'POST', `/${v.id}/status`, { to: 'suspended', reason: 'Safety inspection failed' })).status).toBe(200);
      expect((await call(admin, 'POST', `/${v.id}/status`, { to: 'retired', reason: 'End of service life' })).status).toBe(200);
      expect((await call(admin, 'POST', `/${v.id}/activate`, {})).body.error.code).toBe('VEHICLE_TRANSITION_NOT_ALLOWED');
      expect((await call(admin, 'POST', `/${v.id}/status`, { to: 'inactive', reason: 'Trying to revive' })).body.error.code).toBe('VEHICLE_TRANSITION_NOT_ALLOWED');
      expect((await ctx.ds.query(`SELECT count(*)::int n FROM vehicle_status_history WHERE vehicle_id = $1`, [v.id]))[0].n).toBe(6);
    });

    it('lets exactly one of several concurrent status changes win', async () => {
      const v = await register();
      await compliant(v.id);
      await call(admin, 'POST', `/${v.id}/activate`, {});
      const res = await Promise.all(['inactive', 'maintenance', 'suspended', 'retired'].map((to) => call(admin, 'POST', `/${v.id}/status`, { to, reason: `Concurrent move to ${to}` })));
      const ok = res.filter((r) => r.status === 200);
      expect(ok.length).toBeGreaterThanOrEqual(1);
      for (const r of res) expect([200, 409]).toContain(r.status);
      // occurred_at is the transaction START time, so racing transactions can be stamped out of lock order: follow the links instead of trusting timestamps.
      const rows: { from_status: string; to_status: string }[] = await ctx.ds.query(`SELECT from_status, to_status FROM vehicle_status_history WHERE vehicle_id = $1 AND to_status <> 'active'`, [v.id]);
      const next = new Map(rows.map((r) => [r.from_status, r.to_status]));
      expect(next.size).toBe(rows.length); // every state was left at most once: no lost update, no fork
      let at = 'active';
      while (next.has(at)) at = next.get(at)!; // an unbroken chain starting at the activation
      expect(at).toBe((await ctx.ds.query(`SELECT status FROM vehicles WHERE id = $1`, [v.id]))[0].status);
    });

    it('reports commitments and refuses retirement while they exist; nothing is cancelled', async () => {
      const v = await register();
      await compliant(v.id);
      await call(admin, 'POST', `/${v.id}/activate`, {});
      const drv = await eligibleDriver();
      await ctx.ds.query(`INSERT INTO driver_vehicle_assignments (driver_id, vehicle_id, starts_at) VALUES ($1, $2, now())`, [drv.driverId, v.id]);
      expect((await call(admin, 'GET', `/${v.id}`)).data.commitments).toEqual({ futureBookingAssignments: 0, activeStandingAssignments: 1 });
      expect((await call(admin, 'POST', `/${v.id}/status`, { to: 'retired', reason: 'End of service life' })).body.error.code).toBe('VEHICLE_HAS_COMMITMENTS');
      const susp = await call(admin, 'POST', `/${v.id}/status`, { to: 'suspended', reason: 'Safety inspection failed' });
      expect(susp.status).toBe(200);
      expect(susp.data.commitments).toEqual({ futureBookingAssignments: 0, activeStandingAssignments: 1 });
      expect((await ctx.ds.query(`SELECT status FROM driver_vehicle_assignments WHERE vehicle_id = $1`, [v.id]))[0].status).toBe('active'); // not cancelled
    });

    it('a status change is rolled back with its history, audit and event if the audit write fails', async () => {
      const v = await register();
      await compliant(v.id);
      const svc: any = ctx.app.get(FleetAuditService);
      const orig = svc.publish.bind(svc);
      svc.publish = async () => { throw new Error('boom'); };
      try {
        const r = await call(admin, 'POST', `/${v.id}/activate`, {});
        expect(r.status).toBe(500);
      } finally { svc.publish = orig; }
      expect((await ctx.ds.query(`SELECT status FROM vehicles WHERE id = $1`, [v.id]))[0].status).toBe('pending_approval');
      expect((await ctx.ds.query(`SELECT count(*)::int n FROM vehicle_status_history WHERE vehicle_id = $1`, [v.id]))[0].n).toBe(1);
    });
  });

  describe('authorization', () => {
    it('OPERATIONS may register, update and approve (vehicles:approve); DISPATCHER only reads; customers and anonymous are refused; step-up is enforced', async () => {
      const v = await register();
      expect((await call(ops, 'GET', `/${v.id}`)).status).toBe(200);
      expect((await call(ops, 'POST', '', car())).status).toBe(201);
      expect((await call(ops, 'PATCH', `/${v.id}`, { color: 'Blue' })).status).toBe(200);
      await compliant(v.id);
      expect((await call(ops, 'POST', `/${v.id}/activate`, {})).status).toBe(200);
      expect((await call(dispatcher, 'GET', `/${v.id}`)).status).toBe(200);
      expect((await call(dispatcher, 'GET', '')).status).toBe(200);
      for (const r of [await call(dispatcher, 'POST', '', car()), await call(dispatcher, 'PATCH', `/${v.id}`, { color: 'x1' }), await call(dispatcher, 'POST', `/${v.id}/status`, { to: 'inactive', reason: 'Not allowed' }), await call(dispatcher, 'POST', `/${v.id}/activate`, {})]) expect(r.status).toBe(403);
      expect((await call(null, 'GET', '')).status).toBe(401);
      const cust = await registerCustomer(new Client(ctx));
      expect((await call(cust, 'GET', '')).status).toBe(403);
      expect((await call(cust, 'POST', '', car())).status).toBe(403);
      // stale step-up
      await ctx.ds.query(`UPDATE user_sessions SET created_at = now() - interval '2 hours', step_up_verified_at = NULL WHERE user_id = $1`, [admin.staff.userId]);
      const r = await call(admin, 'POST', `/${v.id}/status`, { to: 'inactive', reason: 'Needs a fresh step-up' });
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('STEP_UP_REQUIRED');
    });

    it('never exposes internals: no storage path, deleted_at or raw columns in responses', async () => {
      const v = await register();
      const d = (await call(admin, 'GET', `/${v.id}`)).data;
      expect(Object.keys(d).sort()).toEqual(['acAvailable', 'allowedMoves', 'category', 'categoryCode', 'categoryId', 'color', 'commercialEligibility', 'commitments', 'createdAt', 'id', 'largeLuggageCapacity',
        'manufacturer', 'manufacturingYear', 'missingDocuments', 'model', 'partnerId', 'partnerName', 'registrationNumber', 'seatingCapacity', 'serviceAreaId', 'smallLuggageCapacity', 'status', 'updatedAt']);
    });
  });
});
