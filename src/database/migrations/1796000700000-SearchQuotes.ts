// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.6)
import { MigrationInterface, QueryRunner } from 'typeorm';

export class SearchQuotes1796000700000 implements MigrationInterface {
  name = 'SearchQuotes1796000700000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE search_sessions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID,
        device_id VARCHAR(200),
        channel TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_search_sessions PRIMARY KEY (id),
        CONSTRAINT fk_search_sessions_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_search_sessions_channel CHECK (channel IN ('android', 'ios', 'web', 'admin')),
        CONSTRAINT ck_search_sessions_expires_after_created CHECK (expires_at > created_at)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_search_sessions_user_time ON search_sessions (user_id, created_at DESC) WHERE user_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_search_sessions_expires ON search_sessions (expires_at)
    `);
    await queryRunner.query(`
      COMMENT ON TABLE search_sessions IS 'TRANSACTIONAL: A customer (or anonymous device) search session.'
    `);
    await queryRunner.query(`
      CREATE TABLE search_requests (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        search_session_id UUID NOT NULL,
        service_type_id UUID NOT NULL,
        service_area_id UUID,
        pickup_place_id UUID,
        pickup_address TEXT NOT NULL,
        pickup_location geometry(Point,4326) NOT NULL,
        drop_place_id UUID,
        drop_address TEXT,
        drop_location geometry(Point,4326),
        pickup_at TIMESTAMPTZ NOT NULL,
        return_at TIMESTAMPTZ,
        passenger_count SMALLINT NOT NULL,
        large_luggage_count SMALLINT NOT NULL DEFAULT 0,
        small_luggage_count SMALLINT NOT NULL DEFAULT 0,
        vehicle_category_id UUID,
        estimated_distance_km NUMERIC(9,2),
        estimated_duration_minutes INTEGER,
        result_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_search_requests PRIMARY KEY (id),
        CONSTRAINT fk_search_requests_search_session_id FOREIGN KEY (search_session_id) REFERENCES search_sessions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_search_requests_service_type_id FOREIGN KEY (service_type_id) REFERENCES service_types (id) ON DELETE RESTRICT,
        CONSTRAINT fk_search_requests_service_area_id FOREIGN KEY (service_area_id) REFERENCES service_areas (id) ON DELETE RESTRICT,
        CONSTRAINT fk_search_requests_pickup_place_id FOREIGN KEY (pickup_place_id) REFERENCES places (id) ON DELETE RESTRICT,
        CONSTRAINT fk_search_requests_drop_place_id FOREIGN KEY (drop_place_id) REFERENCES places (id) ON DELETE RESTRICT,
        CONSTRAINT fk_search_requests_vehicle_category_id FOREIGN KEY (vehicle_category_id) REFERENCES vehicle_categories (id) ON DELETE RESTRICT,
        CONSTRAINT ck_search_requests_pickup_location_fmt CHECK (ST_X(pickup_location) BETWEEN -180 AND 180 AND ST_Y(pickup_location) BETWEEN -90 AND 90),
        CONSTRAINT ck_search_requests_drop_location_fmt CHECK (ST_X(drop_location) BETWEEN -180 AND 180 AND ST_Y(drop_location) BETWEEN -90 AND 90),
        CONSTRAINT ck_search_requests_passenger_count_pos CHECK (passenger_count > 0),
        CONSTRAINT ck_search_requests_large_luggage_count_nonneg CHECK (large_luggage_count >= 0),
        CONSTRAINT ck_search_requests_small_luggage_count_nonneg CHECK (small_luggage_count >= 0),
        CONSTRAINT ck_search_requests_return_after_pickup CHECK (return_at IS NULL OR return_at > pickup_at),
        CONSTRAINT ck_search_requests_passengers_max CHECK (passenger_count <= 16)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_search_requests_session ON search_requests (search_session_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_search_requests_created ON search_requests (created_at)
    `);
    await queryRunner.query(`
      CREATE INDEX gx_search_requests_pickup ON search_requests USING gist (pickup_location)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_search_requests_service_type_id_fk ON search_requests (service_type_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_search_requests_service_area_id_fk ON search_requests (service_area_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_search_requests_pickup_place_id_fk ON search_requests (pickup_place_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_search_requests_drop_place_id_fk ON search_requests (drop_place_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_search_requests_vehicle_category_id_fk ON search_requests (vehicle_category_id)
    `);
    await queryRunner.query(`
      COMMENT ON TABLE search_requests IS 'TRANSACTIONAL: Search parameters submitted by a customer (retention-limited).'
    `);
    await queryRunner.query(`
      CREATE TABLE search_request_stops (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        search_request_id UUID NOT NULL,
        stop_sequence SMALLINT NOT NULL,
        place_id UUID,
        address TEXT NOT NULL,
        location geometry(Point,4326) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_search_request_stops PRIMARY KEY (id),
        CONSTRAINT fk_search_request_stops_search_request_id FOREIGN KEY (search_request_id) REFERENCES search_requests (id) ON DELETE CASCADE,
        CONSTRAINT fk_search_request_stops_place_id FOREIGN KEY (place_id) REFERENCES places (id) ON DELETE RESTRICT,
        CONSTRAINT ck_search_request_stops_stop_sequence_pos CHECK (stop_sequence > 0),
        CONSTRAINT ck_search_request_stops_location_fmt CHECK (ST_X(location) BETWEEN -180 AND 180 AND ST_Y(location) BETWEEN -90 AND 90)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_search_request_stops_request_sequence ON search_request_stops (search_request_id, stop_sequence)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_search_request_stops_place_id_fk ON search_request_stops (place_id)
    `);
    await queryRunner.query(`
      COMMENT ON TABLE search_request_stops IS 'TRANSACTIONAL: Intermediate stops of a search request.'
    `);
    await queryRunner.query(`
      CREATE TABLE quotes (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL,
        search_request_id UUID,
        service_type_id UUID NOT NULL,
        service_area_id UUID NOT NULL,
        vehicle_category_id UUID NOT NULL,
        package_id UUID,
        route_id UUID,
        guarantee_type TEXT NOT NULL DEFAULT 'category',
        pickup_at TIMESTAMPTZ NOT NULL,
        estimated_end_at TIMESTAMPTZ NOT NULL,
        passenger_count SMALLINT NOT NULL,
        large_luggage_count SMALLINT NOT NULL DEFAULT 0,
        small_luggage_count SMALLINT NOT NULL DEFAULT 0,
        estimated_distance_km NUMERIC(9,2),
        estimated_duration_minutes INTEGER,
        tariff_version_id UUID NOT NULL,
        cancellation_policy_version_id UUID NOT NULL,
        rescheduling_policy_version_id UUID,
        promotion_id UUID,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        subtotal_minor BIGINT NOT NULL,
        discount_minor BIGINT NOT NULL,
        tax_minor BIGINT NOT NULL,
        total_minor BIGINT NOT NULL,
        amount_due_now_minor BIGINT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        expires_at TIMESTAMPTZ NOT NULL,
        accepted_at TIMESTAMPTZ,
        price_hash CHAR(64) NOT NULL,
        pricing_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_quotes PRIMARY KEY (id),
        CONSTRAINT fk_quotes_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_quotes_search_request_id FOREIGN KEY (search_request_id) REFERENCES search_requests (id) ON DELETE RESTRICT,
        CONSTRAINT fk_quotes_service_type_id FOREIGN KEY (service_type_id) REFERENCES service_types (id) ON DELETE RESTRICT,
        CONSTRAINT fk_quotes_service_area_id FOREIGN KEY (service_area_id) REFERENCES service_areas (id) ON DELETE RESTRICT,
        CONSTRAINT fk_quotes_vehicle_category_id FOREIGN KEY (vehicle_category_id) REFERENCES vehicle_categories (id) ON DELETE RESTRICT,
        CONSTRAINT fk_quotes_package_id FOREIGN KEY (package_id) REFERENCES travel_packages (id) ON DELETE RESTRICT,
        CONSTRAINT fk_quotes_route_id FOREIGN KEY (route_id) REFERENCES routes (id) ON DELETE RESTRICT,
        CONSTRAINT fk_quotes_tariff_version_id FOREIGN KEY (tariff_version_id) REFERENCES tariff_versions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_quotes_cancellation_policy_version_id FOREIGN KEY (cancellation_policy_version_id) REFERENCES policy_versions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_quotes_rescheduling_policy_version_id FOREIGN KEY (rescheduling_policy_version_id) REFERENCES policy_versions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_quotes_promotion_id FOREIGN KEY (promotion_id) REFERENCES promotions (id) ON DELETE RESTRICT,
        CONSTRAINT ck_quotes_guarantee_type CHECK (guarantee_type IN ('category', 'vehicle')),
        CONSTRAINT ck_quotes_passenger_count_pos CHECK (passenger_count > 0),
        CONSTRAINT ck_quotes_large_luggage_count_nonneg CHECK (large_luggage_count >= 0),
        CONSTRAINT ck_quotes_small_luggage_count_nonneg CHECK (small_luggage_count >= 0),
        CONSTRAINT ck_quotes_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_quotes_subtotal_minor_fmt CHECK (subtotal_minor >= 0),
        CONSTRAINT ck_quotes_discount_minor_fmt CHECK (discount_minor >= 0),
        CONSTRAINT ck_quotes_tax_minor_fmt CHECK (tax_minor >= 0),
        CONSTRAINT ck_quotes_total_minor_fmt CHECK (total_minor >= 0),
        CONSTRAINT ck_quotes_amount_due_now_minor_fmt CHECK (amount_due_now_minor >= 0),
        CONSTRAINT ck_quotes_status CHECK (status IN ('active', 'accepted', 'expired', 'superseded', 'cancelled')),
        CONSTRAINT ck_quotes_price_hash_fmt CHECK (price_hash ~ '^[0-9a-f]{64}$'),
        CONSTRAINT ck_quotes_total_consistent CHECK (total_minor = subtotal_minor - discount_minor + tax_minor),
        CONSTRAINT ck_quotes_discount_le_subtotal CHECK (discount_minor <= subtotal_minor),
        CONSTRAINT ck_quotes_due_le_total CHECK (amount_due_now_minor <= total_minor),
        CONSTRAINT ck_quotes_expiry_after_created CHECK (expires_at > created_at),
        CONSTRAINT ck_quotes_end_after_pickup CHECK (estimated_end_at > pickup_at),
        CONSTRAINT ck_quotes_accepted_has_timestamp CHECK (status <> 'accepted' OR accepted_at IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quotes_user_status ON quotes (user_id, status, created_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quotes_expiring ON quotes (expires_at) WHERE status = 'active'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quotes_tariff_version ON quotes (tariff_version_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quotes_search_request_id_fk ON quotes (search_request_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quotes_service_type_id_fk ON quotes (service_type_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quotes_service_area_id_fk ON quotes (service_area_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quotes_vehicle_category_id_fk ON quotes (vehicle_category_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quotes_package_id_fk ON quotes (package_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quotes_route_id_fk ON quotes (route_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quotes_cancellation_policy_version_id_fk ON quotes (cancellation_policy_version_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quotes_rescheduling_policy_version_id_fk ON quotes (rescheduling_policy_version_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quotes_promotion_id_fk ON quotes (promotion_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_quotes_updated_at BEFORE UPDATE ON quotes FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_quotes_immutable BEFORE UPDATE ON quotes FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('user_id','service_type_id','service_area_id','vehicle_category_id','package_id','route_id','guarantee_type','pickup_at','estimated_end_at','passenger_count','tariff_version_id','cancellation_policy_version_id','rescheduling_policy_version_id','promotion_id','currency','subtotal_minor','discount_minor','tax_minor','total_minor','amount_due_now_minor','expires_at','price_hash','pricing_snapshot')
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_quotes_no_delete BEFORE DELETE ON quotes FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE quotes IS 'TRANSACTIONAL: Immutable priced offer. Reproducible from tariff/policy versions and the pricing snapshot.'
    `);
    await queryRunner.query(`
      CREATE TABLE quote_items (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        quote_id UUID NOT NULL,
        item_sequence SMALLINT NOT NULL,
        item_type TEXT NOT NULL,
        description VARCHAR(300) NOT NULL,
        distance_km NUMERIC(9,2),
        duration_minutes INTEGER,
        amount_minor BIGINT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_quote_items PRIMARY KEY (id),
        CONSTRAINT fk_quote_items_quote_id FOREIGN KEY (quote_id) REFERENCES quotes (id) ON DELETE RESTRICT,
        CONSTRAINT ck_quote_items_item_sequence_pos CHECK (item_sequence > 0),
        CONSTRAINT ck_quote_items_item_type CHECK (item_type IN ('leg', 'day', 'package', 'return_leg')),
        CONSTRAINT ck_quote_items_amount_minor_fmt CHECK (amount_minor >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_quote_items_quote_sequence ON quote_items (quote_id, item_sequence)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_quote_items_append_only BEFORE UPDATE OR DELETE ON quote_items FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE quote_items IS 'TRANSACTIONAL: Trip legs / days priced inside a quote.'
    `);
    await queryRunner.query(`
      CREATE TABLE quote_fare_components (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        quote_id UUID NOT NULL,
        quote_item_id UUID,
        pricing_component_id UUID NOT NULL,
        line_kind TEXT NOT NULL,
        charge_status TEXT NOT NULL,
        counts_toward_total BOOLEAN NOT NULL DEFAULT true,
        description VARCHAR(300) NOT NULL,
        quantity NUMERIC(12,3) NOT NULL DEFAULT 1,
        unit_amount_minor BIGINT NOT NULL,
        amount_minor BIGINT NOT NULL,
        tax_rate_id UUID,
        tax_rate_bps INTEGER,
        line_order SMALLINT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_quote_fare_components PRIMARY KEY (id),
        CONSTRAINT fk_quote_fare_components_quote_id FOREIGN KEY (quote_id) REFERENCES quotes (id) ON DELETE RESTRICT,
        CONSTRAINT fk_quote_fare_components_quote_item_id FOREIGN KEY (quote_item_id) REFERENCES quote_items (id) ON DELETE RESTRICT,
        CONSTRAINT fk_quote_fare_components_pricing_component_id FOREIGN KEY (pricing_component_id) REFERENCES pricing_components (id) ON DELETE RESTRICT,
        CONSTRAINT fk_quote_fare_components_tax_rate_id FOREIGN KEY (tax_rate_id) REFERENCES tax_rates (id) ON DELETE RESTRICT,
        CONSTRAINT ck_quote_fare_components_line_kind CHECK (line_kind IN ('charge', 'discount', 'tax')),
        CONSTRAINT ck_quote_fare_components_charge_status CHECK (charge_status IN ('included', 'estimated', 'payable_at_actual')),
        CONSTRAINT ck_quote_fare_components_line_order_nonneg CHECK (line_order >= 0),
        CONSTRAINT ck_quote_fare_components_sign_by_kind CHECK ((line_kind = 'discount' AND amount_minor <= 0) OR (line_kind <> 'discount' AND amount_minor >= 0)),
        CONSTRAINT ck_quote_fare_components_quantity_positive CHECK (quantity > 0)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quote_fare_components_quote_order ON quote_fare_components (quote_id, line_order)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quote_fare_components_quote_item_id_fk ON quote_fare_components (quote_item_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quote_fare_components_pricing_component_id_fk ON quote_fare_components (pricing_component_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quote_fare_components_tax_rate_id_fk ON quote_fare_components (tax_rate_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_quote_fare_components_append_only BEFORE UPDATE OR DELETE ON quote_fare_components FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE quote_fare_components IS 'TRANSACTIONAL: Itemised fare lines of a quote (discounts negative). Sum is verified against quote totals at commit.'
    `);
    await queryRunner.query(`
      CREATE TABLE quote_stops (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        quote_id UUID NOT NULL,
        stop_sequence SMALLINT NOT NULL,
        stop_type TEXT NOT NULL,
        place_id UUID,
        address TEXT NOT NULL,
        location geometry(Point,4326) NOT NULL,
        planned_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_quote_stops PRIMARY KEY (id),
        CONSTRAINT fk_quote_stops_quote_id FOREIGN KEY (quote_id) REFERENCES quotes (id) ON DELETE RESTRICT,
        CONSTRAINT fk_quote_stops_place_id FOREIGN KEY (place_id) REFERENCES places (id) ON DELETE RESTRICT,
        CONSTRAINT ck_quote_stops_stop_sequence_pos CHECK (stop_sequence > 0),
        CONSTRAINT ck_quote_stops_stop_type CHECK (stop_type IN ('pickup', 'stop', 'drop', 'return_pickup')),
        CONSTRAINT ck_quote_stops_location_fmt CHECK (ST_X(location) BETWEEN -180 AND 180 AND ST_Y(location) BETWEEN -90 AND 90)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_quote_stops_quote_sequence ON quote_stops (quote_id, stop_sequence)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_quote_stops_place_id_fk ON quote_stops (place_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_quote_stops_append_only BEFORE UPDATE OR DELETE ON quote_stops FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE quote_stops IS 'TRANSACTIONAL: Pick-up, intermediate, drop and return stops frozen with the quote.'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS quote_stops CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS quote_fare_components CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS quote_items CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS quotes CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS search_request_stops CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS search_requests CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS search_sessions CASCADE
    `);
  }
}
