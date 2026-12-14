import { DbFactory } from '../../src/database/factories/db-factory';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { eventsOf, partnerBody, staffToken } from './support';
import { approveDocViaAdmin, newDriver, reviewedDriver, submitForReview, submitLicence, licenceNo, past } from './driver-support';

describe('admin driver review (Phase 11.14 / 11.15)', () => {
  let ctx: TestCtx;
  let admin: Awaited<ReturnType<typeof staffToken>>;
  let ops: Awaited<ReturnType<typeof staffToken>>;
  let dispatcher: Awaited<ReturnType<typeof staffToken>>;

  beforeAll(async () => {
    ctx = await createAuthApp();
    admin = await staffToken(ctx, 'ADMIN'); ops = await staffToken(ctx, 'OPERATIONS'); dispatcher = await staffToken(ctx, 'DISPATCHER');
  });
  afterAll(async () => { await ctx.close(); });

  const call = (who: { access: string }, method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown) => new Client(ctx).call(method, url, { token: who.access, body });
  const decide = (who: { access: string }, id: string, action: string, reason?: string) => call(who, 'POST', `/admin/drivers/${id}/${action}`, reason ? { reason } : {});
  const code = (r: { body: any }) => r.body?.error?.code ?? r.body?.code;
  const stored = async (id: string) => (await ctx.ds.query(`SELECT approval_status, eligibility_status, eligibility_reason, approved_by FROM driver_profiles WHERE id = $1`, [id]))[0];

  describe('authorization', () => {
    it('is closed to anonymous callers, customers, drivers and under-privileged staff; dispatcher reads but cannot decide; operations can decide (D-02)', async () => {
      const { d } = await reviewedDriver(ctx, admin);
      expect((await new Client(ctx).get('/admin/drivers')).status).toBe(401);
      const cust = await registerCustomer(new Client(ctx));
      expect((await new Client(ctx).get('/admin/drivers', cust.access)).status).toBe(403);
      expect((await new Client(ctx).get('/admin/drivers', d.access)).status).toBe(403);               // a driver cannot see the registry
      expect((await decide({ access: d.access }, d.driverId, 'approve')).status).toBe(403);            // nor approve themselves
      expect((await call(dispatcher, 'GET', '/admin/drivers')).status).toBe(200);
      expect((await call(dispatcher, 'GET', `/admin/drivers/${d.driverId}`)).status).toBe(200);
      expect((await decide(dispatcher, d.driverId, 'approve')).status).toBe(403);
      expect((await call(dispatcher, 'PATCH', `/admin/drivers/${d.driverId}`, { fleetPartnerId: null })).status).toBe(403);
      expect((await decide(ops, d.driverId, 'approve')).status).toBe(200);
    });

    it('decisions need a recent step-up', async () => {
      const { d } = await reviewedDriver(ctx, admin);
      const stale = await staffToken(ctx, 'OPERATIONS');
      await ctx.ds.query(`UPDATE user_sessions SET step_up_verified_at = NULL, created_at = now() - interval '3 hours' WHERE user_id = $1`, [stale.staff.userId]);
      const r = await decide(stale, d.driverId, 'approve');
      expect(r.status).toBe(403); expect(code(r)).toBe('STEP_UP_REQUIRED');
      expect((await stored(d.driverId)).approval_status).toBe('under_review');
    });
  });

  describe('approval requirements', () => {
    it('refuses to approve until every required document is approved, and says which are missing', async () => {
      const d = await newDriver(ctx);
      await submitForReview(ctx, d);
      const r = await decide(admin, d.driverId, 'approve');
      expect(r.status).toBe(422); expect(code(r)).toBe('DRIVER_APPROVAL_BLOCKED');
      expect(JSON.stringify(r.body)).toMatch(/DOCUMENTS_NONCOMPLIANT[^"]*documents: DRIVER_(LICENCE|IDENTITY)/);
      expect((await stored(d.driverId)).approval_status).toBe('under_review');
    });

    it('refuses moves the table does not allow (409) and requires reasons (422)', async () => {
      const d = await newDriver(ctx);
      const early = await decide(admin, d.driverId, 'approve');            // still pending_documents
      expect(early.status).toBe(409); expect(code(early)).toBe('DRIVER_INVALID_TRANSITION');
      expect((await decide(admin, d.driverId, 'suspend', 'not approved yet')).status).toBe(409);
      expect((await decide(admin, d.driverId, 'reject', 'no review requested')).status).toBe(409);
      const { d: r } = await reviewedDriver(ctx, admin);
      for (const a of ['reject', 'request-changes']) { const x = await decide(admin, r.driverId, a); expect(x.status).toBe(422); expect(code(x)).toBe('REASON_REQUIRED'); }
      expect((await decide(admin, r.driverId, 'reject', 'abc')).status).toBe(400); // shorter than the minimum reason
      expect((await call(admin, 'POST', `/admin/drivers/${r.driverId}/approve`, { reason: 'ok fine', approvalStatus: 'approved' })).status).toBe(400);
    });
  });

  describe('lifecycle: approve -> eligible, suspend, reinstate', () => {
    it('approves a reviewed driver: eligible, with history, audit, events, and the driver sees approved_eligible', async () => {
      const { d } = await reviewedDriver(ctx, admin);
      expect((await stored(d.driverId)).eligibility_status).toBe('ineligible'); // documents alone do not make a driver eligible
      const r = await decide(admin, d.driverId, 'approve');
      expect(r.status).toBe(200);
      expect(r.data).toMatchObject({ previousApprovalStatus: 'under_review', approvalStatus: 'approved', eligibilityStatus: 'eligible', eligibilityReason: null, commitments: { liveBookingAssignments: 0, standingVehicleAssignments: 0 } });
      expect(await stored(d.driverId)).toMatchObject({ approval_status: 'approved', eligibility_status: 'eligible', approved_by: admin.staff.userId });
      const h = await ctx.ds.query(`SELECT status_type, from_status, to_status FROM driver_status_history WHERE driver_id = $1 ORDER BY occurred_at, id`, [d.driverId]);
      // rows written by one transaction share occurred_at, so only the SET of transitions is asserted
      expect(h.map((x: any) => `${x.status_type}:${x.from_status}>${x.to_status}`).sort()).toEqual(['approval:null>pending_documents', 'approval:pending_documents>under_review', 'approval:under_review>approved', 'eligibility:ineligible>eligible'].sort());
      const ev = (await eventsOf(ctx, d.driverId)).map((e: any) => e.event_type);
      expect(ev).toEqual(expect.arrayContaining(['fleet.driver.onboarding_submitted', 'fleet.driver.approved', 'fleet.driver.eligibility_changed']));
      const me = await d.c.get('/driver/me', d.access);
      expect(me.data).toMatchObject({ approvalStatus: 'approved', eligibilityStatus: 'eligible', onboarding: { state: 'approved_eligible' } });
      const detail = await call(admin, 'GET', `/admin/drivers/${d.driverId}`);
      expect(detail.data).toMatchObject({ approvalStatus: 'approved', accountStatus: 'active', evaluation: { eligible: true, blockers: [], documentGaps: [] }, allowedActions: ['suspend'] });
    });

    it('suspends (reason required): ineligible for new work, commitments reported not cancelled; reinstates only when the requirements still hold', async () => {
      const { d } = await reviewedDriver(ctx, admin);
      await decide(admin, d.driverId, 'approve');
      const s = await decide(ops, d.driverId, 'suspend', 'Safety complaint under investigation');
      expect(s.status).toBe(200);
      expect(s.data).toMatchObject({ approvalStatus: 'suspended', eligibilityStatus: 'ineligible', eligibilityReason: 'DRIVER_NOT_APPROVED' });
      expect((await d.c.get('/driver/me', d.access)).data.onboarding.state).toBe('suspended');
      // reinstating while the licence has meanwhile expired is refused: eligibility is re-evaluated, not assumed
      await ctx.ds.query(`UPDATE driver_profiles SET licence_valid_until = $2 WHERE id = $1`, [d.driverId, past(1)]);
      const blocked = await decide(admin, d.driverId, 'reinstate', 'Investigation closed');
      expect(blocked.status).toBe(422); expect(JSON.stringify(blocked.body)).toMatch(/LICENCE_EXPIRED/);
      expect((await stored(d.driverId)).approval_status).toBe('suspended');
      await ctx.ds.query(`UPDATE driver_profiles SET licence_valid_until = CURRENT_DATE + 400 WHERE id = $1`, [d.driverId]);
      expect((await decide(admin, d.driverId, 'reinstate')).status).toBe(422); // reason required
      const ok = await decide(admin, d.driverId, 'reinstate', 'Investigation closed');
      expect(ok.status).toBe(200);
      expect(ok.data).toMatchObject({ approvalStatus: 'approved', eligibilityStatus: 'eligible' });
    });

    it('request-changes sends the driver back to onboarding; reject is final; neither approves', async () => {
      const a = await reviewedDriver(ctx, admin);
      const rc = await decide(admin, a.d.driverId, 'request-changes', 'Licence photo is not legible');
      expect(rc.status).toBe(200); expect(rc.data.approvalStatus).toBe('changes_requested');
      expect((await a.d.c.get('/driver/me', a.d.access)).data.approvalStatus).toBe('changes_requested');
      expect((await decide(admin, a.d.driverId, 'approve')).status).toBe(409);
      const rj = await decide(admin, a.d.driverId, 'reject', 'Does not meet requirements');
      expect(rj.status).toBe(200); expect(rj.data).toMatchObject({ approvalStatus: 'rejected', eligibilityStatus: 'ineligible' });
      for (const act of ['approve', 'reinstate', 'suspend', 'request-changes', 'reject']) expect((await decide(admin, a.d.driverId, act, 'try again please')).status).toBe(409);
      expect((await a.d.c.get('/driver/me', a.d.access)).data.onboarding.state).toBe('rejected');
    });

    it('two administrators deciding at once: exactly one decision is applied', async () => {
      const { d } = await reviewedDriver(ctx, admin);
      const [x, y] = await Promise.all([decide(admin, d.driverId, 'approve'), decide(ops, d.driverId, 'reject', 'Does not meet requirements')]);
      expect([x.status, y.status].sort()).toEqual([200, 409]);
      const final = (await stored(d.driverId)).approval_status;
      expect(['approved', 'rejected']).toContain(final);
      const n = await ctx.ds.query(`SELECT 1 FROM driver_status_history WHERE driver_id = $1 AND status_type = 'approval' AND from_status = 'under_review'`, [d.driverId]);
      expect(n).toHaveLength(1);
    });

    it('rolls back the whole decision when a later step fails: no approval, no history, no audit, no event', async () => {
      const { d } = await reviewedDriver(ctx, admin);
      const events = (await eventsOf(ctx, d.driverId)).length;
      const audits = Number((await ctx.ds.query(`SELECT count(*) AS n FROM audit_logs WHERE entity_id = $1`, [d.driverId]))[0].n);
      const history = Number((await ctx.ds.query(`SELECT count(*) AS n FROM driver_status_history WHERE driver_id = $1`, [d.driverId]))[0].n);
      // fault injection: the eligibility history insert (the last write of the decision) fails
      await ctx.ds.query(`CREATE FUNCTION fn_test_fail_eligibility_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status_type = 'eligibility' THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END $$`);
      await ctx.ds.query(`CREATE TRIGGER trg_test_fail_eligibility_history BEFORE INSERT ON driver_status_history FOR EACH ROW EXECUTE FUNCTION fn_test_fail_eligibility_history()`);
      try {
        const r = await decide(admin, d.driverId, 'approve');
        expect(r.status).toBe(500);
      } finally {
        await ctx.ds.query(`DROP TRIGGER trg_test_fail_eligibility_history ON driver_status_history`);
        await ctx.ds.query(`DROP FUNCTION fn_test_fail_eligibility_history()`);
      }
      expect(await stored(d.driverId)).toMatchObject({ approval_status: 'under_review', eligibility_status: 'ineligible', approved_by: null });
      expect((await eventsOf(ctx, d.driverId)).length).toBe(events);
      expect(Number((await ctx.ds.query(`SELECT count(*) AS n FROM audit_logs WHERE entity_id = $1`, [d.driverId]))[0].n)).toBe(audits);
      expect(Number((await ctx.ds.query(`SELECT count(*) AS n FROM driver_status_history WHERE driver_id = $1`, [d.driverId]))[0].n)).toBe(history);
      expect((await decide(admin, d.driverId, 'approve')).status).toBe(200); // and the decision works once the fault is gone
    });
  });

  describe('partner association', () => {
    const newPartner = async (approve = true) => {
      const p = await call(admin, 'POST', '/admin/partners', partnerBody());
      expect(p.status).toBe(201);
      if (approve) { await call(admin, 'POST', `/admin/partners/${p.data.id}/approve`, {}); await call(admin, 'POST', `/admin/partners/${p.data.id}/activate`, {}); }
      return p.data.id as string;
    };

    it('links and unlinks a partner, re-evaluating eligibility: a driver of an inactive partner is not eligible', async () => {
      const { d } = await reviewedDriver(ctx, admin);
      await decide(admin, d.driverId, 'approve');
      const pending = await newPartner(false);
      const set = await call(admin, 'PATCH', `/admin/drivers/${d.driverId}`, { fleetPartnerId: pending });
      expect(set.status).toBe(200);
      expect(set.data).toMatchObject({ partnerId: pending, eligibilityStatus: 'ineligible', eligibilityReason: 'PARTNER_NOT_OPERATIONAL' });
      const live = await newPartner();
      expect((await call(admin, 'PATCH', `/admin/drivers/${d.driverId}`, { fleetPartnerId: live })).data).toMatchObject({ partnerId: live, eligibilityStatus: 'eligible' });
      expect((await call(admin, 'PATCH', `/admin/drivers/${d.driverId}`, { fleetPartnerId: null })).data).toMatchObject({ partnerId: null, eligibilityStatus: 'eligible' });
      expect((await call(admin, 'PATCH', `/admin/drivers/${d.driverId}`, { fleetPartnerId: '00000000-0000-4000-8000-000000000001' })).status).toBe(404);
      expect((await call(admin, 'PATCH', `/admin/drivers/${d.driverId}`, { fleetPartnerId: 'not-a-uuid' })).status).toBe(400);
    });

    it('refuses rejected partners and any change while the driver has commitments', async () => {
      const { d } = await reviewedDriver(ctx, admin);
      const rej = (await call(admin, 'POST', '/admin/partners', partnerBody())).data.id;
      await call(admin, 'POST', `/admin/partners/${rej}/reject`, { reason: 'Not eligible to operate' });
      const r = await call(admin, 'PATCH', `/admin/drivers/${d.driverId}`, { fleetPartnerId: rej });
      expect(r.status).toBe(409); expect(code(r)).toBe('PARTNER_REJECTED');
      const p1 = await newPartner();
      expect((await call(admin, 'PATCH', `/admin/drivers/${d.driverId}`, { fleetPartnerId: p1 })).status).toBe(200);
      // a real pairing: approved driver, same-partner compliant active vehicle, an approved licence-class rule (test data)
      await decide(admin, d.driverId, 'approve');
      const vehicleId = await ctx.ds.transaction(async (m) => {
        const fx = new DbFactory(m);
        await fx.licenceRules('LMV');
        const v = await fx.vehicle({ partnerId: p1 }); await fx.approveRequiredDocuments({ vehicleId: v });
        return v;
      });
      await ctx.ds.query(`INSERT INTO driver_vehicle_assignments (driver_id, vehicle_id, starts_at) VALUES ($1, $2, now())`, [d.driverId, vehicleId]);
      const blocked = await call(admin, 'PATCH', `/admin/drivers/${d.driverId}`, { fleetPartnerId: null });
      expect(blocked.status).toBe(409); expect(code(blocked)).toBe('DRIVER_HAS_COMMITMENTS');
      await ctx.ds.query(`DELETE FROM driver_vehicle_assignments WHERE driver_id = $1`, [d.driverId]);
      // the shared e2e database must keep shipping no approved rule (asserted by driver-vehicle-assignments.e2e-spec)
      await ctx.ds.query(`DELETE FROM licence_vehicle_class_rules WHERE licence_class = 'LMV' AND source_reference = 'test data'`);
    });
  });

  describe('registry reads', () => {
    it('lists with filters, bounded pagination and a deterministic order; exposes no sensitive columns', async () => {
      const { d } = await reviewedDriver(ctx, admin);
      await decide(admin, d.driverId, 'approve');
      const all = await call(admin, 'GET', '/admin/drivers?limit=2&page=1&sortBy=createdAt&sortOrder=asc');
      expect(all.status).toBe(200);
      expect(all.data.items.length).toBeLessThanOrEqual(2);
      expect(all.data.pagination).toMatchObject({ page: 1, limit: 2 });
      const p1 = await call(admin, 'GET', '/admin/drivers?limit=1&page=1&sortBy=displayName&sortOrder=asc');
      const p2 = await call(admin, 'GET', '/admin/drivers?limit=1&page=2&sortBy=displayName&sortOrder=asc');
      expect(p1.data.items[0].id).not.toBe(p2.data.items[0].id);
      const approved = await call(admin, 'GET', '/admin/drivers?approvalStatus=approved&eligibilityStatus=eligible&limit=100');
      expect(approved.data.items.every((i: any) => i.approvalStatus === 'approved' && i.eligibilityStatus === 'eligible')).toBe(true);
      expect(approved.data.items.map((i: any) => i.id)).toContain(d.driverId);
      expect((await call(admin, 'GET', '/admin/drivers?documents=compliant&limit=100')).data.items.map((i: any) => i.id)).toContain(d.driverId);
      expect((await call(admin, 'GET', '/admin/drivers?documents=noncompliant&limit=100')).data.items.map((i: any) => i.id)).not.toContain(d.driverId);
      expect((await call(admin, 'GET', '/admin/drivers?q=Test%20Driver&ownership=platform&limit=100')).status).toBe(200);
      expect((await call(admin, 'GET', '/admin/drivers?sortBy=licenceNumber')).status).toBe(400);
      expect((await call(admin, 'GET', "/admin/drivers?q=%27%3B%20DROP%20TABLE%20users%3B--")).status).toBe(200); // parameterised
      expect((await call(admin, 'GET', '/admin/drivers?limit=1000')).status).toBe(400);
      expect((await call(admin, 'GET', '/admin/drivers?partnerId=bad')).status).toBe(400);
      const dump = JSON.stringify(all.body) + JSON.stringify((await call(admin, 'GET', `/admin/drivers/${d.driverId}`)).body);
      expect(dump).not.toMatch(/licence_number|encrypted|sb1\.|blind|hash|storage|password/i);
    });

    it('finds a driver by exact licence number (audited, drivers:manage only) without storing the number', async () => {
      const d = await newDriver(ctx);
      const number = licenceNo();
      await submitLicence(d, { licenceNumber: number });
      const hit = await call(admin, 'POST', '/admin/drivers/lookup', { licenceNumber: number.toLowerCase() });
      expect(hit.status).toBe(200); expect(hit.data.id).toBe(d.driverId);
      expect((await call(admin, 'POST', '/admin/drivers/lookup', { licenceNumber: 'ZZ99999999999999' })).status).toBe(404);
      expect((await call(dispatcher, 'POST', '/admin/drivers/lookup', { licenceNumber: number })).status).toBe(403);
      const audit = JSON.stringify(await ctx.ds.query(`SELECT before_values, after_values, reason FROM audit_logs WHERE action = 'fleet.driver.licence_lookup' AND entity_id = $1`, [d.driverId]));
      expect(audit).toContain('matched'); expect(audit).not.toContain(number);
    });

    it('unknown ids answer 404', async () => {
      expect((await call(admin, 'GET', '/admin/drivers/00000000-0000-4000-8000-000000000001')).status).toBe(404);
      expect((await call(admin, 'GET', '/admin/drivers/not-a-uuid')).status).toBe(400);
    });
  });

  describe('staff document handling for drivers', () => {
    it('staff upload on behalf, scan, review and download through the shared engine; the driver sees the outcome', async () => {
      const d = await newDriver(ctx);
      const docs = await submitForReview(ctx, d);
      await approveDocViaAdmin(ctx, admin, d.driverId, docs.licenceDocId);
      expect((await d.c.get(`/driver/documents/${docs.licenceDocId}`, d.access)).data.status).toBe('approved');
      const dl = await ctx.app.inject({ method: 'GET', url: `/v1/admin/drivers/${d.driverId}/documents/${docs.licenceDocId}/file`, headers: { authorization: `Bearer ${admin.access}`, 'x-forwarded-for': new Client(ctx).ip } });
      expect(dl.statusCode).toBe(200);
      expect(dl.headers['content-disposition']).toMatch(/attachment/);
      expect((await d.c.call('GET', `/admin/drivers/${d.driverId}/documents`, { token: d.access })).status).toBe(403);
      const other = await newDriver(ctx);
      expect((await call(admin, 'GET', `/admin/drivers/${other.driverId}/documents/${docs.licenceDocId}`)).status).toBe(404); // a document id grants nothing under another driver
    });
  });
});
