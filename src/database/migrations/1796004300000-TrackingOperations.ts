import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 16.2 (tracking): forward-only; no applied migration is touched.
 *  - tracking_sessions: bound to the accepted assignment, vehicle and consent evidence (the existing legal_documents / consent_records), with an auditable end reason;
 *    one active session per trip AND per driver; guard and transition triggers; fn_end_tracking_sessions (ends sessions and clears the latest row in one statement);
 *  - driver_locations: provenance (assignment, vehicle), client event identity (strict per-session uniqueness enforced by trigger because a partitioned unique index
 *    must include the partition key), client sequence, altitude, source, quality flags, non-empty point check (the coordinate range check already existed), composite FK to the session binding;
 *  - driver_location_latest: bound to its session, ordered upsert (fn_upsert_driver_location_latest); one row per driver (the primary key; a second unique index on the session was rejected because a non-arbiter unique index turns concurrent first upserts into duplicate-key errors);
 *  - partition maintenance foundation (ensure N months ahead, default-partition row count): additive only, nothing is moved, detached or dropped.
 * Prerequisite: the three tracking tables are EMPTY (verified on the development database; to be verified on the VPS before deployment). The revert is refused when they hold rows.
 */
export class TrackingOperations1796004300000 implements MigrationInterface {
  name = 'TrackingOperations1796004300000';

  public async up(q: QueryRunner): Promise<void> {
    // Prerequisite, not a data fix: provenance (assignment, vehicle, consent evidence, event identity) cannot be invented for existing rows.
    for (const t of ['tracking_sessions', 'driver_locations', 'driver_location_latest']) {
      const n = Number((await q.query(`SELECT count(*) AS n FROM ${t}`))[0].n);
      if (n > 0) {
        throw new Error(`Migration 43 needs ${t} to be empty (found ${n} rows). Archive or review the rows first; no provenance is fabricated.`);
      }
    }
    await q.query(`ALTER TABLE tracking_sessions ADD COLUMN assignment_id uuid NOT NULL, ADD COLUMN vehicle_id uuid NOT NULL, ADD COLUMN legal_document_id uuid NOT NULL, ADD COLUMN consent_record_id uuid NOT NULL, ADD COLUMN resumed_from_session_id uuid, ADD COLUMN ended_reason text, ADD COLUMN ended_note varchar(500), ADD COLUMN ended_by uuid, ADD COLUMN resume_approved_at timestamptz, ADD COLUMN resume_approved_by uuid`);
    await q.query(`ALTER TABLE tracking_sessions
      ADD CONSTRAINT fk_tracking_sessions_assignment_id FOREIGN KEY (assignment_id) REFERENCES booking_assignments (id) ON DELETE RESTRICT,
      ADD CONSTRAINT fk_tracking_sessions_vehicle_id FOREIGN KEY (vehicle_id) REFERENCES vehicles (id) ON DELETE RESTRICT,
      ADD CONSTRAINT fk_tracking_sessions_legal_document_id FOREIGN KEY (legal_document_id) REFERENCES legal_documents (id) ON DELETE RESTRICT,
      ADD CONSTRAINT fk_tracking_sessions_consent_record_id FOREIGN KEY (consent_record_id) REFERENCES consent_records (id) ON DELETE RESTRICT,
      ADD CONSTRAINT fk_tracking_sessions_resumed_from_session_id FOREIGN KEY (resumed_from_session_id) REFERENCES tracking_sessions (id) ON DELETE RESTRICT,
      ADD CONSTRAINT fk_tracking_sessions_ended_by FOREIGN KEY (ended_by) REFERENCES users (id) ON DELETE SET NULL,
      ADD CONSTRAINT fk_tracking_sessions_resume_approved_by FOREIGN KEY (resume_approved_by) REFERENCES users (id) ON DELETE SET NULL,
      ADD CONSTRAINT ck_tracking_sessions_ended_reason CHECK (ended_reason IN ('privacy_stop', 'consent_withdrawn', 'trip_completed', 'trip_cancelled', 'trip_interrupted', 'trip_no_show', 'assignment_withdrawn', 'assignment_replaced', 'booking_cancelled', 'booking_rescheduled', 'session_revoked', 'operator_closed')),
      ADD CONSTRAINT ck_tracking_sessions_ended_consistent CHECK ((status = 'ended') = (ended_at IS NOT NULL AND ended_reason IS NOT NULL)),
      ADD CONSTRAINT ck_tracking_sessions_ended_note_required CHECK (ended_reason IS NULL OR ended_reason NOT IN ('privacy_stop','consent_withdrawn','operator_closed') OR ended_note IS NOT NULL),
      ADD CONSTRAINT ck_tracking_sessions_resume_approval CHECK ((resume_approved_at IS NULL OR COALESCE(ended_reason, '') = 'privacy_stop') AND (resume_approved_by IS NULL OR resume_approved_at IS NOT NULL)),
      ADD CONSTRAINT ck_tracking_sessions_no_self_resume CHECK (resumed_from_session_id IS NULL OR resumed_from_session_id <> id)`);
    await q.query(`CREATE UNIQUE INDEX uq_tracking_sessions_one_active_per_driver ON tracking_sessions (driver_id) WHERE status = 'active'`);
    await q.query(`CREATE UNIQUE INDEX uq_tracking_sessions_binding ON tracking_sessions (id, trip_id, driver_id, assignment_id, vehicle_id)`);
    await q.query(`CREATE INDEX ix_tracking_sessions_assignment_id_fk ON tracking_sessions (assignment_id)`);
    await q.query(`CREATE INDEX ix_tracking_sessions_vehicle_id_fk ON tracking_sessions (vehicle_id)`);
    await q.query(`CREATE INDEX ix_tracking_sessions_legal_document_id_fk ON tracking_sessions (legal_document_id)`);
    await q.query(`CREATE INDEX ix_tracking_sessions_consent_record_id_fk ON tracking_sessions (consent_record_id)`);
    await q.query(`CREATE INDEX ix_tracking_sessions_resumed_from_session_id_fk ON tracking_sessions (resumed_from_session_id)`);
    await q.query(`CREATE INDEX ix_tracking_sessions_ended_by_fk ON tracking_sessions (ended_by)`);
    await q.query(`CREATE INDEX ix_tracking_sessions_resume_approved_by_fk ON tracking_sessions (resume_approved_by)`);
    await q.query(`CREATE FUNCTION fn_check_tracking_session() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_asg record;
  v_trip record;
  v_user uuid;
  v_cons record;
  v_doc record;
  v_booking uuid;
BEGIN
  -- Lock order of docs/dispatch/lock-order.md: driver (5) -> booking (7) -> assignment (8) -> trip (9); the session row is last (11).
  PERFORM 1 FROM driver_profiles d WHERE d.id = NEW.driver_id FOR KEY SHARE;
  SELECT a.booking_id INTO v_booking FROM booking_assignments a WHERE a.id = NEW.assignment_id;
  IF FOUND THEN
    PERFORM 1 FROM bookings b WHERE b.id = v_booking FOR SHARE;
  END IF;
  SELECT a.booking_id, a.driver_id, a.vehicle_id, a.status INTO v_asg FROM booking_assignments a WHERE a.id = NEW.assignment_id FOR SHARE;
  IF NOT FOUND OR v_asg.driver_id <> NEW.driver_id OR v_asg.vehicle_id <> NEW.vehicle_id THEN
    RAISE EXCEPTION 'tracking session % does not match the driver and vehicle of its assignment', NEW.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF v_asg.status <> 'accepted' THEN
    RAISE EXCEPTION 'tracking session % needs an accepted assignment (it is %)', NEW.id, v_asg.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT t.booking_id, t.trip_status, t.current_assignment_id INTO v_trip FROM trips t WHERE t.id = NEW.trip_id FOR SHARE;
  IF NOT FOUND OR v_trip.booking_id <> v_asg.booking_id OR v_trip.current_assignment_id IS DISTINCT FROM NEW.assignment_id THEN
    RAISE EXCEPTION 'tracking session % does not match the current assignment of its trip', NEW.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status = 'active' AND v_trip.trip_status NOT IN ('driver_en_route', 'driver_arrived', 'in_progress') THEN
    RAISE EXCEPTION 'trip % is % and cannot be tracked', NEW.trip_id, v_trip.trip_status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT user_id INTO v_user FROM driver_profiles WHERE id = NEW.driver_id;
  SELECT c.user_id, c.legal_document_id, c.action, c.occurred_at INTO v_cons FROM consent_records c WHERE c.id = NEW.consent_record_id;
  IF NOT FOUND OR v_cons.user_id IS DISTINCT FROM v_user OR v_cons.legal_document_id <> NEW.legal_document_id OR v_cons.action <> 'granted' THEN
    RAISE EXCEPTION 'tracking session % needs a grant of the named notice by the driver', NEW.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM consent_records w WHERE w.user_id = v_cons.user_id AND w.legal_document_id = v_cons.legal_document_id AND w.action = 'withdrawn' AND w.occurred_at >= v_cons.occurred_at) THEN
    RAISE EXCEPTION 'tracking session % rests on a consent that was withdrawn', NEW.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT d.doc_type, d.status, d.effective_from, d.effective_until INTO v_doc FROM legal_documents d WHERE d.id = NEW.legal_document_id;
  IF NOT FOUND OR v_doc.doc_type <> 'location_consent' OR v_doc.status <> 'published' OR v_doc.effective_from > now() OR (v_doc.effective_until IS NOT NULL AND v_doc.effective_until <= now()) THEN
    RAISE EXCEPTION 'tracking session % needs a published, effective location consent notice', NEW.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM tracking_sessions p WHERE p.trip_id = NEW.trip_id AND p.driver_id = NEW.driver_id AND p.assignment_id = NEW.assignment_id AND p.ended_reason = 'privacy_stop' AND p.resume_approved_at IS NULL) THEN
    RAISE EXCEPTION 'tracking on trip % was stopped for privacy and needs operations approval before it can resume', NEW.trip_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`);
    await q.query(`CREATE TRIGGER trg_tracking_sessions_guard BEFORE INSERT ON tracking_sessions FOR EACH ROW EXECUTE FUNCTION fn_check_tracking_session()`);
    await q.query(`CREATE FUNCTION fn_check_tracking_session_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.trip_id <> OLD.trip_id OR NEW.driver_id <> OLD.driver_id OR NEW.assignment_id <> OLD.assignment_id OR NEW.vehicle_id <> OLD.vehicle_id
     OR NEW.legal_document_id <> OLD.legal_document_id OR NEW.consent_record_id <> OLD.consent_record_id OR NEW.consent_given_at <> OLD.consent_given_at
     OR NEW.started_at <> OLD.started_at OR NEW.resumed_from_session_id IS DISTINCT FROM OLD.resumed_from_session_id THEN
    RAISE EXCEPTION 'the binding of tracking session % can never change', OLD.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status = 'ended' THEN
    IF (to_jsonb(NEW) - 'updated_at' - 'resume_approved_at' - 'resume_approved_by') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at' - 'resume_approved_at' - 'resume_approved_by') THEN
      RAISE EXCEPTION 'tracking session % has ended and can no longer change', OLD.id USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF NEW.resume_approved_at IS DISTINCT FROM OLD.resume_approved_at AND (OLD.resume_approved_at IS NOT NULL OR OLD.ended_reason IS DISTINCT FROM 'privacy_stop') THEN
      RAISE EXCEPTION 'tracking session % has ended and can no longer change', OLD.id USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;
  IF NOT (CASE OLD.status WHEN 'active' THEN NEW.status IN ('paused', 'ended') WHEN 'paused' THEN NEW.status IN ('active', 'ended') ELSE false END) THEN
    RAISE EXCEPTION 'tracking session % cannot move from % to %', OLD.id, OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`);
    await q.query(`CREATE TRIGGER trg_tracking_sessions_transition BEFORE UPDATE ON tracking_sessions FOR EACH ROW EXECUTE FUNCTION fn_check_tracking_session_transition()`);
    await q.query(`ALTER TABLE driver_locations ADD COLUMN assignment_id uuid NOT NULL, ADD COLUMN vehicle_id uuid NOT NULL, ADD COLUMN client_event_id varchar(64) NOT NULL, ADD COLUMN client_sequence bigint NOT NULL, ADD COLUMN altitude_m numeric(8,2), ADD COLUMN source text NOT NULL DEFAULT 'unknown', ADD COLUMN quality_flags text[] NOT NULL DEFAULT '{}'::text[]`);
    await q.query(`ALTER TABLE driver_locations ALTER COLUMN trip_id SET NOT NULL, ALTER COLUMN tracking_session_id SET NOT NULL`);
    await q.query(`ALTER TABLE driver_locations
      ADD CONSTRAINT ck_driver_locations_client_sequence_nonneg CHECK (client_sequence >= 0),
      ADD CONSTRAINT ck_driver_locations_source CHECK (source IN ('gps', 'fused', 'network', 'unknown')),
      ADD CONSTRAINT ck_driver_locations_altitude_range CHECK (altitude_m IS NULL OR altitude_m BETWEEN -500 AND 20000),
      ADD CONSTRAINT ck_driver_locations_event_id_format CHECK (client_event_id ~ '^[A-Za-z0-9_-]{8,64}$'),
      ADD CONSTRAINT ck_driver_locations_location_not_empty CHECK (NOT ST_IsEmpty(location))`);
    await q.query(`ALTER TABLE driver_locations ADD CONSTRAINT fk_driver_locations_session_binding FOREIGN KEY (tracking_session_id, trip_id, driver_id, assignment_id, vehicle_id) REFERENCES tracking_sessions (id, trip_id, driver_id, assignment_id, vehicle_id)`);
    await q.query(`DROP INDEX ix_driver_locations_tracking_session_id_fk`);
    await q.query(`CREATE INDEX ix_driver_locations_session_event ON driver_locations (tracking_session_id, client_event_id)`);
    await q.query(`CREATE FUNCTION fn_check_driver_location_event() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_s record;
BEGIN
  -- Take what the foreign keys would take later, in lock-order.md order (driver, trip), BEFORE the session row, so an ingestion insert can never
  -- hold the session and then wait for a trip that a lifecycle transaction holds FOR UPDATE while that transaction waits for the session.
  PERFORM 1 FROM driver_profiles d WHERE d.id = NEW.driver_id FOR KEY SHARE;
  PERFORM 1 FROM trips t WHERE t.id = NEW.trip_id FOR KEY SHARE;
  SELECT s.status, s.started_at, s.ended_at INTO v_s FROM tracking_sessions s WHERE s.id = NEW.tracking_session_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unknown tracking session' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.recorded_at < v_s.started_at THEN
    RAISE EXCEPTION 'a location event cannot predate its tracking session' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF v_s.status <> 'active' THEN
    RAISE EXCEPTION 'the tracking session is not active for this location event' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('tracking-event:' || NEW.tracking_session_id::text || ':' || NEW.client_event_id, 0));
  IF EXISTS (SELECT 1 FROM driver_locations d WHERE d.tracking_session_id = NEW.tracking_session_id AND d.client_event_id = NEW.client_event_id) THEN
    RAISE EXCEPTION 'location event % is already recorded for this tracking session', NEW.client_event_id USING ERRCODE = 'unique_violation', CONSTRAINT = 'uq_driver_locations_session_event';
  END IF;
  RETURN NEW;
END
$$`);
    await q.query(`CREATE TRIGGER trg_driver_locations_event_guard BEFORE INSERT ON driver_locations FOR EACH ROW EXECUTE FUNCTION fn_check_driver_location_event()`);
    await q.query(`CREATE FUNCTION fn_ensure_driver_location_partitions(p_months_ahead integer) RETURNS integer LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_created integer := 0;
  v_g integer;
  v_month date;
BEGIN
  IF p_months_ahead IS NULL OR p_months_ahead < 0 OR p_months_ahead > 12 THEN
    RAISE EXCEPTION 'months ahead must be between 0 and 12' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM set_config('lock_timeout', '5s', true);
  PERFORM pg_advisory_xact_lock(hashtextextended('driver_locations-partition-maintenance', 0));
  FOR v_g IN 0..p_months_ahead LOOP
    v_month := (date_trunc('month', now() AT TIME ZONE 'UTC') + (v_g || ' month')::interval)::date;
    IF to_regclass('driver_locations_' || to_char(v_month, 'YYYYMM')) IS NULL THEN
      PERFORM fn_create_driver_location_partition(v_month);
      v_created := v_created + 1;
    END IF;
  END LOOP;
  RETURN v_created;
END
$$`);
    await q.query(`CREATE FUNCTION fn_driver_location_default_rows() RETURNS bigint LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$ SELECT count(*) FROM driver_locations_default $$`);
    await q.query(`ALTER TABLE driver_location_latest ADD COLUMN tracking_session_id uuid NOT NULL, ADD COLUMN assignment_id uuid NOT NULL, ADD COLUMN vehicle_id uuid NOT NULL, ADD COLUMN event_id uuid NOT NULL, ADD COLUMN client_sequence bigint NOT NULL`);
    await q.query(`ALTER TABLE driver_location_latest ALTER COLUMN trip_id SET NOT NULL`);
    await q.query(`ALTER TABLE driver_location_latest
      ADD CONSTRAINT fk_driver_location_latest_tracking_session_id FOREIGN KEY (tracking_session_id) REFERENCES tracking_sessions (id) ON DELETE RESTRICT,
      ADD CONSTRAINT ck_driver_location_latest_client_sequence_nonneg CHECK (client_sequence >= 0),
      ADD CONSTRAINT ck_driver_location_latest_location_not_empty CHECK (NOT ST_IsEmpty(location))`);
    await q.query(`CREATE INDEX ix_driver_location_latest_tracking_session_id_fk ON driver_location_latest (tracking_session_id)`);
    await q.query(`ALTER TABLE driver_location_latest ADD CONSTRAINT fk_driver_location_latest_session_binding FOREIGN KEY (tracking_session_id, trip_id, driver_id, assignment_id, vehicle_id) REFERENCES tracking_sessions (id, trip_id, driver_id, assignment_id, vehicle_id)`);
    await q.query(`CREATE FUNCTION fn_upsert_driver_location_latest(p_driver uuid, p_trip uuid, p_session uuid, p_assignment uuid, p_vehicle uuid, p_event uuid, p_sequence bigint, p_location geometry, p_accuracy numeric, p_speed numeric, p_heading numeric, p_recorded timestamptz, p_received timestamptz) RETURNS boolean LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_n integer;
BEGIN
  PERFORM 1 FROM driver_profiles d WHERE d.id = p_driver FOR KEY SHARE;
  PERFORM 1 FROM trips t WHERE t.id = p_trip FOR KEY SHARE;
  PERFORM 1 FROM tracking_sessions s WHERE s.id = p_session AND s.status = 'active' FOR SHARE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  INSERT INTO driver_location_latest AS l (driver_id, trip_id, tracking_session_id, assignment_id, vehicle_id, event_id, client_sequence, location, accuracy_m, speed_mps, heading_deg, recorded_at, received_at)
  VALUES (p_driver, p_trip, p_session, p_assignment, p_vehicle, p_event, p_sequence, p_location, p_accuracy, p_speed, p_heading, p_recorded, p_received)
  ON CONFLICT (driver_id) DO UPDATE SET trip_id = EXCLUDED.trip_id, tracking_session_id = EXCLUDED.tracking_session_id, assignment_id = EXCLUDED.assignment_id, vehicle_id = EXCLUDED.vehicle_id,
    event_id = EXCLUDED.event_id, client_sequence = EXCLUDED.client_sequence, location = EXCLUDED.location, accuracy_m = EXCLUDED.accuracy_m, speed_mps = EXCLUDED.speed_mps,
    heading_deg = EXCLUDED.heading_deg, recorded_at = EXCLUDED.recorded_at, received_at = EXCLUDED.received_at
  WHERE (l.tracking_session_id = EXCLUDED.tracking_session_id AND (EXCLUDED.recorded_at, EXCLUDED.client_sequence, EXCLUDED.event_id) > (l.recorded_at, l.client_sequence, l.event_id))
     OR (l.tracking_session_id <> EXCLUDED.tracking_session_id
         AND (SELECT s1.started_at FROM tracking_sessions s1 WHERE s1.id = EXCLUDED.tracking_session_id) > (SELECT s2.started_at FROM tracking_sessions s2 WHERE s2.id = l.tracking_session_id));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END
$$`);
    await q.query(`CREATE FUNCTION fn_end_tracking_sessions(p_trip_id uuid, p_reason text, p_actor uuid, p_note text) RETURNS integer LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_n integer;
BEGIN
  -- Lock order of docs/dispatch/lock-order.md: the trip row (9) before the session row (11), whoever calls this.
  PERFORM 1 FROM trips t WHERE t.id = p_trip_id FOR UPDATE;
  WITH ended AS (
    UPDATE tracking_sessions SET status = 'ended', ended_at = clock_timestamp(), ended_reason = p_reason, ended_by = p_actor, ended_note = p_note
     WHERE trip_id = p_trip_id AND status IN ('active', 'paused') RETURNING id
  ), gone AS (
    DELETE FROM driver_location_latest l USING ended e WHERE l.tracking_session_id = e.id RETURNING 1
  )
  -- NOTIFY is delivered only when this transaction COMMITS: listeners (the socket gateway) learn of the end after, never before, it is durable.
  -- The payload holds identifiers and the reason only, never a position.
  SELECT count(*) INTO v_n FROM (SELECT pg_notify('tracking_session_ended', jsonb_build_object('sessionId', e.id, 'tripId', p_trip_id, 'reason', p_reason)::text) FROM ended e) n;
  RETURN v_n;
END
$$`);
    await q.query(`CREATE FUNCTION fn_end_tracking_on_trip_change() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- Tracking authority exists only while the trip is in the window with the SAME assignment; anything else ends it in the same transaction as the change.
  IF NEW.trip_status NOT IN ('driver_en_route', 'driver_arrived', 'in_progress') OR NEW.current_assignment_id IS DISTINCT FROM OLD.current_assignment_id THEN
    PERFORM fn_end_tracking_sessions(NEW.id, CASE NEW.trip_status WHEN 'completed' THEN 'trip_completed' WHEN 'cancelled' THEN 'trip_cancelled' WHEN 'interrupted' THEN 'trip_interrupted' WHEN 'no_show' THEN 'trip_no_show' ELSE 'assignment_replaced' END, NULL, NULL);
  END IF;
  RETURN NULL;
END
$$`);
    await q.query(`CREATE TRIGGER trg_trips_end_tracking AFTER UPDATE OF trip_status, current_assignment_id ON trips FOR EACH ROW WHEN (OLD.trip_status IS DISTINCT FROM NEW.trip_status OR OLD.current_assignment_id IS DISTINCT FROM NEW.current_assignment_id) EXECUTE FUNCTION fn_end_tracking_on_trip_change()`);
    await q.query(`CREATE FUNCTION fn_end_tracking_on_assignment_change() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_trip uuid;
BEGIN
  FOR v_trip IN SELECT DISTINCT s.trip_id FROM tracking_sessions s WHERE s.assignment_id = NEW.id AND s.status IN ('active', 'paused') LOOP
    PERFORM fn_end_tracking_sessions(v_trip, CASE NEW.status WHEN 'replaced' THEN 'assignment_replaced' WHEN 'completed' THEN 'trip_completed' ELSE 'assignment_withdrawn' END, NULL, NULL);
  END LOOP;
  RETURN NULL;
END
$$`);
    await q.query(`CREATE TRIGGER trg_booking_assignments_end_tracking AFTER UPDATE OF status ON booking_assignments FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status <> 'accepted') EXECUTE FUNCTION fn_end_tracking_on_assignment_change()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    // Not lossless: dropping the provenance columns would orphan any collected tracking data, so the revert refuses unless the tracking tables are empty.
    for (const t of ['tracking_sessions', 'driver_locations', 'driver_location_latest']) {
      const n = Number((await q.query(`SELECT count(*) AS n FROM ${t}`))[0].n);
      if (n > 0) {
        throw new Error(`Reverting migration 43 would discard provenance for ${n} rows in ${t}. Archive them first; the revert refuses to run.`);
      }
    }
    await q.query(`DROP TRIGGER trg_booking_assignments_end_tracking ON booking_assignments`);
    await q.query(`DROP FUNCTION fn_end_tracking_on_assignment_change()`);
    await q.query(`DROP TRIGGER trg_trips_end_tracking ON trips`);
    await q.query(`DROP FUNCTION fn_end_tracking_on_trip_change()`);
    await q.query(`DROP FUNCTION fn_end_tracking_sessions(uuid, text, uuid, text)`);
    await q.query(`DROP FUNCTION fn_upsert_driver_location_latest(uuid, uuid, uuid, uuid, uuid, uuid, bigint, geometry, numeric, numeric, numeric, timestamptz, timestamptz)`);
    await q.query(`ALTER TABLE driver_location_latest DROP CONSTRAINT fk_driver_location_latest_session_binding, DROP CONSTRAINT ck_driver_location_latest_location_not_empty`);
    await q.query(`DROP INDEX ix_driver_location_latest_tracking_session_id_fk`);
    await q.query(`ALTER TABLE driver_location_latest DROP COLUMN tracking_session_id, DROP COLUMN assignment_id, DROP COLUMN vehicle_id, DROP COLUMN event_id, DROP COLUMN client_sequence, ALTER COLUMN trip_id DROP NOT NULL`);
    await q.query(`DROP FUNCTION fn_driver_location_default_rows()`);
    await q.query(`DROP FUNCTION fn_ensure_driver_location_partitions(integer)`);
    await q.query(`DROP TRIGGER trg_driver_locations_event_guard ON driver_locations`);
    await q.query(`DROP FUNCTION fn_check_driver_location_event()`);
    await q.query(`DROP INDEX ix_driver_locations_session_event`);
    await q.query(`ALTER TABLE driver_locations DROP CONSTRAINT fk_driver_locations_session_binding, DROP CONSTRAINT ck_driver_locations_location_not_empty`);
    await q.query(`ALTER TABLE driver_locations DROP COLUMN assignment_id, DROP COLUMN vehicle_id, DROP COLUMN client_event_id, DROP COLUMN client_sequence, DROP COLUMN altitude_m, DROP COLUMN source, DROP COLUMN quality_flags, ALTER COLUMN trip_id DROP NOT NULL, ALTER COLUMN tracking_session_id DROP NOT NULL`);
    await q.query(`CREATE INDEX ix_driver_locations_tracking_session_id_fk ON driver_locations (tracking_session_id)`);
    await q.query(`DROP TRIGGER trg_tracking_sessions_transition ON tracking_sessions`);
    await q.query(`DROP FUNCTION fn_check_tracking_session_transition()`);
    await q.query(`DROP TRIGGER trg_tracking_sessions_guard ON tracking_sessions`);
    await q.query(`DROP FUNCTION fn_check_tracking_session()`);
    await q.query(`ALTER TABLE tracking_sessions DROP CONSTRAINT ck_tracking_sessions_resume_approval, DROP CONSTRAINT ck_tracking_sessions_ended_consistent, DROP CONSTRAINT ck_tracking_sessions_ended_note_required, DROP CONSTRAINT ck_tracking_sessions_no_self_resume, DROP CONSTRAINT ck_tracking_sessions_ended_reason`);
    await q.query(`DROP INDEX uq_tracking_sessions_binding`);
    await q.query(`DROP INDEX uq_tracking_sessions_one_active_per_driver`);
    await q.query(`ALTER TABLE tracking_sessions DROP COLUMN assignment_id, DROP COLUMN vehicle_id, DROP COLUMN legal_document_id, DROP COLUMN consent_record_id, DROP COLUMN resumed_from_session_id, DROP COLUMN ended_reason, DROP COLUMN ended_note, DROP COLUMN resume_approved_by, DROP COLUMN resume_approved_at, DROP COLUMN ended_by`);
  }
}
