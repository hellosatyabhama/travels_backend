import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 15 (dispatch, trips, safety): forward-only; no applied migration is touched. Every table involved is empty when this runs.
 *  - trips: pickup-code lifecycle columns (generation, issue, expiry, verification) and the checks that tie a started trip to a verified pickup;
 *  - fn_check_trip_transition: the only legal trip status moves, and a finished trip can no longer change;
 *  - fn_check_trip_assignment: a trip may only point at an assignment of its own booking;
 *  - fn_check_assignment_transition: an assignment cannot leave a closed status (the eligibility trigger still runs first);
 *  - sos_alerts: an acknowledged alert records who and when; one open alert per user and trip.
 */
export class DispatchOperations1796004200000 implements MigrationInterface {
  name = 'DispatchOperations1796004200000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE trips ADD COLUMN pin_generation integer NOT NULL DEFAULT 0, ADD COLUMN pin_issued_at timestamptz, ADD COLUMN pin_expires_at timestamptz, ADD COLUMN pin_verified_at timestamptz`);
    await q.query(`ALTER TABLE trips
      ADD CONSTRAINT ck_trips_pin_generation_nonneg CHECK (pin_generation >= 0),
      ADD CONSTRAINT ck_trips_pin_window CHECK (pin_issued_at IS NULL OR pin_expires_at IS NULL OR pin_expires_at > pin_issued_at),
      ADD CONSTRAINT ck_trips_pin_issued_complete CHECK (start_pin_hash IS NULL OR (pin_issued_at IS NOT NULL AND pin_expires_at IS NOT NULL)),
      ADD CONSTRAINT ck_trips_started_verified CHECK (trip_status NOT IN ('in_progress','completed') OR pin_verified_at IS NOT NULL),
      ADD CONSTRAINT ck_trips_arrived_has_time CHECK (trip_status NOT IN ('driver_arrived','in_progress','completed') OR arrived_at IS NOT NULL)`);
    await q.query(`CREATE FUNCTION fn_check_trip_assignment() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_booking uuid;
BEGIN
  IF NEW.current_assignment_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT booking_id INTO v_booking FROM booking_assignments WHERE id = NEW.current_assignment_id;
  IF v_booking IS DISTINCT FROM NEW.booking_id THEN
    RAISE EXCEPTION 'assignment % does not belong to the booking of trip %', NEW.current_assignment_id, NEW.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`);
    await q.query(`CREATE TRIGGER trg_trips_assignment_booking BEFORE INSERT OR UPDATE OF current_assignment_id, booking_id ON trips FOR EACH ROW EXECUTE FUNCTION fn_check_trip_assignment()`);
    await q.query(`CREATE FUNCTION fn_check_trip_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_ok boolean;
BEGIN
  IF OLD.trip_status IN ('completed', 'cancelled', 'interrupted', 'no_show') THEN
    IF (to_jsonb(NEW) - 'updated_at' - 'version') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at' - 'version') THEN
      RAISE EXCEPTION 'trip % is % and can no longer change', OLD.id, OLD.trip_status USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.trip_status = OLD.trip_status THEN
    RETURN NEW;
  END IF;
  v_ok := CASE OLD.trip_status
    WHEN 'scheduled' THEN NEW.trip_status IN ('driver_assigned', 'cancelled')
    WHEN 'driver_assigned' THEN NEW.trip_status IN ('scheduled', 'driver_accepted', 'cancelled')
    WHEN 'driver_accepted' THEN NEW.trip_status IN ('scheduled', 'driver_assigned', 'driver_en_route', 'cancelled')
    WHEN 'driver_en_route' THEN NEW.trip_status IN ('scheduled', 'driver_assigned', 'driver_arrived', 'cancelled')
    WHEN 'driver_arrived' THEN NEW.trip_status IN ('scheduled', 'driver_assigned', 'in_progress', 'cancelled', 'no_show')
    WHEN 'in_progress' THEN NEW.trip_status IN ('completed', 'interrupted')
    ELSE false
  END;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'trip % cannot move from % to %', OLD.id, OLD.trip_status, NEW.trip_status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`);
    await q.query(`CREATE TRIGGER trg_trips_transition BEFORE UPDATE ON trips FOR EACH ROW EXECUTE FUNCTION fn_check_trip_transition()`);
    await q.query(`CREATE FUNCTION fn_check_assignment_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;
  IF NOT (CASE OLD.status
            WHEN 'offered' THEN NEW.status IN ('accepted', 'rejected', 'expired', 'withdrawn', 'replaced')
            WHEN 'accepted' THEN NEW.status IN ('completed', 'withdrawn', 'replaced')
            ELSE false
          END) THEN
    RAISE EXCEPTION 'assignment % cannot move from % to %', OLD.id, OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`);
    await q.query(`CREATE TRIGGER trg_booking_assignments_transition BEFORE UPDATE OF status ON booking_assignments FOR EACH ROW EXECUTE FUNCTION fn_check_assignment_transition()`);
    await q.query(`ALTER TABLE sos_alerts ADD CONSTRAINT ck_sos_alerts_ack_complete CHECK (status = 'triggered' OR (acknowledged_by IS NOT NULL AND acknowledged_at IS NOT NULL))`);
    await q.query(`CREATE UNIQUE INDEX uq_sos_alerts_one_open_per_user_trip ON sos_alerts (user_id, COALESCE(trip_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE status IN ('triggered','acknowledged')`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS uq_sos_alerts_one_open_per_user_trip`);
    await q.query(`ALTER TABLE sos_alerts DROP CONSTRAINT IF EXISTS ck_sos_alerts_ack_complete`);
    await q.query(`DROP TRIGGER IF EXISTS trg_booking_assignments_transition ON booking_assignments`);
    await q.query(`DROP FUNCTION IF EXISTS fn_check_assignment_transition()`);
    await q.query(`DROP TRIGGER IF EXISTS trg_trips_transition ON trips`);
    await q.query(`DROP FUNCTION IF EXISTS fn_check_trip_transition()`);
    await q.query(`DROP TRIGGER IF EXISTS trg_trips_assignment_booking ON trips`);
    await q.query(`DROP FUNCTION IF EXISTS fn_check_trip_assignment()`);
    await q.query(`ALTER TABLE trips DROP CONSTRAINT IF EXISTS ck_trips_arrived_has_time, DROP CONSTRAINT IF EXISTS ck_trips_started_verified, DROP CONSTRAINT IF EXISTS ck_trips_pin_issued_complete, DROP CONSTRAINT IF EXISTS ck_trips_pin_window, DROP CONSTRAINT IF EXISTS ck_trips_pin_generation_nonneg`);
    await q.query(`ALTER TABLE trips DROP COLUMN IF EXISTS pin_verified_at, DROP COLUMN IF EXISTS pin_expires_at, DROP COLUMN IF EXISTS pin_issued_at, DROP COLUMN IF EXISTS pin_generation`);
  }
}
