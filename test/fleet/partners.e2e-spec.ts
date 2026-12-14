import { SensitiveDataService } from '../../src/infrastructure/sensitive/sensitive-data.service';
import { Client, TestCtx, createAuthApp, registerCustomer } from '../support/auth-app';
import { FleetAuditService } from '../../src/modules/fleet/fleet-audit.service';
import { auditRows, eventsOf, gstin, partnerBody, staffToken } from './support';

describe('admin fleet partners (Phase 11.1)', () => {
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

  const call = (who: { access: string }, method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown) =>
    new Client(ctx).call(method, `/admin/partners${url}`, { token: who.access, body });
  const create = async (over: Record<string, unknown> = {}) => {
    const r = await call(admin, 'POST', '', partnerBody(over));
    expect(r.status).toBe(201);
    return r.data as { id: string };
  };

  describe('creation', () => {
    it('creates a pending, inactive partner; normalises the phone; no self-service; audit and event written', async () => {
      const g = gstin();
      const r = await call(admin, 'POST', '', partnerBody({ gstin: g.toLowerCase(), contactEmail: 'Ops@Example.TEST', tradeName: 'Example Travels' }));
      expect(r.status).toBe(201);
      expect(r.data).toMatchObject({ approvalStatus: 'pending', operationalStatus: 'inactive', contactPhone: '+919800000000', contactEmail: 'ops@example.test', gstin: g, selfServiceEnabled: false, panMasked: null, approvedBy: null });
      expect(r.data.allowedActions.sort()).toEqual(['approve', 'reject']);
      const audit = await auditRows(ctx, r.data.id);
      expect(audit.map((a: any) => a.action)).toEqual(['fleet.partner.created']);
      expect(audit[0].actor_user_id).toBe(admin.staff.userId);
      const ev = await eventsOf(ctx, r.data.id);
      expect(ev).toHaveLength(1);
      expect(ev[0]).toMatchObject({ event_type: 'fleet.partner.created', aggregate_type: 'fleet_partner', status: 'pending' });
      expect(Object.keys(ev[0].payload).sort()).toEqual(['aggregateId', 'approvalStatus', 'occurredAt', 'operationalStatus', 'partnerId', 'partnerType', 'version']);
    });

    it('rejects invalid input and every field a client must not set', async () => {
      const bad: Record<string, unknown>[] = [
        { partnerType: 'agency' }, { legalName: 'x' }, { contactName: '' }, { contactPhone: 'abc' }, { contactPhone: '123' },
        { gstin: '29ABCDE1234F1Z' }, { contactEmail: 'not-an-email' }, { legalName: 'a'.repeat(201) },
        { approvalStatus: 'approved' }, { operationalStatus: 'active' }, { selfServiceEnabled: true }, { approvedBy: admin.staff.userId },
        { pan: 'ABCDE1234F' }, { id: '00000000-0000-4000-8000-000000000000' }, { deletedAt: '2026-01-01' },
      ];
      for (const o of bad) expect((await call(admin, 'POST', '', partnerBody(o))).status).toBe(400);
      expect((await call(admin, 'POST', '', {})).status).toBe(400);
    });

    it('answers 409 PARTNER_GSTIN_IN_USE for a duplicate live GSTIN, case-insensitively, without echoing it', async () => {
      const g = gstin();
      await create({ gstin: g });
      const r = await call(admin, 'POST', '', partnerBody({ gstin: g.toLowerCase() }));
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('PARTNER_GSTIN_IN_USE');
      expect(JSON.stringify(r.body)).not.toContain(g);
    });

    it('a soft-deleted partner frees its GSTIN', async () => {
      const g = gstin();
      const a = await create({ gstin: g });
      await ctx.ds.query(`UPDATE fleet_partners SET deleted_at = now() WHERE id = $1`, [a.id]);
      expect((await call(admin, 'POST', '', partnerBody({ gstin: g }))).status).toBe(201);
      expect((await call(admin, 'GET', `/${a.id}`)).status).toBe(404);
    });
  });

  describe('retrieval, masking and search', () => {
    it('masks contact data and PAN in lists; the detail shows contacts in full, PAN still masked, and is audited', async () => {
      const p = await create({ contactEmail: 'owner@example.test', contactPhone: '+919811112222' });
      // PAN is stored encrypted (Phase 11.12); a plaintext write is blocked by ck_fleet_partners_no_plaintext_pan
      const sealed = ctx.app.get(SensitiveDataService).protect('fleet_partner.pan', p.id, 'ABCDE1234F');
      await ctx.ds.query(`UPDATE fleet_partners SET pan_encrypted = $2, pan_last4 = $3 WHERE id = $1`, [p.id, sealed.encrypted, sealed.last4]);
      const list = await call(admin, 'GET', `?q=${encodeURIComponent('Example Travels')}&limit=100`);
      const row = list.data.items.find((i: any) => i.id === p.id);
      expect(row.contactEmail).toBe('o***@example.test');
      expect(row.contactPhone).toBe('+91******22');
      expect(row.panMasked).toBe('******234F');
      expect(JSON.stringify(list.body)).not.toContain('ABCDE1234F');
      const d = await call(admin, 'GET', `/${p.id}`);
      expect(d.status).toBe(200);
      expect(d.data).toMatchObject({ contactEmail: 'owner@example.test', contactPhone: '+919811112222', panMasked: '******234F' });
      expect(JSON.stringify(d.body)).not.toContain('ABCDE1234F');
      expect((await auditRows(ctx, p.id)).map((a: any) => a.action)).toContain('fleet.partner.viewed');
    });

    it('filters, searches, sorts deterministically and paginates', async () => {
      const tag = `Zq${Math.random().toString(36).slice(2, 7)}`;
      const g = gstin();
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) ids.push((await create({ legalName: `${tag} Fleet ${i}`, partnerType: i === 0 ? 'individual' : 'business', gstin: i === 1 ? g : undefined })).id);
      const byName = await call(admin, 'GET', `?q=${tag}&sortBy=legalName&sortOrder=asc`);
      expect(byName.data.items.map((i: any) => i.legalName)).toEqual([`${tag} Fleet 0`, `${tag} Fleet 1`, `${tag} Fleet 2`]);
      expect((await call(admin, 'GET', `?q=${g.slice(0, 6)}`)).data.items.map((i: any) => i.id)).toEqual([ids[1]]);
      expect((await call(admin, 'GET', `?q=${tag}&partnerType=individual`)).data.items.map((i: any) => i.id)).toEqual([ids[0]]);
      const p1 = await call(admin, 'GET', `?q=${tag}&limit=2&page=1&sortBy=legalName&sortOrder=asc`);
      const p2 = await call(admin, 'GET', `?q=${tag}&limit=2&page=2&sortBy=legalName&sortOrder=asc`);
      expect(p1.data.pagination).toMatchObject({ total: 3, totalPages: 2, hasNextPage: true });
      expect([...p1.data.items, ...p2.data.items].map((i: any) => i.id)).toEqual(ids);
      expect((await call(admin, 'GET', `?q=${tag}&approvalStatus=approved`)).data.items).toHaveLength(0);
      expect((await call(admin, 'GET', `?q=${tag}&createdFrom=2999-01-01T00:00:00Z`)).data.items).toHaveLength(0);
    });

    it('treats LIKE wildcards and SQL fragments literally and rejects bad query values', async () => {
      await create({ legalName: 'Literal Wildcard Test' });
      expect((await call(admin, 'GET', `?q=${encodeURIComponent('%%')}`)).data.items).toHaveLength(0);
      expect((await call(admin, 'GET', `?q=${encodeURIComponent("'; DROP TABLE fleet_partners; --")}`)).status).toBe(200);
      expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM fleet_partners`))[0].n).toBeGreaterThan(0);
      for (const qs of ['?limit=101', '?limit=0', '?page=0', '?sortBy=pan', '?sortBy=id;--', '?approvalStatus=deleted', '?q=a', '?createdFrom=yesterday', '?createdFrom=2026-12-31T00:00:00Z&createdTo=2026-01-01T00:00:00Z']) {
        expect((await call(admin, 'GET', qs)).status).toBe(400);
      }
    });

    it('answers 404 for unknown or soft-deleted ids and 400 for malformed ids', async () => {
      expect((await call(admin, 'GET', '/00000000-0000-4000-8000-000000000000')).status).toBe(404);
      expect((await call(admin, 'GET', '/not-a-uuid')).status).toBe(400);
    });
  });

  describe('update', () => {
    it('updates allowed fields, clears optional ones with null, records field names only, and is a no-op when nothing changes', async () => {
      const p = await create({ tradeName: 'Old Trade', contactEmail: 'a@example.test', gstin: gstin() });
      const before = (await auditRows(ctx, p.id)).length;
      const r = await call(admin, 'PATCH', `/${p.id}`, { tradeName: null, contactEmail: null, contactName: 'Bala Example', gstin: null });
      expect(r.status).toBe(200);
      expect(r.data).toMatchObject({ tradeName: null, contactEmail: null, contactName: 'Bala Example', gstin: null });
      const rows = await auditRows(ctx, p.id);
      expect(rows).toHaveLength(before + 1);
      expect(rows.at(-1).action).toBe('fleet.partner.updated');
      expect(rows.at(-1).after_values.fields).toBe('tradeName,gstin,contactName,contactEmail'.split(',').filter((f) => rows.at(-1).after_values.fields.includes(f)).join(','));
      expect(JSON.stringify(rows.at(-1))).not.toMatch(/Bala|Old Trade|a@example/);
      expect((await call(admin, 'PATCH', `/${p.id}`, { contactName: 'Bala Example' })).status).toBe(200);
      expect(await auditRows(ctx, p.id)).toHaveLength(before + 1);
      expect((await eventsOf(ctx, p.id)).map((e: any) => e.event_type)).toEqual(['fleet.partner.created', 'fleet.partner.updated']);
    });

    it('refuses empty bodies and non-editable or unknown fields, and a GSTIN used by another partner', async () => {
      const a = await create({ gstin: gstin() }); const b = await create({ gstin: gstin() });
      expect((await call(admin, 'PATCH', `/${a.id}`, {})).status).toBe(400);
      for (const o of [{ partnerType: 'individual' }, { approvalStatus: 'approved' }, { operationalStatus: 'active' }, { pan: 'ABCDE1234F' }, { selfServiceEnabled: true }, { approvedBy: admin.staff.userId }, { legalName: '' }, { contactPhone: '12' }]) {
        expect((await call(admin, 'PATCH', `/${a.id}`, o)).status).toBe(400);
      }
      const other = (await call(admin, 'GET', `/${b.id}`)).data.gstin;
      const dup = await call(admin, 'PATCH', `/${a.id}`, { gstin: other });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('PARTNER_GSTIN_IN_USE');
      expect((await call(admin, 'PATCH', '/00000000-0000-4000-8000-000000000000', { contactName: 'Nobody' })).status).toBe(404);
    });

    it('serialises concurrent updates of the same partner (no lost row, no error)', async () => {
      const p = await create();
      const rs = await Promise.all([1, 2, 3, 4].map((i) => call(admin, 'PATCH', `/${p.id}`, { contactName: `Contact ${i}` })));
      expect(rs.every((r) => r.status === 200)).toBe(true);
      const final = (await call(admin, 'GET', `/${p.id}`)).data.contactName;
      expect(final).toMatch(/^Contact [1-4]$/);
    });
  });

  describe('status workflow', () => {
    it('runs the full lifecycle with audit, versioned events and consistent invariants', async () => {
      const p = await create();
      const step = (a: string, body: unknown = {}) => call(ops, 'POST', `/${p.id}/${a}`, body);
      expect((await step('activate')).status).toBe(409); // not approved yet
      const approved = await step('approve');
      expect(approved.status).toBe(200);
      expect(approved.data).toMatchObject({ approvalStatus: 'approved', operationalStatus: 'inactive' });
      expect(approved.data.allowedActions.sort()).toEqual(['activate', 'suspend']);
      const row = (await ctx.ds.query(`SELECT approved_by, approved_at FROM fleet_partners WHERE id = $1`, [p.id]))[0];
      expect(row.approved_by).toBe(ops.staff.userId);
      expect(row.approved_at).not.toBeNull();
      expect((await step('activate')).data).toMatchObject({ approvalStatus: 'approved', operationalStatus: 'active' });
      expect((await step('suspend', { reason: 'Compliance review pending' })).data).toMatchObject({ approvalStatus: 'suspended', operationalStatus: 'suspended' });
      expect((await step('reinstate', { reason: 'Review completed' })).data).toMatchObject({ approvalStatus: 'approved', operationalStatus: 'inactive' });
      expect((await step('activate')).data.operationalStatus).toBe('active');
      expect((await step('deactivate', { reason: 'Seasonal pause' })).data.operationalStatus).toBe('inactive');

      const audit = await auditRows(ctx, p.id);
      expect(audit.map((a: any) => a.action)).toEqual(['fleet.partner.created', 'fleet.partner.approved', 'fleet.partner.activated', 'fleet.partner.suspended', 'fleet.partner.reinstated', 'fleet.partner.activated', 'fleet.partner.deactivated']);
      expect(audit.find((a: any) => a.action === 'fleet.partner.suspended')).toMatchObject({ reason: 'Compliance review pending', actor_user_id: ops.staff.userId, before_values: { approvalStatus: 'approved', operationalStatus: 'active' }, after_values: { approvalStatus: 'suspended', operationalStatus: 'suspended' } });
      const events = (await eventsOf(ctx, p.id)).filter((e: any) => e.event_type === 'fleet.partner.status_changed');
      expect(events).toHaveLength(6);
      expect(events[0].payload).toMatchObject({ version: 1, partnerId: p.id, action: 'approve', approvalFrom: 'pending', approvalTo: 'approved', operationalFrom: 'inactive', operationalTo: 'inactive' });
      expect(events.every((e: any) => e.status === 'pending' && e.aggregate_id === p.id)).toBe(true);
      expect(JSON.stringify(events)).not.toMatch(/Compliance review|Review completed|Seasonal/); // reasons stay in the audit row only
    });

    it('rejection is terminal; repeated and illegal moves answer 409 with the allowed actions', async () => {
      const p = await create();
      const step = (a: string, body: unknown = {}) => call(ops, 'POST', `/${p.id}/${a}`, body);
      expect((await step('reject', { reason: 'Documents invalid' })).data).toMatchObject({ approvalStatus: 'rejected', allowedActions: [] });
      for (const a of ['approve', 'activate', 'suspend', 'deactivate']) {
        const r = await step(a, { reason: 'Trying again' });
        expect(r.status).toBe(409);
        expect(r.body.error.code).toBe('PARTNER_INVALID_TRANSITION');
      }
      const q = await create();
      expect((await call(ops, 'POST', `/${q.id}/approve`)).status).toBe(200);
      const again = await call(ops, 'POST', `/${q.id}/approve`);
      expect(again.status).toBe(409);
      expect(again.body.error.message).toMatch(/Allowed actions: activate, suspend/);
      expect((await call(ops, 'POST', `/${p.id}/approve`, { reason: 'again again' })).body.error.message).toMatch(/No further actions/);
    });

    it('requires a reason where policy demands one and rejects a too-short or oversized one', async () => {
      const p = await create();
      await call(ops, 'POST', `/${p.id}/approve`);
      for (const a of ['suspend', 'deactivate']) {
        const r = await call(ops, 'POST', `/${p.id}/${a}`, {});
        expect(r.status).toBe(400);
      }
      expect((await call(ops, 'POST', `/${p.id}/suspend`, { reason: 'no' })).status).toBe(400);
      expect((await call(ops, 'POST', `/${p.id}/suspend`, { reason: 'x'.repeat(501) })).status).toBe(400);
      expect((await call(ops, 'POST', `/${p.id}/suspend`, { reason: 'ok reason', status: 'approved' })).status).toBe(400);
      expect((await call(ops, 'GET', `/${p.id}`)).data.approvalStatus).toBe('approved');
    });

    it('two simultaneous decisions: exactly one wins, no duplicate approval', async () => {
      const p = await create();
      const rs = await Promise.all([ops, admin, ops, admin].map((who) => call(who, 'POST', `/${p.id}/approve`)));
      expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
      expect(rs.filter((r) => r.status === 409)).toHaveLength(3);
      expect((await auditRows(ctx, p.id)).filter((a: any) => a.action === 'fleet.partner.approved')).toHaveLength(1);
      expect((await eventsOf(ctx, p.id)).filter((e: any) => e.event_type === 'fleet.partner.status_changed')).toHaveLength(1);
    });

    it('needs a recent step-up; approving does not bypass it', async () => {
      const p = await create();
      await ctx.ds.query(`UPDATE user_sessions SET created_at = now() - interval '2 hours', step_up_verified_at = NULL WHERE user_id = $1`, [ops.staff.userId]);
      const r = await call(ops, 'POST', `/${p.id}/approve`);
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('STEP_UP_REQUIRED');
      expect((await call(admin, 'GET', `/${p.id}`)).data.approvalStatus).toBe('pending');
      await ctx.ds.query(`UPDATE user_sessions SET step_up_verified_at = now() WHERE user_id = $1`, [ops.staff.userId]);
      expect((await call(ops, 'POST', `/${p.id}/approve`)).status).toBe(200);
    });

    it('rolls back status, audit and event together when persisting the event fails', async () => {
      const p = await create();
      const spy = jest.spyOn(ctx.app.get(FleetAuditService), 'publish').mockRejectedValueOnce(new Error('outbox down'));
      expect((await call(ops, 'POST', `/${p.id}/approve`)).status).toBe(500);
      spy.mockRestore();
      const row = (await ctx.ds.query(`SELECT approval_status, approved_by FROM fleet_partners WHERE id = $1`, [p.id]))[0];
      expect(row).toEqual({ approval_status: 'pending', approved_by: null });
      expect((await auditRows(ctx, p.id)).map((a: any) => a.action)).toEqual(['fleet.partner.created']);
    });
  });

  describe('authorization and data protection', () => {
    it('OPERATIONS may read and decide but not create or edit; DISPATCHER, customers and anonymous callers are refused', async () => {
      const p = await create();
      expect((await call(ops, 'GET', '')).status).toBe(200);
      expect((await call(ops, 'GET', `/${p.id}`)).status).toBe(200);
      expect((await call(ops, 'POST', '', partnerBody())).status).toBe(403);
      expect((await call(ops, 'PATCH', `/${p.id}`, { contactName: 'Nope Nope' })).status).toBe(403);
      for (const who of [dispatcher]) {
        expect((await call(who, 'GET', '')).status).toBe(403);
        expect((await call(who, 'GET', `/${p.id}`)).status).toBe(403);
        expect((await call(who, 'POST', `/${p.id}/approve`)).status).toBe(403);
      }
      const cust = await registerCustomer(new Client(ctx));
      expect((await new Client(ctx).get('/admin/partners', cust.access)).status).toBe(403);
      expect((await new Client(ctx).get('/admin/partners')).status).toBe(401);
      expect((await new Client(ctx).post(`/admin/partners/${p.id}/approve`, {})).status).toBe(401);
      expect((await new Client(ctx).post('/admin/partners', partnerBody())).status).toBe(401);
    });

    it('the seed gives OPERATIONS fleet:approve but not fleet:manage, never to customers or drivers', async () => {
      const has = async (role: string, perm: string) => (await ctx.ds.query(`SELECT 1 FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE r.code = $1 AND p.code = $2`, [role, perm])).length > 0;
      expect(await has('OPERATIONS', 'fleet:approve')).toBe(true);
      expect(await has('OPERATIONS', 'fleet:manage')).toBe(false);
      expect(await has('ADMIN', 'fleet:manage')).toBe(true);
      for (const role of ['CUSTOMER', 'DRIVER', 'DISPATCHER', 'FINANCE', 'SUPPORT']) expect(await has(role, 'fleet:approve')).toBe(false);
    });

    it('keeps names, contact data, GSTIN and reasons out of audit values and event payloads, and never exposes storage-level fields', async () => {
      const g = gstin();
      const p = await create({ legalName: 'Sensitive Legal Name Pvt', contactName: 'Private Person', contactEmail: 'private@example.test', contactPhone: '+919877700000', gstin: g });
      await call(admin, 'PATCH', `/${p.id}`, { contactName: 'Another Person' });
      await call(ops, 'POST', `/${p.id}/approve`);
      const dump = JSON.stringify([await auditRows(ctx, p.id), await eventsOf(ctx, p.id)]);
      for (const secret of ['Sensitive Legal', 'Private Person', 'Another Person', 'private@example', '9877700000', g]) expect(dump).not.toContain(secret);
      const detail = (await call(admin, 'GET', `/${p.id}`)).body;
      expect(Object.keys(detail.data).sort()).toEqual(['allowedActions', 'approvalStatus', 'approvedAt', 'approvedBy', 'contactEmail', 'contactName', 'contactPhone', 'createdAt', 'gstin', 'id', 'legalName', 'operationalStatus', 'panMasked', 'partnerType', 'selfServiceEnabled', 'tradeName', 'updatedAt']);
    });

    it('partner self-service stays disabled and unreachable', async () => {
      const p = await create();
      expect((await ctx.ds.query(`SELECT self_service_enabled FROM fleet_partners WHERE id = $1`, [p.id]))[0].self_service_enabled).toBe(false);
      for (const url of ['/partner/vehicles', '/partner/drivers', '/partner/dashboard', '/partner/drivers/invitations']) {
        expect([401, 404]).toContain((await new Client(ctx).get(url)).status);
      }
    });
  });
});
