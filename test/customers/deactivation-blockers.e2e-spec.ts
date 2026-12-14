import { DbFactory } from '../../src/database/factories/db-factory';
import { Client, TestCtx, createAuthApp, createStaff, registerCustomer, STRONG_PASSWORD, device } from '../support/auth-app';
import { CustomerAuditService } from '../../src/modules/customers/customer-audit.service';

const DEACTIVATE = { confirmation: 'DEACTIVATE' };

describe('account deactivation: blockers, terminal states and the booking race contract', () => {
  let ctx: TestCtx; let staffId: string;
  beforeAll(async () => { ctx = await createAuthApp(); staffId = (await createStaff(ctx, 'ADMIN')).userId; });
  afterAll(async () => { await ctx.close(); });

  async function customer() {
    const c = new Client(ctx); const reg = await registerCustomer(c);
    const customerId = (await c.get('/me', reg.access)).data.customerId as string;
    return { c, reg, customerId };
  }
  type Booking = { booking: string; txn?: string };
  /** A booking in an exact state. Status changes go through UPDATE exactly as the future booking workflow will. */
  async function booking(customerId: string, userId: string, o: { status?: string; payment?: string; captured?: boolean } = {}): Promise<Booking> {
    return ctx.ds.transaction(async (m) => {
      const f = new DbFactory(m);
      const quote = await f.quote({ userId });
      const id = await f.booking({ customerId, quote });
      let txn: string | undefined;
      if (o.captured) txn = await f.capture(await f.paymentOrder(id));
      const status = o.status ?? 'pending_payment';
      const stamps: Record<string, string> = {
        confirmed: 'confirmed_at = now()', completed: 'confirmed_at = now(), completed_at = now()', cancelled: 'cancelled_at = now()',
      };
      if (status !== 'pending_payment') await m.query(`UPDATE bookings SET booking_status = $2${stamps[status] ? ', ' + stamps[status] : ''} WHERE id = $1`, [id, status]);
      if (o.payment) await m.query(`UPDATE bookings SET payment_status = $2 WHERE id = $1`, [id, o.payment]);
      return { booking: id, txn };
    });
  }
  async function refund(b: Booking, status: string) {
    const approval = ['approved', 'processing', 'succeeded'].includes(status) ? ', approved_by, approved_at' : '';
    const vals = approval ? `, '${staffId}', now()` : '';
    await ctx.ds.query(`INSERT INTO refunds (booking_id, payment_transaction_id, amount_minor, currency, reason, status, requested_by${approval}) VALUES ($1,$2,1000,'INR','fixture',$3,$4${vals})`, [b.booking, b.txn, status, staffId]);
  }
  const attempt = (c: Client, access: string) => c.post('/me/deactivate', DEACTIVATE, access);
  const statusOf = async (userId: string) => (await ctx.ds.query(`SELECT status FROM users WHERE id = $1`, [userId]))[0].status;

  it.each([
    ['draft', 'active bookings'],
    ['awaiting_confirmation', 'active bookings'],
    ['confirmed', 'active bookings'],
    ['pending_payment', 'bookings awaiting payment'],
  ])('a %s booking blocks deactivation (%s) and is left untouched', async (status, label) => {
    const { c, reg, customerId } = await customer();
    const b = await booking(customerId, reg.userId, { status });
    const r = await attempt(c, reg.access);
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('ACCOUNT_DEACTIVATION_BLOCKED');
    expect(r.body.error.message).toContain(label);
    expect(await statusOf(reg.userId)).toBe('active');
    expect((await ctx.ds.query(`SELECT booking_status FROM bookings WHERE id = $1`, [b.booking]))[0].booking_status).toBe(status);
    expect((await c.get('/me', reg.access)).status).toBe(200);
  });

  it('settled booking changes (applied, cancelled, expired) never block deactivation (Phase 13)', async () => {
    const { c, reg, customerId } = await customer();
    const b = await booking(customerId, reg.userId, { status: 'cancelled', payment: 'paid' });
    for (const [st, stamp] of [['applied', ', applied_at'], ['cancelled', ''], ['expired', '']] as const)
      await ctx.ds.query(
        `INSERT INTO booking_change_requests (booking_id, requested_by, requested_by_type, change_type, status, requires_approval, price_difference_minor, amount_due_minor, refund_due_minor${stamp})
         VALUES ($1,$2,'customer','reschedule',$3,false,0,0,0${stamp ? ', now()' : ''})`, [b.booking, reg.userId, st]);
    expect((await attempt(c, reg.access)).status).toBe(200);
    expect(await statusOf(reg.userId)).toBe('disabled');
  });

  it.each(['quoted', 'pending_payment', 'pending_approval', 'approved'])('a %s change request blocks deactivation (Phase 13)', async (status) => {
    const { c, reg, customerId } = await customer();
    const b = await booking(customerId, reg.userId, { status: 'cancelled', payment: 'paid' });
    await ctx.ds.query(
      `INSERT INTO booking_change_requests (booking_id, requested_by, requested_by_type, change_type, status, requires_approval, price_difference_minor, amount_due_minor, refund_due_minor)
       VALUES ($1,$2,'customer','reschedule',$3,false,0,0,0)`, [b.booking, reg.userId, status]);
    const r = await attempt(c, reg.access);
    expect(r.status).toBe(409); expect(r.body.error.message).toContain('booking changes in progress');
    expect(await statusOf(reg.userId)).toBe('active');
  });

  it.each(['requested', 'approved', 'processing'])('a %s refund blocks deactivation even when the booking itself is finished', async (status) => {
    const { c, reg, customerId } = await customer();
    const b = await booking(customerId, reg.userId, { status: 'cancelled', payment: 'paid', captured: true });
    await refund(b, status);
    const r = await attempt(c, reg.access);
    expect(r.status).toBe(409); expect(r.body.error.message).toContain('refunds in progress');
    expect(await statusOf(reg.userId)).toBe('active');
  });

  it('a refund that is owed (payment_status refund_pending) blocks before any refund row exists', async () => {
    const { c, reg, customerId } = await customer();
    await booking(customerId, reg.userId, { status: 'cancelled', payment: 'refund_pending' });
    const r = await attempt(c, reg.access);
    expect(r.status).toBe(409); expect(r.body.error.message).toContain('refunds in progress');
  });

  it.each([['completed', 'unpaid'], ['completed', 'partially_paid'], ['no_show', 'unpaid'], ['no_show', 'partially_paid']])('a %s trip that is %s is an outstanding balance', async (status, payment) => {
    const { c, reg, customerId } = await customer();
    await booking(customerId, reg.userId, { status, payment });
    const r = await attempt(c, reg.access);
    expect(r.status).toBe(409); expect(r.body.error.message).toContain('an outstanding balance');
  });

  it('reports every blocker at once', async () => {
    const { c, reg, customerId } = await customer();
    await booking(customerId, reg.userId, { status: 'confirmed' });
    await booking(customerId, reg.userId, { status: 'pending_payment' });
    await booking(customerId, reg.userId, { status: 'completed', payment: 'unpaid' });
    const b = await booking(customerId, reg.userId, { status: 'cancelled', payment: 'paid', captured: true });
    await refund(b, 'processing');
    const r = await attempt(c, reg.access);
    expect(r.status).toBe(409);
    for (const label of ['active bookings', 'bookings awaiting payment', 'refunds in progress', 'an outstanding balance']) expect(r.body.error.message).toContain(label);
    expect(r.body.error.message).toContain('nothing was cancelled');
  });

  it('terminal and settled records never block: completed, cancelled, expired, finished refunds, settled balances', async () => {
    const { c, reg, customerId } = await customer();
    const all: Booking[] = [];
    all.push(await booking(customerId, reg.userId, { status: 'completed', payment: 'paid' }));
    all.push(await booking(customerId, reg.userId, { status: 'completed', payment: 'refunded' }));
    all.push(await booking(customerId, reg.userId, { status: 'completed', payment: 'partially_refunded' }));
    all.push(await booking(customerId, reg.userId, { status: 'cancelled', payment: 'unpaid' }));
    all.push(await booking(customerId, reg.userId, { status: 'expired', payment: 'unpaid' }));
    const refunded = await booking(customerId, reg.userId, { status: 'cancelled', payment: 'refunded', captured: true });
    await refund(refunded, 'succeeded');
    const failed = await booking(customerId, reg.userId, { status: 'cancelled', payment: 'paid', captured: true });
    await refund(failed, 'failed');
    const rejected = await booking(customerId, reg.userId, { status: 'cancelled', payment: 'paid', captured: true });
    await refund(rejected, 'rejected');
    const r = await attempt(c, reg.access);
    expect(r.status).toBe(200);
    expect(await statusOf(reg.userId)).toBe('disabled');
    // historical financial records are exactly as they were
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM bookings WHERE customer_id = $1`, [customerId]))[0].n).toBe(all.length + 3);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM refunds rf JOIN bookings b ON b.id = rf.booking_id WHERE b.customer_id = $1`, [customerId]))[0].n).toBe(3);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM payment_transactions pt JOIN payment_orders po ON po.id = pt.payment_order_id JOIN bookings b ON b.id = po.booking_id WHERE b.customer_id = $1`, [customerId]))[0].n).toBe(3);
  });

  it('a customer with no obligations can deactivate', async () => {
    const { c, reg } = await customer();
    expect((await attempt(c, reg.access)).status).toBe(200);
  });

  it('requires recent authentication even when nothing blocks', async () => {
    const { c, reg } = await customer();
    await ctx.ds.query(`UPDATE user_sessions SET created_at = now() - interval '2 hours', step_up_verified_at = NULL WHERE user_id = $1`, [reg.userId]);
    const r = await attempt(c, reg.access);
    expect(r.status).toBe(403); expect(r.body.error.code).toBe('STEP_UP_REQUIRED');
    expect(await statusOf(reg.userId)).toBe('active');
    expect((await c.post('/auth/step-up', { password: STRONG_PASSWORD }, reg.access)).status).toBe(200);
    expect((await attempt(c, reg.access)).status).toBe(200);
  });

  it('a deletion request can always be recorded, even while deactivation is blocked; it changes no account state', async () => {
    const { c, reg, customerId } = await customer();
    const b = await booking(customerId, reg.userId, { status: 'confirmed' });
    expect((await attempt(c, reg.access)).status).toBe(409);
    const d = await c.post('/me/deletion-request', { confirmation: 'DELETE', reason: 'Privacy' }, reg.access);
    expect(d.status).toBe(201);
    expect(d.data.note).toMatch(/No data is erased automatically/);
    expect(d.data.note).not.toMatch(/will be deleted|within \d+ days/i);
    expect(await statusOf(reg.userId)).toBe('active');
    expect((await ctx.ds.query(`SELECT booking_status FROM bookings WHERE id = $1`, [b.booking]))[0].booking_status).toBe('confirmed');
    expect((await c.get('/me', reg.access)).status).toBe(200);
  });

  it('revokes sessions and refresh tokens on success, and keeps the blocked attempt side-effect free', async () => {
    const { c, reg, customerId } = await customer();
    const second = await c.post('/auth/login', { identifier: reg.email, password: reg.password, device: device() });
    const b = await booking(customerId, reg.userId, { status: 'confirmed' });
    expect((await attempt(c, reg.access)).status).toBe(409);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL`, [reg.userId]))[0].n).toBe(2);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM customer_status_history WHERE customer_id = $1`, [customerId]))[0].n).toBe(0);
    await ctx.ds.query(`UPDATE bookings SET booking_status = 'cancelled', cancelled_at = now() WHERE id = $1`, [b.booking]);
    expect((await attempt(c, reg.access)).status).toBe(200);
    expect((await c.post('/auth/refresh', { refreshToken: reg.refresh })).status).toBe(401);
    expect((await c.post('/auth/refresh', { refreshToken: second.data.tokens.refreshToken })).status).toBe(401);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM refresh_tokens rt JOIN user_sessions s ON s.id = rt.session_id WHERE s.user_id = $1 AND rt.revoked_at IS NULL`, [reg.userId]))[0].n).toBe(0);
  });

  it('rolls back completely when persisting the event fails', async () => {
    const { c, reg, customerId } = await customer();
    const spy = jest.spyOn(ctx.app.get(CustomerAuditService), 'publish').mockRejectedValueOnce(new Error('outbox down'));
    expect((await attempt(c, reg.access)).status).toBe(500);
    spy.mockRestore();
    expect(await statusOf(reg.userId)).toBe('active');
    expect((await ctx.ds.query(`SELECT profile_status FROM customer_profiles WHERE id = $1`, [customerId]))[0].profile_status).toBe('active');
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM customer_status_history WHERE customer_id = $1`, [customerId]))[0].n).toBe(0);
    expect((await c.get('/me', reg.access)).status).toBe(200);
  });

  it('concurrent deactivation requests: one transition, one history row, one event', async () => {
    const { c, reg, customerId } = await customer();
    const results = await Promise.all([1, 2, 3, 4].map(() => new Client(ctx).post('/me/deactivate', DEACTIVATE, reg.access)));
    // every request is answered idempotently (200) or loses the token the winner revoked (401); exactly one performs the transition
    expect(results.every((r) => r.status === 200 || r.status === 401)).toBe(true);
    expect(results.filter((r) => r.status === 200 && r.data.alreadyDeactivated === false)).toHaveLength(1);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM customer_status_history WHERE customer_id = $1`, [customerId]))[0].n).toBe(1);
    expect((await ctx.ds.query(`SELECT count(*)::int AS n FROM outbox_events WHERE event_type = 'customer.account.deactivated' AND aggregate_id = $1`, [customerId]))[0].n).toBe(1);
    void c;
  });

  /**
   * The locking contract documented for booking/payment creation (Phase 13/14): in the SAME transaction as the insert,
   * lock users, then customer_profiles (FOR SHARE) in that order and require status 'active'. Deactivation holds the same
   * rows FOR UPDATE, so the two serialise: either the new obligation commits first (deactivation is blocked) or
   * deactivation commits first (the insert is refused). The forbidden outcome is an active obligation on a disabled account.
   */
  it('race contract: a booking created concurrently with deactivation never leaves an obligation on a deactivated account', async () => {
    const outcomes = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const { c, reg, customerId } = await customer();
      const create = ctx.ds.transaction(async (m) => {
        const f = new DbFactory(m);
        const quote = await f.quote({ userId: reg.userId });
        await m.query(`SELECT 1 FROM users WHERE id = $1 FOR SHARE`, [reg.userId]);
        const gate = (await m.query(`SELECT u.status AS u, cp.profile_status AS p FROM users u JOIN customer_profiles cp ON cp.user_id = u.id WHERE u.id = $1 FOR SHARE OF cp`, [reg.userId]))[0];
        if (gate.u !== 'active' || gate.p !== 'active') return 'refused';
        await f.booking({ customerId, quote });
        return 'created';
      });
      const [made, deact] = await Promise.all([create, c.post('/me/deactivate', DEACTIVATE, reg.access)]);
      const booked = (await ctx.ds.query(`SELECT count(*)::int AS n FROM bookings WHERE customer_id = $1 AND booking_status = 'pending_payment'`, [customerId]))[0].n;
      const disabled = (await statusOf(reg.userId)) === 'disabled';
      expect(booked > 0 && disabled).toBe(false); // never both
      if (made === 'created') expect([409, 200]).toContain(deact.status);
      if (made === 'created') expect(deact.status).toBe(409);
      outcomes.add(`${made}/${deact.status}`);
    }
    expect([...outcomes].every((o) => ['created/409', 'refused/200'].includes(o))).toBe(true);
  });
});
