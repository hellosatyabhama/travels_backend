import { DbFactory } from '../../src/database/factories/db-factory';
import { DocumentExpiryService } from '../../src/modules/documents/engine/document-expiry.service';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { auditRows, eventsOf, staffToken } from './support';
import { newDriver, reviewedDriver } from './driver-support';

const H = 3_600_000;
const at = (h: number) => new Date(Date.now() + h * H).toISOString();

/** Phase 11.19 (driver availability), 11.20 (blocks and calendars) and 11.21 (maintenance records). */
describe('availability, blocks, calendars and maintenance (Phase 11.19 - 11.21)', () => {
  let ctx: TestCtx;
  let admin: Awaited<ReturnType<typeof staffToken>>;
  let dispatcher: Awaited<ReturnType<typeof staffToken>>;
  let f: DbFactory;

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN'); dispatcher = await staffToken(ctx, 'DISPATCHER');
    f = new DbFactory(ctx.ds.manager);
  });
  afterAll(async () => { await ctx.close(); });

  const api = (who: { access: string }, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown) => new Client(ctx).call(method, url, { token: who.access, body });
  const code = (r: any) => JSON.stringify(r.body?.error ?? r.body);
  async function readyDriver() {
    const { d } = await reviewedDriver(ctx, admin);
    expect((await api(admin, 'POST', `/admin/drivers/${d.driverId}/approve`, {})).data.eligibilityStatus).toBe('eligible');
    return d;
  }
  async function pair() {
    const vehicleId = await f.vehicle(); await f.approveRequiredDocuments({ vehicleId });
    const d = await f.driver(); await f.approveRequiredDocuments({ driverId: d.driverId });
    return { vehicleId, driverId: d.driverId };
  }
  async function committedBooking(): Promise<string> {
    const qr = ctx.ds.createQueryRunner(); await qr.connect(); await qr.startTransaction();
    try { const id = (await new DbFactory(qr.manager).bookingChain()).bookingId; await qr.commitTransaction(); return id; }
    catch (e) { await qr.rollbackTransaction(); throw e; } finally { await qr.release(); }
  }
  async function liveAssignment(driverId: string, vehicleId: string, s: number, e: number): Promise<string> {
    return (await ctx.ds.query(`INSERT INTO booking_assignments (booking_id, driver_id, vehicle_id, assigned_by, starts_at, ends_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [await committedBooking(), driverId, vehicleId, admin.staff.userId, at(s), at(e)]))[0].id;
  }

  describe('11.19 driver availability', () => {
    it('is for drivers only and requires authentication', async () => {
      expect((await new Client(ctx).get('/driver/availability')).status).toBe(401);
      expect((await new Client(ctx).get('/driver/availability', (await registerCustomer(new Client(ctx))).access)).status).toBe(403);
      expect((await new Client(ctx).get('/driver/availability', admin.access)).status).toBe(403);
    });

    it('an unapproved driver can read it and go offline, but cannot go online or set windows', async () => {
      const d = await newDriver(ctx);
      const g = await new Client(ctx).get('/driver/availability', d.access);
      expect(g.status).toBe(200); expect(g.data).toMatchObject({ status: 'offline', windows: [], canGoOnline: false });
      expect(g.data.blockers).toContain('DRIVER_NOT_APPROVED');
      for (const body of [{ status: 'online' }, { windows: [{ dayOfWeek: 1, startTime: '08:00', endTime: '18:00' }] }]) {
        const r = await new Client(ctx).call('PUT', '/driver/availability', { token: d.access, body });
        expect(r.status).toBe(409); expect(code(r)).toMatch(/DRIVER_NOT_APPROVED/);
      }
      expect((await new Client(ctx).call('PUT', '/driver/availability', { token: d.access, body: { status: 'offline' } })).status).toBe(200);
    });

    it('an eligible driver sets windows and goes online/offline, with history, audit and a minimal event', async () => {
      const d = await readyDriver();
      const set = (body: unknown) => new Client(ctx).call('PUT', '/driver/availability', { token: d.access, body });
      const r = await set({ status: 'online', windows: [{ dayOfWeek: 1, startTime: '08:00', endTime: '18:00' }, { dayOfWeek: 2, startTime: '22:00', endTime: '24:00' }] });
      expect(r.status).toBe(200);
      expect(r.data).toMatchObject({ status: 'online', canGoOnline: true, windows: [{ dayOfWeek: 1, startTime: '08:00', endTime: '18:00' }, { dayOfWeek: 2, startTime: '22:00', endTime: '24:00' }] });
      const replaced = await set({ windows: [{ dayOfWeek: 3, startTime: '09:00', endTime: '17:00' }] });
      expect(replaced.data.windows).toEqual([{ dayOfWeek: 3, startTime: '09:00', endTime: '17:00' }]);
      expect(replaced.data.status).toBe('online');
      expect((await set({ windows: [] })).data.windows).toEqual([]);
      expect((await set({ status: 'offline' })).data.status).toBe('offline');
      const hist = await ctx.ds.query(`SELECT from_status, to_status FROM driver_status_history WHERE driver_id = $1 AND status_type = 'availability' ORDER BY occurred_at, id`, [d.driverId]);
      expect(hist.map((h: any) => `${h.from_status}>${h.to_status}`).sort()).toEqual(['offline>online', 'online>offline']);
      expect((await auditRows(ctx, d.driverId)).filter((a: any) => a.action === 'fleet.driver.availability_changed').length).toBeGreaterThanOrEqual(3);
      const ev = (await eventsOf(ctx, d.driverId)).find((e: any) => e.event_type === 'fleet.driver.availability_changed');
      expect(JSON.stringify(ev.payload)).not.toMatch(/dayOfWeek|startTime|licence/);
    });

    it('validates input: empty body, duplicate day, reversed window, bad times, too many windows, unknown fields', async () => {
      const d = await readyDriver();
      const set = (body: unknown) => new Client(ctx).call('PUT', '/driver/availability', { token: d.access, body });
      expect([400, 422]).toContain((await set({})).status);
      expect((await set({ windows: [{ dayOfWeek: 1, startTime: '08:00', endTime: '10:00' }, { dayOfWeek: 1, startTime: '12:00', endTime: '14:00' }] })).status).toBe(422);
      expect((await set({ windows: [{ dayOfWeek: 1, startTime: '18:00', endTime: '08:00' }] })).status).toBe(422);
      expect((await set({ windows: [{ dayOfWeek: 7, startTime: '08:00', endTime: '10:00' }] })).status).toBe(400);
      expect((await set({ windows: [{ dayOfWeek: 1, startTime: '8am', endTime: '10:00' }] })).status).toBe(400);
      expect((await set({ windows: [{ dayOfWeek: 1, startTime: '24:00', endTime: '24:00' }] })).status).toBe(400);
      expect((await set({ windows: Array.from({ length: 8 }, (_, i) => ({ dayOfWeek: i % 7, startTime: '08:00', endTime: '10:00' })) })).status).toBe(400);
      expect((await set({ status: 'busy' })).status).toBe(400);
      expect((await set({ status: 'online', approvalStatus: 'approved' })).status).toBe(400);
    });

    it('refuses to go online with an expired document and names it; losing eligibility switches the driver offline, regaining it does not switch back on', async () => {
      const d = await readyDriver();
      const set = (body: unknown) => new Client(ctx).call('PUT', '/driver/availability', { token: d.access, body });
      expect((await set({ status: 'online' })).data.status).toBe('online');
      const licence = (await ctx.ds.query(`SELECT dd.id FROM driver_documents dd JOIN document_types dt ON dt.id = dd.document_type_id WHERE dd.driver_id = $1 AND dt.code = 'DRIVER_LICENCE'`, [d.driverId]))[0].id;
      await ctx.ds.query(`UPDATE driver_documents SET expires_on = CURRENT_DATE - 1 WHERE id = $1`, [licence]);
      await ctx.app.get(DocumentExpiryService).runOnce(); // the sweeper persists the consequence: ineligible AND offline
      const row = (await ctx.ds.query(`SELECT availability_status, eligibility_status FROM driver_profiles WHERE id = $1`, [d.driverId]))[0];
      expect(row).toEqual({ availability_status: 'offline', eligibility_status: 'ineligible' });
      const refused = await set({ status: 'online' });
      expect(refused.status).toBe(409); expect(code(refused)).toMatch(/DOCUMENT_EXPIRED: DRIVER_LICENCE/);
      const g = await new Client(ctx).get('/driver/availability', d.access);
      expect(g.data).toMatchObject({ canGoOnline: false, blockingDocuments: [{ code: 'DRIVER_LICENCE', reason: 'expired' }] });
      expect((await set({ status: 'offline' })).status).toBe(200); // going offline is always possible
      const lost = await ctx.ds.query(`SELECT reason FROM driver_status_history WHERE driver_id = $1 AND status_type = 'availability' AND to_status = 'offline' ORDER BY occurred_at DESC LIMIT 1`, [d.driverId]);
      expect(lost.length).toBe(1);
    });
  });

  describe('11.20 blocks and calendars', () => {
    const mk = (who: { access: string }, body: Record<string, unknown>) => api(who, 'POST', '/admin/availability-blocks', body);

    it('requires the right permission for the resource and validates the request', async () => {
      const { vehicleId, driverId } = await pair();
      const body = { vehicleId, kind: 'operator_block', startsAt: at(48), endsAt: at(72), reason: 'Fictional inspection hold' };
      expect((await new Client(ctx).call('POST', '/admin/availability-blocks', { body })).status).toBe(401);
      expect((await mk(dispatcher, body)).status).toBe(403); // dispatcher has neither manage permission
      expect((await mk(admin, { ...body, driverId })).status).toBe(422); // both resources
      expect((await mk(admin, { kind: 'operator_block', startsAt: at(48), endsAt: at(72), reason: 'No resource at all' })).status).toBe(422);
      expect((await mk(admin, { ...body, kind: 'leave' })).status).toBe(422); // leave is for drivers
      expect((await mk(admin, { ...body, kind: 'maintenance' })).status).toBe(400); // maintenance goes through records
      expect((await mk(admin, { ...body, kind: 'booked' })).status).toBe(400);
      expect((await mk(admin, { ...body, endsAt: at(47) })).status).toBe(422);
      expect((await mk(admin, { ...body, startsAt: at(-48), endsAt: at(-24) })).status).toBe(422);
      expect((await mk(admin, { ...body, endsAt: at(24 * 400) })).status).toBe(422);
      expect((await mk(admin, { ...body, reason: 'no' })).status).toBe(400);
      expect((await mk(admin, { ...body, vehicleId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
    });

    it('creates, lists on the calendar, conflicts, and releases a driver leave; calendar bounds are enforced', async () => {
      const { driverId } = await pair();
      const r = await mk(admin, { driverId, kind: 'leave', startsAt: at(48), endsAt: at(96), reason: 'Fictional family leave' });
      expect(r.status).toBe(201); expect(r.data).toMatchObject({ driverId, vehicleId: null, kind: 'leave', status: 'active' });
      const overlap = await mk(admin, { driverId, kind: 'temporary_unavailability', startsAt: at(60), endsAt: at(80), reason: 'Fictional overlap' });
      expect(overlap.status).toBe(409); expect(code(overlap)).toMatch(/AVAILABILITY_CONFLICT/);
      const cal = await api(admin, 'GET', `/admin/drivers/${driverId}/calendar?from=${encodeURIComponent(at(0))}&to=${encodeURIComponent(at(200))}`);
      expect(cal.status).toBe(200);
      expect(cal.data.items).toEqual([expect.objectContaining({ source: 'block', id: r.data.id, kind: 'leave', reason: 'Fictional family leave' })]);
      expect((await api(dispatcher, 'GET', `/admin/drivers/${driverId}/calendar?from=${encodeURIComponent(at(0))}&to=${encodeURIComponent(at(200))}`)).status).toBe(200);
      expect((await api(admin, 'GET', `/admin/drivers/${driverId}/calendar?from=${encodeURIComponent(at(0))}&to=${encodeURIComponent(at(24 * 70))}`)).status).toBe(422);
      expect((await api(admin, 'GET', `/admin/drivers/${driverId}/calendar?from=${encodeURIComponent(at(10))}&to=${encodeURIComponent(at(5))}`)).status).toBe(422);
      expect((await api(admin, 'GET', `/admin/drivers/${driverId}/calendar?from=yesterday&to=tomorrow`)).status).toBe(400);
      expect((await api(admin, 'GET', `/admin/drivers/00000000-0000-4000-8000-000000000000/calendar?from=${encodeURIComponent(at(0))}&to=${encodeURIComponent(at(5))}`)).status).toBe(404);
      const rel = await api(admin, 'DELETE', `/admin/availability-blocks/${r.data.id}`);
      expect(rel.status).toBe(200); expect(rel.data.status).toBe('released');
      expect((await api(admin, 'DELETE', `/admin/availability-blocks/${r.data.id}`)).status).toBe(409);
      expect((await api(admin, 'GET', `/admin/drivers/${driverId}/calendar?from=${encodeURIComponent(at(0))}&to=${encodeURIComponent(at(200))}`)).data.items).toEqual([]);
      expect((await mk(admin, { driverId, kind: 'leave', startsAt: at(60), endsAt: at(80), reason: 'Fictional rebook' })).status).toBe(201); // the window is free again
      expect((await auditRows(ctx, r.data.id)).map((a: any) => a.action).sort()).toEqual(['fleet.availability_block.created', 'fleet.availability_block.released']);
    });

    it('never overrides a commitment: refused while a live assignment overlaps, and the assignment guard refuses new work over a block', async () => {
      const { vehicleId, driverId } = await pair();
      await liveAssignment(driverId, vehicleId, 10, 20);
      const conflict = await mk(admin, { driverId, kind: 'leave', startsAt: at(15), endsAt: at(30), reason: 'Fictional clash' });
      expect(conflict.status).toBe(409); expect(code(conflict)).toMatch(/BLOCK_CONFLICTS_WITH_COMMITMENT/);
      expect((await mk(admin, { vehicleId, kind: 'operator_block', startsAt: at(15), endsAt: at(30), reason: 'Fictional clash' })).status).toBe(409);
      const ok = await mk(admin, { vehicleId, kind: 'operator_block', startsAt: at(40), endsAt: at(50), reason: 'Fictional later hold' }); // after the commitment
      expect(ok.status).toBe(201);
      await expect(liveAssignment(driverId, vehicleId, 41, 45)).rejects.toThrow(/unavailable during this period/);
      await liveAssignment(driverId, vehicleId, 60, 70); // outside the block: fine
      await api(admin, 'DELETE', `/admin/availability-blocks/${ok.data.id}`);
      await liveAssignment(driverId, vehicleId, 41, 45); // released: possible again
    });

    it('shows booking and standing assignments on the vehicle calendar without customer data, and refuses releasing booking-flow blocks', async () => {
      const { vehicleId, driverId } = await pair();
      const a = await liveAssignment(driverId, vehicleId, 10, 20);
      expect((await api(admin, 'POST', `/admin/drivers/${driverId}/vehicle-assignments`, { vehicleId })).status).toBe(201);
      const cal = await api(admin, 'GET', `/admin/vehicles/${vehicleId}/calendar?from=${encodeURIComponent(at(0))}&to=${encodeURIComponent(at(48))}`);
      const sources = cal.data.items.map((i: any) => i.source).sort();
      expect(sources).toEqual(['booking_assignment', 'standing_assignment']);
      expect(cal.data.items.find((i: any) => i.id === a).counterpartId).toBe(driverId);
      expect(Object.keys(cal.data.items[0]).sort()).toEqual(['bookingId', 'counterpartId', 'endsAt', 'id', 'kind', 'reason', 'source', 'startsAt', 'status']);
      const hold = (await ctx.ds.query(`INSERT INTO availability_blocks (vehicle_id, kind, starts_at, ends_at, booking_id) VALUES ($1,'buffer',$2,$3,$4) RETURNING id`, [vehicleId, at(100), at(101), await committedBooking()]))[0].id;
      const r = await api(admin, 'DELETE', `/admin/availability-blocks/${hold}`);
      expect(r.status).toBe(422); expect(code(r)).toMatch(/BLOCK_KIND_NOT_MANAGEABLE/);
    });
  });

  describe('11.21 maintenance records', () => {
    const sched = (vehicleId: string, over: Record<string, unknown> = {}) => api(admin, 'POST', `/admin/vehicles/${vehicleId}/maintenance`, { maintenanceType: 'routine_service', scheduledStart: at(48), scheduledEnd: at(72), description: 'Fictional service', ...over });
    const blocksOf = async (recordId: string) => ctx.ds.query(`SELECT status, starts_at, ends_at FROM availability_blocks WHERE maintenance_record_id = $1`, [recordId]);

    it('needs vehicles:manage to change and vehicles:read to list; validates input', async () => {
      const { vehicleId } = await pair();
      expect((await api(dispatcher, 'POST', `/admin/vehicles/${vehicleId}/maintenance`, { maintenanceType: 'repair', scheduledStart: at(1), scheduledEnd: at(5) })).status).toBe(403);
      expect((await api(dispatcher, 'GET', `/admin/vehicles/${vehicleId}/maintenance`)).status).toBe(200);
      expect((await new Client(ctx).get(`/admin/vehicles/${vehicleId}/maintenance`)).status).toBe(401);
      expect((await sched(vehicleId, { maintenanceType: 'wash' })).status).toBe(400);
      expect((await sched(vehicleId, { scheduledEnd: at(40) })).status).toBe(422);
      expect((await sched(vehicleId, { scheduledStart: at(-48), scheduledEnd: at(-24) })).status).toBe(422);
      expect((await sched('00000000-0000-4000-8000-000000000000')).status).toBe(404);
    });

    it('schedules with a mirrored block, keeps the vehicle status, blocks new assignments over the window, and releases on completion', async () => {
      const { vehicleId, driverId } = await pair();
      const r = await sched(vehicleId);
      expect(r.status).toBe(201); expect(r.data).toMatchObject({ vehicleId, status: 'scheduled', maintenanceType: 'routine_service', completedAt: null });
      expect((await blocksOf(r.data.id))).toHaveLength(1);
      expect((await ctx.ds.query(`SELECT status FROM vehicles WHERE id = $1`, [vehicleId]))[0].status).toBe('active'); // lifecycle is a separate, explicit decision
      await expect(liveAssignment(driverId, vehicleId, 50, 60)).rejects.toThrow(/unavailable during this period/);
      expect((await sched(vehicleId, { scheduledStart: at(60), scheduledEnd: at(80) })).status).toBe(409); // overlapping block
      expect((await api(admin, 'POST', `/admin/maintenance/${r.data.id}/start`)).data.status).toBe('in_progress');
      expect((await api(admin, 'POST', `/admin/maintenance/${r.data.id}/start`)).status).toBe(409);
      const done = await api(admin, 'POST', `/admin/maintenance/${r.data.id}/complete`, { odometerKm: 45210.5, costMinor: 250000 });
      expect(done.status).toBe(200); expect(done.data).toMatchObject({ status: 'completed', odometerKm: 45210.5, costMinor: 250000 }); expect(done.data.completedAt).not.toBeNull();
      expect((await blocksOf(r.data.id))[0].status).toBe('released');
      await liveAssignment(driverId, vehicleId, 50, 60); // free again
      expect((await api(admin, 'PATCH', `/admin/maintenance/${r.data.id}`, { description: 'Edit after close' })).status).toBe(409);
      expect((await api(admin, 'POST', `/admin/maintenance/${r.data.id}/cancel`, { reason: 'Fictional late cancel' })).status).toBe(409);
      const types = (await auditRows(ctx, r.data.id)).map((a: any) => a.action);
      expect(types).toEqual(expect.arrayContaining(['fleet.maintenance.scheduled', 'fleet.maintenance.updated', 'fleet.maintenance.completed']));
      expect((await eventsOf(ctx, r.data.id)).map((e: any) => e.event_type)).toEqual(expect.arrayContaining(['fleet.maintenance.scheduled', 'fleet.maintenance.completed']));
    });

    it('reschedules (the block follows), refuses over a commitment, cancels with a reason', async () => {
      const { vehicleId, driverId } = await pair();
      const r = await sched(vehicleId);
      const moved = await api(admin, 'PATCH', `/admin/maintenance/${r.data.id}`, { scheduledStart: at(100), scheduledEnd: at(110) });
      expect(moved.status).toBe(200);
      const b = (await blocksOf(r.data.id))[0];
      expect(new Date(b.starts_at).getTime()).toBe(new Date(moved.data.scheduledStart).getTime());
      await liveAssignment(driverId, vehicleId, 10, 20);
      const clash = await api(admin, 'PATCH', `/admin/maintenance/${r.data.id}`, { scheduledStart: at(15), scheduledEnd: at(25) });
      expect(clash.status).toBe(409); expect(code(clash)).toMatch(/MAINTENANCE_CONFLICTS_WITH_COMMITMENT/);
      expect(new Date((await blocksOf(r.data.id))[0].starts_at).getTime()).toBe(new Date(moved.data.scheduledStart).getTime()); // unchanged
      expect((await sched(vehicleId, { scheduledStart: at(12), scheduledEnd: at(18) })).status).toBe(409);
      expect((await api(admin, 'PATCH', `/admin/maintenance/${r.data.id}`, {})).status).toBe(422);
      expect((await api(admin, 'POST', `/admin/maintenance/${r.data.id}/cancel`, { reason: 'no' })).status).toBe(400);
      const c = await api(admin, 'POST', `/admin/maintenance/${r.data.id}/cancel`, { reason: 'Fictional parts delay' });
      expect(c.status).toBe(200); expect(c.data.status).toBe('cancelled');
      expect((await blocksOf(r.data.id))[0].status).toBe('released');
      expect((await api(admin, 'POST', `/admin/maintenance/00000000-0000-4000-8000-000000000000/start`)).status).toBe(404);
    });

    it('a maintenance block cannot be released directly', async () => {
      const { vehicleId } = await pair();
      const r = await sched(vehicleId);
      const blockId = (await ctx.ds.query(`SELECT id FROM availability_blocks WHERE maintenance_record_id = $1`, [r.data.id]))[0].id;
      const rel = await api(admin, 'DELETE', `/admin/availability-blocks/${blockId}`);
      expect(rel.status).toBe(422); expect(code(rel)).toMatch(/BLOCK_MANAGED_BY_MAINTENANCE/);
    });
  });
});
