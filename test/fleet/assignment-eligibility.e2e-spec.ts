import { QueryRunner } from 'typeorm';
import { DbFactory } from '../../src/database/factories/db-factory';
import { Client, TestCtx, createAuthApp } from '../support/auth-app';
import { partnerBody, staffToken } from './support';

const H = 3_600_000;
const at = (h: number) => new Date(Date.now() + h * H).toISOString();
const PENDING = Symbol('pending');

/**
 * Phase 11.11: time-of-check/time-of-use behaviour of the assignment guard against the writers that change eligibility, plus the
 * application's view of the same evaluation. Concurrency is exercised with REAL committed transactions on separate connections:
 * transaction A holds the writer's lock, transaction B tries to assign, A commits, B must then see A's decision.
 */
describe('assignment guard under concurrency and the application view of eligibility (Phase 11.11)', () => {
  let ctx: TestCtx;
  let admin: Awaited<ReturnType<typeof staffToken>>;
  let ops: Awaited<ReturnType<typeof staffToken>>;
  let f: DbFactory;

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN');
    ops = await staffToken(ctx, 'OPERATIONS');
    f = new DbFactory(ctx.ds.manager);
  });
  afterAll(async () => { await ctx.close(); });

  const api = (who: { access: string }, method: 'GET' | 'POST', url: string, body?: unknown) => new Client(ctx).call(method, url, { token: who.access, body });

  async function approvedActivePartner(): Promise<string> {
    const id = (await api(admin, 'POST', '/admin/partners', partnerBody())).data.id as string;
    await ctx.ds.query(`UPDATE fleet_partners SET approval_status = 'approved', approved_by = $2, approved_at = now(), operational_status = 'active' WHERE id = $1`, [id, admin.staff.userId]);
    return id;
  }
  async function fixture(partnerId: string | null = null) {
    const vehicleId = await f.vehicle({ partnerId });
    await f.approveRequiredDocuments({ vehicleId });
    const d = await f.driver({ partnerId }); await f.approveRequiredDocuments({ driverId: d.driverId }); // same owner as the vehicle
    return { vehicleId, driverId: d.driverId };
  }
  async function insertAssignment(qr: QueryRunner, driverId: string, vehicleId: string, s = 10, e = 20) {
    const booking = await committedBooking();
    const staff = await f.staff();
    return qr.query(`INSERT INTO booking_assignments (booking_id, driver_id, vehicle_id, assigned_by, starts_at, ends_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [booking, driverId, vehicleId, staff, at(s), at(e)]);
  }
  /** The fare-line check is deferred to COMMIT, so the chain is built in one committed transaction (not statement-by-statement). */
  async function committedBooking(): Promise<string> {
    const qr = ctx.ds.createQueryRunner(); await qr.connect(); await qr.startTransaction();
    try { const id = (await new DbFactory(qr.manager).bookingChain()).bookingId; await qr.commitTransaction(); return id; }
    catch (e) { await qr.rollbackTransaction(); throw e; } finally { await qr.release(); }
  }
  async function begin(): Promise<QueryRunner> { const qr = ctx.ds.createQueryRunner(); await qr.connect(); await qr.startTransaction(); return qr; }
  const settle = async <T>(p: Promise<T>, ms = 600): Promise<T | typeof PENDING> => Promise.race([p, new Promise<typeof PENDING>((r) => setTimeout(() => r(PENDING), ms))]);

  /**
   * A (the eligibility writer) holds its row lock and has changed the state; B (the assigner) must WAIT, then fail on A's committed decision.
   * Returns B's error message.
   */
  async function writerThenAssign(write: (a: QueryRunner, ids: { vehicleId: string; partnerId: string }) => Promise<void>): Promise<string> {
    const partnerId = await approvedActivePartner();
    const { vehicleId, driverId } = await fixture(partnerId);
    const a = await begin();
    const b = ctx.ds.createQueryRunner(); await b.connect();
    try {
      await write(a, { vehicleId, partnerId });
      await b.startTransaction();
      const attempt = insertAssignment(b, driverId, vehicleId).then(() => null, (e: Error) => e);
      expect(await settle(attempt)).toBe(PENDING); // blocked behind the writer: no stale decision is taken
      await a.commitTransaction();
      const err = await attempt;
      await b.rollbackTransaction();
      expect(err).not.toBeNull();
      return (err as Error).message;
    } finally {
      if (a.isTransactionActive) await a.rollbackTransaction();
      await a.release(); await b.release();
    }
  }

  it('assignment vs partner SUSPENSION: the assignment waits and is then refused', async () => {
    const msg = await writerThenAssign(async (a, { partnerId }) => {
      await a.query(`SELECT 1 FROM fleet_partners WHERE id = $1 FOR UPDATE`, [partnerId]);
      await a.query(`UPDATE fleet_partners SET approval_status = 'suspended', operational_status = 'suspended' WHERE id = $1`, [partnerId]);
    });
    expect(msg).toMatch(/partner that is not operationally eligible/);
  });

  it('assignment vs partner DEACTIVATION: the assignment waits and is then refused', async () => {
    const msg = await writerThenAssign(async (a, { partnerId }) => {
      await a.query(`SELECT 1 FROM fleet_partners WHERE id = $1 FOR UPDATE`, [partnerId]);
      await a.query(`UPDATE fleet_partners SET operational_status = 'inactive' WHERE id = $1`, [partnerId]);
    });
    expect(msg).toMatch(/partner that is not operationally eligible/);
  });

  it('assignment vs vehicle DEACTIVATION: the assignment waits and is then refused', async () => {
    const msg = await writerThenAssign(async (a, { vehicleId }) => {
      await a.query(`SELECT 1 FROM vehicles WHERE id = $1 FOR UPDATE`, [vehicleId]);
      await a.query(`UPDATE vehicles SET status = 'inactive' WHERE id = $1`, [vehicleId]);
    });
    expect(msg).toMatch(/is not active/);
  });

  it('assignment vs CATEGORY eligibility change: the assignment waits and is then refused', async () => {
    let categoryId = '';
    const msg = await writerThenAssign(async (a, { vehicleId }) => {
      categoryId = (await a.query(`SELECT vehicle_category_id AS c FROM vehicles WHERE id = $1`, [vehicleId]))[0].c;
      await a.query(`SELECT 1 FROM vehicle_categories WHERE id = $1 FOR UPDATE`, [categoryId]);
      await a.query(`UPDATE vehicle_categories SET operating_eligibility = 'compliance_pending' WHERE id = $1`, [categoryId]);
    });
    await ctx.ds.query(`UPDATE vehicle_categories SET operating_eligibility = 'eligible' WHERE id = $1`, [categoryId]); // restore the shared seeded row
    expect(msg).toMatch(/category is not commercially eligible/);
  });

  it('assignment vs DOCUMENT rejection/supersession: the assignment waits and is then refused', async () => {
    const msg = await writerThenAssign(async (a, { vehicleId }) => {
      const doc = (await a.query(`SELECT id FROM vehicle_documents WHERE vehicle_id = $1 AND status = 'approved' LIMIT 1 FOR UPDATE`, [vehicleId]))[0].id;
      await a.query(`UPDATE vehicle_documents SET status = 'superseded' WHERE id = $1`, [doc]);
    });
    expect(msg).toMatch(/lacks a valid approved document/);
  });

  it('assignment vs POLICY activation is ordered by commit: a policy committed before the check is enforced, one committed after is not retroactive', async () => {
    const partnerId = await approvedActivePartner();
    const { vehicleId, driverId } = await fixture(partnerId);
    const first = await ctx.ds.createQueryRunner(); await first.connect();
    await insertAssignment(first, driverId, vehicleId, 10, 20); // committed first: an existing commitment
    await first.release();
    await ctx.ds.query(`INSERT INTO vehicle_document_policies (document_type_id, vehicle_class, requirement, status, approved_by, approved_at, source_reference)
      VALUES ((SELECT id FROM document_types WHERE code = 'VEHICLE_PERMIT'), (SELECT c.vehicle_class FROM vehicles v JOIN vehicle_categories c ON c.id = v.vehicle_category_id WHERE v.id = $1), 'required', 'active', $2, now(), 'TEST-FIXTURE-ONLY') RETURNING id`, [vehicleId, admin.staff.userId]);
    try {
      expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM booking_assignments WHERE vehicle_id = $1`, [vehicleId]))[0].n).toBe(1); // not retroactive
      const d2 = await f.driver({ partnerId }); await f.approveRequiredDocuments({ driverId: d2.driverId });
      const qr = ctx.ds.createQueryRunner(); await qr.connect();
      await expect(insertAssignment(qr, d2.driverId, vehicleId, 30, 40)).rejects.toThrow(/VEHICLE_PERMIT/); // new assignment: enforced
      await qr.release();
    } finally {
      await ctx.ds.query(`UPDATE vehicle_document_policies SET status = 'retired' WHERE source_reference = 'TEST-FIXTURE-ONLY'`);
    }
    // retirement: baseline again
    const d3 = await f.driver({ partnerId }); await f.approveRequiredDocuments({ driverId: d3.driverId });
    const qr2 = ctx.ds.createQueryRunner(); await qr2.connect();
    await expect(insertAssignment(qr2, d3.driverId, vehicleId, 50, 60)).resolves.toBeDefined();
    await qr2.release();
  });

  it('two assignments racing for one vehicle and window: exactly one wins (overlap exclusion) and the loser is not a guard error', async () => {
    const { vehicleId, driverId } = await fixture();
    const d2 = await f.driver(); await f.approveRequiredDocuments({ driverId: d2.driverId });
    const qa = await begin(); const qb = await begin();
    try {
      await insertAssignment(qa, driverId, vehicleId, 10, 20);
      const lose = insertAssignment(qb, d2.driverId, vehicleId, 15, 25).then(() => null, (e: Error) => e);
      expect(await settle(lose)).toBe(PENDING);
      await qa.commitTransaction();
      const err = await lose;
      expect((err as Error).message).toMatch(/ex_booking_assignments_vehicle_no_overlap/);
    } finally { if (qa.isTransactionActive) await qa.rollbackTransaction(); if (qb.isTransactionActive) await qb.rollbackTransaction(); await qa.release(); await qb.release(); }
  });

  describe('vehicle activation (application) vs partner status changes', () => {
    // activation requires an ACTIVE category; the seeded ones are draft, so the shared row is activated for these two tests and restored
    let cat = '';
    beforeAll(async () => { cat = (await ctx.ds.query(`SELECT id FROM vehicle_categories WHERE code = 'SEATER_4'`))[0].id; await ctx.ds.query(`UPDATE vehicle_categories SET status = 'active' WHERE id = $1`, [cat]); });
    afterAll(async () => { await ctx.ds.query(`UPDATE vehicle_categories SET status = 'draft' WHERE id = $1`, [cat]); });

    it('activation takes the partner share lock: a concurrent suspension is either seen or waits, never lost', async () => {
      const partnerId = await approvedActivePartner();
      const vehicleId = await f.vehicle({ partnerId, status: 'pending_approval' });
      await f.approveRequiredDocuments({ vehicleId });
      const a = await begin();
      try {
        await a.query(`SELECT 1 FROM fleet_partners WHERE id = $1 FOR UPDATE`, [partnerId]);
        await a.query(`UPDATE fleet_partners SET approval_status = 'suspended', operational_status = 'suspended' WHERE id = $1`, [partnerId]);
        const act = api(ops, 'POST', `/admin/vehicles/${vehicleId}/activate`, {});
        expect(await settle(act)).toBe(PENDING); // waits on the partner row
        await a.commitTransaction();
        const r = await act;
        expect(r.status).toBe(409); expect(r.body.error.code).toBe('PARTNER_NOT_ELIGIBLE');
      } finally { if (a.isTransactionActive) await a.rollbackTransaction(); await a.release(); }
      expect((await ctx.ds.query(`SELECT status FROM vehicles WHERE id = $1`, [vehicleId]))[0].status).toBe('pending_approval');
    });

    it('a partner suspension requested while an activation holds the locks waits for it (no deadlock, either order is consistent)', async () => {
      const partnerId = await approvedActivePartner();
      const vehicleId = await f.vehicle({ partnerId, status: 'pending_approval' });
      await f.approveRequiredDocuments({ vehicleId });
      const [act, sus] = await Promise.all([
        api(ops, 'POST', `/admin/vehicles/${vehicleId}/activate`, {}),
        api(admin, 'POST', `/admin/partners/${partnerId}/suspend`, { reason: 'Concurrency probe' }),
      ]);
      expect([200, 409]).toContain(act.status);
      expect([200, 409]).toContain(sus.status);
      const st = (await ctx.ds.query(`SELECT status FROM vehicles WHERE id = $1`, [vehicleId]))[0].status;
      if (sus.status === 200) expect(['active', 'pending_approval']).toContain(st); // either activation preceded the suspension or was refused
      expect(act.status === 200 ? st : 'pending_approval').toBe(st);
    });
  });

  describe('the application reports what the guard enforces', () => {
    it('commercial verdict mirrors the shared database function for every partner state and category restriction', async () => {
      const states: [string, string, boolean][] = [['pending', 'inactive', false], ['approved', 'inactive', false], ['approved', 'active', true], ['suspended', 'suspended', false], ['rejected', 'inactive', false]];
      for (const [approval, operational, ok] of states) {
        const pid = (await api(admin, 'POST', '/admin/partners', partnerBody())).data.id as string;
        const approved = approval === 'approved' || approval === 'suspended';
        await ctx.ds.query(`UPDATE fleet_partners SET approval_status = $2, operational_status = $3, approved_by = $4, approved_at = $5 WHERE id = $1`, [pid, approval, operational, approved ? admin.staff.userId : null, approved ? new Date().toISOString() : null]);
        const { vehicleId } = await fixture(pid);
        const rep = (await api(admin, 'GET', `/admin/vehicles/${vehicleId}/compliance`)).data;
        const sql = (await ctx.ds.query(`SELECT fn_vehicle_assignment_blockers($1, CURRENT_DATE, CURRENT_DATE) AS b`, [vehicleId]))[0].b as string[];
        expect(rep.commercial.blockers.filter((x: string) => x !== 'CATEGORY_NOT_ACTIVE').sort()).toEqual([...sql].sort());
        expect(sql.includes('PARTNER_NOT_OPERATIONAL')).toBe(!ok);
        expect(rep.blockingDocumentCodes).toEqual((await ctx.ds.query(`SELECT fn_vehicle_blocking_gaps($1, CURRENT_DATE, CURRENT_DATE) AS g`, [vehicleId]))[0].g);
      }
    });

    it('an active vehicle, a compliant vehicle, an offerable category and an assignable vehicle are distinct conditions', async () => {
      const { vehicleId } = await fixture();
      // the factory activates the category it uses; this test is about a category that is not on sale (D-41: visibility is not operational eligibility)
      await ctx.ds.query(`UPDATE vehicle_categories SET status = 'draft' WHERE id = (SELECT vehicle_category_id FROM vehicles WHERE id = $1)`, [vehicleId]);
      const rep = (await api(admin, 'GET', `/admin/vehicles/${vehicleId}/compliance`)).data;
      expect(rep.blockingDocumentCodes).toEqual([]); // compliant
      expect(rep.commercial.blockers).toContain('CATEGORY_NOT_ACTIVE'); // seeded categories are draft: not offerable yet
      const sql = (await ctx.ds.query(`SELECT fn_vehicle_assignment_blockers($1, CURRENT_DATE, CURRENT_DATE) AS b`, [vehicleId]))[0].b;
      expect(sql).toEqual([]); // but assignable: the guard does not require catalogue visibility
    });

    it('reports an existing assignment that became non-compliant without changing it', async () => {
      const partnerId = await approvedActivePartner();
      const { vehicleId, driverId } = await fixture(partnerId);
      const qr = ctx.ds.createQueryRunner(); await qr.connect();
      const [{ id }] = await insertAssignment(qr, driverId, vehicleId, 100, 110); await qr.release();
      await ctx.ds.query(`UPDATE fleet_partners SET approval_status = 'suspended', operational_status = 'suspended' WHERE id = $1`, [partnerId]);
      const rep = (await api(admin, 'GET', `/admin/vehicles/${vehicleId}/compliance`)).data;
      expect(rep.commercial.eligible).toBe(false);
      const det = (await api(admin, 'GET', `/admin/vehicles/${vehicleId}`)).data;
      expect(det.commitments.futureBookingAssignments).toBeGreaterThanOrEqual(1); // still visible
      expect((await ctx.ds.query(`SELECT status FROM booking_assignments WHERE id = $1`, [id]))[0].status).toBe('offered');
    });
  });
});
