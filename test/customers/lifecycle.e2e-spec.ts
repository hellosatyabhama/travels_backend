import { Client, TestCtx, createAuthApp, registerCustomer, STRONG_PASSWORD, device } from '../support/auth-app';
import { CustomerAuditService } from '../../src/modules/customers/customer-audit.service';
import { CustomerLifecycleService } from '../../src/modules/customers/self/customer-lifecycle.service';
import { makeBooking } from './support';

const ageSession = (ctx: TestCtx, userId: string) => ctx.ds.query(`UPDATE user_sessions SET created_at = now() - interval '2 hours', step_up_verified_at = NULL WHERE user_id = $1`, [userId]);

describe('account deactivation and deletion requests', () => {
  let ctx: TestCtx;
  beforeAll(async () => { ctx = await createAuthApp(); });
  afterAll(async () => { await ctx.close(); });

  it('needs confirmation and recent authentication', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    expect((await c.post('/me/deactivate', { confirmation: 'yes' }, reg.access)).status).toBe(400);
    expect((await c.post('/me/deactivate', {}, reg.access)).status).toBe(400);
    await ageSession(ctx, reg.userId);
    const r = await c.post('/me/deactivate', { confirmation: 'DEACTIVATE' }, reg.access);
    expect(r.status).toBe(403); expect(r.body.error.code).toBe('STEP_UP_REQUIRED');
    expect((await ctx.ds.query(`SELECT status FROM users WHERE id = $1`, [reg.userId]))[0].status).toBe('active');
    expect((await c.post('/auth/step-up', { password: STRONG_PASSWORD }, reg.access)).status).toBe(200);
    expect((await c.post('/me/deactivate', { confirmation: 'DEACTIVATE' }, reg.access)).status).toBe(200);
  });

  it('is blocked by a booking awaiting payment without cancelling anything', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const cid = (await c.get('/me', reg.access)).data.customerId;
    const bookingId = await makeBooking(ctx, reg.userId, cid);
    const r = await c.post('/me/deactivate', { confirmation: 'DEACTIVATE' }, reg.access);
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('ACCOUNT_DEACTIVATION_BLOCKED');
    expect(r.body.error.message).toMatch(/bookings awaiting payment/);
    expect((await ctx.ds.query(`SELECT booking_status FROM bookings WHERE id = $1`, [bookingId]))[0].booking_status).toBe('pending_payment');
    expect((await ctx.ds.query(`SELECT status FROM users WHERE id = $1`, [reg.userId]))[0].status).toBe('active');
    expect((await c.get('/me', reg.access)).status).toBe(200);
    await ctx.ds.query(`UPDATE bookings SET booking_status = 'expired' WHERE id = $1`, [bookingId]);
    expect(await ctx.app.get(CustomerLifecycleService).blockers(ctx.ds, cid)).toEqual([]);
  });

  it('deactivates: revokes sessions and refresh tokens, blocks login, keeps history, audits and emits one event', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const second = await c.post('/auth/login', { identifier: reg.email, password: reg.password, device: device() });
    const cid = (await c.get('/me', reg.access)).data.customerId;
    const bookingId = await makeBooking(ctx, reg.userId, cid);
    await ctx.ds.query(`UPDATE bookings SET booking_status = 'expired' WHERE id = $1`, [bookingId]);
    await c.post('/me/addresses', { label: 'home', line1: 'Kept Street', city: 'Pune', latitude: 18.5, longitude: 73.8 }, reg.access);
    const r = await c.post('/me/deactivate', { confirmation: 'DEACTIVATE', reason: 'Moving abroad' }, reg.access);
    expect(r.status).toBe(200); expect(r.data).toMatchObject({ status: 'deactivated', alreadyDeactivated: false });
    expect((await ctx.ds.query(`SELECT status FROM users WHERE id = $1`, [reg.userId]))[0].status).toBe('disabled');
    expect((await ctx.ds.query(`SELECT profile_status FROM customer_profiles WHERE id = $1`, [cid]))[0].profile_status).toBe('closed');
    expect((await c.get('/me', reg.access)).status).toBe(401);
    expect((await c.get('/me', second.data.tokens.accessToken)).status).toBe(401);
    expect((await c.post('/auth/refresh', { refreshToken: reg.refresh })).status).toBe(401);
    expect((await c.post('/auth/refresh', { refreshToken: second.data.tokens.refreshToken })).status).toBe(401);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL`, [reg.userId]))[0].n).toBe(0);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM refresh_tokens rt JOIN user_sessions s ON s.id = rt.session_id WHERE s.user_id = $1 AND rt.revoked_at IS NULL`, [reg.userId]))[0].n).toBe(0);
    expect((await c.post('/auth/login', { identifier: reg.email, password: reg.password, device: device() })).status).toBe(403);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM bookings WHERE id = $1`, [bookingId]))[0].n).toBe(1);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM customer_addresses WHERE customer_id = $1`, [cid]))[0].n).toBe(1);
    expect((await ctx.ds.query(`SELECT from_status, to_status, reason FROM customer_status_history WHERE customer_id = $1`, [cid]))[0]).toEqual({ from_status: 'active', to_status: 'disabled', reason: 'Moving abroad' });
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'customer.account.deactivated' AND entity_id = $1`, [cid]))[0].n).toBe(1);
    const events = await ctx.ds.query(`SELECT payload FROM outbox_events WHERE event_type = 'customer.account.deactivated' AND aggregate_id = $1`, [cid]);
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({ version: 1, customerId: cid, status: 'disabled' });
    expect(JSON.stringify(events[0].payload)).not.toContain(reg.email);
    const again = await ctx.app.get(CustomerLifecycleService).deactivate({ userId: reg.userId, accountType: 'customer' } as never, undefined, { ip: null, userAgent: null, requestId: 'r' });
    expect(again.alreadyDeactivated).toBe(true);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM customer_status_history WHERE customer_id = $1`, [cid]))[0].n).toBe(1);
  });

  it('rolls back completely when the audit write fails', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const spy = jest.spyOn(ctx.app.get(CustomerAuditService), 'record').mockRejectedValueOnce(new Error('boom'));
    expect((await c.post('/me/deactivate', { confirmation: 'DEACTIVATE' }, reg.access)).status).toBe(500);
    spy.mockRestore();
    expect((await ctx.ds.query(`SELECT status FROM users WHERE id = $1`, [reg.userId]))[0].status).toBe('active');
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL`, [reg.userId]))[0].n).toBe(1);
    expect((await c.get('/me', reg.access)).status).toBe(200);
  });

  it('deletion request: recorded once, idempotent, cancellable, never erases data', async () => {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    expect((await c.get('/me/deletion-request', reg.access)).data).toBeNull();
    expect((await c.post('/me/deletion-request', { confirmation: 'nope' }, reg.access)).status).toBe(400);
    const r = await c.post('/me/deletion-request', { confirmation: 'DELETE', reason: 'Privacy' }, reg.access);
    expect(r.status).toBe(201); expect(r.data.status).toBe('requested'); expect(r.data.note).toMatch(/No data is erased/);
    const again = await c.post('/me/deletion-request', { confirmation: 'DELETE' }, reg.access);
    expect(again.status).toBe(200); expect(again.data.id).toBe(r.data.id);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM account_deletion_requests WHERE user_id = $1`, [reg.userId]))[0].n).toBe(1);
    expect((await ctx.ds.query(`SELECT status, deleted_at FROM users WHERE id = $1`, [reg.userId]))[0]).toMatchObject({ status: 'active', deleted_at: null });
    expect((await c.get('/me', reg.access)).status).toBe(200);
    expect((await c.del('/me/deletion-request', reg.access)).data.status).toBe('cancelled');
    expect((await c.del('/me/deletion-request', reg.access)).status).toBe(404);
    expect((await ctx.ds.query(`SELECT deletion_requested_at FROM customer_profiles WHERE user_id = $1`, [reg.userId]))[0].deletion_requested_at).toBeNull();
  });
});
