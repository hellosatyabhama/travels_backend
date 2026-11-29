// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.10)
import { MigrationInterface, QueryRunner } from 'typeorm';

export class DispatchTripsTracking1796001100000 implements MigrationInterface {
  name = 'DispatchTripsTracking1796001100000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE dispatch_requests (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        priority SMALLINT NOT NULL DEFAULT 0,
        due_by TIMESTAMPTZ,
        requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        closed_at TIMESTAMPTZ,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_dispatch_requests PRIMARY KEY (id),
        CONSTRAINT fk_dispatch_requests_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT ck_dispatch_requests_status CHECK (status IN ('open', 'assigned', 'cancelled', 'escalated')),
        CONSTRAINT ck_dispatch_requests_priority_nonneg CHECK (priority >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_dispatch_requests_one_open_per_booking ON dispatch_requests (booking_id) WHERE status IN ('open','escalated')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_dispatch_requests_queue ON dispatch_requests (priority DESC, due_by) WHERE status IN ('open','escalated')
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_dispatch_requests_updated_at BEFORE UPDATE ON dispatch_requests FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE dispatch_requests IS 'TRANSACTIONAL: Work item asking operations to assign a driver and vehicle to a confirmed booking.'
    `);
    await queryRunner.query(`
      CREATE TABLE dispatch_attempts (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        dispatch_request_id UUID NOT NULL,
        attempted_by UUID,
        candidate_driver_id UUID,
        candidate_vehicle_id UUID,
        outcome TEXT NOT NULL,
        reason TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_dispatch_attempts PRIMARY KEY (id),
        CONSTRAINT fk_dispatch_attempts_dispatch_request_id FOREIGN KEY (dispatch_request_id) REFERENCES dispatch_requests (id) ON DELETE RESTRICT,
        CONSTRAINT fk_dispatch_attempts_attempted_by FOREIGN KEY (attempted_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_dispatch_attempts_candidate_driver_id FOREIGN KEY (candidate_driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_dispatch_attempts_candidate_vehicle_id FOREIGN KEY (candidate_vehicle_id) REFERENCES vehicles (id) ON DELETE RESTRICT,
        CONSTRAINT ck_dispatch_attempts_outcome CHECK (outcome IN ('offered', 'accepted', 'rejected', 'expired', 'withdrawn', 'failed'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_dispatch_attempts_request_time ON dispatch_attempts (dispatch_request_id, occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_dispatch_attempts_attempted_by_fk ON dispatch_attempts (attempted_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_dispatch_attempts_candidate_driver_id_fk ON dispatch_attempts (candidate_driver_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_dispatch_attempts_candidate_vehicle_id_fk ON dispatch_attempts (candidate_vehicle_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_dispatch_attempts_append_only BEFORE UPDATE OR DELETE ON dispatch_attempts FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE dispatch_attempts IS 'HISTORICAL: Append-only log of offers/attempts made while dispatching.'
    `);
    await queryRunner.query(`
      CREATE TABLE booking_assignments (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        dispatch_request_id UUID,
        driver_id UUID NOT NULL,
        vehicle_id UUID NOT NULL,
        assigned_by UUID NOT NULL,
        assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        status TEXT NOT NULL DEFAULT 'offered',
        respond_by TIMESTAMPTZ,
        responded_at TIMESTAMPTZ,
        rejection_reason TEXT,
        replaced_by_assignment_id UUID,
        reassignment_reason TEXT,
        starts_at TIMESTAMPTZ NOT NULL,
        ends_at TIMESTAMPTZ NOT NULL,
        period TSTZRANGE GENERATED ALWAYS AS (tstzrange(starts_at,ends_at,'[)')) STORED,
        driver_block_id UUID,
        vehicle_block_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_booking_assignments PRIMARY KEY (id),
        CONSTRAINT fk_booking_assignments_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_assignments_dispatch_request_id FOREIGN KEY (dispatch_request_id) REFERENCES dispatch_requests (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_assignments_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_assignments_vehicle_id FOREIGN KEY (vehicle_id) REFERENCES vehicles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_assignments_assigned_by FOREIGN KEY (assigned_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_assignments_replaced_by_assignment_id FOREIGN KEY (replaced_by_assignment_id) REFERENCES booking_assignments (id) ON DELETE SET NULL,
        CONSTRAINT fk_booking_assignments_driver_block_id FOREIGN KEY (driver_block_id) REFERENCES availability_blocks (id) ON DELETE SET NULL,
        CONSTRAINT fk_booking_assignments_vehicle_block_id FOREIGN KEY (vehicle_block_id) REFERENCES availability_blocks (id) ON DELETE SET NULL,
        CONSTRAINT ck_booking_assignments_status CHECK (status IN ('offered', 'accepted', 'rejected', 'expired', 'withdrawn', 'completed', 'replaced')),
        CONSTRAINT ck_booking_assignments_window_order CHECK (ends_at > starts_at),
        CONSTRAINT ck_booking_assignments_response_recorded CHECK (status NOT IN ('accepted','rejected') OR responded_at IS NOT NULL),
        CONSTRAINT ck_booking_assignments_rejection_has_reason CHECK (status <> 'rejected' OR rejection_reason IS NOT NULL),
        CONSTRAINT ex_booking_assignments_driver_no_overlap EXCLUDE USING gist (driver_id WITH =, period WITH &&) WHERE (status IN ('offered','accepted')),
        CONSTRAINT ex_booking_assignments_vehicle_no_overlap EXCLUDE USING gist (vehicle_id WITH =, period WITH &&) WHERE (status IN ('offered','accepted'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_booking_assignments_one_live_per_booking ON booking_assignments (booking_id) WHERE status IN ('offered','accepted')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_assignments_booking_time ON booking_assignments (booking_id, assigned_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_assignments_driver_live ON booking_assignments (driver_id, starts_at) WHERE status IN ('offered','accepted')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_assignments_vehicle_live ON booking_assignments (vehicle_id, starts_at) WHERE status IN ('offered','accepted')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_assignments_offer_expiry ON booking_assignments (respond_by) WHERE status = 'offered' AND respond_by IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_assignments_dispatch_request_id_fk ON booking_assignments (dispatch_request_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_assignments_assigned_by_fk ON booking_assignments (assigned_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_assignments_replaced_by_assignment_id_fk ON booking_assignments (replaced_by_assignment_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_assignments_driver_block_id_fk ON booking_assignments (driver_block_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_assignments_vehicle_block_id_fk ON booking_assignments (vehicle_block_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_assignments_updated_at BEFORE UPDATE ON booking_assignments FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE booking_assignments IS 'TRANSACTIONAL: Driver+vehicle assignment history per booking. Overlapping active assignments are impossible per driver and per vehicle.'
    `);
    await queryRunner.query(`
      CREATE TABLE assignment_status_history (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        assignment_id UUID NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        actor_type TEXT NOT NULL,
        actor_user_id UUID,
        reason TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_assignment_status_history PRIMARY KEY (id),
        CONSTRAINT fk_assignment_status_history_assignment_id FOREIGN KEY (assignment_id) REFERENCES booking_assignments (id) ON DELETE RESTRICT,
        CONSTRAINT fk_assignment_status_history_actor_user_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_assignment_status_history_actor_type CHECK (actor_type IN ('customer', 'driver', 'staff', 'system', 'provider'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_assignment_status_history_parent_time ON assignment_status_history (assignment_id, occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_assignment_status_history_actor_user_id_fk ON assignment_status_history (actor_user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_assignment_status_history_append_only BEFORE UPDATE OR DELETE ON assignment_status_history FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE assignment_status_history IS 'HISTORICAL: Append-only assignment status transitions.'
    `);
    await queryRunner.query(`
      CREATE TABLE trips (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        current_assignment_id UUID,
        trip_status TEXT NOT NULL DEFAULT 'scheduled',
        start_pin_hash CHAR(64),
        pin_attempts SMALLINT NOT NULL DEFAULT 0,
        scheduled_start_at TIMESTAMPTZ NOT NULL,
        scheduled_end_at TIMESTAMPTZ NOT NULL,
        arrived_at TIMESTAMPTZ,
        started_at TIMESTAMPTZ,
        ended_at TIMESTAMPTZ,
        odometer_start_km NUMERIC(10,1),
        odometer_end_km NUMERIC(10,1),
        gps_distance_km NUMERIC(9,2),
        actual_distance_km NUMERIC(9,2),
        actual_duration_minutes INTEGER,
        waiting_minutes INTEGER NOT NULL DEFAULT 0,
        cancel_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        version INTEGER NOT NULL DEFAULT 1,
        CONSTRAINT pk_trips PRIMARY KEY (id),
        CONSTRAINT fk_trips_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_trips_current_assignment_id FOREIGN KEY (current_assignment_id) REFERENCES booking_assignments (id) ON DELETE SET NULL,
        CONSTRAINT ck_trips_trip_status CHECK (trip_status IN ('scheduled', 'driver_assigned', 'driver_accepted', 'driver_en_route', 'driver_arrived', 'in_progress', 'completed', 'cancelled', 'interrupted', 'no_show')),
        CONSTRAINT ck_trips_start_pin_hash_fmt CHECK (start_pin_hash ~ '^[0-9a-f]{64}$'),
        CONSTRAINT ck_trips_pin_attempts_nonneg CHECK (pin_attempts >= 0),
        CONSTRAINT ck_trips_waiting_minutes_nonneg CHECK (waiting_minutes >= 0),
        CONSTRAINT ck_trips_schedule_order CHECK (scheduled_end_at > scheduled_start_at),
        CONSTRAINT ck_trips_ended_after_started CHECK (ended_at IS NULL OR started_at IS NULL OR ended_at >= started_at),
        CONSTRAINT ck_trips_odometer_order CHECK (odometer_end_km IS NULL OR odometer_start_km IS NULL OR odometer_end_km >= odometer_start_km),
        CONSTRAINT ck_trips_completed_has_times CHECK (trip_status <> 'completed' OR (started_at IS NOT NULL AND ended_at IS NOT NULL)),
        CONSTRAINT ck_trips_started_has_time CHECK (trip_status NOT IN ('in_progress','completed') OR started_at IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_trips_booking_id ON trips (booking_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_trips_status_schedule ON trips (trip_status, scheduled_start_at) WHERE trip_status NOT IN ('completed','cancelled','no_show')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_trips_assignment ON trips (current_assignment_id) WHERE current_assignment_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_trips_updated_at BEFORE UPDATE ON trips FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE trips IS 'TRANSACTIONAL: Trip execution aggregate, independent of booking and payment state. One per booking.'
    `);
    await queryRunner.query(`
      CREATE TABLE trip_stops (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        trip_id UUID NOT NULL,
        booking_stop_id UUID,
        stop_sequence SMALLINT NOT NULL,
        stop_type TEXT NOT NULL,
        planned_at TIMESTAMPTZ,
        arrived_at TIMESTAMPTZ,
        departed_at TIMESTAMPTZ,
        waiting_minutes INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_trip_stops PRIMARY KEY (id),
        CONSTRAINT fk_trip_stops_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_trip_stops_booking_stop_id FOREIGN KEY (booking_stop_id) REFERENCES booking_stops (id) ON DELETE RESTRICT,
        CONSTRAINT ck_trip_stops_stop_sequence_pos CHECK (stop_sequence > 0),
        CONSTRAINT ck_trip_stops_stop_type CHECK (stop_type IN ('pickup', 'stop', 'drop', 'return_pickup')),
        CONSTRAINT ck_trip_stops_waiting_minutes_nonneg CHECK (waiting_minutes >= 0),
        CONSTRAINT ck_trip_stops_departed_after_arrived CHECK (departed_at IS NULL OR arrived_at IS NULL OR departed_at >= arrived_at)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_trip_stops_trip_sequence ON trip_stops (trip_id, stop_sequence)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_trip_stops_booking_stop_id_fk ON trip_stops (booking_stop_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_trip_stops_updated_at BEFORE UPDATE ON trip_stops FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE trip_stops IS 'TRANSACTIONAL: Actual stop execution (arrival / departure / waiting) per planned booking stop.'
    `);
    await queryRunner.query(`
      CREATE TABLE trip_events (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        trip_id UUID NOT NULL,
        driver_id UUID,
        client_event_id VARCHAR(100),
        client_seq INTEGER,
        event_type TEXT NOT NULL,
        occurred_at TIMESTAMPTZ NOT NULL,
        received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        outcome TEXT NOT NULL DEFAULT 'applied',
        CONSTRAINT pk_trip_events PRIMARY KEY (id),
        CONSTRAINT fk_trip_events_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_trip_events_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT ck_trip_events_event_type CHECK (event_type IN ('assigned', 'accepted', 'en_route', 'arrived', 'started', 'stop_arrived', 'stop_departed', 'completed', 'cancelled', 'interrupted', 'no_show', 'pin_failed', 'waiting_started', 'waiting_ended')),
        CONSTRAINT ck_trip_events_outcome CHECK (outcome IN ('applied', 'duplicate', 'rejected', 'parked'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_trip_events_driver_client_event ON trip_events (driver_id, client_event_id) WHERE client_event_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_trip_events_trip_time ON trip_events (trip_id, occurred_at)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_trip_events_append_only BEFORE UPDATE OR DELETE ON trip_events FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE trip_events IS 'EVENT: Append-only trip event log. (driver_id, client_event_id) dedupes offline replays.'
    `);
    await queryRunner.query(`
      CREATE TABLE trip_status_history (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        trip_id UUID NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        actor_type TEXT NOT NULL,
        actor_user_id UUID,
        reason TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_trip_status_history PRIMARY KEY (id),
        CONSTRAINT fk_trip_status_history_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_trip_status_history_actor_user_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_trip_status_history_actor_type CHECK (actor_type IN ('customer', 'driver', 'staff', 'system', 'provider'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_trip_status_history_parent_time ON trip_status_history (trip_id, occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_trip_status_history_actor_user_id_fk ON trip_status_history (actor_user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_trip_status_history_append_only BEFORE UPDATE OR DELETE ON trip_status_history FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE trip_status_history IS 'HISTORICAL: Append-only trip status transitions.'
    `);
    await queryRunner.query(`
      CREATE TABLE trip_expenses (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        trip_id UUID NOT NULL,
        expense_type TEXT NOT NULL,
        amount_minor BIGINT NOT NULL,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        receipt_file_id UUID,
        status TEXT NOT NULL DEFAULT 'pending',
        added_by UUID NOT NULL,
        approved_by UUID,
        approved_at TIMESTAMPTZ,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_trip_expenses PRIMARY KEY (id),
        CONSTRAINT fk_trip_expenses_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_trip_expenses_receipt_file_id FOREIGN KEY (receipt_file_id) REFERENCES stored_files (id) ON DELETE RESTRICT,
        CONSTRAINT fk_trip_expenses_added_by FOREIGN KEY (added_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_trip_expenses_approved_by FOREIGN KEY (approved_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_trip_expenses_expense_type CHECK (expense_type IN ('toll', 'parking', 'permit', 'waiting', 'extra_km', 'extra_hour', 'night', 'other')),
        CONSTRAINT ck_trip_expenses_amount_minor_pos CHECK (amount_minor > 0),
        CONSTRAINT ck_trip_expenses_amount_minor_fmt CHECK (amount_minor >= 0),
        CONSTRAINT ck_trip_expenses_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_trip_expenses_status CHECK (status IN ('pending', 'approved', 'rejected')),
        CONSTRAINT ck_trip_expenses_approval_complete CHECK (status <> 'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_trip_expenses_trip_status ON trip_expenses (trip_id, status)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_trip_expenses_receipt_file_id_fk ON trip_expenses (receipt_file_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_trip_expenses_added_by_fk ON trip_expenses (added_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_trip_expenses_approved_by_fk ON trip_expenses (approved_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_trip_expenses_updated_at BEFORE UPDATE ON trip_expenses FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE trip_expenses IS 'TRANSACTIONAL: Additional charges recorded during a trip (tolls, parking, permits, waiting ...).'
    `);
    await queryRunner.query(`
      CREATE TABLE trip_completion_records (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        trip_id UUID NOT NULL,
        completed_by UUID NOT NULL,
        completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        final_distance_km NUMERIC(9,2) NOT NULL,
        final_duration_minutes INTEGER NOT NULL,
        bill_version INTEGER NOT NULL DEFAULT 1,
        final_fare_minor BIGINT NOT NULL,
        extra_charges_minor BIGINT NOT NULL DEFAULT 0,
        cash_collected_minor BIGINT NOT NULL DEFAULT 0,
        cash_receipt_reference VARCHAR(100),
        completion_idempotency_key VARCHAR(200) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_trip_completion_records PRIMARY KEY (id),
        CONSTRAINT fk_trip_completion_records_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_trip_completion_records_completed_by FOREIGN KEY (completed_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_trip_completion_records_bill_version_pos CHECK (bill_version > 0),
        CONSTRAINT ck_trip_completion_records_final_fare_minor_fmt CHECK (final_fare_minor >= 0),
        CONSTRAINT ck_trip_completion_records_extra_charges_minor_fmt CHECK (extra_charges_minor >= 0),
        CONSTRAINT ck_trip_completion_records_cash_collected_minor_fmt CHECK (cash_collected_minor >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_trip_completion_records_trip_id ON trip_completion_records (trip_id)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_trip_completion_records_completion_idempotency_key ON trip_completion_records (completion_idempotency_key)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_trip_completion_records_completed_by_fk ON trip_completion_records (completed_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_trip_completion_records_append_only BEFORE UPDATE OR DELETE ON trip_completion_records FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE trip_completion_records IS 'HISTORICAL: Final trip outcome. Unique per trip; completion idempotency key prevents duplicate completion.'
    `);
    await queryRunner.query(`
      CREATE TABLE tracking_sessions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        trip_id UUID NOT NULL,
        driver_id UUID NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        device_id VARCHAR(200),
        consent_given_at TIMESTAMPTZ NOT NULL,
        started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        ended_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_tracking_sessions PRIMARY KEY (id),
        CONSTRAINT fk_tracking_sessions_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_tracking_sessions_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT ck_tracking_sessions_status CHECK (status IN ('active', 'paused', 'ended')),
        CONSTRAINT ck_tracking_sessions_ended_after_started CHECK (ended_at IS NULL OR ended_at >= started_at)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_tracking_sessions_one_active_per_trip ON tracking_sessions (trip_id) WHERE status = 'active'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_tracking_sessions_driver_status ON tracking_sessions (driver_id, status)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_tracking_sessions_updated_at BEFORE UPDATE ON tracking_sessions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE tracking_sessions IS 'TRANSACTIONAL: Defined period during which a driver shares location for a trip.'
    `);
    await queryRunner.query(`
      CREATE TABLE driver_locations (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        recorded_at TIMESTAMPTZ NOT NULL,
        driver_id UUID NOT NULL,
        trip_id UUID,
        tracking_session_id UUID,
        location geometry(Point,4326) NOT NULL,
        accuracy_m NUMERIC(8,2),
        speed_mps NUMERIC(7,2),
        heading_deg NUMERIC(5,2),
        received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_driver_locations PRIMARY KEY (id, recorded_at),
        CONSTRAINT fk_driver_locations_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_driver_locations_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_driver_locations_tracking_session_id FOREIGN KEY (tracking_session_id) REFERENCES tracking_sessions (id) ON DELETE RESTRICT,
        CONSTRAINT ck_driver_locations_location_fmt CHECK (ST_X(location) BETWEEN -180 AND 180 AND ST_Y(location) BETWEEN -90 AND 90),
        CONSTRAINT ck_driver_locations_accuracy_nonneg CHECK (accuracy_m IS NULL OR accuracy_m >= 0),
        CONSTRAINT ck_driver_locations_speed_nonneg CHECK (speed_mps IS NULL OR speed_mps >= 0),
        CONSTRAINT ck_driver_locations_heading_range CHECK (heading_deg IS NULL OR (heading_deg >= 0 AND heading_deg < 360))
      ) PARTITION BY RANGE (recorded_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_locations_driver_time ON driver_locations (driver_id, recorded_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_locations_trip_time ON driver_locations (trip_id, recorded_at) WHERE trip_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_locations_tracking_session_id_fk ON driver_locations (tracking_session_id)
    `);
    await queryRunner.query(`
      CREATE TABLE driver_locations_default PARTITION OF driver_locations DEFAULT
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_create_driver_location_partition(p_month date) RETURNS text LANGUAGE plpgsql AS $$
      DECLARE
        v_start date := date_trunc('month', p_month)::date;
        v_end date := (date_trunc('month', p_month) + interval '1 month')::date;
        v_name text := 'driver_locations_' || to_char(v_start, 'YYYYMM');
      BEGIN
        EXECUTE format('CREATE TABLE IF NOT EXISTS %I PARTITION OF driver_locations FOR VALUES FROM (%L) TO (%L)',
          v_name, v_start::timestamptz, v_end::timestamptz);
        RETURN v_name;
      END
      $$
    `);
    await queryRunner.query(`
      SELECT fn_create_driver_location_partition((date_trunc('month', now()) + (g || ' month')::interval)::date) FROM generate_series(-1, 3) AS g
    `);
    await queryRunner.query(`
      COMMENT ON TABLE driver_locations IS 'EVENT: High-volume location history, range-partitioned monthly by recorded_at (retention by dropping partitions).'
    `);
    await queryRunner.query(`
      CREATE TABLE driver_location_latest (
        driver_id UUID NOT NULL,
        trip_id UUID,
        location geometry(Point,4326) NOT NULL,
        accuracy_m NUMERIC(8,2),
        speed_mps NUMERIC(7,2),
        heading_deg NUMERIC(5,2),
        recorded_at TIMESTAMPTZ NOT NULL,
        received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_driver_location_latest PRIMARY KEY (driver_id),
        CONSTRAINT fk_driver_location_latest_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_driver_location_latest_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT ck_driver_location_latest_location_fmt CHECK (ST_X(location) BETWEEN -180 AND 180 AND ST_Y(location) BETWEEN -90 AND 90),
        CONSTRAINT ck_driver_location_latest_heading_range CHECK (heading_deg IS NULL OR (heading_deg >= 0 AND heading_deg < 360))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX gx_driver_location_latest_location ON driver_location_latest USING gist (location)
    `);
    await queryRunner.query(`
      CREATE INDEX gx_driver_location_latest_location_geog ON driver_location_latest USING gist ((location::geography))
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_location_latest_recorded ON driver_location_latest (recorded_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_location_latest_trip_id_fk ON driver_location_latest (trip_id)
    `);
    await queryRunner.query(`
      COMMENT ON TABLE driver_location_latest IS 'TRANSACTIONAL: Latest known location per driver (upserted). Supports nearest-driver spatial queries.'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS driver_location_latest CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS driver_locations CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS tracking_sessions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS trip_completion_records CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS trip_expenses CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS trip_status_history CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS trip_events CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS trip_stops CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS trips CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS assignment_status_history CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS booking_assignments CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS dispatch_attempts CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS dispatch_requests CASCADE
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_create_driver_location_partition(date)
    `);
  }
}
