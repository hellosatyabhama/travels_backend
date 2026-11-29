// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.5)
import { MigrationInterface, QueryRunner } from 'typeorm';

export class PricingPolicies1796000600000 implements MigrationInterface {
  name = 'PricingPolicies1796000600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE pricing_components (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        code VARCHAR(60) NOT NULL,
        name VARCHAR(120) NOT NULL,
        component_kind TEXT NOT NULL,
        default_charge_status TEXT NOT NULL DEFAULT 'included',
        display_order SMALLINT NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_pricing_components PRIMARY KEY (id),
        CONSTRAINT ck_pricing_components_component_kind CHECK (component_kind IN ('charge', 'fee', 'tax', 'discount', 'adjustment')),
        CONSTRAINT ck_pricing_components_default_charge_status CHECK (default_charge_status IN ('included', 'estimated', 'payable_at_actual')),
        CONSTRAINT ck_pricing_components_display_order_nonneg CHECK (display_order >= 0),
        CONSTRAINT ck_pricing_components_status CHECK (status IN ('active', 'inactive')),
        CONSTRAINT ck_pricing_components_code_format CHECK (code ~ '^[a-z0-9_]+$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_pricing_components_code ON pricing_components (code)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_pricing_components_updated_at BEFORE UPDATE ON pricing_components FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE pricing_components IS 'CONFIGURATION: Catalogue of fare component types (base fare, distance, night, toll, tax, discount ...). Seeded reference data.'
    `);
    await queryRunner.query(`
      CREATE TABLE tax_rates (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        code VARCHAR(40) NOT NULL,
        name VARCHAR(120) NOT NULL,
        tax_type TEXT NOT NULL,
        rate_bps INTEGER NOT NULL,
        hsn_sac_code VARCHAR(8),
        effective_from DATE NOT NULL,
        effective_until DATE,
        status TEXT NOT NULL DEFAULT 'draft',
        validity DATERANGE GENERATED ALWAYS AS (daterange(effective_from,effective_until,'[)')) STORED,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_tax_rates PRIMARY KEY (id),
        CONSTRAINT ck_tax_rates_tax_type CHECK (tax_type IN ('cgst', 'sgst', 'igst', 'cess', 'tcs', 'other')),
        CONSTRAINT ck_tax_rates_rate_bps_fmt CHECK (rate_bps BETWEEN 0 AND 10000),
        CONSTRAINT ck_tax_rates_status CHECK (status IN ('draft', 'active', 'retired')),
        CONSTRAINT ck_tax_rates_effective_order CHECK (effective_until IS NULL OR effective_until > effective_from),
        CONSTRAINT ex_tax_rates_no_overlap_active EXCLUDE USING gist (code WITH =, validity WITH &&) WHERE (status = 'active')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_tax_rates_code_from ON tax_rates (code, effective_from)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_tax_rates_updated_at BEFORE UPDATE ON tax_rates FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE tax_rates IS 'CONFIGURATION: Configurable tax rates with effective dating. No rates are seeded (tax treatment requires accounting confirmation).'
    `);
    await queryRunner.query(`
      CREATE TABLE tariff_plans (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        code VARCHAR(60) NOT NULL,
        name VARCHAR(150) NOT NULL,
        service_type_id UUID NOT NULL,
        service_area_id UUID,
        vehicle_category_id UUID,
        route_id UUID,
        package_id UUID,
        status TEXT NOT NULL DEFAULT 'draft',
        priority SMALLINT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_tariff_plans PRIMARY KEY (id),
        CONSTRAINT fk_tariff_plans_service_type_id FOREIGN KEY (service_type_id) REFERENCES service_types (id) ON DELETE RESTRICT,
        CONSTRAINT fk_tariff_plans_service_area_id FOREIGN KEY (service_area_id) REFERENCES service_areas (id) ON DELETE RESTRICT,
        CONSTRAINT fk_tariff_plans_vehicle_category_id FOREIGN KEY (vehicle_category_id) REFERENCES vehicle_categories (id) ON DELETE RESTRICT,
        CONSTRAINT fk_tariff_plans_route_id FOREIGN KEY (route_id) REFERENCES routes (id) ON DELETE RESTRICT,
        CONSTRAINT fk_tariff_plans_package_id FOREIGN KEY (package_id) REFERENCES travel_packages (id) ON DELETE RESTRICT,
        CONSTRAINT ck_tariff_plans_status CHECK (status IN ('draft', 'active', 'archived')),
        CONSTRAINT ck_tariff_plans_priority_nonneg CHECK (priority >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_tariff_plans_code ON tariff_plans (code)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_tariff_plans_applicability ON tariff_plans (service_type_id, service_area_id, vehicle_category_id, route_id, package_id) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_tariff_plans_category ON tariff_plans (vehicle_category_id) WHERE vehicle_category_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_tariff_plans_route ON tariff_plans (route_id) WHERE route_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_tariff_plans_package ON tariff_plans (package_id) WHERE package_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_tariff_plans_service_area_id_fk ON tariff_plans (service_area_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_tariff_plans_updated_at BEFORE UPDATE ON tariff_plans FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE tariff_plans IS 'CONFIGURATION: Applicability envelope of a tariff (service type x area x category x route x package).'
    `);
    await queryRunner.query(`
      CREATE TABLE tariff_versions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        tariff_plan_id UUID NOT NULL,
        version_number INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        effective_from TIMESTAMPTZ NOT NULL,
        effective_until TIMESTAMPTZ,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        base_fare_minor BIGINT NOT NULL DEFAULT 0,
        per_km_minor BIGINT NOT NULL DEFAULT 0,
        per_hour_minor BIGINT NOT NULL DEFAULT 0,
        minimum_billing_minor BIGINT NOT NULL DEFAULT 0,
        included_km INTEGER,
        included_hours INTEGER,
        min_km_per_day INTEGER,
        extra_km_minor BIGINT NOT NULL DEFAULT 0,
        extra_hour_minor BIGINT NOT NULL DEFAULT 0,
        driver_allowance_per_day_minor BIGINT NOT NULL DEFAULT 0,
        night_window_start TIME,
        night_window_end TIME,
        night_charge_minor BIGINT NOT NULL DEFAULT 0,
        waiting_free_minutes INTEGER NOT NULL DEFAULT 0,
        waiting_per_minute_minor BIGINT NOT NULL DEFAULT 0,
        toll_handling TEXT NOT NULL DEFAULT 'payable_at_actual',
        parking_handling TEXT NOT NULL DEFAULT 'payable_at_actual',
        distance_basis TEXT NOT NULL DEFAULT 'pickup_to_drop',
        platform_fee_minor BIGINT NOT NULL DEFAULT 0,
        published_at TIMESTAMPTZ,
        published_by UUID,
        content_sha256 CHAR(64),
        validity TSTZRANGE GENERATED ALWAYS AS (tstzrange(effective_from,effective_until,'[)')) STORED,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_tariff_versions PRIMARY KEY (id),
        CONSTRAINT fk_tariff_versions_tariff_plan_id FOREIGN KEY (tariff_plan_id) REFERENCES tariff_plans (id) ON DELETE RESTRICT,
        CONSTRAINT fk_tariff_versions_published_by FOREIGN KEY (published_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_tariff_versions_version_number_pos CHECK (version_number > 0),
        CONSTRAINT ck_tariff_versions_status CHECK (status IN ('draft', 'published', 'retired')),
        CONSTRAINT ck_tariff_versions_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_tariff_versions_base_fare_minor_fmt CHECK (base_fare_minor >= 0),
        CONSTRAINT ck_tariff_versions_per_km_minor_fmt CHECK (per_km_minor >= 0),
        CONSTRAINT ck_tariff_versions_per_hour_minor_fmt CHECK (per_hour_minor >= 0),
        CONSTRAINT ck_tariff_versions_minimum_billing_minor_fmt CHECK (minimum_billing_minor >= 0),
        CONSTRAINT ck_tariff_versions_extra_km_minor_fmt CHECK (extra_km_minor >= 0),
        CONSTRAINT ck_tariff_versions_extra_hour_minor_fmt CHECK (extra_hour_minor >= 0),
        CONSTRAINT ck_tariff_versions_driver_allowance_per_day_minor_fmt CHECK (driver_allowance_per_day_minor >= 0),
        CONSTRAINT ck_tariff_versions_night_charge_minor_fmt CHECK (night_charge_minor >= 0),
        CONSTRAINT ck_tariff_versions_waiting_free_minutes_nonneg CHECK (waiting_free_minutes >= 0),
        CONSTRAINT ck_tariff_versions_waiting_per_minute_minor_fmt CHECK (waiting_per_minute_minor >= 0),
        CONSTRAINT ck_tariff_versions_toll_handling CHECK (toll_handling IN ('included', 'estimated', 'payable_at_actual')),
        CONSTRAINT ck_tariff_versions_parking_handling CHECK (parking_handling IN ('included', 'estimated', 'payable_at_actual')),
        CONSTRAINT ck_tariff_versions_distance_basis CHECK (distance_basis IN ('pickup_to_drop', 'garage_to_garage')),
        CONSTRAINT ck_tariff_versions_platform_fee_minor_fmt CHECK (platform_fee_minor >= 0),
        CONSTRAINT ck_tariff_versions_content_sha256_fmt CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
        CONSTRAINT ck_tariff_versions_effective_order CHECK (effective_until IS NULL OR effective_until > effective_from),
        CONSTRAINT ck_tariff_versions_published_has_audit CHECK (status <> 'published' OR (published_at IS NOT NULL AND content_sha256 IS NOT NULL)),
        CONSTRAINT ck_tariff_versions_night_window_pair CHECK ((night_window_start IS NULL) = (night_window_end IS NULL)),
        CONSTRAINT ck_tariff_versions_included_positive CHECK ((included_km IS NULL OR included_km >= 0) AND (included_hours IS NULL OR included_hours >= 0)),
        CONSTRAINT ex_tariff_versions_no_overlap_published EXCLUDE USING gist (tariff_plan_id WITH =, validity WITH &&) WHERE (status = 'published')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_tariff_versions_plan_version ON tariff_versions (tariff_plan_id, version_number)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_tariff_versions_plan_status ON tariff_versions (tariff_plan_id, status, effective_from)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_tariff_versions_published_by_fk ON tariff_versions (published_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_tariff_versions_updated_at BEFORE UPDATE ON tariff_versions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_tariff_versions_locked BEFORE UPDATE OR DELETE ON tariff_versions FOR EACH ROW EXECUTE FUNCTION fn_forbid_locked_change('published', 'retired', 'effective_until', 'validity', 'updated_at')
    `);
    await queryRunner.query(`
      COMMENT ON TABLE tariff_versions IS 'CONFIGURATION: Immutable-once-published tariff parameters. Quotes/bookings keep the version they accepted.'
    `);
    await queryRunner.query(`
      CREATE TABLE tariff_rules (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        tariff_version_id UUID NOT NULL,
        name VARCHAR(120) NOT NULL,
        rule_type TEXT NOT NULL,
        pricing_component_id UUID NOT NULL,
        adjustment_type TEXT NOT NULL,
        flat_amount_minor BIGINT,
        rate_bps INTEGER,
        applies_from_time TIME,
        applies_until_time TIME,
        applies_from_date DATE,
        applies_until_date DATE,
        conditions JSONB NOT NULL DEFAULT '{}'::jsonb,
        priority SMALLINT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_tariff_rules PRIMARY KEY (id),
        CONSTRAINT fk_tariff_rules_tariff_version_id FOREIGN KEY (tariff_version_id) REFERENCES tariff_versions (id) ON DELETE CASCADE,
        CONSTRAINT fk_tariff_rules_pricing_component_id FOREIGN KEY (pricing_component_id) REFERENCES pricing_components (id) ON DELETE RESTRICT,
        CONSTRAINT ck_tariff_rules_rule_type CHECK (rule_type IN ('peak_period', 'time_of_day', 'date_range', 'weekend', 'distance_slab', 'duration_slab', 'minimum_fare', 'other')),
        CONSTRAINT ck_tariff_rules_adjustment_type CHECK (adjustment_type IN ('flat', 'percent')),
        CONSTRAINT ck_tariff_rules_flat_amount_minor_fmt CHECK (flat_amount_minor >= 0),
        CONSTRAINT ck_tariff_rules_priority_nonneg CHECK (priority >= 0),
        CONSTRAINT ck_tariff_rules_adjustment_matches_type CHECK ((adjustment_type = 'flat' AND flat_amount_minor IS NOT NULL AND rate_bps IS NULL) OR (adjustment_type = 'percent' AND rate_bps IS NOT NULL AND flat_amount_minor IS NULL)),
        CONSTRAINT ck_tariff_rules_rate_range CHECK (rate_bps IS NULL OR rate_bps BETWEEN 0 AND 100000),
        CONSTRAINT ck_tariff_rules_date_order CHECK (applies_until_date IS NULL OR applies_from_date IS NULL OR applies_until_date >= applies_from_date)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_tariff_rules_version_priority ON tariff_rules (tariff_version_id, priority)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_tariff_rules_pricing_component_id_fk ON tariff_rules (pricing_component_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_tariff_rules_updated_at BEFORE UPDATE ON tariff_rules FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_tariff_rules_parent_locked BEFORE INSERT OR UPDATE OR DELETE ON tariff_rules FOR EACH ROW EXECUTE FUNCTION fn_forbid_child_change_when_locked('tariff_versions', 'tariff_version_id', 'published')
    `);
    await queryRunner.query(`
      COMMENT ON TABLE tariff_rules IS 'CONFIGURATION: Conditional adjustments attached to a tariff version (peak, time-of-day, date-range, slabs).'
    `);
    await queryRunner.query(`
      CREATE TABLE surcharge_rules (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        code VARCHAR(60) NOT NULL,
        name VARCHAR(150) NOT NULL,
        pricing_component_id UUID NOT NULL,
        service_area_id UUID,
        service_type_id UUID,
        vehicle_category_id UUID,
        adjustment_type TEXT NOT NULL,
        flat_amount_minor BIGINT,
        rate_bps INTEGER,
        conditions JSONB NOT NULL DEFAULT '{}'::jsonb,
        effective_from TIMESTAMPTZ NOT NULL,
        effective_until TIMESTAMPTZ,
        priority SMALLINT NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'draft',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_surcharge_rules PRIMARY KEY (id),
        CONSTRAINT fk_surcharge_rules_pricing_component_id FOREIGN KEY (pricing_component_id) REFERENCES pricing_components (id) ON DELETE RESTRICT,
        CONSTRAINT fk_surcharge_rules_service_area_id FOREIGN KEY (service_area_id) REFERENCES service_areas (id) ON DELETE RESTRICT,
        CONSTRAINT fk_surcharge_rules_service_type_id FOREIGN KEY (service_type_id) REFERENCES service_types (id) ON DELETE RESTRICT,
        CONSTRAINT fk_surcharge_rules_vehicle_category_id FOREIGN KEY (vehicle_category_id) REFERENCES vehicle_categories (id) ON DELETE RESTRICT,
        CONSTRAINT ck_surcharge_rules_adjustment_type CHECK (adjustment_type IN ('flat', 'percent')),
        CONSTRAINT ck_surcharge_rules_flat_amount_minor_fmt CHECK (flat_amount_minor >= 0),
        CONSTRAINT ck_surcharge_rules_priority_nonneg CHECK (priority >= 0),
        CONSTRAINT ck_surcharge_rules_status CHECK (status IN ('draft', 'active', 'inactive')),
        CONSTRAINT ck_surcharge_rules_adjustment_matches_type CHECK ((adjustment_type = 'flat' AND flat_amount_minor IS NOT NULL AND rate_bps IS NULL) OR (adjustment_type = 'percent' AND rate_bps IS NOT NULL AND flat_amount_minor IS NULL)),
        CONSTRAINT ck_surcharge_rules_effective_order CHECK (effective_until IS NULL OR effective_until > effective_from),
        CONSTRAINT ck_surcharge_rules_rate_range CHECK (rate_bps IS NULL OR rate_bps BETWEEN 0 AND 100000)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_surcharge_rules_code ON surcharge_rules (code)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_surcharge_rules_scope ON surcharge_rules (service_area_id, service_type_id, vehicle_category_id, status) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_surcharge_rules_pricing_component_id_fk ON surcharge_rules (pricing_component_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_surcharge_rules_service_type_id_fk ON surcharge_rules (service_type_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_surcharge_rules_vehicle_category_id_fk ON surcharge_rules (vehicle_category_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_surcharge_rules_updated_at BEFORE UPDATE ON surcharge_rules FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE surcharge_rules IS 'CONFIGURATION: Cross-tariff surcharges (airport fee, peak periods, permits) with scope and effective dating.'
    `);
    await queryRunner.query(`
      CREATE TABLE promotions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        code VARCHAR(40) NOT NULL,
        name VARCHAR(150) NOT NULL,
        description TEXT,
        discount_type TEXT NOT NULL,
        discount_bps INTEGER,
        discount_amount_minor BIGINT,
        max_discount_minor BIGINT,
        min_booking_amount_minor BIGINT NOT NULL DEFAULT 0,
        valid_from TIMESTAMPTZ NOT NULL,
        valid_until TIMESTAMPTZ NOT NULL,
        total_redemption_limit INTEGER,
        per_user_limit INTEGER,
        status TEXT NOT NULL DEFAULT 'draft',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_promotions PRIMARY KEY (id),
        CONSTRAINT ck_promotions_discount_type CHECK (discount_type IN ('percent', 'flat')),
        CONSTRAINT ck_promotions_discount_bps_fmt CHECK (discount_bps BETWEEN 0 AND 10000),
        CONSTRAINT ck_promotions_discount_amount_minor_fmt CHECK (discount_amount_minor >= 0),
        CONSTRAINT ck_promotions_max_discount_minor_fmt CHECK (max_discount_minor >= 0),
        CONSTRAINT ck_promotions_min_booking_amount_minor_fmt CHECK (min_booking_amount_minor >= 0),
        CONSTRAINT ck_promotions_status CHECK (status IN ('draft', 'active', 'paused', 'expired')),
        CONSTRAINT ck_promotions_code_format CHECK (code ~ '^[A-Z0-9_-]{3,40}$'),
        CONSTRAINT ck_promotions_discount_matches_type CHECK ((discount_type = 'percent' AND discount_bps IS NOT NULL AND discount_amount_minor IS NULL) OR (discount_type = 'flat' AND discount_amount_minor IS NOT NULL AND discount_bps IS NULL)),
        CONSTRAINT ck_promotions_validity_order CHECK (valid_until > valid_from),
        CONSTRAINT ck_promotions_limits_positive CHECK ((total_redemption_limit IS NULL OR total_redemption_limit > 0) AND (per_user_limit IS NULL OR per_user_limit > 0))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_promotions_code_live ON promotions (code) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_promotions_active_validity ON promotions (status, valid_from, valid_until) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_promotions_updated_at BEFORE UPDATE ON promotions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE promotions IS 'CONFIGURATION: Promo codes with validity and redemption limits.'
    `);
    await queryRunner.query(`
      CREATE TABLE promotion_rules (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        promotion_id UUID NOT NULL,
        service_area_id UUID,
        vehicle_category_id UUID,
        service_type_id UUID,
        route_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_promotion_rules PRIMARY KEY (id),
        CONSTRAINT fk_promotion_rules_promotion_id FOREIGN KEY (promotion_id) REFERENCES promotions (id) ON DELETE CASCADE,
        CONSTRAINT fk_promotion_rules_service_area_id FOREIGN KEY (service_area_id) REFERENCES service_areas (id) ON DELETE RESTRICT,
        CONSTRAINT fk_promotion_rules_vehicle_category_id FOREIGN KEY (vehicle_category_id) REFERENCES vehicle_categories (id) ON DELETE RESTRICT,
        CONSTRAINT fk_promotion_rules_service_type_id FOREIGN KEY (service_type_id) REFERENCES service_types (id) ON DELETE RESTRICT,
        CONSTRAINT fk_promotion_rules_route_id FOREIGN KEY (route_id) REFERENCES routes (id) ON DELETE RESTRICT,
        CONSTRAINT ck_promotion_rules_one_target CHECK (num_nonnulls(service_area_id, vehicle_category_id, service_type_id, route_id) = 1)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_promotion_rules_promotion ON promotion_rules (promotion_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_promotion_rules_service_area_id_fk ON promotion_rules (service_area_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_promotion_rules_vehicle_category_id_fk ON promotion_rules (vehicle_category_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_promotion_rules_service_type_id_fk ON promotion_rules (service_type_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_promotion_rules_route_id_fk ON promotion_rules (route_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_promotion_rules_updated_at BEFORE UPDATE ON promotion_rules FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE promotion_rules IS 'CONFIGURATION: Eligibility rules; exactly one explicit target FK per row (no polymorphism).'
    `);
    await queryRunner.query(`
      CREATE TABLE promotion_redemptions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        promotion_id UUID NOT NULL,
        user_id UUID NOT NULL,
        booking_id UUID NOT NULL,
        discount_minor BIGINT NOT NULL,
        status TEXT NOT NULL DEFAULT 'reserved',
        redeemed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_promotion_redemptions PRIMARY KEY (id),
        CONSTRAINT fk_promotion_redemptions_promotion_id FOREIGN KEY (promotion_id) REFERENCES promotions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_promotion_redemptions_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_promotion_redemptions_discount_minor_fmt CHECK (discount_minor >= 0),
        CONSTRAINT ck_promotion_redemptions_status CHECK (status IN ('reserved', 'redeemed', 'released'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_promotion_redemptions_booking_id ON promotion_redemptions (booking_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_promotion_redemptions_promotion_status ON promotion_redemptions (promotion_id, status)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_promotion_redemptions_user_promotion ON promotion_redemptions (user_id, promotion_id) WHERE status <> 'released'
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_promotion_redemptions_updated_at BEFORE UPDATE ON promotion_redemptions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE promotion_redemptions IS 'TRANSACTIONAL: Redemption of a promotion by a user for a booking (one per booking).'
    `);
    await queryRunner.query(`
      CREATE TABLE policy_definitions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        code VARCHAR(60) NOT NULL,
        policy_type TEXT NOT NULL,
        name VARCHAR(150) NOT NULL,
        description TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_policy_definitions PRIMARY KEY (id),
        CONSTRAINT ck_policy_definitions_policy_type CHECK (policy_type IN ('cancellation', 'rescheduling', 'no_show'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_policy_definitions_code ON policy_definitions (code)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_policy_definitions_updated_at BEFORE UPDATE ON policy_definitions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE policy_definitions IS 'CONFIGURATION: Policy families (cancellation, rescheduling, no-show).'
    `);
    await queryRunner.query(`
      CREATE TABLE policy_versions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        policy_definition_id UUID NOT NULL,
        version_number INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        effective_from TIMESTAMPTZ NOT NULL,
        effective_until TIMESTAMPTZ,
        acknowledgement_text TEXT,
        published_at TIMESTAMPTZ,
        published_by UUID,
        content_sha256 CHAR(64),
        validity TSTZRANGE GENERATED ALWAYS AS (tstzrange(effective_from,effective_until,'[)')) STORED,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_policy_versions PRIMARY KEY (id),
        CONSTRAINT fk_policy_versions_policy_definition_id FOREIGN KEY (policy_definition_id) REFERENCES policy_definitions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_policy_versions_published_by FOREIGN KEY (published_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_policy_versions_version_number_pos CHECK (version_number > 0),
        CONSTRAINT ck_policy_versions_status CHECK (status IN ('draft', 'published', 'retired')),
        CONSTRAINT ck_policy_versions_content_sha256_fmt CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
        CONSTRAINT ck_policy_versions_effective_order CHECK (effective_until IS NULL OR effective_until > effective_from),
        CONSTRAINT ck_policy_versions_published_has_audit CHECK (status <> 'published' OR (published_at IS NOT NULL AND content_sha256 IS NOT NULL)),
        CONSTRAINT ex_policy_versions_no_overlap_published EXCLUDE USING gist (policy_definition_id WITH =, validity WITH &&) WHERE (status = 'published')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_policy_versions_definition_version ON policy_versions (policy_definition_id, version_number)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_policy_versions_published_by_fk ON policy_versions (published_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_policy_versions_updated_at BEFORE UPDATE ON policy_versions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_policy_versions_locked BEFORE UPDATE OR DELETE ON policy_versions FOR EACH ROW EXECUTE FUNCTION fn_forbid_locked_change('published', 'retired', 'effective_until', 'validity', 'updated_at')
    `);
    await queryRunner.query(`
      COMMENT ON TABLE policy_versions IS 'CONFIGURATION: Immutable-once-published policy versions. Bookings snapshot the version accepted.'
    `);
    await queryRunner.query(`
      CREATE TABLE cancellation_policy_rules (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        policy_version_id UUID NOT NULL,
        min_hours_before_pickup INTEGER NOT NULL,
        max_hours_before_pickup INTEGER,
        charge_type TEXT NOT NULL,
        charge_amount_minor BIGINT,
        charge_bps INTEGER,
        refundable_bps INTEGER NOT NULL DEFAULT 10000,
        display_order SMALLINT NOT NULL DEFAULT 0,
        hours_range INT4RANGE GENERATED ALWAYS AS (int4range(min_hours_before_pickup,max_hours_before_pickup,'[)')) STORED,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_cancellation_policy_rules PRIMARY KEY (id),
        CONSTRAINT fk_cancellation_policy_rules_policy_version_id FOREIGN KEY (policy_version_id) REFERENCES policy_versions (id) ON DELETE CASCADE,
        CONSTRAINT ck_cancellation_policy_rules_min_hours_before_pickup_nonneg CHECK (min_hours_before_pickup >= 0),
        CONSTRAINT ck_cancellation_policy_rules_charge_type CHECK (charge_type IN ('none', 'flat', 'percent_of_total', 'percent_of_paid')),
        CONSTRAINT ck_cancellation_policy_rules_charge_amount_minor_fmt CHECK (charge_amount_minor >= 0),
        CONSTRAINT ck_cancellation_policy_rules_charge_bps_fmt CHECK (charge_bps BETWEEN 0 AND 10000),
        CONSTRAINT ck_cancellation_policy_rules_refundable_bps_fmt CHECK (refundable_bps BETWEEN 0 AND 10000),
        CONSTRAINT ck_cancellation_policy_rules_display_order_nonneg CHECK (display_order >= 0),
        CONSTRAINT ck_cancellation_policy_rules_hours_order CHECK (max_hours_before_pickup IS NULL OR max_hours_before_pickup > min_hours_before_pickup),
        CONSTRAINT ck_cancellation_policy_rules_charge_matches_type CHECK ((charge_type = 'none' AND charge_amount_minor IS NULL AND charge_bps IS NULL) OR (charge_type = 'flat' AND charge_amount_minor IS NOT NULL AND charge_bps IS NULL) OR (charge_type IN ('percent_of_total','percent_of_paid') AND charge_bps IS NOT NULL AND charge_amount_minor IS NULL)),
        CONSTRAINT ex_cancellation_policy_rules_no_overlapping_tiers EXCLUDE USING gist (policy_version_id WITH =, hours_range WITH &&)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_cancellation_policy_rules_policy_version_id_fk ON cancellation_policy_rules (policy_version_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_cancellation_policy_rules_updated_at BEFORE UPDATE ON cancellation_policy_rules FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_cancellation_policy_rules_parent_locked BEFORE INSERT OR UPDATE OR DELETE ON cancellation_policy_rules FOR EACH ROW EXECUTE FUNCTION fn_forbid_child_change_when_locked('policy_versions', 'policy_version_id', 'published')
    `);
    await queryRunner.query(`
      COMMENT ON TABLE cancellation_policy_rules IS 'CONFIGURATION: Time-before-pickup tiers: fee and refundable share. Non-overlapping tiers per version.'
    `);
    await queryRunner.query(`
      CREATE TABLE rescheduling_policy_rules (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        policy_version_id UUID NOT NULL,
        min_hours_before_pickup INTEGER NOT NULL,
        max_hours_before_pickup INTEGER,
        is_allowed BOOLEAN NOT NULL DEFAULT true,
        fee_type TEXT NOT NULL,
        fee_amount_minor BIGINT,
        fee_bps INTEGER,
        max_reschedules INTEGER,
        hours_range INT4RANGE GENERATED ALWAYS AS (int4range(min_hours_before_pickup,max_hours_before_pickup,'[)')) STORED,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_rescheduling_policy_rules PRIMARY KEY (id),
        CONSTRAINT fk_rescheduling_policy_rules_policy_version_id FOREIGN KEY (policy_version_id) REFERENCES policy_versions (id) ON DELETE CASCADE,
        CONSTRAINT ck_rescheduling_policy_rules_min_hours_before_pickup_nonneg CHECK (min_hours_before_pickup >= 0),
        CONSTRAINT ck_rescheduling_policy_rules_fee_type CHECK (fee_type IN ('none', 'flat', 'percent_of_total')),
        CONSTRAINT ck_rescheduling_policy_rules_fee_amount_minor_fmt CHECK (fee_amount_minor >= 0),
        CONSTRAINT ck_rescheduling_policy_rules_fee_bps_fmt CHECK (fee_bps BETWEEN 0 AND 10000),
        CONSTRAINT ck_rescheduling_policy_rules_hours_order CHECK (max_hours_before_pickup IS NULL OR max_hours_before_pickup > min_hours_before_pickup),
        CONSTRAINT ck_rescheduling_policy_rules_fee_matches_type CHECK ((fee_type = 'none' AND fee_amount_minor IS NULL AND fee_bps IS NULL) OR (fee_type = 'flat' AND fee_amount_minor IS NOT NULL AND fee_bps IS NULL) OR (fee_type = 'percent_of_total' AND fee_bps IS NOT NULL AND fee_amount_minor IS NULL)),
        CONSTRAINT ex_rescheduling_policy_rules_no_overlapping_tiers EXCLUDE USING gist (policy_version_id WITH =, hours_range WITH &&)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_rescheduling_policy_rules_policy_version_id_fk ON rescheduling_policy_rules (policy_version_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_rescheduling_policy_rules_updated_at BEFORE UPDATE ON rescheduling_policy_rules FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_rescheduling_policy_rules_parent_locked BEFORE INSERT OR UPDATE OR DELETE ON rescheduling_policy_rules FOR EACH ROW EXECUTE FUNCTION fn_forbid_child_change_when_locked('policy_versions', 'policy_version_id', 'published')
    `);
    await queryRunner.query(`
      COMMENT ON TABLE rescheduling_policy_rules IS 'CONFIGURATION: Time-before-pickup tiers for rescheduling: allowed flag, fee, max reschedules.'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS rescheduling_policy_rules CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS cancellation_policy_rules CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS policy_versions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS policy_definitions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS promotion_redemptions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS promotion_rules CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS promotions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS surcharge_rules CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS tariff_rules CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS tariff_versions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS tariff_plans CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS tax_rates CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS pricing_components CASCADE
    `);
  }
}
