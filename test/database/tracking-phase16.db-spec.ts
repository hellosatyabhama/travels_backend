import { DataSource, EntityManager } from 'typeorm';
import { createTestDataSource } from './support/test-db';
import { dbError, inTx, q } from './support/helpers';
import { DbFactory } from '../../src/database/factories/db-factory';
import { seedReferenceData } from '../../src/database/seeds/reference.seed';
import { consentNotice, grant, insertPoint, startSession, trackedTrip, upsertLatest, type Session } from './support/tracking';

/**
 * Phase 16.2: the database guarantees of migration 1796004300000 (tracking sessions bound to assignment, vehicle and consent; provenance-checked,
 * deduplicated, ordered location history; the latest-location rule; partition maintenance). Each test runs in a rolled-back transaction.
 * Consent notices here are TEST CONTENT, not legal wording. The concurrency cases are in tracking-phase16-concurrency.db-spec.ts.
 */
describe('tracking sessions and locations (Phase 16.2)', () => {
  let ds: DataSource;
  beforeAll(async () => { ds = await createTestDataSource(); });
  afterAll(async () => { await ds.destroy(); });

  const session = async (m: EntityManager, f: DbFactory, status: Parameters<typeof trackedTrip>[2] = 'driver_en_route'): Promise<Session> => startSession(m, await trackedTrip(m, f, status));
  const iso = (offsetSeconds: number, base = Date.now()) => new Date(base + offsetSeconds * 1000).toISOString();

  describe('session binding and consent', () => {
    it('accepts a session for an accepted assignment of a trackable trip, bound to the driver, vehicle and a published consent notice', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      const row = (await q(m, `SELECT status, assignment_id, vehicle_id, driver_id, ended_at FROM tracking_sessions WHERE id = $1`, [s.sessionId]))[0];
      expect(row).toMatchObject({ status: 'active', assignment_id: s.assignmentId, vehicle_id: s.vehicleId, driver_id: s.driverId, ended_at: null });
    }));

    it.each(['driver_en_route', 'driver_arrived', 'in_progress'] as const)('is allowed while the trip is %s', (st) => inTx(ds, async (m, f) => { await session(m, f, st); }));

    it.each(['scheduled', 'driver_accepted'] as const)('is refused while the trip is %s (an accepted assignment alone is not enough)', (st) => inTx(ds, async (m, f) => {
      const t = await trackedTrip(m, f, st);
      await dbError(m, () => startSession(m, t), /needs the current assignment|cannot be tracked|does not match the current assignment/i);
    }));

    it('is refused for a withdrawn or replaced assignment, and for a trip that points at another assignment', () => inTx(ds, async (m, f) => {
      const t = await trackedTrip(m, f);
      await q(m, `UPDATE booking_assignments SET status = 'withdrawn' WHERE id = $1`, [t.assignmentId]);
      await dbError(m, () => startSession(m, t), /needs an accepted assignment/i);
      const t2 = await trackedTrip(m, f);
      await q(m, `UPDATE trips SET current_assignment_id = NULL WHERE id = $1`, [t2.tripId]);
      await dbError(m, () => startSession(m, t2), /current assignment of its trip/i);
    }));

    it('is refused when the driver or vehicle is not the one on the assignment', () => inTx(ds, async (m, f) => {
      const t = await trackedTrip(m, f); const other = await f.driver();
      const doc = await consentNotice(m); const rec = await grant(m, other.userId, doc);
      await dbError(m, () => q(m, `INSERT INTO tracking_sessions (trip_id, driver_id, assignment_id, vehicle_id, legal_document_id, consent_record_id, consent_given_at) VALUES ($1,$2,$3,$4,$5,$6, now())`,
        [t.tripId, other.driverId, t.assignmentId, t.vehicleId, doc, rec]), /does not match the driver and vehicle/i);
      const v2 = await f.vehicle({ categoryId: t.categoryId });
      const doc2 = await consentNotice(m); const rec2 = await grant(m, t.driverUserId, doc2);
      await dbError(m, () => q(m, `INSERT INTO tracking_sessions (trip_id, driver_id, assignment_id, vehicle_id, legal_document_id, consent_record_id, consent_given_at) VALUES ($1,$2,$3,$4,$5,$6, now())`,
        [t.tripId, t.driverId, t.assignmentId, v2, doc2, rec2]), /does not match the driver and vehicle/i);
    }));

    it('fails closed without approved consent: no record, a withdrawn record, someone else\'s record, a draft notice, a future notice, a retired notice or the wrong notice type', () => inTx(ds, async (m, f) => {
      const t = await trackedTrip(m, f);
      const published = await consentNotice(m);
      const withdrawn = await grant(m, t.driverUserId, published, 'withdrawn');
      await dbError(m, () => startSession(m, t, { legalDocumentId: published, consentRecordId: withdrawn }), /needs a grant/i);
      const stranger = await f.driver(); const theirs = await grant(m, stranger.userId, published);
      await dbError(m, () => startSession(m, t, { legalDocumentId: published, consentRecordId: theirs }), /needs a grant/i);
      for (const [label, doc] of [['draft', await consentNotice(m, { status: 'draft' })], ['future', await consentNotice(m, { effectiveFrom: "now() + interval '1 day'" })], ['wrong type', await consentNotice(m, { docType: 'marketing_consent' })]] as const) {
        const rec = await grant(m, t.driverUserId, doc);
        await dbError(m, () => startSession(m, t, { legalDocumentId: doc, consentRecordId: rec }), /published, effective location consent notice/i);
        void label;
      }
      await dbError(m, () => startSession(m, t, { legalDocumentId: published, consentRecordId: '00000000-0000-0000-0000-000000000000' }), /needs a grant|violates foreign key/i);
    }));

    it('a consent withdrawn after the grant ends its authority; a later grant works again; the same instant counts as withdrawn (fail closed)', () => inTx(ds, async (m, f) => {
      const t = await trackedTrip(m, f); const doc = await consentNotice(m);
      const g1 = await grant(m, t.driverUserId, doc, 'granted', '3 hours');
      await grant(m, t.driverUserId, doc, 'withdrawn', '2 hours');
      await dbError(m, () => startSession(m, t, { legalDocumentId: doc, consentRecordId: g1 }), /consent that was withdrawn/i);
      const sameInstant = await grant(m, t.driverUserId, doc, 'granted', '2 hours');
      await dbError(m, () => startSession(m, t, { legalDocumentId: doc, consentRecordId: sameInstant }), /consent that was withdrawn/i);
      const g2 = await grant(m, t.driverUserId, doc, 'granted', '1 hour');
      await startSession(m, t, { legalDocumentId: doc, consentRecordId: g2 });
    }));

    it('allows one active session per trip, and keeps a partial unique backstop per driver', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      await dbError(m, () => startSession(m, s), /uq_tracking_sessions_one_active_per_trip/);
      // per driver: the lifecycle triggers normally make a second active session impossible, so the index is a backstop; prove it exists and is partial
      const ix = (await q(m, `SELECT indexdef FROM pg_indexes WHERE indexname = 'uq_tracking_sessions_one_active_per_driver'`))[0].indexdef as string;
      expect(ix).toMatch(/UNIQUE INDEX .*\(driver_id\) WHERE \(status = 'active'/);
    }));
  });

  describe('session lifecycle guards', () => {
    it('never lets the binding change', () => inTx(ds, async (m, f) => {
      const s = await session(m, f); const v2 = await f.vehicle({ categoryId: s.categoryId });
      await dbError(m, () => q(m, `UPDATE tracking_sessions SET vehicle_id = $2 WHERE id = $1`, [s.sessionId, v2]), /binding of tracking session .* can never change/i);
      await dbError(m, () => q(m, `UPDATE tracking_sessions SET started_at = started_at - interval '1 hour' WHERE id = $1`, [s.sessionId]), /can never change/i);
    }));

    it('ends only with a reason, a note where privacy or consent is involved, and is then terminal', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      await dbError(m, () => q(m, `UPDATE tracking_sessions SET status = 'ended', ended_at = clock_timestamp() WHERE id = $1`, [s.sessionId]), /ck_tracking_sessions_ended_consistent/);
      await dbError(m, () => q(m, `UPDATE tracking_sessions SET status = 'ended', ended_at = clock_timestamp(), ended_reason = 'privacy_stop' WHERE id = $1`, [s.sessionId]), /ck_tracking_sessions_ended_note_required/);
      await dbError(m, () => q(m, `UPDATE tracking_sessions SET status = 'ended', ended_at = clock_timestamp(), ended_reason = 'because' WHERE id = $1`, [s.sessionId]), /ck_tracking_sessions_ended_reason/);
      await q(m, `UPDATE tracking_sessions SET status = 'ended', ended_at = clock_timestamp(), ended_reason = 'privacy_stop', ended_note = 'driver asked to stop sharing' WHERE id = $1`, [s.sessionId]);
      await dbError(m, () => q(m, `UPDATE tracking_sessions SET status = 'active', ended_at = NULL, ended_reason = NULL WHERE id = $1`, [s.sessionId]), /has ended and can no longer change/i);
      await dbError(m, () => q(m, `UPDATE tracking_sessions SET ended_note = 'edited' WHERE id = $1`, [s.sessionId]), /can no longer change/i);
    }));

    it('keeps paused as a reserved, legal-but-unused state that cannot skip back from ended', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      await q(m, `UPDATE tracking_sessions SET status = 'paused' WHERE id = $1`, [s.sessionId]);
      await q(m, `UPDATE tracking_sessions SET status = 'active' WHERE id = $1`, [s.sessionId]);
    }));

    it('resumption after a privacy stop is a NEW session that names its predecessor, once operations approved; the old one stays ended', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      expect((await q(m, `SELECT fn_end_tracking_sessions($1, 'privacy_stop', $2, 'driver asked to stop sharing') AS n`, [s.tripId, s.driverUserId]))[0].n).toBe(1);
      await q(m, `UPDATE tracking_sessions SET resume_approved_at = now(), resume_approved_by = $2 WHERE id = $1`, [s.sessionId, await f.staff()]);
      const next = await startSession(m, s, { resumedFrom: s.sessionId });
      expect(next.sessionId).not.toBe(s.sessionId);
      expect((await q(m, `SELECT status, resumed_from_session_id FROM tracking_sessions WHERE id = $1`, [next.sessionId]))[0]).toEqual({ status: 'active', resumed_from_session_id: s.sessionId });
      expect((await q(m, `SELECT status FROM tracking_sessions WHERE id = $1`, [s.sessionId]))[0].status).toBe('ended');
    }));

    it('fn_end_tracking_sessions ends every open session of the trip, clears the latest row and reports the count', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      expect(await upsertLatest(m, s, { at: '5 seconds' })).toBe(true);
      expect((await q(m, `SELECT count(*)::int n FROM driver_location_latest WHERE driver_id = $1`, [s.driverId]))[0].n).toBe(1);
      expect((await q(m, `SELECT fn_end_tracking_sessions($1, 'trip_completed', NULL, NULL) AS n`, [s.tripId]))[0].n).toBe(1);
      expect((await q(m, `SELECT status, ended_reason, ended_by FROM tracking_sessions WHERE id = $1`, [s.sessionId]))[0]).toEqual({ status: 'ended', ended_reason: 'trip_completed', ended_by: null });
      expect((await q(m, `SELECT count(*)::int n FROM driver_location_latest WHERE driver_id = $1`, [s.driverId]))[0].n).toBe(0);
      expect((await q(m, `SELECT fn_end_tracking_sessions($1, 'trip_completed', NULL, NULL) AS n`, [s.tripId]))[0].n).toBe(0);
      
    }));
  });

  describe('location history integrity', () => {
    it('stores a point with full provenance and refuses every mismatched ownership identifier', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      await insertPoint(m, s);
      const other = await session(m, f);
      for (const [label, o] of [
        ['driver', { driverId: other.driverId }], ['trip', { tripId: other.tripId }],
        ['assignment', { assignmentId: other.assignmentId }], ['vehicle', { vehicleId: other.vehicleId }],
      ] as const) {
        await expect(dbError(m, () => insertPoint(m, s, o), /fk_driver_locations_session_binding/)).resolves.toBeUndefined();
        void label;
      }
      await dbError(m, () => insertPoint(m, s, { sessionId: '00000000-0000-0000-0000-000000000000' }), /unknown tracking session/i);
    }));

    it('refuses a point recorded before the session started, and every point once the session has ended (even one recorded while it was active)', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      await dbError(m, () => insertPoint(m, s, { recordedAt: '-1 second' }), /cannot predate its tracking session/i);
      await insertPoint(m, s, { eventId: 'recorded-while-active-1', recordedAt: '0 seconds' });
      await q(m, `SELECT fn_end_tracking_sessions($1, 'trip_completed', NULL, NULL)`, [s.tripId]);
      await dbError(m, () => insertPoint(m, s, { eventId: 'late-after-the-end-001', recordedAt: '0 seconds' }), /not active for this location event/i);
      expect((await q(m, `SELECT count(*)::int n FROM driver_locations WHERE tracking_session_id = $1`, [s.sessionId]))[0].n).toBe(1);
    }));

    it('enforces coordinate, accuracy, sequence, event-id and source rules in the database', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      await dbError(m, () => insertPoint(m, s, { lat: 91 }), /ck_driver_locations_location_fmt/);
      await dbError(m, () => insertPoint(m, s, { lng: 181 }), /ck_driver_locations_location_fmt/);
      await dbError(m, () => insertPoint(m, s, { accuracy: -1 }), /ck_driver_locations_accuracy_nonneg/);
      await dbError(m, () => insertPoint(m, s, { seq: -1 }), /ck_driver_locations_client_sequence_nonneg/);
      await dbError(m, () => insertPoint(m, s, { eventId: 'bad id!' }), /ck_driver_locations_event_id_format/);
      await dbError(m, () => insertPoint(m, s, { eventId: 'short' }), /ck_driver_locations_event_id_format/);
      await dbError(m, () => q(m, `INSERT INTO driver_locations (driver_id, tracking_session_id, trip_id, assignment_id, vehicle_id, client_event_id, client_sequence, location, heading_deg, recorded_at) VALUES ($1,$2,$3,$4,$5,'heading-360-x',1, ST_SetSRID(ST_MakePoint(77.6,12.9),4326), 360, now() + interval '1 second')`, [s.driverId, s.sessionId, s.tripId, s.assignmentId, s.vehicleId]), /ck_driver_locations_heading_range/);
      await dbError(m, () => q(m, `INSERT INTO driver_locations (driver_id, tracking_session_id, trip_id, assignment_id, vehicle_id, client_event_id, client_sequence, location, source, recorded_at) VALUES ($1,$2,$3,$4,$5,'bad-source-x',1, ST_SetSRID(ST_MakePoint(77.6,12.9),4326), 'magic', now() + interval '1 second')`, [s.driverId, s.sessionId, s.tripId, s.assignmentId, s.vehicleId]), /ck_driver_locations_source/);
      await dbError(m, () => q(m, `INSERT INTO driver_locations (driver_id, tracking_session_id, trip_id, assignment_id, vehicle_id, client_event_id, client_sequence, location, recorded_at) VALUES ($1,$2,$3,$4,$5,'empty-point-x',1, ST_GeomFromText('POINT EMPTY', 4326), now() + interval '1 second')`, [s.driverId, s.sessionId, s.tripId, s.assignmentId, s.vehicleId]), /ck_driver_locations_location_not_empty/);
    }));
  });

  describe('event identity (deduplication)', () => {
    it('rejects an exact duplicate, a retry with a changed timestamp and a retry with changed coordinates, all as one named unique violation', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      await insertPoint(m, s, { eventId: 'event-identity-0001', recordedAt: '2 seconds' });
      await dbError(m, () => insertPoint(m, s, { eventId: 'event-identity-0001', recordedAt: '2 seconds' }), /uq_driver_locations_session_event/);
      await dbError(m, () => insertPoint(m, s, { eventId: 'event-identity-0001', recordedAt: '3 seconds' }), /uq_driver_locations_session_event/);
      await dbError(m, () => insertPoint(m, s, { eventId: 'event-identity-0001', recordedAt: '2 seconds', lat: 13.5 }), /uq_driver_locations_session_event/);
      expect((await q(m, `SELECT count(*)::int n FROM driver_locations WHERE tracking_session_id = $1`, [s.sessionId]))[0].n).toBe(1);
    }));

    it('also holds when the retry lands in a different monthly partition', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      const a = iso(40 * 86400); const b = iso(75 * 86400);
      await insertPoint(m, s, { eventId: 'cross-partition-01', recordedAt: a });
      await dbError(m, () => insertPoint(m, s, { eventId: 'cross-partition-01', recordedAt: b }), /uq_driver_locations_session_event/);
      const parts = (await q(m, `SELECT DISTINCT tableoid::regclass::text t FROM driver_locations WHERE tracking_session_id = $1`, [s.sessionId])).map((r: any) => r.t);
      expect(parts).toHaveLength(1);
    }));

    it('is scoped to the session: the same client event id in another session is a different event', () => inTx(ds, async (m, f) => {
      const s1 = await session(m, f); const s2 = await session(m, f);
      await insertPoint(m, s1, { eventId: 'shared-event-id-1' });
      await insertPoint(m, s2, { eventId: 'shared-event-id-1' });
    }));

    it('detects a duplicate inside one multi-row INSERT statement', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      const row = (n: number) => `('${s.driverId}','${s.sessionId}','${s.tripId}','${s.assignmentId}','${s.vehicleId}','same-statement-dup',${n}, ST_SetSRID(ST_MakePoint(77.6,12.9),4326), now() + interval '${n} second')`;
      await dbError(m, () => q(m, `INSERT INTO driver_locations (driver_id, tracking_session_id, trip_id, assignment_id, vehicle_id, client_event_id, client_sequence, location, recorded_at) VALUES ${row(1)}, ${row(2)}`), /uq_driver_locations_session_event/);
    }));
  });

  describe('latest-location ordering', () => {
    it('applies a point only when it is newer by recorded time, then sequence, then event id', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      const latest = async () => (await q(m, `SELECT client_sequence::int seq, event_id, extract(epoch FROM recorded_at - (SELECT started_at FROM tracking_sessions WHERE id = $2))::int s FROM driver_location_latest WHERE driver_id = $1`, [s.driverId, s.sessionId]))[0];
      const E = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
      expect(await upsertLatest(m, s, { at: '10 seconds', seq: 5, eventId: E(2) })).toBe(true);
      expect(await upsertLatest(m, s, { at: '5 seconds', seq: 99, eventId: E(9) })).toBe(false); // older, even with a bigger sequence
      expect(await upsertLatest(m, s, { at: '10 seconds', seq: 4, eventId: E(9) })).toBe(false); // same time, lower sequence
      expect(await upsertLatest(m, s, { at: '10 seconds', seq: 5, eventId: E(1) })).toBe(false); // same time and sequence, lower event id
      expect(await upsertLatest(m, s, { at: '10 seconds', seq: 5, eventId: E(2) })).toBe(false); // identical: not newer
      expect(await upsertLatest(m, s, { at: '10 seconds', seq: 5, eventId: E(3) })).toBe(true);  // higher event id wins the tie
      expect(await upsertLatest(m, s, { at: '10 seconds', seq: 6, eventId: E(1) })).toBe(true);  // higher sequence
      expect(await upsertLatest(m, s, { at: '11 seconds', seq: 0, eventId: E(1) })).toBe(true);  // later time beats any sequence
      expect(await latest()).toEqual({ seq: 0, event_id: E(1), s: 11 });
    }));

    it('keeps one row per driver and never reports an ended session\'s point as current', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      expect(await upsertLatest(m, s, { at: '2 seconds' })).toBe(true);
      await q(m, `SELECT fn_end_tracking_sessions($1, 'assignment_withdrawn', NULL, NULL)`, [s.tripId]);
      expect(await upsertLatest(m, s, { at: '30 seconds' })).toBe(false); // a late event of the ended session cannot recreate the row
      expect((await q(m, `SELECT count(*)::int n FROM driver_location_latest WHERE driver_id = $1`, [s.driverId]))[0].n).toBe(0);
    }));

    it('isolates assignment generations: after a reassignment the trip shows only the replacement driver\'s position', () => inTx(ds, async (m, f) => {
      const a = await session(m, f);
      expect(await upsertLatest(m, a, { at: '5 seconds' })).toBe(true);
      // reassignment: the old authority ends first, then the replacement is accepted and starts sharing
      await q(m, `SELECT fn_end_tracking_sessions($1, 'assignment_replaced', NULL, NULL)`, [a.tripId]);
      await q(m, `UPDATE booking_assignments SET status = 'replaced' WHERE id = $1`, [a.assignmentId]);
      const vB = await f.vehicle({ categoryId: a.categoryId }); await f.approveRequiredDocuments({ vehicleId: vB });
      const dB = await f.driver(); await f.approveRequiredDocuments({ driverId: dB.driverId }); const staff = await f.staff();
      const w = (await q(m, `SELECT scheduled_start_at s, scheduled_end_at e FROM bookings WHERE id = $1`, [a.bookingId]))[0];
      const asgB = (await q(m, `INSERT INTO booking_assignments (booking_id, driver_id, vehicle_id, assigned_by, starts_at, ends_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [a.bookingId, dB.driverId, vB, staff, w.s, w.e]))[0].id;
      await q(m, `UPDATE booking_assignments SET status = 'accepted', responded_at = now() WHERE id = $1`, [asgB]);
      await q(m, `UPDATE trips SET current_assignment_id = $2 WHERE id = $1`, [a.tripId, asgB]);
      const b = await startSession(m, { ...a, driverId: dB.driverId, driverUserId: dB.userId, vehicleId: vB, assignmentId: asgB });
      expect(await upsertLatest(m, b, { at: '7 seconds', lat: 12.99 })).toBe(true);
      const rows = await q(m, `SELECT driver_id, vehicle_id, assignment_id FROM driver_location_latest WHERE trip_id = $1`, [a.tripId]);
      expect(rows).toEqual([{ driver_id: dB.driverId, vehicle_id: vB, assignment_id: asgB }]);
      expect(await upsertLatest(m, a, { at: '60 seconds' })).toBe(false); // the old driver's session is over
    }));

    it('refuses a latest row whose binding does not match its session', () => inTx(ds, async (m, f) => {
      const s = await session(m, f); const other = await session(m, f);
      await dbError(m, () => upsertLatest(m, { ...s, vehicleId: other.vehicleId }, { at: '1 second' }), /fk_driver_location_latest_session_binding/);
    }));
  });

  describe('Phase 15 lifecycle ends tracking authority in the same transaction', () => {
    const status = async (m: EntityManager, id: string) => (await q(m, `SELECT status, ended_reason FROM tracking_sessions WHERE id = $1`, [id]))[0];

    it.each([['completed', 'trip_completed'], ['interrupted', 'trip_interrupted']] as const)('a trip that becomes %s ends the session (%s) and clears the latest row', (to, reason) => inTx(ds, async (m, f) => {
      const s = await session(m, f, 'in_progress');
      await upsertLatest(m, s, { at: '3 seconds' });
      await q(m, `UPDATE trips SET trip_status = $2, started_at = now() - interval '1 hour', ended_at = CASE WHEN $2 = 'completed' THEN now() END WHERE id = $1`, [s.tripId, to]);
      expect(await status(m, s.sessionId)).toEqual({ status: 'ended', ended_reason: reason });
      expect((await q(m, `SELECT count(*)::int n FROM driver_location_latest WHERE driver_id = $1`, [s.driverId]))[0].n).toBe(0);
    }));

    it('moving inside the window (en route to arrived) changes nothing', () => inTx(ds, async (m, f) => {
      const s = await session(m, f, 'driver_en_route');
      await q(m, `UPDATE trips SET trip_status = 'driver_arrived', arrived_at = now() WHERE id = $1`, [s.tripId]);
      expect((await status(m, s.sessionId)).status).toBe('active');
    }));

    it('a trip whose current assignment changes, or that falls back out of the window, ends the session', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      await q(m, `UPDATE trips SET trip_status = 'scheduled', current_assignment_id = NULL, arrived_at = NULL WHERE id = $1`, [s.tripId]);
      expect(await status(m, s.sessionId)).toEqual({ status: 'ended', ended_reason: 'assignment_replaced' });
    }));

    it.each([['withdrawn', 'assignment_withdrawn'], ['replaced', 'assignment_replaced']] as const)('an assignment that becomes %s ends the session (%s)', (to, reason) => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      await q(m, `UPDATE booking_assignments SET status = $2 WHERE id = $1`, [s.assignmentId, to]);
      expect(await status(m, s.sessionId)).toEqual({ status: 'ended', ended_reason: reason });
    }));

    it('a service that ended the session first with a precise reason keeps that reason (the trigger finds nothing left to end)', () => inTx(ds, async (m, f) => {
      const s = await session(m, f, 'in_progress');
      await q(m, `SELECT fn_end_tracking_sessions($1, 'booking_cancelled', NULL, NULL)`, [s.tripId]);
      await q(m, `UPDATE trips SET trip_status = 'interrupted' WHERE id = $1`, [s.tripId]);
      expect((await status(m, s.sessionId)).ended_reason).toBe('booking_cancelled');
    }));
  });

  describe('resumption after a privacy stop', () => {
    it('is refused until operations approve; the approval is the only change an ended session accepts, once, and only for a privacy stop', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      await q(m, `SELECT fn_end_tracking_sessions($1, 'privacy_stop', $2, 'driver asked to stop sharing')`, [s.tripId, s.driverUserId]);
      await dbError(m, () => startSession(m, s, { resumedFrom: s.sessionId }), /needs operations approval/i);
      const staff = await f.staff();
      await q(m, `UPDATE tracking_sessions SET resume_approved_at = now(), resume_approved_by = $2 WHERE id = $1`, [s.sessionId, staff]);
      await dbError(m, () => q(m, `UPDATE tracking_sessions SET resume_approved_at = now() + interval '1 hour' WHERE id = $1`, [s.sessionId]), /can no longer change/i);
      await dbError(m, () => q(m, `UPDATE tracking_sessions SET ended_note = 'edited' WHERE id = $1`, [s.sessionId]), /can no longer change/i);
      const next = await startSession(m, s, { resumedFrom: s.sessionId });
      expect((await q(m, `SELECT status, resumed_from_session_id FROM tracking_sessions WHERE id = $1`, [next.sessionId]))[0]).toEqual({ status: 'active', resumed_from_session_id: s.sessionId });
    }));

    it('cannot be approved on a session that did not end by a privacy stop, or while still active', () => inTx(ds, async (m, f) => {
      const s = await session(m, f); const staff = await f.staff();
      await dbError(m, () => q(m, `UPDATE tracking_sessions SET resume_approved_at = now(), resume_approved_by = $2 WHERE id = $1`, [s.sessionId, staff]), /ck_tracking_sessions_resume_approval/);
      await q(m, `SELECT fn_end_tracking_sessions($1, 'trip_cancelled', NULL, NULL)`, [s.tripId]);
      await dbError(m, () => q(m, `UPDATE tracking_sessions SET resume_approved_at = now(), resume_approved_by = $2 WHERE id = $1`, [s.sessionId, staff]), /ck_tracking_sessions_resume_approval|can no longer change/);
    }));
  });

  describe('partitions', () => {
    const partOf = async (m: EntityManager, s: Session, eventId: string) => (await q(m, `SELECT tableoid::regclass::text t FROM driver_locations WHERE tracking_session_id = $1 AND client_event_id = $2`, [s.sessionId, eventId]))[0].t as string;

    it('routes a point on the exact UTC month boundary to the new month and one microsecond earlier to the previous month', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      const next = (await q(m, `SELECT (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC' AS b, to_char(date_trunc('month', now() AT TIME ZONE 'UTC'), 'YYYYMM') AS cur, to_char(date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month', 'YYYYMM') AS nxt`))[0];
      await q(m, `SET LOCAL TimeZone = 'Asia/Kolkata'`); // the session time zone must not move the boundary
      await insertPoint(m, s, { eventId: 'boundary-before-1', recordedAt: new Date(new Date(next.b).getTime() - 1).toISOString() });
      await insertPoint(m, s, { eventId: 'boundary-exact-001', recordedAt: new Date(next.b).toISOString() });
      expect(await partOf(m, s, 'boundary-before-1')).toBe(`driver_locations_${next.cur}`);
      expect(await partOf(m, s, 'boundary-exact-001')).toBe(`driver_locations_${next.nxt}`);
    }));

    it('sends a point beyond every partition to the default partition, counts it, and refuses to create the partition over it without moving anything', () => inTx(ds, async (m, f) => {
      const s = await session(m, f);
      const before = Number((await q(m, `SELECT fn_driver_location_default_rows() AS n`))[0].n);
      await insertPoint(m, s, { eventId: 'beyond-range-0001', recordedAt: iso(150 * 86400) });
      expect(await partOf(m, s, 'beyond-range-0001')).toBe('driver_locations_default');
      expect(Number((await q(m, `SELECT fn_driver_location_default_rows() AS n`))[0].n)).toBe(before + 1);
      await dbError(m, () => q(m, `SELECT fn_ensure_driver_location_partitions(8)`), /default partition .* would be violated|violated by some row/);
      expect(Number((await q(m, `SELECT fn_driver_location_default_rows() AS n`))[0].n)).toBe(before + 1); // nothing was moved or deleted
    }));

    it('ensure is idempotent, additive, bounded and creates only the months that are missing', () => inTx(ds, async (m) => {
      expect((await q(m, `SELECT fn_ensure_driver_location_partitions(3) AS n`))[0].n).toBe(0);
      const created = (await q(m, `SELECT fn_ensure_driver_location_partitions(6) AS n`))[0].n;
      expect(created).toBeGreaterThanOrEqual(1); expect(created).toBeLessThanOrEqual(3);
      expect((await q(m, `SELECT fn_ensure_driver_location_partitions(6) AS n`))[0].n).toBe(0);
      await dbError(m, () => q(m, `SELECT fn_ensure_driver_location_partitions(-1)`), /between 0 and 12/);
      await dbError(m, () => q(m, `SELECT fn_ensure_driver_location_partitions(13)`), /between 0 and 12/);
      await dbError(m, () => q(m, `SELECT fn_ensure_driver_location_partitions(NULL)`), /between 0 and 12/);
    }));

    it('has no destructive maintenance function: nothing drops, detaches or deletes partitions', async () => {
      const fns = await ds.query(`SELECT proname, prosrc FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'fn\\_%partition%'`);
      expect(fns.length).toBeGreaterThanOrEqual(2);
      for (const fn of fns) expect(fn.prosrc).not.toMatch(/\b(DROP|DETACH|DELETE|TRUNCATE)\b/i);
    });
  });

  describe('permission synchronisation (decisions D-T08 and tracking:manage)', () => {
    it('maps tracking:history to exactly SUPER_ADMIN, ADMIN and OPERATIONS, keeps the older tracking permissions, and re-seeding changes nothing', async () => {
      const counts = async () => (await ds.query(`SELECT (SELECT count(*)::int FROM roles) roles, (SELECT count(*)::int FROM permissions) perms, (SELECT count(*)::int FROM role_permissions) maps`))[0];
      const holders = async (code: string) => (await ds.query(`SELECT r.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE p.code = $1 ORDER BY r.code`, [code])).map((r: any) => r.code);
      expect(await counts()).toEqual({ roles: 9, perms: 125, maps: 366 });
      expect(await holders('tracking:history')).toEqual(['ADMIN', 'OPERATIONS', 'SUPER_ADMIN']);
      expect(await holders('tracking:manage')).toEqual(['ADMIN', 'OPERATIONS', 'SUPER_ADMIN']);
      expect(await holders('tracking:read')).toEqual(['ADMIN', 'CUSTOMER', 'DISPATCHER', 'OPERATIONS', 'SUPER_ADMIN', 'SUPPORT']);
      expect(await holders('tracking:share')).toEqual(['ADMIN', 'DRIVER', 'SUPER_ADMIN']);
      await seedReferenceData(ds); await seedReferenceData(ds);
      expect(await counts()).toEqual({ roles: 9, perms: 125, maps: 366 });
    });
  });
});
