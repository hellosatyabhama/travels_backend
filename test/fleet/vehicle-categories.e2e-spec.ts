import { DbFactory } from '../../src/database/factories/db-factory';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { auditRows, eventsOf, staffToken } from './support';

let n = 0;
/** A valid, fictional category body with a unique code. */
const body = (over: Record<string, unknown> = {}) => {
  n += 1;
  return {
    code: `T11_${Date.now().toString(36).toUpperCase()}_${n}`,
    name: `Test category ${n}`, vehicleClass: 'suv', passengerCapacity: 7, minPassengerCapacity: 6,
    largeLuggageCapacity: 2, smallLuggageCapacity: 2, ...over,
  };
};

describe('admin vehicle categories (Phase 11.3)', () => {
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

  const call = (who: { access: string } | null, method: 'GET' | 'POST' | 'PATCH', url: string, b?: unknown) =>
    new Client(ctx).call(method, `/admin/vehicle-categories${url}`, { token: who?.access, body: b });
  const create = async (over: Record<string, unknown> = {}) => {
    const r = await call(admin, 'POST', '', body(over));
    expect(r.status).toBe(201);
    return r.data as any;
  };

  describe('seeded catalogue', () => {
    it('keeps the seven SEATER placeholders as seeded and adds the nine launch categories as drafts (16 in total)', async () => {
      const seater = await ctx.ds.query(`SELECT code, status, vehicle_class, passenger_capacity, min_passenger_capacity FROM vehicle_categories WHERE code LIKE 'SEATER\\_%' ORDER BY passenger_capacity`);
      expect(seater.map((r: any) => r.code)).toEqual(['SEATER_4', 'SEATER_6', 'SEATER_7', 'SEATER_8', 'SEATER_10', 'SEATER_12', 'SEATER_16']);
      for (const r of seater) expect(r).toMatchObject({ status: 'draft', vehicle_class: 'other', min_passenger_capacity: null });
      const codes = ['BIKE', 'SCOOTY', 'HATCHBACK', 'SEDAN', 'COMPACT_SUV', 'SUV', 'MPV', 'TRAVELLER', 'MINI_BUS'];
      const rows = await ctx.ds.query(`SELECT code, status, vehicle_class, min_passenger_capacity min, passenger_capacity max, ac_available ac FROM vehicle_categories WHERE code = ANY($1) ORDER BY display_order`, [codes]);
      expect(rows.map((r: any) => [r.code, r.min, r.max])).toEqual([['BIKE', 1, 1], ['SCOOTY', 1, 1], ['HATCHBACK', 4, 4], ['SEDAN', 4, 4], ['COMPACT_SUV', 4, 5], ['SUV', 6, 7], ['MPV', 6, 7], ['TRAVELLER', 8, 12], ['MINI_BUS', 13, 16]]);
      expect(rows.map((r: any) => r.vehicle_class).slice(0, 2)).toEqual(['motorcycle', 'scooter']);
    });
  });

  describe('creation', () => {
    it('creates a draft category, normalises the code, stores features, writes audit and a minimal event', async () => {
      const r = await call(admin, 'POST', '', body({
        code: ` t11_hatch_${Date.now().toString(36)} `, features: [{ code: 'air_conditioning', label: 'Air conditioning' }, { code: 'USB_CHARGING', label: 'USB charging' }],
      }));
      expect(r.status).toBe(201);
      expect(r.data).toMatchObject({ status: 'draft', vehicleClass: 'suv', passengerCapacity: 7, minPassengerCapacity: 6, acAvailable: true, incomplete: [], allowedActions: ['activate', 'deactivate'] });
      expect(r.data.code).toMatch(/^T11_HATCH_[A-Z0-9]+$/);
      expect(r.data.features).toEqual([{ code: 'AIR_CONDITIONING', label: 'Air conditioning' }, { code: 'USB_CHARGING', label: 'USB charging' }]);
      expect(r.data.references).toEqual({ vehicles: 0, tariffPlans: 0, packages: 0, bookings: 0 });
      const audit = await auditRows(ctx, r.data.id);
      expect(audit.map((a: any) => a.action)).toEqual(['fleet.category.created']);
      expect(audit[0].actor_user_id).toBe(admin.staff.userId);
      expect(audit[0].after_values).toEqual({ status: 'draft', seatsMin: 6, seatsMax: 7 });
      const ev = await eventsOf(ctx, r.data.id);
      expect(ev).toHaveLength(1);
      expect(ev[0]).toMatchObject({ event_type: 'fleet.category.created', aggregate_type: 'vehicle_category', status: 'pending' });
      expect(Object.keys(ev[0].payload).sort()).toEqual(['aggregateId', 'categoryId', 'code', 'minPassengerCapacity', 'occurredAt', 'passengerCapacity', 'status', 'version']);
    });

    it('rejects invalid capacity, codes, enum values and every field a client must not set', async () => {
      const bad: Record<string, unknown>[] = [
        { passengerCapacity: 0 }, { passengerCapacity: 17 }, { passengerCapacity: 7.5 }, { passengerCapacity: 'many' }, { minPassengerCapacity: 0 },
        { minPassengerCapacity: 17 }, { vehicleClass: 'car' }, { vehicleClass: 'bike' }, { code: 'x' }, { code: 'bad code!' }, { code: 'A'.repeat(41) }, { name: 'x' }, { name: 'n'.repeat(101) },
        { vehicleClass: 'rocket' }, { largeLuggageCapacity: -1 }, { smallLuggageCapacity: 51 }, { rankOrder: 40000 }, { description: 'd'.repeat(2001) },
        { status: 'active' }, { id: '00000000-0000-4000-8000-000000000000' }, { deletedAt: '2026-01-01' }, { basePrice: 100 }, { imageFileId: '00000000-0000-4000-8000-000000000000' },
        { features: [{ code: 'bad code', label: 'x y' }] }, { features: Array.from({ length: 31 }, (_, i) => ({ code: `F_${i}`, label: 'Feature' })) },
      ];
      for (const o of bad) expect((await call(admin, 'POST', '', body(o))).status).toBe(400);
      // min above max is rejected with a specific code (both are individually valid)
      const r = await call(admin, 'POST', '', body({ passengerCapacity: 6, minPassengerCapacity: 7 }));
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('INVALID_CAPACITY_RANGE');
      expect((await call(admin, 'POST', '', body({ features: [{ code: 'DUP', label: 'One' }, { code: 'dup', label: 'Two' }] }))).status).toBe(400);
    });

    it('accepts both ends of the MVP range and rejects a duplicate code with 409', async () => {
      expect((await create({ passengerCapacity: 4, minPassengerCapacity: null })).passengerCapacity).toBe(4);
      expect((await create({ passengerCapacity: 1, minPassengerCapacity: 1, vehicleClass: 'motorcycle' })).passengerCapacity).toBe(1);
      expect((await create({ passengerCapacity: 16, minPassengerCapacity: 13 })).minPassengerCapacity).toBe(13);
      const first = await create();
      const dup = await call(admin, 'POST', '', body({ code: first.code.toLowerCase() }));
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('CATEGORY_CODE_IN_USE');
      expect(JSON.stringify(dup)).not.toMatch(/uq_vehicle_categories|constraint/i);
    });

    it('the database itself refuses an incoherent range (defence in depth)', async () => {
      await expect(ctx.ds.query(`INSERT INTO vehicle_categories (code, name, vehicle_class, passenger_capacity, min_passenger_capacity) VALUES ('T11_BAD_RANGE','x','suv',6,7)`))
        .rejects.toMatchObject({ code: '23514' });
      await expect(ctx.ds.query(`INSERT INTO vehicle_categories (code, name, vehicle_class, passenger_capacity, min_passenger_capacity) VALUES ('T11_BAD_MIN','x','suv',8,0)`))
        .rejects.toMatchObject({ code: '23514' });
      await expect(ctx.ds.query(`INSERT INTO vehicle_categories (code, name, vehicle_class, passenger_capacity) VALUES ('T11_BAD_CLASS','x','car',4)`)).rejects.toMatchObject({ code: '23514' });
      await expect(ctx.ds.query(`INSERT INTO vehicle_categories (code, name, vehicle_class, passenger_capacity) VALUES ('T11_BAD_CAP','x','suv',0)`)).rejects.toMatchObject({ code: '23514' });
    });
  });

  describe('two-wheelers (Bike and Scooty)', () => {
    it('supports one passenger, a two-wheeler class, no air conditioning and zero luggage, and activates without them', async () => {
      const bike = await create({ vehicleClass: 'motorcycle', passengerCapacity: 1, minPassengerCapacity: 1, acAvailable: false, largeLuggageCapacity: 0, smallLuggageCapacity: 0 });
      expect(bike).toMatchObject({ vehicleClass: 'motorcycle', passengerCapacity: 1, minPassengerCapacity: 1, acAvailable: false, incomplete: [] });
      expect((await call(admin, 'POST', `/${bike.id}/activate`, {})).data.status).toBe('active');
      const scooty = await create({ vehicleClass: 'scooter', passengerCapacity: 1, minPassengerCapacity: 1, acAvailable: false });
      expect((await call(admin, 'GET', `/${scooty.id}`)).data.vehicleClass).toBe('scooter');
      expect((await call(admin, 'GET', '?vehicleClass=motorcycle&minSeats=1&maxSeats=1')).data.items.map((i: any) => i.id)).toContain(bike.id);
    });

    it('the database accepts one seat on a vehicle and refuses zero or more than sixteen; no category-specific rule is hard-coded', async () => {
      const c = await create({ vehicleClass: 'motorcycle', passengerCapacity: 1, minPassengerCapacity: 1, acAvailable: false });
      const ok = await ctx.ds.transaction(async (m) => {
        const id = await new DbFactory(m).vehicle({ categoryId: c.id });
        await m.query(`UPDATE vehicles SET seating_capacity = 1, ac_available = false WHERE id = $1`, [id]);
        return id;
      });
      expect(ok).toBeTruthy();
      await expect(ctx.ds.transaction(async (m) => {
        const id = await new DbFactory(m).vehicle({ categoryId: c.id });
        await m.query(`UPDATE vehicles SET seating_capacity = 0 WHERE id = $1`, [id]);
      })).rejects.toMatchObject({ code: '23514' });
      await expect(ctx.ds.transaction(async (m) => {
        const id = await new DbFactory(m).vehicle({ categoryId: c.id });
        await m.query(`UPDATE vehicles SET seating_capacity = 17 WHERE id = $1`, [id]);
      })).rejects.toMatchObject({ code: '23514' });
      // widening a one-passenger category is refused only because a registered vehicle seats exactly one
      const shrink = await call(admin, 'PATCH', `/${c.id}`, { minPassengerCapacity: 2, passengerCapacity: 2 });
      expect(shrink.status).toBe(409);
      expect(shrink.body.error.code).toBe('CATEGORY_CAPACITY_CONFLICT');
    });

    it('rejects a passenger count above the category capacity on quotes and bookings for a two-wheeler category', async () => {
      const c = await create({ vehicleClass: 'scooter', passengerCapacity: 1, minPassengerCapacity: 1, acAvailable: false });
      await expect(ctx.ds.transaction(async (m) => {
        const f = new DbFactory(m);
        await f.quote({ userId: await f.user(), categoryId: c.id, passengers: 2 });
      })).rejects.toThrow(/passenger_count 2 exceeds category capacity 1/);
      // Phase 12: a quote may only be inserted for an offerable category (trg_quotes_offerable). This test-owned private category is made
      // offerable here only so the capacity boundary (1 passenger) can be shown to be accepted; the seeded Bike/Scooty rows are never touched.
      await ctx.ds.query(`UPDATE vehicle_categories SET status = 'active', operating_eligibility = 'eligible' WHERE id = $1`, [c.id]);
      await ctx.ds.transaction(async (m) => {
        const f = new DbFactory(m);
        await f.quote({ userId: await f.user(), categoryId: c.id, passengers: 1 });
      });
    });
  });

  describe('commercial operating eligibility (D-29)', () => {
    it('starts two-wheeler classes as compliance_pending, others as eligible, and keeps it separate from status', async () => {
      const bike = await create({ vehicleClass: 'motorcycle', passengerCapacity: 1, minPassengerCapacity: 1, acAvailable: false });
      const car = await create();
      expect(bike.operatingEligibility).toBe('compliance_pending');
      expect(car.operatingEligibility).toBe('eligible');
      expect((await call(admin, 'POST', `/${bike.id}/activate`, {})).data).toMatchObject({ status: 'active' });
      const after = (await call(admin, 'GET', `/${bike.id}`)).data;
      expect(after).toMatchObject({ status: 'active', operatingEligibility: 'compliance_pending' }); // active but NOT offerable to customers
      expect((await call(admin, 'GET', '?operatingEligibility=compliance_pending&vehicleClass=motorcycle')).data.items.map((i: any) => i.id)).toContain(bike.id);
    });

    it('records verification with step-up and a reason, is audited and idempotent, and never changes status or vehicles', async () => {
      const c = await create({ vehicleClass: 'scooter', passengerCapacity: 1, minPassengerCapacity: 1, acAvailable: false });
      await call(admin, 'POST', `/${c.id}/activate`, {});
      expect((await call(admin, 'POST', `/${c.id}/operating-eligibility`, { operatingEligibility: 'eligible' })).status).toBe(400); // reason mandatory
      expect((await call(admin, 'POST', `/${c.id}/operating-eligibility`, { operatingEligibility: 'maybe', reason: 'Verified locally' })).status).toBe(400);
      expect((await call(ops, 'POST', `/${c.id}/operating-eligibility`, { operatingEligibility: 'eligible', reason: 'Verified locally' })).status).toBe(403);
      const ok = await call(admin, 'POST', `/${c.id}/operating-eligibility`, { operatingEligibility: 'eligible', reason: 'Compliance verified for the launch city, file ref 42' });
      expect(ok.status).toBe(200);
      expect(ok.data).toMatchObject({ status: 'active', operatingEligibility: 'eligible' });
      expect((await call(admin, 'POST', `/${c.id}/operating-eligibility`, { operatingEligibility: 'eligible', reason: 'Verified again, same state' })).status).toBe(200);
      const rows = (await auditRows(ctx, c.id)).filter((a: any) => a.action === 'fleet.category.operating_eligibility_changed');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ reason: 'Compliance verified for the launch city, file ref 42', before_values: { operatingEligibility: 'compliance_pending' }, after_values: { operatingEligibility: 'eligible' } });
      const back = await call(admin, 'POST', `/${c.id}/operating-eligibility`, { operatingEligibility: 'compliance_pending', reason: 'Verification withdrawn pending review' });
      expect(back.data).toMatchObject({ status: 'active', operatingEligibility: 'compliance_pending' });
    });

    it('never lets a category moved into a two-wheeler class stay eligible', async () => {
      const c = await create(); // suv, eligible
      const r = await call(admin, 'PATCH', `/${c.id}`, { vehicleClass: 'motorcycle', passengerCapacity: 7, minPassengerCapacity: 6 });
      expect(r.status).toBe(200);
      expect(r.data).toMatchObject({ vehicleClass: 'motorcycle', operatingEligibility: 'compliance_pending' });
    });
  });

  describe('authorization', () => {
    it('lets catalogue readers read, only vehicle_categories:manage write, and denies everyone else', async () => {
      const c = await create();
      expect((await call(ops, 'GET', '')).status).toBe(200);
      expect((await call(ops, 'GET', `/${c.id}`)).status).toBe(200);
      for (const [m, u, b] of [['POST', '', body()], ['PATCH', `/${c.id}`, { name: 'Renamed' }], ['POST', `/${c.id}/activate`, {}], ['POST', `/${c.id}/deactivate`, { reason: 'No longer offered' }]] as const) {
        expect((await call(ops, m, u, b)).status).toBe(403);
      }
      expect((await call(dispatcher, 'GET', '')).status).toBe(403);
      expect((await call(dispatcher, 'POST', '', body())).status).toBe(403);
      expect((await call(null, 'GET', '')).status).toBe(401);
      expect((await call(null, 'POST', '', body())).status).toBe(401);
      const customer = await registerCustomer(new Client(ctx));
      expect((await call({ access: customer.access }, 'GET', '')).status).toBe(403);
      expect((await call({ access: customer.access }, 'POST', '', body())).status).toBe(403);
      const after = await call(admin, 'GET', `/${c.id}`);
      expect(after.data.name).toBe(c.name);
    });

    it('requires step-up for activation and deactivation; the category stays untouched without it', async () => {
      const c = await create();
      const other = await staffToken(ctx, 'ADMIN');
      await ctx.ds.query(`UPDATE user_sessions SET created_at = now() - interval '2 hours', step_up_verified_at = NULL WHERE user_id = $1`, [other.staff.userId]);
      for (const [u, b] of [[`/${c.id}/activate`, {}], [`/${c.id}/deactivate`, { reason: 'Withdrawn from catalogue' }]] as const) {
        const r = await call(other, 'POST', u, b);
        expect(r.status).toBe(403);
        expect(r.body.error.code).toBe('STEP_UP_REQUIRED');
      }
      expect((await call(admin, 'GET', `/${c.id}`)).data.status).toBe('draft');
      await ctx.ds.query(`UPDATE user_sessions SET step_up_verified_at = now() WHERE user_id = $1`, [other.staff.userId]);
      expect((await call(other, 'POST', `/${c.id}/activate`, {})).status).toBe(200);
      // plain edits do not need step-up
      await ctx.ds.query(`UPDATE user_sessions SET created_at = now() - interval '2 hours', step_up_verified_at = NULL WHERE user_id = $1`, [other.staff.userId]);
      expect((await call(other, 'PATCH', `/${c.id}`, { displayOrder: 9 })).status).toBe(200);
    });
  });

  describe('search, filter, sort, pagination', () => {
    it('filters, sorts deterministically and paginates with enforced limits', async () => {
      const a = await create({ name: 'Zz Filter Probe A', passengerCapacity: 9, minPassengerCapacity: 8, vehicleClass: 'tempo_traveller', displayOrder: 5001 });
      const b = await create({ name: 'Zz Filter Probe B', passengerCapacity: 9, minPassengerCapacity: 8, vehicleClass: 'tempo_traveller', displayOrder: 5001, acAvailable: false });
      const f = await call(admin, 'GET', '?q=Zz%20Filter%20Probe&sortBy=name&sortOrder=desc');
      expect(f.data.items.map((i: any) => i.id)).toEqual([b.id, a.id]);
      expect((await call(admin, 'GET', '?q=Zz%20Filter%20Probe&sortBy=name&sortOrder=asc')).data.items.map((i: any) => i.id)).toEqual([a.id, b.id]);
      // identical sort keys fall back to the unique id: the order is stable across calls
      const t1 = await call(admin, 'GET', '?q=Zz%20Filter%20Probe&sortBy=displayOrder');
      const t2 = await call(admin, 'GET', '?q=Zz%20Filter%20Probe&sortBy=displayOrder');
      expect(t1.data.items.map((i: any) => i.id)).toEqual(t2.data.items.map((i: any) => i.id));
      expect(t1.data.items.map((i: any) => i.id)).toEqual([a.id, b.id].sort());
      expect((await call(admin, 'GET', '?q=Zz%20Filter%20Probe&acAvailable=false')).data.items.map((i: any) => i.id)).toEqual([b.id]);
      expect((await call(admin, 'GET', '?q=Zz%20Filter%20Probe&vehicleClass=suv')).data.items).toHaveLength(0);
      expect((await call(admin, 'GET', '?q=Zz%20Filter%20Probe&minSeats=9&maxSeats=9')).data.items).toHaveLength(2);
      expect((await call(admin, 'GET', '?q=Zz%20Filter%20Probe&minSeats=10')).data.items).toHaveLength(0);
      const page = await call(admin, 'GET', '?q=Zz%20Filter%20Probe&limit=1&page=2&sortBy=name');
      expect(page.data.items).toHaveLength(1);
      expect(page.data.pagination).toMatchObject({ page: 2, limit: 1, total: 2, totalPages: 2, hasNextPage: false, hasPreviousPage: true });
      expect((await call(admin, 'GET', '?status=draft')).data.items.every((i: any) => i.status === 'draft')).toBe(true);
    });

    it('rejects invalid query values and treats wildcard and SQL text literally', async () => {
      for (const q of ['?limit=101', '?limit=0', '?page=0', '?sortBy=passwordHash', '?sortBy=name;DROP', '?sortOrder=sideways', '?status=deleted', '?minSeats=0', '?minSeats=17', '?minSeats=12&maxSeats=8', '?vehicleClass=x', '?q=a']) {
        expect((await call(admin, 'GET', q)).status).toBe(400);
      }
      for (const q of ['%25', "'%20OR%201=1--", '_']) {
        const r = await call(admin, 'GET', `?q=${q}x`);
        expect(r.status).toBe(200);
        expect(r.data.items).toHaveLength(0);
      }
      expect((await ctx.ds.query(`SELECT count(*)::int n FROM vehicle_categories`))[0].n).toBeGreaterThanOrEqual(7);
    });
  });

  describe('update', () => {
    it('updates allowed fields, ignores unchanged values, and refuses code, status and unknown fields', async () => {
      const c = await create();
      const r = await call(admin, 'PATCH', `/${c.id}`, { name: 'Renamed category', description: 'Fictional description', acAvailable: false });
      expect(r.status).toBe(200);
      expect(r.data).toMatchObject({ name: 'Renamed category', description: 'Fictional description', acAvailable: false, code: c.code, status: 'draft' });
      expect((await auditRows(ctx, c.id)).map((a: any) => a.action)).toEqual(['fleet.category.created', 'fleet.category.updated']);
      const same = await call(admin, 'PATCH', `/${c.id}`, { name: 'Renamed category' });
      expect(same.status).toBe(200);
      expect((await auditRows(ctx, c.id))).toHaveLength(2); // no-op leaves no audit noise
      for (const o of [{ code: 'NEWCODE' }, { status: 'active' }, { id: c.id }, { price: 1 }, {}]) expect((await call(admin, 'PATCH', `/${c.id}`, o)).status).toBe(400);
      expect((await call(admin, 'PATCH', '/00000000-0000-4000-8000-000000000000', { name: 'Nope nope' })).status).toBe(404);
      expect((await call(admin, 'PATCH', '/not-a-uuid', { name: 'Nope nope' })).status).toBe(400);
      expect((await call(admin, 'PATCH', `/${c.id}`, { description: null })).data.description).toBeNull();
    });

    it('replaces features as a whole and records the change by field name', async () => {
      const c = await create({ features: [{ code: 'WIFI', label: 'Wi-Fi' }] });
      const r = await call(admin, 'PATCH', `/${c.id}`, { features: [{ code: 'WATER', label: 'Water bottle' }] });
      expect(r.data.features).toEqual([{ code: 'WATER', label: 'Water bottle' }]);
      const last = (await auditRows(ctx, c.id)).pop();
      expect(last.after_values).toEqual({ fields: 'features' });
      expect((await call(admin, 'PATCH', `/${c.id}`, { features: [] })).data.features).toEqual([]);
    });

    it('validates the merged capacity range and keeps audit values free of free text', async () => {
      const c = await create({ passengerCapacity: 8, minPassengerCapacity: 6 });
      const bad = await call(admin, 'PATCH', `/${c.id}`, { passengerCapacity: 5 }); // max 5 < existing min 6
      expect(bad.status).toBe(400);
      expect((await call(admin, 'PATCH', `/${c.id}`, { minPassengerCapacity: 9 })).status).toBe(400);
      const ok = await call(admin, 'PATCH', `/${c.id}`, { passengerCapacity: 12, minPassengerCapacity: null });
      expect(ok.status).toBe(200);
      const rows = await auditRows(ctx, c.id);
      const cap = rows.find((a: any) => a.action === 'fleet.category.capacity_changed');
      expect(cap.before_values).toEqual({ seatsMin: 6, seatsMax: 8 });
      expect(cap.after_values).toEqual({ seatsMin: null, seatsMax: 12 });
      const ev = (await eventsOf(ctx, c.id)).find((e: any) => e.event_type === 'fleet.category.updated');
      expect(ev.payload.capacityChanged).toBe(true);
      expect(JSON.stringify(rows) + JSON.stringify(ev)).not.toContain(c.name);
    });

    it('refuses a capacity change that would strand a registered vehicle and never edits the vehicle', async () => {
      const c = await create({ passengerCapacity: 8, minPassengerCapacity: 6 });
      const vehicleId = await ctx.ds.transaction(async (m) => {
        const id = await new DbFactory(m).vehicle({ categoryId: c.id });
        await m.query(`UPDATE vehicles SET seating_capacity = 7 WHERE id = $1`, [id]);
        return id;
      });
      expect((await call(admin, 'GET', `/${c.id}`)).data.references.vehicles).toBe(1);
      for (const o of [{ passengerCapacity: 6 }, { minPassengerCapacity: 8 }]) {
        const r = await call(admin, 'PATCH', `/${c.id}`, o);
        expect(r.status).toBe(409);
        expect(r.body.error.code).toBe('CATEGORY_CAPACITY_CONFLICT');
      }
      expect((await call(admin, 'PATCH', `/${c.id}`, { passengerCapacity: 7, minPassengerCapacity: 7 })).status).toBe(200); // still fits
      expect((await ctx.ds.query(`SELECT seating_capacity FROM vehicles WHERE id = $1`, [vehicleId]))[0].seating_capacity).toBe(7);
      expect((await call(admin, 'GET', `/${c.id}`)).data).toMatchObject({ passengerCapacity: 7, minPassengerCapacity: 7 });
    });
  });

  describe('lifecycle', () => {
    it('runs draft -> active -> inactive -> active, gated by completeness, with reasons and audit', async () => {
      const incomplete = await create({ vehicleClass: 'other', largeLuggageCapacity: 0, smallLuggageCapacity: 0 });
      expect(incomplete.incomplete).toHaveLength(1);
      const refused = await call(admin, 'POST', `/${incomplete.id}/activate`, {});
      expect(refused.status).toBe(422);
      expect(refused.body.error.code).toBe('CATEGORY_INCOMPLETE');
      expect((await call(admin, 'GET', `/${incomplete.id}`)).data.status).toBe('draft');
      expect((await call(admin, 'PATCH', `/${incomplete.id}`, { vehicleClass: 'mpv', smallLuggageCapacity: 1 })).status).toBe(200);

      const c = await create();
      const a = await call(admin, 'POST', `/${c.id}/activate`, {});
      expect(a.status).toBe(200);
      expect(a.data).toMatchObject({ status: 'active', allowedActions: ['deactivate'] });
      const again = await call(admin, 'POST', `/${c.id}/activate`, {});
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('CATEGORY_INVALID_TRANSITION');

      expect((await call(admin, 'POST', `/${c.id}/deactivate`, {})).status).toBe(400); // reason mandatory
      expect((await call(admin, 'POST', `/${c.id}/deactivate`, { reason: 'abc' })).status).toBe(400);
      const d = await call(admin, 'POST', `/${c.id}/deactivate`, { reason: 'Withdrawn from the catalogue' });
      expect(d.status).toBe(200);
      expect(d.data).toMatchObject({ status: 'inactive', allowedActions: ['activate'] });
      expect((await call(admin, 'POST', `/${c.id}/deactivate`, { reason: 'Withdrawn again' })).status).toBe(409);
      expect((await call(admin, 'POST', `/${c.id}/activate`, {})).data.status).toBe('active');

      const rows = await auditRows(ctx, c.id);
      expect(rows.map((r: any) => r.action)).toEqual(['fleet.category.created', 'fleet.category.activated', 'fleet.category.deactivated', 'fleet.category.activated']);
      expect(rows[2]).toMatchObject({ reason: 'Withdrawn from the catalogue' });
      expect(rows[2].before_values).toEqual({ status: 'active' });
      const statusEvents = (await eventsOf(ctx, c.id)).filter((e: any) => e.event_type === 'fleet.category.status_changed');
      expect(statusEvents).toHaveLength(3);
      expect(Object.keys(statusEvents[0].payload).sort()).toEqual(['aggregateId', 'categoryId', 'code', 'occurredAt', 'statusFrom', 'statusTo', 'version']);
    });

    it('keeps an active category complete and leaves vehicles and history readable after deactivation', async () => {
      const c = await create();
      await call(admin, 'POST', `/${c.id}/activate`, {});
      const r = await call(admin, 'PATCH', `/${c.id}`, { vehicleClass: 'other' });
      expect(r.status).toBe(422);
      expect(r.body.error.code).toBe('CATEGORY_INCOMPLETE');
      expect((await call(admin, 'PATCH', `/${c.id}`, { largeLuggageCapacity: 0, smallLuggageCapacity: 0, acAvailable: false })).status).toBe(200); // zero luggage / no AC never un-complete a category
      const vehicleId = await ctx.ds.transaction(async (m) => {
        const id = await new DbFactory(m).vehicle({ categoryId: c.id });
        await m.query(`UPDATE vehicles SET seating_capacity = 6 WHERE id = $1`, [id]);
        return id;
      });
      expect((await call(admin, 'POST', `/${c.id}/deactivate`, { reason: 'Category retired for new use' })).status).toBe(200);
      const v = (await ctx.ds.query(`SELECT status, vehicle_category_id, deleted_at FROM vehicles WHERE id = $1`, [vehicleId]))[0];
      expect(v).toMatchObject({ status: 'active', vehicle_category_id: c.id, deleted_at: null }); // nothing deactivated or moved
      const detail = await call(admin, 'GET', `/${c.id}`);
      expect(detail.status).toBe(200);
      expect(detail.data).toMatchObject({ status: 'inactive', references: { vehicles: 1 } });
    });

    it('serialises concurrent status changes: exactly one wins', async () => {
      const c = await create();
      const results = await Promise.all(Array.from({ length: 5 }, () => call(admin, 'POST', `/${c.id}/activate`, {})));
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(4);
      expect((await auditRows(ctx, c.id)).filter((a: any) => a.action === 'fleet.category.activated')).toHaveLength(1);
    });

    it('serialises concurrent updates and a concurrent capacity change against a vehicle', async () => {
      const c = await create({ passengerCapacity: 8, minPassengerCapacity: 6 });
      const both = await Promise.all([call(admin, 'PATCH', `/${c.id}`, { name: 'Concurrent A' }), call(admin, 'PATCH', `/${c.id}`, { description: 'Concurrent B' })]);
      expect(both.map((r) => r.status)).toEqual([200, 200]);
      const final = (await call(admin, 'GET', `/${c.id}`)).data;
      expect(final).toMatchObject({ name: 'Concurrent A', description: 'Concurrent B' }); // neither update was lost
      await ctx.ds.transaction(async (m) => {
        const id = await new DbFactory(m).vehicle({ categoryId: c.id });
        await m.query(`UPDATE vehicles SET seating_capacity = 8 WHERE id = $1`, [id]);
      });
      const shrink = await Promise.all([call(admin, 'PATCH', `/${c.id}`, { passengerCapacity: 7 }), call(admin, 'PATCH', `/${c.id}`, { passengerCapacity: 6 })]);
      expect(shrink.map((r) => r.status)).toEqual([409, 409]);
      expect((await call(admin, 'GET', `/${c.id}`)).data.passengerCapacity).toBe(8);
    });
  });

  describe('rollback and exposure', () => {
    it('leaves nothing behind when feature validation fails inside the transaction', async () => {
      const b = body({ features: [{ code: 'A_ONE', label: 'One' }, { code: 'A_ONE', label: 'Again' }] });
      expect((await call(admin, 'POST', '', b)).status).toBe(400);
      expect((await ctx.ds.query(`SELECT count(*)::int n FROM vehicle_categories WHERE code = $1`, [(b as any).code]))[0].n).toBe(0);
    });

    it('returns only the documented fields', async () => {
      const c = await create();
      expect(Object.keys(c).sort()).toEqual(['acAvailable', 'allowedActions', 'code', 'createdAt', 'description', 'displayOrder', 'features', 'id', 'incomplete', 'largeLuggageCapacity',
        'minPassengerCapacity', 'name', 'operatingEligibility', 'passengerCapacity', 'rankOrder', 'references', 'smallLuggageCapacity', 'status', 'updatedAt', 'vehicleClass']);
    });
  });
});
