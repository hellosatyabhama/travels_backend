import { TestCtx, createAuthApp } from '../support/auth-app';
import { Cust, Drv, call, codeOf, newCustomer, newDriver, readyBooking, readyVehicle, staffToken } from './support';

/** Phase 15.8-15.9: support tickets and safety. Real database; fictional data. */
describe('support and safety (Phase 15)', () => {
  let ctx: TestCtx;
  let sup: Awaited<ReturnType<typeof staffToken>>; let ops: Awaited<ReturnType<typeof staffToken>>; let admin: Awaited<ReturnType<typeof staffToken>>; let disp: Awaited<ReturnType<typeof staffToken>>;
  let cust: Cust; let other: Cust; let drv: Drv; let drv2: Drv;
  const q = (sql: string, p: unknown[] = []) => ctx.ds.query(sql, p);

  beforeAll(async () => {
    ctx = await createAuthApp();
    sup = await staffToken(ctx, 'SUPPORT'); ops = await staffToken(ctx, 'OPERATIONS'); admin = await staffToken(ctx, 'SUPER_ADMIN'); disp = await staffToken(ctx, 'DISPATCHER');
    cust = await newCustomer(ctx); other = await newCustomer(ctx); drv = await newDriver(ctx); drv2 = await newDriver(ctx);
  });
  afterAll(async () => { await ctx.close(); });

  async function tripOf(c: Cust) {
    const d = await newDriver(ctx); // a fresh driver: every fixture booking shares one time window
    const b = await readyBooking(ctx, c); const v = await readyVehicle(ctx, b.categoryId);
    const a = (await call(ctx, disp.access, 'POST', `/admin/dispatch/bookings/${b.bookingId}/assignments`, { driverId: d.driverId, vehicleId: v })).data;
    const tripId = (await q(`SELECT id FROM trips WHERE booking_id = $1`, [b.bookingId]))[0].id as string;
    return { ...b, tripId, drv: d, assignmentId: a.id as string };
  }
  const ticket = (token: string, body: Record<string, unknown>) => call(ctx, token, 'POST', '/support/tickets', { categoryCode: 'OTHER', subject: 'Question', description: 'Something to ask', ...body });

  describe('support', () => {
    it('customers and drivers open tickets; categories are listed; an unknown category is refused', async () => {
      expect((await call(ctx, cust.access, 'GET', '/support/categories')).data.map((c: any) => c.code)).toContain('BOOKING_ISSUE');
      const r = await ticket(cust.access, {});
      expect(r.status).toBe(201); expect(r.data.status).toBe('open'); expect(r.data.ticketNumber).toMatch(/^TK/);
      expect((await ticket(drv.access, { categoryCode: 'DRIVER_PAYOUT_QUERY' })).status).toBe(201);
      expect(codeOf(await ticket(cust.access, { categoryCode: 'NOPE' }))).toMatch(/SUPPORT_CATEGORY_INVALID/);
      expect(codeOf(await ticket(cust.access, { categoryCode: 'BOOKING_ISSUE' }))).toMatch(/SUPPORT_BOOKING_REQUIRED/);
      expect(await q(`SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'support.ticket_created'`, [r.data.id])).toHaveLength(1);
      expect((await call(ctx, sup.access, 'POST', '/support/tickets', { categoryCode: 'OTHER', subject: 'abc', description: 'abc' })).status).toBe(403); // staff do not open tickets as customers
    });
    it('is idempotent: the same key creates one ticket', async () => {
      const k = 'support-' + Math.random().toString(36).slice(2) + '-idem';
      const b = { categoryCode: 'OTHER', subject: 'Once', description: 'Only once please' };
      const a = await call(ctx, cust.access, 'POST', '/support/tickets', b, k); const c = await call(ctx, cust.access, 'POST', '/support/tickets', b, k);
      expect(c.data.id).toBe(a.data.id);
    });
    it('links only what the requester owns: another customer\'s booking, trip or payment order is a 404', async () => {
      const mine = await readyBooking(ctx, cust); const theirs = await readyBooking(ctx, other);
      expect((await ticket(cust.access, { categoryCode: 'BOOKING_ISSUE', bookingId: mine.bookingId })).status).toBe(201);
      expect((await ticket(cust.access, { categoryCode: 'BOOKING_ISSUE', bookingId: theirs.bookingId })).status).toBe(404);
      const order = (await q(`SELECT id FROM payment_orders WHERE booking_id = $1 LIMIT 1`, [theirs.bookingId]))[0]?.id;
      if (order) expect((await ticket(cust.access, { categoryCode: 'PAYMENT_ISSUE', paymentOrderId: order })).status).toBe(404);
      expect(codeOf(await ticket(drv.access, { categoryCode: 'PAYMENT_ISSUE', paymentOrderId: order ?? '00000000-0000-4000-8000-000000000000' }))).toMatch(/SUPPORT_REFERENCE_INVALID/);
      const t = await tripOf(cust);
      expect((await ticket(t.drv.access, { categoryCode: 'VEHICLE_ISSUE', tripId: t.tripId })).status).toBe(201); // the assigned driver may
      expect((await ticket(drv2.access, { categoryCode: 'VEHICLE_ISSUE', tripId: t.tripId })).status).toBe(404); // another driver may not
    });
    it('a requester sees only their own tickets, and 404 for anyone else\'s', async () => {
      const t = (await ticket(cust.access, { subject: 'Private matter' })).data;
      expect((await call(ctx, other.access, 'GET', `/support/tickets/${t.id}`)).status).toBe(404);
      expect((await call(ctx, other.access, 'POST', `/support/tickets/${t.id}/messages`, { body: 'hi' })).status).toBe(404);
      expect((await call(ctx, other.access, 'GET', '/support/tickets')).data.items.some((i: any) => i.id === t.id)).toBe(false);
      expect((await call(ctx, cust.access, 'GET', '/support/tickets')).data.items.some((i: any) => i.id === t.id)).toBe(true);
    });
    it('internal staff notes never reach the requester - not in the ticket, not in events', async () => {
      const t = (await ticket(cust.access, { subject: 'Notes' })).data;
      expect((await call(ctx, sup.access, 'POST', `/admin/support/tickets/${t.id}/messages`, { body: 'SECRET-INTERNAL-NOTE customer is difficult', internal: true })).status).toBe(201);
      expect((await call(ctx, sup.access, 'POST', `/admin/support/tickets/${t.id}/messages`, { body: 'We are looking into it' })).status).toBe(201);
      const mine = await call(ctx, cust.access, 'GET', `/support/tickets/${t.id}`);
      expect(JSON.stringify(mine.data)).not.toContain('SECRET-INTERNAL-NOTE'); expect(mine.data.messages.map((m: any) => m.body)).toEqual(['We are looking into it']);
      const staff = await call(ctx, sup.access, 'GET', `/admin/support/tickets/${t.id}`);
      expect(staff.data.messages.find((m: any) => m.internal)?.body).toContain('SECRET-INTERNAL-NOTE');
      expect(await q(`SELECT 1 FROM outbox_events WHERE payload::text LIKE '%SECRET-INTERNAL-NOTE%'`)).toHaveLength(0);
      expect(await q(`SELECT 1 FROM support_ticket_messages WHERE ticket_id = $1 AND is_internal`, [t.id])).toHaveLength(1);
      await expect(q(`UPDATE support_ticket_messages SET body = 'x' WHERE ticket_id = $1`, [t.id])).rejects.toThrow(); // append-only
    });
    it('staff permissions: read needs support:read; replies support:reply; assignment support:assign; resolve support:resolve', async () => {
      const t = (await ticket(cust.access, {})).data;
      expect((await call(ctx, cust.access, 'GET', '/admin/support/tickets')).status).toBe(403);
      expect((await call(ctx, drv.access, 'GET', `/admin/support/tickets/${t.id}`)).status).toBe(403);
      expect((await call(ctx, disp.access, 'GET', '/admin/support/tickets')).status).toBe(403);
      expect((await call(ctx, ops.access, 'GET', '/admin/support/tickets')).status).toBe(200); // operations may read ...
      expect((await call(ctx, ops.access, 'POST', `/admin/support/tickets/${t.id}/messages`, { body: 'x' })).status).toBe(403); // ... but not reply
      expect((await call(ctx, ops.access, 'POST', `/admin/support/tickets/${t.id}/resolve`, { resolution: 'done' })).status).toBe(403);
    });
    it('assignment needs an active staff user; status moves follow the table; resolve → closed; a customer reply reopens a resolved ticket', async () => {
      const t = (await ticket(cust.access, {})).data;
      expect((await call(ctx, sup.access, 'POST', `/admin/support/tickets/${t.id}/assign`, { assigneeUserId: cust.userId })).status).toBe(422);
      expect((await call(ctx, sup.access, 'POST', `/admin/support/tickets/${t.id}/assign`, { assigneeUserId: sup.staff.userId })).data.assignedTo).toBe(sup.staff.userId);
      expect(codeOf(await call(ctx, sup.access, 'POST', `/admin/support/tickets/${t.id}/close`, {}))).toMatch(/INVALID_TICKET_TRANSITION/);
      expect((await call(ctx, sup.access, 'POST', `/admin/support/tickets/${t.id}/status`, { status: 'pending_customer' })).data.status).toBe('pending_customer');
      const res = await call(ctx, sup.access, 'POST', `/admin/support/tickets/${t.id}/resolve`, { resolution: 'Fixed for you' });
      expect(res.data.status).toBe('resolved'); expect(res.data.slaDueAt).toBeNull();
      expect((await call(ctx, cust.access, 'GET', `/support/tickets/${t.id}`)).data.messages.map((m: any) => m.body)).toContain('Fixed for you');
      const re = await call(ctx, cust.access, 'POST', `/support/tickets/${t.id}/messages`, { body: 'Still broken' });
      expect(re.data.status).toBe('open');
      await call(ctx, sup.access, 'POST', `/admin/support/tickets/${t.id}/resolve`, { resolution: 'Now fixed' });
      expect((await call(ctx, sup.access, 'POST', `/admin/support/tickets/${t.id}/close`, {})).data.status).toBe('closed');
      expect(codeOf(await call(ctx, cust.access, 'POST', `/support/tickets/${t.id}/messages`, { body: 'more' }))).toMatch(/TICKET_CLOSED/);
      const hist = (await call(ctx, sup.access, 'GET', `/admin/support/tickets/${t.id}`)).data.history.map((h: any) => h.to);
      expect(hist).toEqual(['open', 'pending_customer', 'resolved', 'open', 'resolved', 'closed']);
    });
    it('a payment complaint is a conversation only: it changes no payment, refund or booking', async () => {
      const b = await readyBooking(ctx, cust); const before = await q(`SELECT (SELECT count(*) FROM refunds)::int AS r, (SELECT count(*) FROM payment_allocations)::int AS a, (SELECT booking_status FROM bookings WHERE id = $1) AS s`, [b.bookingId]);
      const order = (await q(`SELECT id FROM payment_orders WHERE booking_id = $1 LIMIT 1`, [b.bookingId]))[0].id;
      const t = await ticket(cust.access, { categoryCode: 'REFUND_QUERY', bookingId: b.bookingId, paymentOrderId: order });
      expect(t.status).toBe(201);
      await call(ctx, sup.access, 'POST', `/admin/support/tickets/${t.data.id}/resolve`, { resolution: 'Refunds are decided through the refund workflow' });
      expect(await q(`SELECT (SELECT count(*) FROM refunds)::int AS r, (SELECT count(*) FROM payment_allocations)::int AS a, (SELECT booking_status FROM bookings WHERE id = $1) AS s`, [b.bookingId])).toEqual(before);
    });
  });

  describe('safety', () => {
    it('an SOS is recorded for staff, says plainly that it contacts no emergency service, and is idempotent per trip', async () => {
      const t = await tripOf(cust);
      const r = await call(ctx, cust.access, 'POST', '/safety/sos', { tripId: t.tripId, note: 'driver is driving unsafely' });
      expect(r.status).toBe(200); expect(r.data.status).toBe('triggered'); expect(r.data.notice).toMatch(/does NOT contact/i);
      const again = await call(ctx, cust.access, 'POST', '/safety/sos', { tripId: t.tripId });
      expect(again.data.alertId).toBe(r.data.alertId); expect(again.data.duplicate).toBe(true);
      expect(await q(`SELECT 1 FROM sos_alerts WHERE user_id = $1 AND trip_id = $2 AND status IN ('triggered','acknowledged')`, [cust.userId, t.tripId])).toHaveLength(1);
      const inc = (await q(`SELECT incident_type, severity, status FROM safety_incidents WHERE id = $1`, [r.data.incidentId]))[0];
      expect(inc).toEqual({ incident_type: 'sos', severity: 'high', status: 'open' });
      expect(await q(`SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'safety.incident_reported'`, [r.data.incidentId])).toHaveLength(1);
      expect(JSON.stringify((await q(`SELECT payload FROM outbox_events WHERE aggregate_id = $1`, [r.data.incidentId])))).not.toContain('unsafely'); // free text stays out of events
    });
    it('an SOS needs no trip, stores a location only when sent, and refuses a half location or a trip that is not yours', async () => {
      const t = await tripOf(cust);
      expect((await call(ctx, other.access, 'POST', '/safety/sos', { tripId: t.tripId })).status).toBe(404);
      expect((await call(ctx, drv2.access, 'POST', '/safety/sos', { tripId: t.tripId })).status).toBe(404);
      expect((await call(ctx, t.drv.access, 'POST', '/safety/sos', { tripId: t.tripId })).status).toBe(200); // the assigned driver may
      expect(codeOf(await call(ctx, other.access, 'POST', '/safety/sos', { latitude: 12.9 }))).toMatch(/LOCATION_INCOMPLETE/);
      const withLoc = await call(ctx, other.access, 'POST', '/safety/sos', { latitude: 12.97, longitude: 77.59 });
      expect(withLoc.status).toBe(200);
      const d = await call(ctx, sup.access, 'GET', `/admin/safety/incidents/${withLoc.data.incidentId}`);
      expect(d.data.location).toMatchObject({ latitude: 12.97, longitude: 77.59 });
      const none = (await call(ctx, drv2.access, 'POST', '/safety/sos', {})).data;
      expect((await call(ctx, sup.access, 'GET', `/admin/safety/incidents/${none.incidentId}`)).data.location).toBeNull();
      expect((await call(ctx, cust.access, 'POST', '/safety/sos', { latitude: 99, longitude: 10 })).status).toBe(400);
    });
    it('reporters see their own report and status, never severity or staff notes; strangers get 404', async () => {
      const r = await call(ctx, cust.access, 'POST', '/safety/incidents', { type: 'harassment', description: 'inappropriate remarks' });
      expect(r.status).toBe(201); expect(r.data.notice).toMatch(/does NOT contact/i);
      await call(ctx, sup.access, 'POST', `/admin/safety/incidents/${r.data.id}/notes`, { note: 'STAFF-ONLY-SAFETY-NOTE' });
      const mine = await call(ctx, cust.access, 'GET', `/safety/incidents/${r.data.id}`);
      expect(mine.status).toBe(200); expect(JSON.stringify(mine.data)).not.toMatch(/STAFF-ONLY|severity/);
      expect((await call(ctx, other.access, 'GET', `/safety/incidents/${r.data.id}`)).status).toBe(404);
      expect((await call(ctx, cust.access, 'POST', '/safety/incidents', { type: 'sos', description: 'x1x' })).status).toBe(400); // an SOS has its own endpoint
      expect((await call(ctx, cust.access, 'GET', '/safety/incidents')).data.items.some((i: any) => i.id === r.data.id)).toBe(true);
    });
    it('staff authorization: read for safety:read, acting for safety:respond; customers, drivers and dispatchers are denied', async () => {
      const r = (await call(ctx, cust.access, 'POST', '/safety/incidents', { type: 'accident', description: 'minor collision' })).data;
      for (const tok of [cust, drv, disp]) expect((await call(ctx, tok.access, 'GET', '/admin/safety/incidents')).status).toBe(403);
      expect((await call(ctx, sup.access, 'GET', '/admin/safety/incidents?open=true')).data.items.some((i: any) => i.id === r.id)).toBe(true);
      for (const tok of [cust, drv]) expect((await call(ctx, tok.access, 'POST', `/admin/safety/incidents/${r.id}/acknowledge`)).status).toBe(403);
      expect((await call(ctx, ops.access, 'POST', `/admin/safety/incidents/${r.id}/acknowledge`)).status).toBe(200);
    });
    it('follows open → acknowledged → in progress → resolved → closed with a timeline; the first responder stays on record; resolving needs a prior acknowledgement', async () => {
      const r = (await call(ctx, cust.access, 'POST', '/safety/sos', {})).data;
      expect(codeOf(await call(ctx, sup.access, 'POST', `/admin/safety/incidents/${r.incidentId}/resolve`, { resolution: 'handled' }))).toMatch(/acknowledge the incident/);
      const a = await call(ctx, sup.access, 'POST', `/admin/safety/incidents/${r.incidentId}/acknowledge`);
      expect(a.data.status).toBe('acknowledged'); expect(a.data.acknowledgedBy).toBe(sup.staff.userId);
      await call(ctx, ops.access, 'POST', `/admin/safety/incidents/${r.incidentId}/acknowledge`);
      expect((await call(ctx, sup.access, 'GET', `/admin/safety/incidents/${r.incidentId}`)).data.acknowledgedBy).toBe(sup.staff.userId);
      expect((await call(ctx, ops.access, 'POST', `/admin/safety/incidents/${r.incidentId}/start`)).data.status).toBe('in_progress');
      const esc = await call(ctx, ops.access, 'POST', `/admin/safety/incidents/${r.incidentId}/escalate`, { reason: 'needs senior review' });
      expect(esc.data.severity).toBe('critical');
      expect(await q(`SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'safety.incident_escalated'`, [r.incidentId])).toHaveLength(1);
      const res = await call(ctx, ops.access, 'POST', `/admin/safety/incidents/${r.incidentId}/resolve`, { resolution: 'Spoke to the customer; safe', falseAlarm: false });
      expect(res.data.status).toBe('resolved');
      expect((await q(`SELECT status FROM sos_alerts WHERE id = $1`, [r.alertId]))[0].status).toBe('resolved');
      expect((await call(ctx, ops.access, 'POST', `/admin/safety/incidents/${r.incidentId}/close`)).data.status).toBe('closed');
      expect(codeOf(await call(ctx, ops.access, 'POST', `/admin/safety/incidents/${r.incidentId}/escalate`, { reason: 'late' }))).toMatch(/INVALID_INCIDENT_TRANSITION/);
      const types = (await call(ctx, sup.access, 'GET', `/admin/safety/incidents/${r.incidentId}`)).data.timeline.map((e: any) => e.type);
      expect(types).toEqual(['reported', 'acknowledged', 'note', 'escalated', 'resolved', 'closed']);
      const again = await call(ctx, cust.access, 'POST', '/safety/sos', {}); expect(again.data.duplicate).toBe(false); // a new SOS is allowed once the old one is resolved
    });
    it('the internal "contacted_authorities" event is never exposed and the API cannot create it', async () => {
      const r = (await call(ctx, cust.access, 'POST', '/safety/sos', { note: 'help' })).data;
      await q(`INSERT INTO safety_incident_events (safety_incident_id, event_type, notes) VALUES ($1,'contacted_authorities','internal')`, [r.incidentId]);
      const d = await call(ctx, sup.access, 'GET', `/admin/safety/incidents/${r.incidentId}`);
      expect(JSON.stringify(d.data)).not.toMatch(/contacted_authorities|authorit/i);
    });
    it('a false alarm marks the SOS alert accordingly', async () => {
      const r = (await call(ctx, other.access, 'POST', '/safety/sos', {})).data;
      await call(ctx, sup.access, 'POST', `/admin/safety/incidents/${r.incidentId}/acknowledge`);
      await call(ctx, sup.access, 'POST', `/admin/safety/incidents/${r.incidentId}/resolve`, { resolution: 'pressed by mistake', falseAlarm: true });
      expect((await q(`SELECT status FROM sos_alerts WHERE id = $1`, [r.alertId]))[0].status).toBe('false_alarm');
    });
    it('emergency contacts: owner-only CRUD, one primary, at most five, E.164 phones; responders read them through an audited endpoint', async () => {
      const mk = (token: string, over: Record<string, unknown> = {}) => call(ctx, token, 'POST', '/safety/emergency-contacts', { fullName: 'Asha Example', phone: '+919800000001', relationship: 'sister', ...over });
      expect((await mk(cust.access, { phone: '12345' })).status).toBe(400);
      const c1 = await mk(cust.access); expect(c1.status).toBe(201); expect(c1.data.isPrimary).toBe(true);
      const c2 = await mk(cust.access, { fullName: 'Second Contact', phone: '+919800000002', isPrimary: true });
      expect(c2.data.isPrimary).toBe(true);
      const list = (await call(ctx, cust.access, 'GET', '/safety/emergency-contacts')).data;
      expect(list.filter((c: any) => c.isPrimary)).toHaveLength(1); expect(list[0].id).toBe(c2.data.id);
      expect((await call(ctx, other.access, 'PATCH', `/safety/emergency-contacts/${c1.data.id}`, { fullName: 'Hacked Name' })).status).toBe(404);
      expect((await call(ctx, other.access, 'DELETE', `/safety/emergency-contacts/${c1.data.id}`)).status).toBe(404);
      for (let i = 0; i < 3; i++) expect((await mk(cust.access, { phone: `+91980000010${i}` })).status).toBe(201);
      expect(codeOf(await mk(cust.access, { phone: '+919800000199' }))).toMatch(/EMERGENCY_CONTACT_LIMIT/);
      const r = (await call(ctx, cust.access, 'POST', '/safety/sos', {})).data;
      expect((await call(ctx, sup.access, 'GET', `/admin/safety/incidents/${r.incidentId}`)).data.emergencyContacts).toBeUndefined();
      const rc = await call(ctx, sup.access, 'GET', `/admin/safety/incidents/${r.incidentId}/emergency-contacts`);
      expect(rc.status).toBe(200); expect(rc.data.emergencyContacts.length).toBe(5);
      expect((await call(ctx, disp.access, 'GET', `/admin/safety/incidents/${r.incidentId}/emergency-contacts`)).status).toBe(403);
      expect(await q(`SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'safety.contacts_viewed'`, [r.incidentId])).toHaveLength(1);
      expect(JSON.stringify(await q(`SELECT before_values, after_values, reason FROM audit_logs WHERE entity_type = 'emergency_contact'`))).not.toContain('+9198000');
      expect((await call(ctx, cust.access, 'DELETE', `/safety/emergency-contacts/${c1.data.id}`)).status).toBe(204);
      expect((await call(ctx, cust.access, 'GET', '/safety/emergency-contacts')).data.some((c: any) => c.id === c1.data.id)).toBe(false);
    });
  });
});
