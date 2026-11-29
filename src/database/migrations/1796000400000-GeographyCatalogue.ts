// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.3)
import { MigrationInterface, QueryRunner } from 'typeorm';

export class GeographyCatalogue1796000400000 implements MigrationInterface {
  name = 'GeographyCatalogue1796000400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE countries (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        iso2 CHAR(2) NOT NULL,
        iso3 CHAR(3) NOT NULL,
        name VARCHAR(100) NOT NULL,
        currency_code CHAR(3) NOT NULL DEFAULT 'INR',
        phone_code VARCHAR(6),
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_countries PRIMARY KEY (id),
        CONSTRAINT ck_countries_currency_code_fmt CHECK (currency_code ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_countries_iso2_upper CHECK (iso2 ~ '^[A-Z]{2}$'),
        CONSTRAINT ck_countries_iso3_upper CHECK (iso3 ~ '^[A-Z]{3}$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_countries_iso2 ON countries (iso2)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_countries_iso3 ON countries (iso3)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_countries_updated_at BEFORE UPDATE ON countries FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE countries IS 'MASTER: ISO 3166 countries (India-first).'
    `);
    await queryRunner.query(`
      CREATE TABLE states (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        country_id UUID NOT NULL,
        name VARCHAR(100) NOT NULL,
        code VARCHAR(10),
        gst_state_code CHAR(2),
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_states PRIMARY KEY (id),
        CONSTRAINT fk_states_country_id FOREIGN KEY (country_id) REFERENCES countries (id) ON DELETE RESTRICT,
        CONSTRAINT ck_states_gst_code_numeric CHECK (gst_state_code IS NULL OR gst_state_code ~ '^[0-9]{2}$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_states_country_name ON states (country_id, name)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_states_updated_at BEFORE UPDATE ON states FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE states IS 'MASTER: States / union territories.'
    `);
    await queryRunner.query(`
      CREATE TABLE cities (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        state_id UUID NOT NULL,
        name VARCHAR(100) NOT NULL,
        location geometry(Point,4326),
        timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_cities PRIMARY KEY (id),
        CONSTRAINT fk_cities_state_id FOREIGN KEY (state_id) REFERENCES states (id) ON DELETE RESTRICT,
        CONSTRAINT ck_cities_location_fmt CHECK (ST_X(location) BETWEEN -180 AND 180 AND ST_Y(location) BETWEEN -90 AND 90)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_cities_state_name ON cities (state_id, name)
    `);
    await queryRunner.query(`
      CREATE INDEX gx_cities_location ON cities USING gist (location) WHERE location IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_cities_updated_at BEFORE UPDATE ON cities FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE cities IS 'MASTER: Cities in which the platform may operate.'
    `);
    await queryRunner.query(`
      CREATE TABLE service_areas (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        city_id UUID NOT NULL,
        code VARCHAR(40) NOT NULL,
        name VARCHAR(150) NOT NULL,
        boundary geometry(MultiPolygon,4326) NOT NULL,
        timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
        min_lead_time_minutes INTEGER NOT NULL DEFAULT 0,
        pre_buffer_minutes INTEGER NOT NULL DEFAULT 0,
        post_buffer_minutes INTEGER NOT NULL DEFAULT 0,
        book_now_enabled BOOLEAN NOT NULL DEFAULT false,
        status TEXT NOT NULL DEFAULT 'draft',
        effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
        effective_until TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_service_areas PRIMARY KEY (id),
        CONSTRAINT fk_service_areas_city_id FOREIGN KEY (city_id) REFERENCES cities (id) ON DELETE RESTRICT,
        CONSTRAINT ck_service_areas_boundary_fmt CHECK (ST_IsValid(boundary)),
        CONSTRAINT ck_service_areas_min_lead_time_minutes_nonneg CHECK (min_lead_time_minutes >= 0),
        CONSTRAINT ck_service_areas_pre_buffer_minutes_nonneg CHECK (pre_buffer_minutes >= 0),
        CONSTRAINT ck_service_areas_post_buffer_minutes_nonneg CHECK (post_buffer_minutes >= 0),
        CONSTRAINT ck_service_areas_status CHECK (status IN ('draft', 'active', 'inactive')),
        CONSTRAINT ck_service_areas_effective_order CHECK (effective_until IS NULL OR effective_until > effective_from),
        CONSTRAINT ck_service_areas_code_format CHECK (code ~ '^[A-Z0-9_]+$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_service_areas_code ON service_areas (code)
    `);
    await queryRunner.query(`
      CREATE INDEX gx_service_areas_boundary ON service_areas USING gist (boundary)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_service_areas_city_status ON service_areas (city_id, status) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_service_areas_updated_at BEFORE UPDATE ON service_areas FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE service_areas IS 'MASTER: Operating zones with PostGIS boundaries and operational lead/buffer settings.'
    `);
    await queryRunner.query(`
      CREATE TABLE places (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        city_id UUID,
        place_type TEXT NOT NULL,
        name VARCHAR(200) NOT NULL,
        code VARCHAR(10),
        address TEXT,
        location geometry(Point,4326) NOT NULL,
        provider_place_id VARCHAR(200),
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_places PRIMARY KEY (id),
        CONSTRAINT fk_places_city_id FOREIGN KEY (city_id) REFERENCES cities (id) ON DELETE RESTRICT,
        CONSTRAINT ck_places_place_type CHECK (place_type IN ('airport', 'railway_station', 'bus_station', 'hotel', 'landmark', 'address', 'other')),
        CONSTRAINT ck_places_location_fmt CHECK (ST_X(location) BETWEEN -180 AND 180 AND ST_Y(location) BETWEEN -90 AND 90)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_places_type_code ON places (place_type, code) WHERE code IS NOT NULL AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_places_provider_place ON places (provider_place_id) WHERE provider_place_id IS NOT NULL AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX gx_places_location ON places USING gist (location)
    `);
    await queryRunner.query(`
      CREATE INDEX gx_places_location_geog ON places USING gist ((location::geography))
    `);
    await queryRunner.query(`
      CREATE INDEX ix_places_city_type ON places (city_id, place_type) WHERE deleted_at IS NULL AND is_active
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_places_updated_at BEFORE UPDATE ON places FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE places IS 'MASTER: Airports, railway stations, hotels, landmarks and other pick-up / drop-off locations.'
    `);
    await queryRunner.query(`
      CREATE TABLE service_types (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        code VARCHAR(40) NOT NULL,
        name VARCHAR(100) NOT NULL,
        trip_type TEXT NOT NULL,
        billing_basis TEXT NOT NULL,
        requires_return BOOLEAN NOT NULL DEFAULT false,
        description TEXT,
        display_order SMALLINT NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_service_types PRIMARY KEY (id),
        CONSTRAINT ck_service_types_trip_type CHECK (trip_type IN ('one_way', 'round_trip', 'hourly_rental', 'multi_day', 'airport_transfer')),
        CONSTRAINT ck_service_types_billing_basis CHECK (billing_basis IN ('distance', 'hourly', 'package', 'multi_day')),
        CONSTRAINT ck_service_types_display_order_nonneg CHECK (display_order >= 0),
        CONSTRAINT ck_service_types_status CHECK (status IN ('active', 'inactive')),
        CONSTRAINT ck_service_types_code_format CHECK (code ~ '^[A-Z0-9_]+$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_service_types_code ON service_types (code)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_service_types_updated_at BEFORE UPDATE ON service_types FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE service_types IS 'MASTER: Travel service types (local, airport transfer, outstation, ...). Seeded reference data.'
    `);
    await queryRunner.query(`
      CREATE TABLE routes (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        origin_place_id UUID NOT NULL,
        destination_place_id UUID NOT NULL,
        service_type_id UUID,
        distance_km NUMERIC(9,2) NOT NULL,
        estimated_duration_minutes INTEGER NOT NULL,
        geometry geometry(LineString,4326),
        is_available BOOLEAN NOT NULL DEFAULT true,
        status TEXT NOT NULL DEFAULT 'draft',
        effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
        effective_until TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_routes PRIMARY KEY (id),
        CONSTRAINT fk_routes_origin_place_id FOREIGN KEY (origin_place_id) REFERENCES places (id) ON DELETE RESTRICT,
        CONSTRAINT fk_routes_destination_place_id FOREIGN KEY (destination_place_id) REFERENCES places (id) ON DELETE RESTRICT,
        CONSTRAINT fk_routes_service_type_id FOREIGN KEY (service_type_id) REFERENCES service_types (id) ON DELETE RESTRICT,
        CONSTRAINT ck_routes_estimated_duration_minutes_pos CHECK (estimated_duration_minutes > 0),
        CONSTRAINT ck_routes_geometry_fmt CHECK (ST_IsValid(geometry)),
        CONSTRAINT ck_routes_status CHECK (status IN ('draft', 'active', 'inactive')),
        CONSTRAINT ck_routes_distinct_endpoints CHECK (origin_place_id <> destination_place_id),
        CONSTRAINT ck_routes_distance_positive CHECK (distance_km > 0),
        CONSTRAINT ck_routes_effective_order CHECK (effective_until IS NULL OR effective_until > effective_from)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_routes_active_pair ON routes (origin_place_id, destination_place_id, COALESCE(service_type_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE status = 'active' AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_routes_destination ON routes (destination_place_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_routes_service_type_id_fk ON routes (service_type_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_routes_updated_at BEFORE UPDATE ON routes FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE routes IS 'MASTER: Priced/available place-to-place route legs with distance and duration.'
    `);
    await queryRunner.query(`
      CREATE TABLE route_stops (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        route_id UUID NOT NULL,
        place_id UUID NOT NULL,
        stop_sequence SMALLINT NOT NULL,
        distance_from_origin_km NUMERIC(9,2) NOT NULL,
        duration_from_origin_minutes INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_route_stops PRIMARY KEY (id),
        CONSTRAINT fk_route_stops_route_id FOREIGN KEY (route_id) REFERENCES routes (id) ON DELETE CASCADE,
        CONSTRAINT fk_route_stops_place_id FOREIGN KEY (place_id) REFERENCES places (id) ON DELETE RESTRICT,
        CONSTRAINT ck_route_stops_stop_sequence_pos CHECK (stop_sequence > 0),
        CONSTRAINT ck_route_stops_distance_from_origin_km_nonneg CHECK (distance_from_origin_km >= 0),
        CONSTRAINT ck_route_stops_duration_from_origin_minutes_nonneg CHECK (duration_from_origin_minutes >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_route_stops_route_sequence ON route_stops (route_id, stop_sequence)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_route_stops_route_place ON route_stops (route_id, place_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_route_stops_place ON route_stops (place_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_route_stops_updated_at BEFORE UPDATE ON route_stops FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE route_stops IS 'ASSOCIATION: Ordered intermediate stops on a route.'
    `);
    await queryRunner.query(`
      CREATE TABLE vehicle_categories (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        code VARCHAR(40) NOT NULL,
        name VARCHAR(100) NOT NULL,
        vehicle_class TEXT NOT NULL,
        passenger_capacity SMALLINT NOT NULL,
        large_luggage_capacity SMALLINT NOT NULL DEFAULT 0,
        small_luggage_capacity SMALLINT NOT NULL DEFAULT 0,
        ac_available BOOLEAN NOT NULL DEFAULT true,
        rank_order SMALLINT NOT NULL DEFAULT 0,
        display_order SMALLINT NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'draft',
        description TEXT,
        image_file_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_vehicle_categories PRIMARY KEY (id),
        CONSTRAINT fk_vehicle_categories_image_file_id FOREIGN KEY (image_file_id) REFERENCES stored_files (id) ON DELETE SET NULL,
        CONSTRAINT ck_vehicle_categories_vehicle_class CHECK (vehicle_class IN ('hatchback', 'sedan', 'suv', 'mpv', 'van', 'tempo_traveller', 'mini_bus', 'other')),
        CONSTRAINT ck_vehicle_categories_large_luggage_capacity_nonneg CHECK (large_luggage_capacity >= 0),
        CONSTRAINT ck_vehicle_categories_small_luggage_capacity_nonneg CHECK (small_luggage_capacity >= 0),
        CONSTRAINT ck_vehicle_categories_rank_order_nonneg CHECK (rank_order >= 0),
        CONSTRAINT ck_vehicle_categories_display_order_nonneg CHECK (display_order >= 0),
        CONSTRAINT ck_vehicle_categories_status CHECK (status IN ('draft', 'active', 'inactive')),
        CONSTRAINT ck_vehicle_categories_capacity_range CHECK (passenger_capacity BETWEEN 4 AND 16),
        CONSTRAINT ck_vehicle_categories_code_format CHECK (code ~ '^[A-Z0-9_]+$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_vehicle_categories_code ON vehicle_categories (code)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicle_categories_status_order ON vehicle_categories (status, display_order) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicle_categories_capacity ON vehicle_categories (passenger_capacity)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_vehicle_categories_image_file_id_fk ON vehicle_categories (image_file_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_vehicle_categories_updated_at BEFORE UPDATE ON vehicle_categories FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE vehicle_categories IS 'MASTER: Configurable vehicle categories (4-16 passengers). Carries no pricing.'
    `);
    await queryRunner.query(`
      CREATE TABLE vehicle_category_features (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        vehicle_category_id UUID NOT NULL,
        feature_code VARCHAR(60) NOT NULL,
        label VARCHAR(120) NOT NULL,
        display_order SMALLINT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_vehicle_category_features PRIMARY KEY (id),
        CONSTRAINT fk_vehicle_category_features_vehicle_category_id FOREIGN KEY (vehicle_category_id) REFERENCES vehicle_categories (id) ON DELETE CASCADE,
        CONSTRAINT ck_vehicle_category_features_display_order_nonneg CHECK (display_order >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_vehicle_category_features_category_feature ON vehicle_category_features (vehicle_category_id, feature_code)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_vehicle_category_features_updated_at BEFORE UPDATE ON vehicle_category_features FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE vehicle_category_features IS 'ASSOCIATION: Amenities / features offered by a vehicle category.'
    `);
    await queryRunner.query(`
      CREATE TABLE travel_packages (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        code VARCHAR(40) NOT NULL,
        name VARCHAR(150) NOT NULL,
        service_type_id UUID NOT NULL,
        service_area_id UUID,
        vehicle_category_id UUID,
        included_hours SMALLINT,
        included_km INTEGER,
        included_days SMALLINT,
        description TEXT,
        display_order SMALLINT NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'draft',
        effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
        effective_until TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_travel_packages PRIMARY KEY (id),
        CONSTRAINT fk_travel_packages_service_type_id FOREIGN KEY (service_type_id) REFERENCES service_types (id) ON DELETE RESTRICT,
        CONSTRAINT fk_travel_packages_service_area_id FOREIGN KEY (service_area_id) REFERENCES service_areas (id) ON DELETE RESTRICT,
        CONSTRAINT fk_travel_packages_vehicle_category_id FOREIGN KEY (vehicle_category_id) REFERENCES vehicle_categories (id) ON DELETE RESTRICT,
        CONSTRAINT ck_travel_packages_display_order_nonneg CHECK (display_order >= 0),
        CONSTRAINT ck_travel_packages_status CHECK (status IN ('draft', 'active', 'inactive')),
        CONSTRAINT ck_travel_packages_effective_order CHECK (effective_until IS NULL OR effective_until > effective_from),
        CONSTRAINT ck_travel_packages_included_positive CHECK ((included_hours IS NULL OR included_hours > 0) AND (included_km IS NULL OR included_km > 0) AND (included_days IS NULL OR included_days > 0))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_travel_packages_code ON travel_packages (code)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_travel_packages_area_category_status ON travel_packages (service_area_id, vehicle_category_id, status) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_travel_packages_service_type_id_fk ON travel_packages (service_type_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_travel_packages_vehicle_category_id_fk ON travel_packages (vehicle_category_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_travel_packages_updated_at BEFORE UPDATE ON travel_packages FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE travel_packages IS 'MASTER: Configurable travel packages (e.g. hourly rental, multi-day). No price: pricing lives in tariffs.'
    `);
    await queryRunner.query(`
      CREATE TABLE package_routes (
        package_id UUID NOT NULL,
        route_id UUID NOT NULL,
        display_order SMALLINT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_package_routes PRIMARY KEY (package_id, route_id),
        CONSTRAINT fk_package_routes_package_id FOREIGN KEY (package_id) REFERENCES travel_packages (id) ON DELETE CASCADE,
        CONSTRAINT fk_package_routes_route_id FOREIGN KEY (route_id) REFERENCES routes (id) ON DELETE RESTRICT,
        CONSTRAINT ck_package_routes_display_order_nonneg CHECK (display_order >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_package_routes_route ON package_routes (route_id)
    `);
    await queryRunner.query(`
      COMMENT ON TABLE package_routes IS 'ASSOCIATION: Routes included in a package.'
    `);
    await queryRunner.query(`
      CREATE TABLE package_inclusions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        package_id UUID NOT NULL,
        description VARCHAR(300) NOT NULL,
        display_order SMALLINT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_package_inclusions PRIMARY KEY (id),
        CONSTRAINT fk_package_inclusions_package_id FOREIGN KEY (package_id) REFERENCES travel_packages (id) ON DELETE CASCADE,
        CONSTRAINT ck_package_inclusions_display_order_nonneg CHECK (display_order >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_package_inclusions_package_id_fk ON package_inclusions (package_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_package_inclusions_updated_at BEFORE UPDATE ON package_inclusions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE package_inclusions IS 'MASTER: What a package includes.'
    `);
    await queryRunner.query(`
      CREATE TABLE package_exclusions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        package_id UUID NOT NULL,
        description VARCHAR(300) NOT NULL,
        display_order SMALLINT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_package_exclusions PRIMARY KEY (id),
        CONSTRAINT fk_package_exclusions_package_id FOREIGN KEY (package_id) REFERENCES travel_packages (id) ON DELETE CASCADE,
        CONSTRAINT ck_package_exclusions_display_order_nonneg CHECK (display_order >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_package_exclusions_package_id_fk ON package_exclusions (package_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_package_exclusions_updated_at BEFORE UPDATE ON package_exclusions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE package_exclusions IS 'MASTER: What a package excludes.'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS package_exclusions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS package_inclusions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS package_routes CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS travel_packages CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS vehicle_category_features CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS vehicle_categories CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS route_stops CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS routes CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS service_types CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS places CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS service_areas CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS cities CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS states CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS countries CASCADE
    `);
  }
}
