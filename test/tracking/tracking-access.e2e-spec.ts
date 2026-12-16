import './env';
import { RedisService } from '../../src/infrastructure/redis/redis.service';
import { TestCtx, createAuthApp } from '../support/auth-app';
import { Cust, Trip, call, event, newCustomer, publishTestNotice, q, resetNotice, retireTestNotices, send, staffToken, startSharing, tripIn } from './support';

const enc = encodeURIComponent;
const win = () => `from=${enc(new Date(Date.now() - 3600_000).toISOString())}&to=${enc(new Date(Date.now() + 60_000).toISOString())}`;

/** Phase 16 read side: customer projection, staff access (incl. SUPPORT case gating), history, operations and cache behaviour. All positions are fictional. */
describe('tracking: customer, staff and operations over HTTP (Phase 16)', () => {
  let ctx: TestCtx; let disp: any; let ops: any; let sup: any; let admin: any; let fin: any;
  let cust: Cust; let other: Cust;
  const redis = () => (ctx.app.get(RedisService) as any).getClient();

  beforeAll(async () => {
    ctx = await createAuthApp();
    disp = await staffToken(ctx, 'DISPATCHER'); ops = await staffToken(ctx, 'OPERATIONS'); sup = await staffToken(ctx, 'SUPPORT'); admin = await staffToken(ctx, 'SUPER_ADMIN'); fin = await staffToken(ctx, 'FINANCE');
    cust = await newCustomer(ctx); other = await newCustomer(ctx);
    resetNotice(); await publishTestNotice(ctx);
  });
  afterAll(async () => { await retireTestNotices(ctx); await ctx.close(); });

  describe('customer view', () => {
    it('shows the latest position with its age to the owner only, never history or driver identity', async () => {
      const t = await tripIn(ctx, disp, cust);
      const url = `/trips/booking/${t.b.bookingId}/tracking`;
      expect((await call(ctx, cust.access, 'GET', url)).data).toMatchObject({ state: 'not_started', position: null });
      const s = await startSharing(ctx, t);
      expect((await call(ctx, cust.access, 'GET', url)).data).toMatchObject({ state: 'unavailable', position: null }); // sharing, but no point yet
      await send(ctx, t, s.id, [event(s.startedAt, 100)]);
      const v = await call(ctx, cust.access, 'GET', url);
      expect(v.data.state).toBe('live'); expect(v.data.position.latitude).toBeCloseTo(12.9001, 4); expect(v.data.position.ageSeconds).toBeLessThan(30);
      expect(Object.keys(v.data.position).sort()).toEqual(['accuracyM', 'ageSeconds', 'headingDeg', 'latitude', 'longitude', 'recordedAt']);
      expect(JSON.stringify(v.body)).not.toMatch(/driver|vehicle|device|flags|speed|session/i);
      expect((await call(ctx, other.access, 'GET', url)).status).toBe(404); // not their booking: indistinguishable from absent
      expect((await call(ctx, t.drv.access, 'GET', url)).status).toBe(403);
      expect((await call(ctx, '', 'GET', url)).status).toBe(401);
    });

    it('recovers from a lost cache entry via PostgreSQL, and a position that has aged is stale, never live', async () => {
      const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
      await send(ctx, t, s.id, [event(s.startedAt, 100)]);
      const key = `sb-travels:trk:v1:latest:${s.id}`;
      expect(await redis().exists(key)).toBe(1); // written after the commit
      await redis().del(key);
      expect((await call(ctx, cust.access, 'GET', `/trips/booking/${t.b.bookingId}/tracking`)).data.state).toBe('live');
      await new Promise((r) => setTimeout(r, 100));
      expect(await redis().exists(key)).toBe(1); // refilled
      await redis().del(key);
      await ctx.ds.transaction(async (m) => {
        await m.query(`ALTER TABLE driver_location_latest DISABLE TRIGGER USER`);
        await m.query(`UPDATE driver_location_latest SET recorded_at = now() - interval '5 minutes' WHERE tracking_session_id = $1`, [s.id]);
        await m.query(`ALTER TABLE driver_location_latest ENABLE TRIGGER USER`);
      });
      const old = await call(ctx, cust.access, 'GET', `/trips/booking/${t.b.bookingId}/tracking`);
      expect(old.data.state).toBe('stale'); expect(old.data.position.ageSeconds).toBeGreaterThan(60);
    });

    it('answers "ended" once the trip is over and stops exposing coordinates', async () => {
      const t = await tripIn(ctx, disp, cust, 'arrived');
      const pin = (await call(ctx, cust.access, 'GET', `/trips/booking/${t.b.bookingId}/pickup-code`)).data.code as string;
      const s = await startSharing(ctx, t); await send(ctx, t, s.id, [event(s.startedAt, 100)]);
      expect((await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/start`, { code: pin })).status).toBe(200);
      expect((await call(ctx, t.drv.access, 'POST', `/driver/trips/${t.tripId}/complete`, { odometerEndKm: 30 })).status).toBe(200);
      const v = await call(ctx, cust.access, 'GET', `/trips/booking/${t.b.bookingId}/tracking`);
      expect(v.data).toMatchObject({ state: 'ended', position: null });
    });

    it('survives Redis being unavailable: ingestion still commits and acknowledges, reads fall back to PostgreSQL', async () => {
      const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
      const client = redis(); const real = client.eval.bind(client);
      client.eval = (...args: unknown[]) => (String(args[2]).includes('trk:') ? Promise.reject(new Error('redis down')) : real(...args)); // the tracking cache AND the ingest limiter are down
      try {
        const r = await send(ctx, t, s.id, [event(s.startedAt, 100)]);
        expect(r.status).toBe(200); expect(r.data.results[0].outcome).toBe('accepted'); // durable acceptance is reported even though the cache write failed
        expect(await q(ctx, `SELECT 1 FROM driver_locations WHERE tracking_session_id = $1`, [s.id])).toHaveLength(1);
      } finally { client.eval = real; }
      expect((await call(ctx, cust.access, 'GET', `/trips/booking/${t.b.bookingId}/tracking`)).data.state).toBe('live'); // served from PostgreSQL
    });

    it('a late cache write after termination cannot resurrect a position (fence)', async () => {
      const t = await tripIn(ctx, disp, cust); const s = await startSharing(ctx, t);
      await send(ctx, t, s.id, [event(s.startedAt, 100)]);
      expect((await call(ctx, ops.access, 'POST', `/admin/tracking/trips/${t.tripId}/close`, { reason: 'Vehicle returned to depot' })).status).toBe(200);
      await new Promise((r) => setTimeout(r, 100));
      expect(await redis().exists(`sb-travels:trk:v1:latest:${s.id}`)).toBe(0);
      const { LatestLocationCache } = require('../../src/modules/tracking/latest-location.cache');
      const wrote = await ctx.app.get(LatestLocationCache).put(s.id, { micros: String(Date.now() * 1000), seq: '9', eid: 'a'.repeat(32), lat: 1, lng: 2, acc: null, hdg: null, spd: null, rec: new Date().toISOString() });
      expect(wrote).toBe(false); expect(await redis().exists(`sb-travels:trk:v1:latest:${s.id}`)).toBe(0);
    });
  });

  describe('staff access', () => {
    let t: Trip; let s: { id: string; startedAt: string };
    beforeAll(async () => { t = await tripIn(ctx, disp, cust); s = await startSharing(ctx, t); await send(ctx, t, s.id, [event(s.startedAt, 100), event(s.startedAt, 200)]); });

    it('lets operating roles see one trip and denies drivers, customers and finance', async () => {
      for (const who of [ops, disp, admin]) expect((await call(ctx, who.access, 'GET', `/admin/tracking/trips/${t.tripId}`)).data).toMatchObject({ state: 'live', tripId: t.tripId });
      for (const who of [cust, t.drv, fin]) expect([403, 404]).toContain((await call(ctx, who.access, 'GET', `/admin/tracking/trips/${t.tripId}`)).status);
      expect((await call(ctx, '', 'GET', `/admin/tracking/trips/${t.tripId}`)).status).toBe(401);
      const list = await call(ctx, ops.access, 'GET', '/admin/tracking/trips?limit=100');
      expect(list.data.items.map((x: any) => x.tripId)).toContain(t.tripId);
      expect(JSON.stringify(list.body)).not.toMatch(/latitude|longitude/); // the list carries no positions
    });

    it('keeps SUPPORT out until it holds an eligible case of its own, and removes access when that case ends', async () => {
      const url = `/admin/tracking/trips/${t.tripId}`;
      expect((await call(ctx, sup.access, 'GET', url)).status).toBe(404);
      expect((await call(ctx, sup.access, 'GET', '/admin/tracking/trips?limit=100')).data.items.filter((x: any) => x.tripId === t.tripId)).toHaveLength(0);
      const cat = (await q(ctx, `SELECT id FROM support_categories LIMIT 1`))[0]?.id ?? (await q(ctx, `INSERT INTO support_categories (code, name) VALUES ('trk-test','Tracking test') RETURNING id`))[0].id;
      const ticket = (await q(ctx, `INSERT INTO support_tickets (requester_user_id, requester_type, booking_id, trip_id, category_id, subject, description, status, assigned_to)
                                    VALUES ($1,'customer',$2,$3,$4,'Where is my car','Synthetic','open',$5) RETURNING id`, [cust.userId, t.b.bookingId, t.tripId, cat, ops.staff.userId]))[0].id;
      expect((await call(ctx, sup.access, 'GET', url)).status).toBe(404); // a ticket assigned to someone else grants nothing
      await q(ctx, `UPDATE support_tickets SET assigned_to = $2 WHERE id = $1`, [ticket, sup.staff.userId]);
      expect((await call(ctx, sup.access, 'GET', url)).data.state).toBe('live');
      expect((await call(ctx, sup.access, 'GET', '/admin/tracking/trips?limit=100')).data.items.map((x: any) => x.tripId)).toContain(t.tripId);
      expect((await call(ctx, sup.access, 'GET', `${url}/history?${win()}&purpose=checking%20ticket`)).status).toBe(403); // never history
      await q(ctx, `UPDATE support_tickets SET assigned_to = $2 WHERE id = $1`, [ticket, ops.staff.userId]); // reassigned away
      expect((await call(ctx, sup.access, 'GET', url)).status).toBe(404);
      await q(ctx, `UPDATE support_tickets SET assigned_to = $2 WHERE id = $1`, [ticket, sup.staff.userId]);
      expect((await call(ctx, sup.access, 'GET', url)).status).toBe(200);
      await q(ctx, `UPDATE support_tickets SET status = 'resolved', resolved_at = now() WHERE id = $1`, [ticket]);
      expect((await call(ctx, sup.access, 'GET', url)).status).toBe(404);
    });

    it('grants SUPPORT access through an acknowledged safety incident it is handling, and takes it away on resolution', async () => {
      const x = await tripIn(ctx, disp, cust); const sx = await startSharing(ctx, x); await send(ctx, x, sx.id, [event(sx.startedAt, 100)]);
      const url = `/admin/tracking/trips/${x.tripId}`;
      const inc = (await q(ctx, `INSERT INTO safety_incidents (booking_id, trip_id, reported_by, incident_type, severity, status, acknowledged_by, acknowledged_at)
                                 VALUES ($1,$2,$3,'sos','high','acknowledged',$4, now()) RETURNING id`, [x.b.bookingId, x.tripId, cust.userId, ops.staff.userId]))[0].id;
      expect((await call(ctx, sup.access, 'GET', url)).status).toBe(404); // acknowledged by someone else
      await q(ctx, `UPDATE safety_incidents SET acknowledged_by = $2 WHERE id = $1`, [inc, sup.staff.userId]);
      expect((await call(ctx, sup.access, 'GET', url)).status).toBe(200); // acknowledged by this employee and in progress
      await q(ctx, `UPDATE safety_incidents SET status = 'in_progress' WHERE id = $1`, [inc]);
      expect((await call(ctx, sup.access, 'GET', url)).status).toBe(200);
      await q(ctx, `UPDATE safety_incidents SET status = 'resolved', resolved_by = $2, resolved_at = now() WHERE id = $1`, [inc, sup.staff.userId]);
      expect((await call(ctx, sup.access, 'GET', url)).status).toBe(404);
    });

    it('serves bounded, audited history only to tracking:history holders', async () => {
      const purpose = enc('Customer complaint review');
      const base = `/admin/tracking/trips/${t.tripId}/history?${win()}&purpose=${purpose}`;
      const h = await call(ctx, ops.access, 'GET', `${base}&limit=1`);
      expect(h.status).toBe(200); expect(h.data.points).toHaveLength(1); expect(h.data.truncated).toBe(true);
      const h2 = await call(ctx, ops.access, 'GET', `${base}&limit=1&cursor=${h.data.nextCursor}`);
      expect(h2.data.points).toHaveLength(1); expect(h2.data.points[0].recordedAt > h.data.points[0].recordedAt).toBe(true);
      const audit = await q(ctx, `SELECT after_values::text AS a, reason FROM audit_logs WHERE action = 'tracking.history_read' AND entity_id = $1`, [t.tripId]);
      expect(audit.length).toBeGreaterThanOrEqual(2); expect(audit[0].reason).toBe('Customer complaint review');
      expect(audit[0].a).not.toMatch(/12\.9|77\.5/); // no coordinate in the audit log
      for (const who of [disp, sup, fin, cust, t.drv]) expect((await call(ctx, who.access, 'GET', base)).status).toBe(403);
      expect((await call(ctx, ops.access, 'GET', `/admin/tracking/trips/${t.tripId}/history?from=${enc(new Date(Date.now() - 3 * 86400_000).toISOString())}&to=${enc(new Date().toISOString())}&purpose=review%20work`)).status).toBe(422);
      expect((await call(ctx, ops.access, 'GET', `/admin/tracking/trips/${t.tripId}/history?${win()}`)).status).toBe(400); // a purpose is required
      expect((await call(ctx, ops.access, 'GET', `${base}&cursor=garbage`)).status).toBe(422);
    });

    it('lets only tracking:manage close tracking, with a reason, and never touches the trip', async () => {
      const x = await tripIn(ctx, disp, cust); const sx = await startSharing(ctx, x);
      const url = `/admin/tracking/trips/${x.tripId}/close`;
      for (const who of [disp, sup, fin, cust, x.drv]) expect((await call(ctx, who.access, 'POST', url, { reason: 'closing it' })).status).toBe(403);
      expect((await call(ctx, ops.access, 'POST', url, { reason: 'x' })).status).toBe(400);
      const r = await call(ctx, ops.access, 'POST', url, { reason: 'Vehicle returned to depot' });
      expect(r.status).toBe(200); expect(r.data.ended).toBe(1);
      expect((await q(ctx, `SELECT ended_reason FROM tracking_sessions WHERE id = $1`, [sx.id]))[0].ended_reason).toBe('operator_closed');
      expect((await q(ctx, `SELECT trip_status FROM trips WHERE id = $1`, [x.tripId]))[0].trip_status).toBe('driver_en_route');
      expect(await q(ctx, `SELECT 1 FROM audit_logs WHERE action = 'tracking.operator_closed' AND entity_id = $1`, [x.tripId])).toHaveLength(1);
      expect((await call(ctx, ops.access, 'POST', url, { reason: 'Vehicle returned to depot' })).data.ended).toBe(0); // nothing left to close
    });
  });

  describe('operations: partitions', () => {
    it('reports coverage without any location data and creates partitions additively', async () => {
      const m = await call(ctx, ops.access, 'GET', '/admin/tracking/maintenance');
      expect(m.status).toBe(200); expect(m.data).toMatchObject({ coverageOk: true, defaultPartitionRows: 0, workerEnabled: false });
      expect(JSON.stringify(m.body)).not.toMatch(/latitude|longitude/);
      expect((await call(ctx, disp.access, 'GET', '/admin/tracking/maintenance')).status).toBe(403);
      const before = m.data.partitions.length;
      const r = await call(ctx, ops.access, 'POST', '/admin/tracking/maintenance/partitions', { monthsAhead: 6 });
      expect(r.status).toBe(200);
      expect((await call(ctx, ops.access, 'GET', '/admin/tracking/maintenance')).data.partitions.length).toBe(before + r.data.created);
      expect((await call(ctx, ops.access, 'POST', '/admin/tracking/maintenance/partitions', { monthsAhead: 6 })).data.created).toBe(0); // idempotent
      expect((await call(ctx, ops.access, 'POST', '/admin/tracking/maintenance/partitions', { monthsAhead: 99 })).status).toBe(400);
    });
  });
});
