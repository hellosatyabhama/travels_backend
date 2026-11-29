// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.7)
import { MigrationInterface, QueryRunner } from 'typeorm';

export class BookingsInventory1796000800000 implements MigrationInterface {
  name = 'BookingsInventory1796000800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE bookings (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_number VARCHAR(20) NOT NULL DEFAULT fn_generate_reference('SB',10),
        customer_id UUID NOT NULL,
        created_by_user_id UUID,
        quote_id UUID NOT NULL,
        service_type_id UUID NOT NULL,
        service_area_id UUID NOT NULL,
        vehicle_category_id UUID NOT NULL,
        guarantee_type TEXT NOT NULL DEFAULT 'category',
        booking_source TEXT NOT NULL,
        booking_status TEXT NOT NULL DEFAULT 'pending_payment',
        payment_status TEXT NOT NULL DEFAULT 'unpaid',
        passenger_count SMALLINT NOT NULL,
        large_luggage_count SMALLINT NOT NULL DEFAULT 0,
        small_luggage_count SMALLINT NOT NULL DEFAULT 0,
        scheduled_start_at TIMESTAMPTZ NOT NULL,
        scheduled_end_at TIMESTAMPTZ NOT NULL,
        business_timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
        service_period TSTZRANGE GENERATED ALWAYS AS (tstzrange(scheduled_start_at,scheduled_end_at,'[)')) STORED,
        tariff_version_id UUID NOT NULL,
        cancellation_policy_version_id UUID NOT NULL,
        rescheduling_policy_version_id UUID,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        subtotal_minor BIGINT NOT NULL,
        discount_minor BIGINT NOT NULL,
        tax_minor BIGINT NOT NULL,
        total_minor BIGINT NOT NULL,
        amount_due_now_minor BIGINT NOT NULL,
        special_instructions TEXT,
        confirmed_at TIMESTAMPTZ,
        cancelled_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        version INTEGER NOT NULL DEFAULT 1,
        CONSTRAINT pk_bookings PRIMARY KEY (id),
        CONSTRAINT fk_bookings_customer_id FOREIGN KEY (customer_id) REFERENCES customer_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_bookings_created_by_user_id FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_bookings_quote_id FOREIGN KEY (quote_id) REFERENCES quotes (id) ON DELETE RESTRICT,
        CONSTRAINT fk_bookings_service_type_id FOREIGN KEY (service_type_id) REFERENCES service_types (id) ON DELETE RESTRICT,
        CONSTRAINT fk_bookings_service_area_id FOREIGN KEY (service_area_id) REFERENCES service_areas (id) ON DELETE RESTRICT,
        CONSTRAINT fk_bookings_vehicle_category_id FOREIGN KEY (vehicle_category_id) REFERENCES vehicle_categories (id) ON DELETE RESTRICT,
        CONSTRAINT fk_bookings_tariff_version_id FOREIGN KEY (tariff_version_id) REFERENCES tariff_versions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_bookings_cancellation_policy_version_id FOREIGN KEY (cancellation_policy_version_id) REFERENCES policy_versions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_bookings_rescheduling_policy_version_id FOREIGN KEY (rescheduling_policy_version_id) REFERENCES policy_versions (id) ON DELETE RESTRICT,
        CONSTRAINT ck_bookings_guarantee_type CHECK (guarantee_type IN ('category', 'vehicle')),
        CONSTRAINT ck_bookings_booking_source CHECK (booking_source IN ('customer_app', 'customer_web', 'admin', 'enquiry_conversion')),
        CONSTRAINT ck_bookings_booking_status CHECK (booking_status IN ('draft', 'pending_payment', 'awaiting_confirmation', 'confirmed', 'completed', 'cancelled', 'expired', 'no_show')),
        CONSTRAINT ck_bookings_payment_status CHECK (payment_status IN ('unpaid', 'partially_paid', 'paid', 'refund_pending', 'partially_refunded', 'refunded')),
        CONSTRAINT ck_bookings_passenger_count_pos CHECK (passenger_count > 0),
        CONSTRAINT ck_bookings_large_luggage_count_nonneg CHECK (large_luggage_count >= 0),
        CONSTRAINT ck_bookings_small_luggage_count_nonneg CHECK (small_luggage_count >= 0),
        CONSTRAINT ck_bookings_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_bookings_subtotal_minor_fmt CHECK (subtotal_minor >= 0),
        CONSTRAINT ck_bookings_discount_minor_fmt CHECK (discount_minor >= 0),
        CONSTRAINT ck_bookings_tax_minor_fmt CHECK (tax_minor >= 0),
        CONSTRAINT ck_bookings_total_minor_fmt CHECK (total_minor >= 0),
        CONSTRAINT ck_bookings_amount_due_now_minor_fmt CHECK (amount_due_now_minor >= 0),
        CONSTRAINT ck_bookings_number_format CHECK (booking_number ~ '^SB[0-9A-Z]{8,18}$'),
        CONSTRAINT ck_bookings_schedule_order CHECK (scheduled_end_at > scheduled_start_at),
        CONSTRAINT ck_bookings_total_consistent CHECK (total_minor = subtotal_minor - discount_minor + tax_minor),
        CONSTRAINT ck_bookings_discount_le_subtotal CHECK (discount_minor <= subtotal_minor),
        CONSTRAINT ck_bookings_due_le_total CHECK (amount_due_now_minor <= total_minor),
        CONSTRAINT ck_bookings_passengers_max CHECK (passenger_count <= 16),
        CONSTRAINT ck_bookings_cancelled_has_timestamp CHECK (booking_status <> 'cancelled' OR cancelled_at IS NOT NULL),
        CONSTRAINT ck_bookings_completed_has_timestamp CHECK (booking_status <> 'completed' OR completed_at IS NOT NULL),
        CONSTRAINT ck_bookings_confirmed_has_timestamp CHECK (booking_status NOT IN ('confirmed','completed') OR confirmed_at IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_bookings_booking_number ON bookings (booking_number)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_bookings_quote_id ON bookings (quote_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_bookings_customer_history ON bookings (customer_id, scheduled_start_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_bookings_upcoming ON bookings (scheduled_start_at) WHERE booking_status IN ('confirmed','awaiting_confirmation')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_bookings_status_schedule ON bookings (booking_status, scheduled_start_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_bookings_area_schedule ON bookings (service_area_id, scheduled_start_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_bookings_payment_status ON bookings (payment_status) WHERE payment_status <> 'paid'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_bookings_tariff_version ON bookings (tariff_version_id)
    `);
    await queryRunner.query(`
      CREATE INDEX gx_bookings_service_period ON bookings USING gist (service_period)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_bookings_created_by_user_id_fk ON bookings (created_by_user_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_bookings_service_type_id_fk ON bookings (service_type_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_bookings_vehicle_category_id_fk ON bookings (vehicle_category_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_bookings_cancellation_policy_version_id_fk ON bookings (cancellation_policy_version_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_bookings_rescheduling_policy_version_id_fk ON bookings (rescheduling_policy_version_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_bookings_updated_at BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_bookings_no_delete BEFORE DELETE ON bookings FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_bookings_snapshot_immutable BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('booking_number','customer_id','quote_id','service_type_id','service_area_id','currency','subtotal_minor','discount_minor','tax_minor','total_minor','amount_due_now_minor','tariff_version_id','cancellation_policy_version_id','rescheduling_policy_version_id')
    `);
    await queryRunner.query(`
      COMMENT ON TABLE bookings IS 'TRANSACTIONAL: Booking aggregate root. Booking state only: payment, assignment and trip states live in their own tables.'
    `);
    await queryRunner.query(`
      CREATE TABLE booking_passengers (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        full_name VARCHAR(150) NOT NULL,
        age_group TEXT,
        phone VARCHAR(16),
        is_lead BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_booking_passengers PRIMARY KEY (id),
        CONSTRAINT fk_booking_passengers_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE CASCADE,
        CONSTRAINT ck_booking_passengers_age_group CHECK (age_group IN ('adult', 'child', 'infant')),
        CONSTRAINT ck_booking_passengers_phone_fmt CHECK (phone ~ '^\\+[1-9][0-9]{7,14}$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_booking_passengers_one_lead_per_booking ON booking_passengers (booking_id) WHERE is_lead
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_passengers_updated_at BEFORE UPDATE ON booking_passengers FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE booking_passengers IS 'TRANSACTIONAL: Passengers travelling on a booking (one lead passenger).'
    `);
    await queryRunner.query(`
      CREATE TABLE booking_contacts (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        contact_role TEXT NOT NULL,
        full_name VARCHAR(150) NOT NULL,
        phone VARCHAR(16) NOT NULL,
        email CITEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_booking_contacts PRIMARY KEY (id),
        CONSTRAINT fk_booking_contacts_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE CASCADE,
        CONSTRAINT ck_booking_contacts_contact_role CHECK (contact_role IN ('lead_passenger', 'pickup_contact', 'drop_contact', 'billing')),
        CONSTRAINT ck_booking_contacts_phone_fmt CHECK (phone ~ '^\\+[1-9][0-9]{7,14}$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_booking_contacts_booking_role ON booking_contacts (booking_id, contact_role)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_contacts_updated_at BEFORE UPDATE ON booking_contacts FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE booking_contacts IS 'TRANSACTIONAL: Operational contacts for pick-up / drop-off / billing.'
    `);
    await queryRunner.query(`
      CREATE TABLE booking_stops (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        stop_sequence SMALLINT NOT NULL,
        stop_type TEXT NOT NULL,
        place_id UUID,
        address TEXT NOT NULL,
        location geometry(Point,4326) NOT NULL,
        planned_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_booking_stops PRIMARY KEY (id),
        CONSTRAINT fk_booking_stops_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE CASCADE,
        CONSTRAINT fk_booking_stops_place_id FOREIGN KEY (place_id) REFERENCES places (id) ON DELETE RESTRICT,
        CONSTRAINT ck_booking_stops_stop_sequence_pos CHECK (stop_sequence > 0),
        CONSTRAINT ck_booking_stops_stop_type CHECK (stop_type IN ('pickup', 'stop', 'drop', 'return_pickup')),
        CONSTRAINT ck_booking_stops_location_fmt CHECK (ST_X(location) BETWEEN -180 AND 180 AND ST_Y(location) BETWEEN -90 AND 90)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_booking_stops_booking_sequence ON booking_stops (booking_id, stop_sequence)
    `);
    await queryRunner.query(`
      CREATE INDEX gx_booking_stops_location ON booking_stops USING gist (location)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_stops_place_id_fk ON booking_stops (place_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_stops_updated_at BEFORE UPDATE ON booking_stops FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE booking_stops IS 'TRANSACTIONAL: Ordered pick-up, intermediate and drop stops of a booking.'
    `);
    await queryRunner.query(`
      CREATE TABLE booking_fare_components (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        pricing_component_id UUID NOT NULL,
        source_quote_component_id UUID,
        line_kind TEXT NOT NULL,
        charge_status TEXT NOT NULL,
        counts_toward_total BOOLEAN NOT NULL DEFAULT true,
        description VARCHAR(300) NOT NULL,
        quantity NUMERIC(12,3) NOT NULL DEFAULT 1,
        unit_amount_minor BIGINT NOT NULL,
        amount_minor BIGINT NOT NULL,
        tax_rate_bps INTEGER,
        line_order SMALLINT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_booking_fare_components PRIMARY KEY (id),
        CONSTRAINT fk_booking_fare_components_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_fare_components_pricing_component_id FOREIGN KEY (pricing_component_id) REFERENCES pricing_components (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_fare_components_source_quote_component_id FOREIGN KEY (source_quote_component_id) REFERENCES quote_fare_components (id) ON DELETE RESTRICT,
        CONSTRAINT ck_booking_fare_components_line_kind CHECK (line_kind IN ('charge', 'discount', 'tax')),
        CONSTRAINT ck_booking_fare_components_charge_status CHECK (charge_status IN ('included', 'estimated', 'payable_at_actual')),
        CONSTRAINT ck_booking_fare_components_line_order_nonneg CHECK (line_order >= 0),
        CONSTRAINT ck_booking_fare_components_sign_by_kind CHECK ((line_kind = 'discount' AND amount_minor <= 0) OR (line_kind <> 'discount' AND amount_minor >= 0)),
        CONSTRAINT ck_booking_fare_components_quantity_positive CHECK (quantity > 0)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_fare_components_booking_order ON booking_fare_components (booking_id, line_order)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_fare_components_pricing_component_id_fk ON booking_fare_components (pricing_component_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_fare_components_source_quote_component_id_fk ON booking_fare_components (source_quote_component_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_fare_components_append_only BEFORE UPDATE OR DELETE ON booking_fare_components FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE booking_fare_components IS 'HISTORICAL: Immutable fare snapshot lines copied from the accepted quote.'
    `);
    await queryRunner.query(`
      CREATE TABLE booking_status_history (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        actor_type TEXT NOT NULL,
        actor_user_id UUID,
        reason TEXT,
        correlation_id VARCHAR(100),
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_booking_status_history PRIMARY KEY (id),
        CONSTRAINT fk_booking_status_history_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_status_history_actor_user_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_booking_status_history_actor_type CHECK (actor_type IN ('customer', 'driver', 'staff', 'system'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_status_history_booking_time ON booking_status_history (booking_id, occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_status_history_actor_user_id_fk ON booking_status_history (actor_user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_status_history_append_only BEFORE UPDATE OR DELETE ON booking_status_history FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE booking_status_history IS 'HISTORICAL: Append-only booking state transitions with responsible actor (BKG-02).'
    `);
    await queryRunner.query(`
      CREATE TABLE booking_policy_snapshots (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        policy_version_id UUID NOT NULL,
        policy_type TEXT NOT NULL,
        snapshot JSONB NOT NULL,
        accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        accepted_by UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_booking_policy_snapshots PRIMARY KEY (id),
        CONSTRAINT fk_booking_policy_snapshots_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_policy_snapshots_policy_version_id FOREIGN KEY (policy_version_id) REFERENCES policy_versions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_policy_snapshots_accepted_by FOREIGN KEY (accepted_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_booking_policy_snapshots_policy_type CHECK (policy_type IN ('cancellation', 'rescheduling', 'no_show'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_booking_policy_snapshots_booking_type ON booking_policy_snapshots (booking_id, policy_type)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_policy_snapshots_version ON booking_policy_snapshots (policy_version_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_policy_snapshots_accepted_by_fk ON booking_policy_snapshots (accepted_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_policy_snapshots_append_only BEFORE UPDATE OR DELETE ON booking_policy_snapshots FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE booking_policy_snapshots IS 'HISTORICAL: Policy rules exactly as accepted by the customer at booking time.'
    `);
    await queryRunner.query(`
      CREATE TABLE booking_requirements (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        requirement_type TEXT NOT NULL,
        details TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_booking_requirements PRIMARY KEY (id),
        CONSTRAINT fk_booking_requirements_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE CASCADE,
        CONSTRAINT ck_booking_requirements_requirement_type CHECK (requirement_type IN ('child_seat', 'wheelchair', 'extra_luggage', 'pet', 'language', 'other'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_requirements_booking ON booking_requirements (booking_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_requirements_updated_at BEFORE UPDATE ON booking_requirements FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE booking_requirements IS 'TRANSACTIONAL: Special requirements requested for a booking.'
    `);
    await queryRunner.query(`
      CREATE TABLE booking_notes (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        author_user_id UUID NOT NULL,
        visibility TEXT NOT NULL DEFAULT 'internal',
        note TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_booking_notes PRIMARY KEY (id),
        CONSTRAINT fk_booking_notes_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_notes_author_user_id FOREIGN KEY (author_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_booking_notes_visibility CHECK (visibility IN ('internal', 'customer_visible'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_notes_booking_time ON booking_notes (booking_id, created_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_notes_author_user_id_fk ON booking_notes (author_user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_notes_append_only BEFORE UPDATE OR DELETE ON booking_notes FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE booking_notes IS 'HISTORICAL: Append-only notes on a booking (internal or customer-visible).'
    `);
    await queryRunner.query(`
      CREATE TABLE inventory_pools (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        service_area_id UUID NOT NULL,
        vehicle_category_id UUID NOT NULL,
        sellable_units INTEGER NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_inventory_pools PRIMARY KEY (id),
        CONSTRAINT fk_inventory_pools_service_area_id FOREIGN KEY (service_area_id) REFERENCES service_areas (id) ON DELETE RESTRICT,
        CONSTRAINT fk_inventory_pools_vehicle_category_id FOREIGN KEY (vehicle_category_id) REFERENCES vehicle_categories (id) ON DELETE RESTRICT,
        CONSTRAINT ck_inventory_pools_sellable_units_nonneg CHECK (sellable_units >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_inventory_pools_area_category ON inventory_pools (service_area_id, vehicle_category_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_inventory_pools_category ON inventory_pools (vehicle_category_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_inventory_pools_updated_at BEFORE UPDATE ON inventory_pools FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE inventory_pools IS 'CONFIGURATION: Sellable category capacity per service area. The row lock on a pool serialises category-level allocation.'
    `);
    await queryRunner.query(`
      CREATE TABLE inventory_holds (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        service_area_id UUID NOT NULL,
        vehicle_category_id UUID NOT NULL,
        units SMALLINT NOT NULL DEFAULT 1,
        starts_at TIMESTAMPTZ NOT NULL,
        ends_at TIMESTAMPTZ NOT NULL,
        period TSTZRANGE GENERATED ALWAYS AS (tstzrange(starts_at,ends_at,'[)')) STORED,
        status TEXT NOT NULL DEFAULT 'active',
        expires_at TIMESTAMPTZ NOT NULL,
        change_request_id UUID,
        converted_at TIMESTAMPTZ,
        released_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_inventory_holds PRIMARY KEY (id),
        CONSTRAINT fk_inventory_holds_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_inventory_holds_service_area_id FOREIGN KEY (service_area_id) REFERENCES service_areas (id) ON DELETE RESTRICT,
        CONSTRAINT fk_inventory_holds_vehicle_category_id FOREIGN KEY (vehicle_category_id) REFERENCES vehicle_categories (id) ON DELETE RESTRICT,
        CONSTRAINT ck_inventory_holds_units_pos CHECK (units > 0),
        CONSTRAINT ck_inventory_holds_status CHECK (status IN ('active', 'converted', 'released', 'expired')),
        CONSTRAINT ck_inventory_holds_window_order CHECK (ends_at > starts_at),
        CONSTRAINT ck_inventory_holds_expiry_after_created CHECK (expires_at > created_at),
        CONSTRAINT ck_inventory_holds_converted_has_timestamp CHECK (status <> 'converted' OR converted_at IS NOT NULL),
        CONSTRAINT ck_inventory_holds_released_has_timestamp CHECK (status NOT IN ('released','expired') OR released_at IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_inventory_holds_one_active_per_booking_change ON inventory_holds (booking_id, COALESCE(change_request_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE status = 'active'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_inventory_holds_pool_active ON inventory_holds (service_area_id, vehicle_category_id, starts_at) WHERE status = 'active'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_inventory_holds_expiring ON inventory_holds (expires_at) WHERE status = 'active'
    `);
    await queryRunner.query(`
      CREATE INDEX gx_inventory_holds_period ON inventory_holds USING gist (period) WHERE status = 'active'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_inventory_holds_vehicle_category_id_fk ON inventory_holds (vehicle_category_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_inventory_holds_change_request_id_fk ON inventory_holds (change_request_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_inventory_holds_updated_at BEFORE UPDATE ON inventory_holds FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE inventory_holds IS 'TRANSACTIONAL: Temporary category-capacity holds placed at checkout; expire automatically.'
    `);
    await queryRunner.query(`
      CREATE TABLE inventory_reservations (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        hold_id UUID,
        service_area_id UUID NOT NULL,
        vehicle_category_id UUID NOT NULL,
        units SMALLINT NOT NULL DEFAULT 1,
        starts_at TIMESTAMPTZ NOT NULL,
        ends_at TIMESTAMPTZ NOT NULL,
        period TSTZRANGE GENERATED ALWAYS AS (tstzrange(starts_at,ends_at,'[)')) STORED,
        status TEXT NOT NULL DEFAULT 'confirmed',
        allocated_vehicle_id UUID,
        availability_block_id UUID,
        released_at TIMESTAMPTZ,
        release_reason VARCHAR(200),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_inventory_reservations PRIMARY KEY (id),
        CONSTRAINT fk_inventory_reservations_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_inventory_reservations_hold_id FOREIGN KEY (hold_id) REFERENCES inventory_holds (id) ON DELETE RESTRICT,
        CONSTRAINT fk_inventory_reservations_service_area_id FOREIGN KEY (service_area_id) REFERENCES service_areas (id) ON DELETE RESTRICT,
        CONSTRAINT fk_inventory_reservations_vehicle_category_id FOREIGN KEY (vehicle_category_id) REFERENCES vehicle_categories (id) ON DELETE RESTRICT,
        CONSTRAINT fk_inventory_reservations_allocated_vehicle_id FOREIGN KEY (allocated_vehicle_id) REFERENCES vehicles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_inventory_reservations_availability_block_id FOREIGN KEY (availability_block_id) REFERENCES availability_blocks (id) ON DELETE RESTRICT,
        CONSTRAINT ck_inventory_reservations_units_pos CHECK (units > 0),
        CONSTRAINT ck_inventory_reservations_status CHECK (status IN ('confirmed', 'released', 'cancelled')),
        CONSTRAINT ck_inventory_reservations_window_order CHECK (ends_at > starts_at),
        CONSTRAINT ck_inventory_reservations_released_has_timestamp CHECK (status = 'confirmed' OR released_at IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_inventory_reservations_hold_id ON inventory_reservations (hold_id)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_inventory_reservations_availability_block_id ON inventory_reservations (availability_block_id)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_inventory_reservations_one_confirmed_per_booking ON inventory_reservations (booking_id) WHERE status = 'confirmed'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_inventory_reservations_pool_confirmed ON inventory_reservations (service_area_id, vehicle_category_id, starts_at) WHERE status = 'confirmed'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_inventory_reservations_vehicle ON inventory_reservations (allocated_vehicle_id) WHERE allocated_vehicle_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX gx_inventory_reservations_period ON inventory_reservations USING gist (period) WHERE status = 'confirmed'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_inventory_reservations_vehicle_category_id_fk ON inventory_reservations (vehicle_category_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_inventory_reservations_updated_at BEFORE UPDATE ON inventory_reservations FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE inventory_reservations IS 'TRANSACTIONAL: Confirmed category reservations, optionally bound to a concrete vehicle (availability block).'
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_allocate_inventory_hold(
        p_booking_id uuid, p_service_area_id uuid, p_vehicle_category_id uuid, p_units integer,
        p_starts_at timestamptz, p_ends_at timestamptz, p_expires_at timestamptz, p_change_request_id uuid DEFAULT NULL
      ) RETURNS uuid LANGUAGE plpgsql AS $$
      DECLARE
        v_capacity integer;
        v_peak integer;
        v_id uuid;
      BEGIN
        SELECT sellable_units INTO v_capacity
          FROM inventory_pools
         WHERE service_area_id = p_service_area_id AND vehicle_category_id = p_vehicle_category_id AND is_active
         FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'inventory pool not configured for area % category %', p_service_area_id, p_vehicle_category_id
            USING ERRCODE = 'SB003';
        END IF;
      
        WITH active_rows AS (
          SELECT units, period FROM inventory_holds
           WHERE service_area_id = p_service_area_id AND vehicle_category_id = p_vehicle_category_id
             AND status = 'active' AND expires_at > now()
             AND period && tstzrange(p_starts_at, p_ends_at, '[)')
          UNION ALL
          SELECT units, period FROM inventory_reservations
           WHERE service_area_id = p_service_area_id AND vehicle_category_id = p_vehicle_category_id
             AND status = 'confirmed'
             AND period && tstzrange(p_starts_at, p_ends_at, '[)')
        ), points AS (
          SELECT p_starts_at AS t
          UNION
          SELECT lower(period) FROM active_rows WHERE lower(period) > p_starts_at AND lower(period) < p_ends_at
        )
        SELECT COALESCE(MAX(c), 0) INTO v_peak FROM (
          SELECT (SELECT COALESCE(SUM(a.units), 0) FROM active_rows a WHERE a.period @> pt.t) AS c FROM points pt
        ) x;
      
        IF v_peak + p_units > v_capacity THEN
          RAISE EXCEPTION 'inventory exhausted: capacity %, in use %, requested %', v_capacity, v_peak, p_units
            USING ERRCODE = 'SB001';
        END IF;
      
        INSERT INTO inventory_holds (booking_id, service_area_id, vehicle_category_id, units, starts_at, ends_at, expires_at, change_request_id)
        VALUES (p_booking_id, p_service_area_id, p_vehicle_category_id, p_units, p_starts_at, p_ends_at, p_expires_at, p_change_request_id)
        RETURNING id INTO v_id;
        RETURN v_id;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_convert_hold_to_reservation(p_hold_id uuid) RETURNS uuid LANGUAGE plpgsql AS $$
      DECLARE
        h inventory_holds%ROWTYPE;
        v_id uuid;
      BEGIN
        SELECT * INTO h FROM inventory_holds WHERE id = p_hold_id FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'hold % not found', p_hold_id USING ERRCODE = 'SB004';
        END IF;
        IF h.status <> 'active' OR h.expires_at <= now() THEN
          RAISE EXCEPTION 'hold % is not active or has expired', p_hold_id USING ERRCODE = 'SB002';
        END IF;
        UPDATE inventory_holds SET status = 'converted', converted_at = now() WHERE id = h.id;
        INSERT INTO inventory_reservations (booking_id, hold_id, service_area_id, vehicle_category_id, units, starts_at, ends_at)
        VALUES (h.booking_id, h.id, h.service_area_id, h.vehicle_category_id, h.units, h.starts_at, h.ends_at)
        RETURNING id INTO v_id;
        RETURN v_id;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_reclaim_expired_holds() RETURNS integer LANGUAGE plpgsql AS $$
      DECLARE
        n_holds integer;
        n_blocks integer;
      BEGIN
        UPDATE inventory_holds SET status = 'expired', released_at = now()
         WHERE status = 'active' AND expires_at <= now();
        GET DIAGNOSTICS n_holds = ROW_COUNT;
        UPDATE availability_blocks SET status = 'expired', released_at = now()
         WHERE kind = 'hold' AND status = 'active' AND expires_at <= now();
        GET DIAGNOSTICS n_blocks = ROW_COUNT;
        RETURN n_holds + n_blocks;
      END
      $$
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS inventory_reservations CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS inventory_holds CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS inventory_pools CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS booking_notes CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS booking_requirements CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS booking_policy_snapshots CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS booking_status_history CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS booking_fare_components CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS booking_stops CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS booking_contacts CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS booking_passengers CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS bookings CASCADE
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_reclaim_expired_holds()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_convert_hold_to_reservation(uuid)
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_allocate_inventory_hold(uuid, uuid, uuid, integer, timestamptz, timestamptz, timestamptz, uuid)
    `);
  }
}
