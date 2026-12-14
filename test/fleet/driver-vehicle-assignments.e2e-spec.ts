import { DbFactory } from '../../src/database/factories/db-factory';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { partnerBody, staffToken, auditRows, eventsOf } from './support';
import { reviewedDriver } from './driver-support';

/**
 * Phase 11.18 through the API: standing assignments, licence-class rules (D-30), same-owner protection, default-vehicle sync and the
 * driver's own vehicle view. The database guard itself is covered in test/database/standing-assignments.db-spec.ts.
 */
describe('standing driver-vehicle assignments and licence rules (Phase 11.18)', () => {
  let ctx: TestCtx;
  let admin: Awaited<ReturnType<typeof staffToken>>;
  let ops: Awaited<ReturnType<typeof staffToken>>;
  let dispatcher: Awaited<ReturnType<typeof staffToken>>;
  let f: DbFactory;

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN'); ops = await staffToken(ctx, 'OPERATIONS'); dispatcher = await staffToken(ctx, 'DISPATCHER');
    f = new DbFactory(ctx.ds.manager);
  });
  afterAll(async () => { await ctx.close(); });

  const api = (who: { access: string }, method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown) => new Client(ctx).call(method, url, { token: who.access, body });
  const code = (r: any) => JSON.stringify(r.body?.error ?? r.body);
  async function partnerId(): Promise<string> {
    const id = (await api(admin, 'POST', '/admin/partners', partnerBody())).data.id as string;
    await ctx.ds.query(`UPDATE fleet_partners SET approval_status = 'approved', approved_by = $2, approved_at = now(), operational_status = 'active' WHERE id = $1`, [id, admin.staff.userId]);
    return id;
  }
  async function pairOf(p: string | null = null) {
    const vehicleId = await f.vehicle({ partnerId: p }); await f.approveRequiredDocuments({ vehicleId });
    const d = await f.driver({ partnerId: p }); await f.approveRequiredDocuments({ driverId: d.driverId });
    return { vehicleId, driverId: d.driverId };
  }
  const assign = (who: { access: string }, driverId: string, vehicleId: string) => api(who, 'POST', `/admin/drivers/${driverId}/vehicle-assignments`, { vehicleId });
  const defaultVehicle = async (id: string) => (await ctx.ds.query(`SELECT default_vehicle_id AS v FROM driver_profiles WHERE id = $1`, [id]))[0].v;

  describe('authorisation', () => {
    it('requires authentication, drivers:read to list and drivers:manage plus step-up to change', async () => {
      const { vehicleId, driverId } = await pairOf();
      expect((await new Client(ctx).get(`/admin/drivers/${driverId}/vehicle-assignments`)).status).toBe(401);
      expect((await api(dispatcher, 'GET', `/admin/drivers/${driverId}/vehicle-assignments`)).status).toBe(200); // dispatcher: drivers:read
      expect((await assign(dispatcher, driverId, vehicleId)).status).toBe(403); // no drivers:manage
      expect((await assign({ access: (await registerCustomer(new Client(ctx))).access }, driverId, vehicleId)).status).toBe(403); // a customer
      expect((await assign(admin, driverId, 'not-a-uuid')).status).toBe(400);
      const stale = await staffToken(ctx, 'ADMIN');
      await ctx.ds.query(`UPDATE user_sessions SET step_up_verified_at = NULL, created_at = now() - interval '3 hours' WHERE user_id = $1`, [stale.staff.userId]);
      const r = await assign(stale, driverId, vehicleId);
      expect(r.status).toBe(403); expect(code(r)).toMatch(/STEP_UP_REQUIRED/);
      expect(Number((await ctx.ds.query(`SELECT count(*) AS n FROM driver_vehicle_assignments WHERE driver_id = $1`, [driverId]))[0].n)).toBe(0);
    });
  });

  describe('assigning and ending', () => {
    it('assigns, keeps the default vehicle in step, lists, audits and publishes a minimal event; ending clears it', async () => {
      const { vehicleId, driverId } = await pairOf();
      const r = await assign(admin, driverId, vehicleId);
      expect(r.status).toBe(201);
      expect(r.data).toMatchObject({ driverId, vehicleId, status: 'active', endsAt: null });
      expect(await defaultVehicle(driverId)).toBe(vehicleId);
      const list = await api(admin, 'GET', `/admin/drivers/${driverId}/vehicle-assignments`);
      expect(list.data.items).toHaveLength(1);
      expect((await auditRows(ctx, driverId)).map((a: any) => a.action)).toContain('fleet.driver_vehicle.assigned');
      const ev = (await eventsOf(ctx, driverId)).find((e: any) => e.event_type === 'fleet.driver_vehicle.assigned');
      expect(ev.payload).toMatchObject({ driverId, vehicleId, version: 1 });
      expect(JSON.stringify(ev.payload)).not.toMatch(/registration|licence|name/i);
      const end = await api(admin, 'DELETE', `/admin/drivers/${driverId}/vehicle-assignments/${r.data.id}`);
      expect(end.status).toBe(200); expect(end.data.status).toBe('ended'); expect(end.data.endsAt).not.toBeNull();
      expect(await defaultVehicle(driverId)).toBeNull();
      const again = await api(admin, 'DELETE', `/admin/drivers/${driverId}/vehicle-assignments/${r.data.id}`);
      expect(again.status).toBe(409); expect(code(again)).toMatch(/ASSIGNMENT_ALREADY_ENDED/);
      expect((await api(admin, 'DELETE', `/admin/drivers/${driverId}/vehicle-assignments/00000000-0000-4000-8000-000000000000`)).status).toBe(404);
      expect((await api(admin, 'GET', `/admin/drivers/00000000-0000-4000-8000-000000000000/vehicle-assignments`)).status).toBe(404);
    });

    it('reports every blocker with a stable code, and writes nothing', async () => {
      const { vehicleId, driverId } = await pairOf();
      await ctx.ds.query(`UPDATE vehicles SET status = 'maintenance' WHERE id = $1`, [vehicleId]);
      const r = await assign(admin, driverId, vehicleId);
      expect(r.status).toBe(422); expect(code(r)).toMatch(/ASSIGNMENT_BLOCKED: .*VEHICLE_NOT_ACTIVE/);
      expect(Number((await ctx.ds.query(`SELECT count(*) AS n FROM driver_vehicle_assignments WHERE driver_id = $1`, [driverId]))[0].n)).toBe(0);
      expect(await defaultVehicle(driverId)).toBeNull();
      expect((await assign(admin, driverId, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
    });

    it('refuses a driver or vehicle that is not eligible (facts, not the stored flag) and a non-active category', async () => {
      const a = await pairOf();
      await ctx.ds.query(`UPDATE driver_documents SET status = 'superseded' WHERE driver_id = $1`, [a.driverId]); // flag still says eligible
      expect(code(await assign(admin, a.driverId, a.vehicleId))).toMatch(/DOCUMENTS_NONCOMPLIANT/);
      const b = await pairOf();
      await ctx.ds.query(`UPDATE vehicle_categories SET status = 'inactive' WHERE id = (SELECT vehicle_category_id FROM vehicles WHERE id = $1)`, [b.vehicleId]);
      expect(code(await assign(admin, b.driverId, b.vehicleId))).toMatch(/CATEGORY_NOT_ACTIVE/);
      await ctx.ds.query(`UPDATE vehicle_categories SET status = 'active' WHERE id = (SELECT vehicle_category_id FROM vehicles WHERE id = $1)`, [b.vehicleId]);
      expect((await assign(admin, b.driverId, b.vehicleId)).status).toBe(201);
    });

    it('conflicts on an overlapping assignment per driver and per vehicle (409, stable codes)', async () => {
      const one = await pairOf(); const other = await pairOf();
      expect((await assign(admin, one.driverId, one.vehicleId)).status).toBe(201);
      const sameDriver = await assign(admin, one.driverId, other.vehicleId);
      expect(sameDriver.status).toBe(409); expect(code(sameDriver)).toMatch(/DRIVER_ALREADY_ASSIGNED/);
      const sameVehicle = await assign(admin, other.driverId, one.vehicleId);
      expect(sameVehicle.status).toBe(409); expect(code(sameVehicle)).toMatch(/VEHICLE_ALREADY_ASSIGNED/);
    });

    it('allows exactly one of two concurrent requests for the same vehicle', async () => {
      const v = await f.vehicle(); await f.approveRequiredDocuments({ vehicleId: v });
      const d1 = await f.driver(); await f.approveRequiredDocuments({ driverId: d1.driverId });
      const d2 = await f.driver(); await f.approveRequiredDocuments({ driverId: d2.driverId });
      const [x, y] = await Promise.all([assign(admin, d1.driverId, v), assign(admin, d2.driverId, v)]);
      expect([x.status, y.status].sort()).toEqual([201, 409]);
      expect(Number((await ctx.ds.query(`SELECT count(*) AS n FROM driver_vehicle_assignments WHERE vehicle_id = $1 AND status = 'active'`, [v]))[0].n)).toBe(1);
    });
  });

  describe('same-owner rule (D-09, cross-partner protection)', () => {
    it('pairs platform with platform and a partner with its own driver; refuses everything else', async () => {
      const p1 = await partnerId(); const p2 = await partnerId();
      const own = await pairOf(p1);
      expect((await assign(admin, own.driverId, own.vehicleId)).status).toBe(201);
      const v2 = (await pairOf(p2)).vehicleId; const dPlatform = (await pairOf()).driverId; const dP1 = (await pairOf(p1)).driverId;
      for (const [d, v] of [[dP1, v2], [dPlatform, v2]] as const) {
        const r = await assign(admin, d, v);
        expect(r.status).toBe(422); expect(code(r)).toMatch(/PARTNER_MISMATCH/);
      }
      const vPlatform = (await pairOf()).vehicleId;
      expect(code(await assign(admin, dP1, vPlatform))).toMatch(/PARTNER_MISMATCH/);
    });

    it('stops new assignments for a suspended partner but never touches the existing one (D-19)', async () => {
      const p = await partnerId();
      const live = await pairOf(p); const next = await pairOf(p);
      const made = await assign(admin, live.driverId, live.vehicleId);
      expect(made.status).toBe(201);
      await ctx.ds.query(`UPDATE fleet_partners SET approval_status = 'suspended', operational_status = 'suspended' WHERE id = $1`, [p]);
      expect(code(await assign(admin, next.driverId, next.vehicleId))).toMatch(/PARTNER_NOT_OPERATIONAL/);
      const row = (await ctx.ds.query(`SELECT status, ends_at FROM driver_vehicle_assignments WHERE id = $1`, [made.data.id]))[0];
      expect(row).toMatchObject({ status: 'active', ends_at: null });
      expect((await api(admin, 'DELETE', `/admin/drivers/${live.driverId}/vehicle-assignments/${made.data.id}`)).status).toBe(200); // ending is always possible
    });
  });

  describe('concurrency with the writers that change eligibility (real parallel transactions)', () => {
    const settle = async <T>(p: Promise<T>, ms = 600): Promise<T | 'pending'> => Promise.race([p, new Promise<'pending'>((r) => setTimeout(() => r('pending'), ms))]);

    it('a standing assignment waits for a partner suspension in flight and then fails on its committed decision', async () => {
      const p = await partnerId(); const { vehicleId, driverId } = await pairOf(p);
      const a = ctx.ds.createQueryRunner(); const b = ctx.ds.createQueryRunner(); await a.connect(); await b.connect(); await a.startTransaction(); await b.startTransaction();
      try {
        await a.query(`UPDATE fleet_partners SET approval_status = 'suspended', operational_status = 'suspended' WHERE id = $1`, [p]); // A: uncommitted
        const lose = b.query(`INSERT INTO driver_vehicle_assignments (driver_id, vehicle_id, starts_at, assigned_by) VALUES ($1,$2,now() - interval '1 minute',$3)`, [driverId, vehicleId, admin.staff.userId]).then(() => null, (e: Error) => e);
        expect(await settle(lose)).toBe('pending'); // B waits on the partner row, it does not decide on stale state
        await a.commitTransaction();
        const err = await lose;
        expect((err as Error).message).toMatch(/PARTNER_NOT_OPERATIONAL/);
      } finally { if (a.isTransactionActive) await a.rollbackTransaction(); if (b.isTransactionActive) await b.rollbackTransaction(); await a.release(); await b.release(); }
      expect(Number((await ctx.ds.query(`SELECT count(*) AS n FROM driver_vehicle_assignments WHERE driver_id = $1`, [driverId]))[0].n)).toBe(0);
    });

    it('a standing assignment waits for a driver suspension in flight (approval row lock) and then fails', async () => {
      const { vehicleId, driverId } = await pairOf();
      const a = ctx.ds.createQueryRunner(); const b = ctx.ds.createQueryRunner(); await a.connect(); await b.connect(); await a.startTransaction(); await b.startTransaction();
      try {
        await a.query(`UPDATE driver_profiles SET approval_status = 'suspended', eligibility_status = 'ineligible' WHERE id = $1`, [driverId]);
        const lose = b.query(`INSERT INTO driver_vehicle_assignments (driver_id, vehicle_id, starts_at, assigned_by) VALUES ($1,$2,now() - interval '1 minute',$3)`, [driverId, vehicleId, admin.staff.userId]).then(() => null, (e: Error) => e);
        expect(await settle(lose)).toBe('pending');
        await a.commitTransaction();
        expect(((await lose) as Error).message).toMatch(/DRIVER_NOT_APPROVED/);
      } finally { if (a.isTransactionActive) await a.rollbackTransaction(); if (b.isTransactionActive) await b.rollbackTransaction(); await a.release(); await b.release(); }
    });
  });

  describe('licence-class rules (D-30): nothing seeded, fail closed, approval required', () => {
    it('ships no approved rule; without one a real driver cannot be paired, and the refusal explains why', async () => {
      const { d } = await reviewedDriver(ctx, admin); // licence class LMV, no rule for it exists
      expect((await api(admin, 'POST', `/admin/drivers/${d.driverId}/approve`, {})).data.eligibilityStatus).toBe('eligible');
      const v = await f.vehicle(); await f.approveRequiredDocuments({ vehicleId: v });
      const r = await assign(admin, d.driverId, v);
      expect(r.status).toBe(422); expect(code(r)).toMatch(/LICENCE_CLASS_INCOMPATIBLE/);
      expect((await ctx.ds.query(`SELECT 1 FROM licence_vehicle_class_rules WHERE licence_class = 'LMV'`)).length).toBe(0);
    });

    it('create (draft) -> activate (approver) -> assign works end to end; the driver then sees the vehicle', async () => {
      const { d } = await reviewedDriver(ctx, admin);
      await api(admin, 'POST', `/admin/drivers/${d.driverId}/approve`, {});
      const v = await f.vehicle(); await f.approveRequiredDocuments({ vehicleId: v });
      const vc = (await ctx.ds.query(`SELECT c.vehicle_class AS c FROM vehicles ve JOIN vehicle_categories c ON c.id = ve.vehicle_category_id WHERE ve.id = $1`, [v]))[0].c;
      // an earlier test of this file may have left a rule behind: retire any LMV rule first so the scenario is self-contained
      await ctx.ds.query(`UPDATE licence_vehicle_class_rules SET status = 'retired' WHERE licence_class = 'LMV'`);
      const draft = await api(admin, 'POST', '/admin/licence-class-rules', { licenceClass: ' lmv ', vehicleClass: vc, sourceReference: 'Internal approval FIXTURE-1' });
      expect(draft.status).toBe(201); expect(draft.data).toMatchObject({ licenceClass: 'LMV', status: 'draft', approvedBy: null });
      expect(code(await assign(admin, d.driverId, v))).toMatch(/LICENCE_CLASS_INCOMPATIBLE/); // a draft has no effect
      expect((await api(ops, 'POST', `/admin/licence-class-rules/${draft.data.id}/activate`)).status).toBe(200); // operations hold drivers:approve (D-02)
      const made = await assign(admin, d.driverId, v);
      expect(made.status).toBe(201);
      const mine = await new Client(ctx).get('/driver/vehicle', d.access);
      expect(mine.status).toBe(200);
      expect(mine.data.vehicle).toMatchObject({ vehicleId: v, currentlyAssignable: true });
      expect(Object.keys(mine.data.vehicle).sort()).toEqual(['assignedSince', 'categoryName', 'currentlyAssignable', 'manufacturer', 'model', 'registrationNumber', 'seatingCapacity', 'vehicleId']);
      // retiring the rule stops NEW pairings only
      const retired = await api(admin, 'POST', `/admin/licence-class-rules/${draft.data.id}/retire`, { reason: 'Fixture retirement' });
      expect(retired.status).toBe(200); expect(retired.data.status).toBe('retired');
      expect((await ctx.ds.query(`SELECT status FROM driver_vehicle_assignments WHERE id = $1`, [made.data.id]))[0].status).toBe('active');
      expect((await api(admin, 'POST', `/admin/licence-class-rules/${draft.data.id}/retire`, { reason: 'Again please' })).status).toBe(409);
      const acts = (await auditRows(ctx, draft.data.id)).map((a: any) => a.action);
      expect(acts).toEqual(expect.arrayContaining(['fleet.licence_rule.created', 'fleet.licence_rule.activated', 'fleet.licence_rule.retired']));
    });

    it('refuses ambiguous rules, validates input and protects the endpoints', async () => {
      const mk = (over: Record<string, unknown> = {}) => api(admin, 'POST', '/admin/licence-class-rules', { licenceClass: 'AMBIG', vehicleClass: 'sedan', ...over });
      const a = (await mk()).data.id; const b = (await mk()).data.id;
      expect((await api(admin, 'POST', `/admin/licence-class-rules/${a}/activate`)).status).toBe(200);
      const clash = await api(admin, 'POST', `/admin/licence-class-rules/${b}/activate`);
      expect(clash.status).toBe(409); expect(code(clash)).toMatch(/LICENCE_RULE_OVERLAP/);
      expect((await api(admin, 'POST', `/admin/licence-class-rules/${a}/activate`)).status).toBe(409); // not a draft any more
      for (const bad of [{ vehicleClass: 'rocket' }, { licenceClass: '' }, { effectiveFrom: 'tomorrow' }, { effectiveFrom: '2030-01-02', effectiveUntil: '2030-01-01' }, { unknown: 1 }]) {
        expect([400, 422]).toContain((await mk(bad)).status);
      }
      expect((await api(dispatcher, 'POST', '/admin/licence-class-rules', { licenceClass: 'X', vehicleClass: 'sedan' })).status).toBe(403);
      expect((await api(dispatcher, 'GET', '/admin/licence-class-rules')).status).toBe(200);
      expect((await new Client(ctx).get('/admin/licence-class-rules')).status).toBe(401);
      expect((await api(admin, 'POST', `/admin/licence-class-rules/${a}/retire`, { reason: 'x' })).status).toBe(400); // reason too short
    });
  });

  describe("the driver's own view", () => {
    it('is empty without an assignment, and refuses non-drivers', async () => {
      const { d } = await reviewedDriver(ctx, admin);
      const r = await new Client(ctx).get('/driver/vehicle', d.access);
      expect(r.status).toBe(200); expect(r.data).toEqual({ vehicle: null });
      expect((await new Client(ctx).get('/driver/vehicle')).status).toBe(401);
      expect((await new Client(ctx).get('/driver/vehicle', admin.access)).status).toBe(403);
    });
  });
});
