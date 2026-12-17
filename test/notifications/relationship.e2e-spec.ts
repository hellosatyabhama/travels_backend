import './env';
import { randomUUID } from 'node:crypto';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { staffToken } from '../customers/support';
import { call, newCustomer } from '../dispatch/support';
import { tripIn } from '../tracking/support';
import { customer, deliver, drain, ensureAllTemplates, mock, notifications, openBoundary, optIn, outbox, q, registerPushDevice, bookingFor, Person } from './support';

/** Phase 17: external delivery needs the CURRENT relationship, consent and account state, not the one that existed when the notification was created. Inbox rows are history and stay. */
describe('recipient relationship revalidation before external delivery (Phase 17)', () => {
  let ctx: TestCtx; let admin: { access: string };
  beforeAll(async () => { ctx = await createAuthApp(); await ensureAllTemplates(ctx, ['tracking.session_started']); await openBoundary(ctx); admin = await staffToken(ctx, 'SUPER_ADMIN'); });
  afterAll(async () => { await ctx.close(); });
  const row = async (id: string) => (await q(ctx, `SELECT * FROM notifications WHERE id = $1`, [id]))[0];

  /** a ticket requested by one user and assigned to another, with a pending push for the assignee */
  async function assigned() {
    const requester = await customer(ctx); const assignee = await customer(ctx); const other = await customer(ctx);
    await optIn(ctx, assignee.userId, 'push'); await registerPushDevice(ctx, assignee);
    const cat = (await q(ctx, `SELECT id FROM support_categories LIMIT 1`))[0].id;
    const t = (await q(ctx, `INSERT INTO support_tickets (ticket_number, requester_user_id, requester_type, category_id, subject, description, assigned_to) VALUES ($1,$2,'customer',$3,'s','d',$4) RETURNING id`, [`T-${randomUUID().slice(0, 8)}`, requester.userId, cat, assignee.userId]))[0].id;
    await outbox(ctx, 'support.ticket_updated', 'support_ticket', t, { ticketId: t, change: 'message', by: 'requester' });
    await drain(ctx);
    const n = (await notifications(ctx, assignee.userId, `AND channel = 'push'`))[0];
    const inbox = (await notifications(ctx, assignee.userId, `AND channel = 'in_app'`))[0];
    return { requester, assignee, other, t, n, inbox };
  }

  it('suppresses a support push when the ticket was reassigned before delivery; the provider is never called and the inbox row stays', async () => {
    const { assignee, other, t, n, inbox } = await assigned();
    expect(n).toBeDefined(); expect(inbox.status).toBe('delivered');
    await q(ctx, `UPDATE support_tickets SET assigned_to = $2 WHERE id = $1`, [t, other.userId]);
    const sent = mock(ctx, 'push').sent.length;
    expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'suppressed' });
    expect(mock(ctx, 'push').sent.length).toBe(sent);
    const r = await row(n.id);
    expect(r).toMatchObject({ status: 'suppressed', suppressed_reason: 'relationship_changed' });
    expect(JSON.stringify(r.suppressed_reason)).not.toMatch(/ticket|@|\d{4}/);
    expect((await row(inbox.id)).status).toBe('delivered'); // history untouched
    expect(assignee.userId).toBeDefined();
  });

  it('delivers when the relationship still holds', async () => {
    const { n } = await assigned();
    expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'sent' });
  });

  it('an administrative retry cannot bypass a changed relationship', async () => {
    const { other, t, n } = await assigned();
    mock(ctx, 'push').script.set(n.id, [{ kind: 'permanent', code: 'REJECTED' }]);
    expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'failed' });
    await q(ctx, `UPDATE support_tickets SET assigned_to = $2 WHERE id = $1`, [t, other.userId]);
    expect((await call(ctx, admin.access, 'POST', `/admin/notifications/${n.id}/retry`, { reason: 'provider fixed' })).status).toBe(200);
    const sent = mock(ctx, 'push').sent.length;
    expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'suppressed' });
    expect(mock(ctx, 'push').sent.length).toBe(sent);
  });

  it('suppresses an assignment push once the assignment was withdrawn, and keeps the inbox row', async () => {
    const disp = await staffToken(ctx, 'DISPATCHER'); const cust = await newCustomer(ctx);
    const t = await tripIn(ctx, disp, cust, 'accepted');
    const drv = t.drv as unknown as Person;
    await optIn(ctx, drv.userId, 'push'); await registerPushDevice(ctx, drv);
    await drain(ctx);
    const n = (await notifications(ctx, drv.userId, `AND channel = 'push' AND event_type = 'driver.assignment_offered'`))[0];
    expect(n).toBeDefined();
    await q(ctx, `UPDATE booking_assignments SET status = 'withdrawn' WHERE id = $1`, [t.assignmentId]);
    const sent = mock(ctx, 'push').sent.length;
    expect(await deliver(ctx, n.id, 'push')).toEqual({ state: 'suppressed' });
    expect(mock(ctx, 'push').sent.length).toBe(sent);
    expect((await notifications(ctx, drv.userId, `AND channel = 'in_app' AND event_type = 'driver.assignment_offered'`))).toHaveLength(1);
  });

  it('suppresses delivery after account suspension and after the device session was revoked (account switch / logout)', async () => {
    const a = await assigned(); const b = await assigned();
    await q(ctx, `UPDATE users SET status = 'suspended' WHERE id = $1`, [a.assignee.userId]);
    const sent = mock(ctx, 'push').sent.length;
    expect((await deliver(ctx, a.n.id, 'push')).state).toBe('suppressed');
    await q(ctx, `UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' WHERE user_id = $1`, [b.assignee.userId]);
    const r = await deliver(ctx, b.n.id, 'push');
    expect(r.state).not.toBe('sent'); // no live session -> no eligible device
    expect(mock(ctx, 'push').sent.length).toBe(sent);
  });
});
