import type { MigrationSpec } from '../types';

const NIL = `'00000000-0000-0000-0000-000000000000'::uuid`;
const lockPublished = (t: string) =>
  `CREATE TRIGGER trg_${t}_locked BEFORE UPDATE OR DELETE ON ${t} FOR EACH ROW EXECUTE FUNCTION fn_forbid_locked_change('published', 'retired', 'effective_until', 'validity', 'updated_at')`;
const lockChildren = (t: string, parent: string, fk: string) =>
  `CREATE TRIGGER trg_${t}_parent_locked BEFORE INSERT OR UPDATE OR DELETE ON ${t} FOR EACH ROW EXECUTE FUNCTION fn_forbid_child_change_when_locked('${parent}', '${fk}', 'published')`;

export const m06: MigrationSpec = {
  frozen: true,
  ts: 1796000600000,
  name: 'PricingPolicies',
  batch: '8.5',
  tables: [
    {
      name: 'pricing_components', module: 'pricing', kind: 'configuration',
      desc: 'Catalogue of fare component types (base fare, distance, night, toll, tax, discount ...). Seeded reference data.',
      cols: [
        'code varchar(60) uq',
        'name varchar(120)',
        'component_kind text in=charge|fee|tax|discount|adjustment',
        "default_charge_status text in=included|estimated|payable_at_actual d='included'",
        'display_order smallint nn d=0',
        "status text in=active|inactive d='active'",
      ],
      ck: [`code_format: code ~ '^[a-z0-9_]+$'`],
    },
    {
      name: 'tax_rates', module: 'pricing', kind: 'configuration',
      desc: 'Configurable tax rates with effective dating. No rates are seeded (tax treatment requires accounting confirmation).',
      cols: [
        'code varchar(40)',
        'name varchar(120)',
        'tax_type text in=cgst|sgst|igst|cess|tcs|other',
        'rate_bps bps',
        'hsn_sac_code varchar(8) null',
        'effective_from date',
        'effective_until date null',
        "status text in=draft|active|retired d='draft'",
        "validity daterange gen=daterange(effective_from,effective_until,'[)')",
      ],
      ck: ['effective_order: effective_until IS NULL OR effective_until > effective_from'],
      ix: ['u:code_from: code, effective_from'],
      ex: [`no_overlap_active: USING gist (code WITH =, validity WITH &&) WHERE (status = 'active')`],
    },
    {
      name: 'tariff_plans', module: 'tariffs', kind: 'configuration', std: 'cud',
      desc: 'Applicability envelope of a tariff (service type x area x category x route x package).',
      cols: [
        'code varchar(60) uq',
        'name varchar(150)',
        'service_type_id uuid fk=service_types',
        'service_area_id uuid null fk=service_areas',
        'vehicle_category_id uuid null fk=vehicle_categories',
        'route_id uuid null fk=routes',
        'package_id uuid null fk=travel_packages',
        "status text in=draft|active|archived d='draft'",
        'priority smallint nn d=0',
      ],
      ix: [
        'applicability: service_type_id, service_area_id, vehicle_category_id, route_id, package_id | deleted_at IS NULL',
        'category: vehicle_category_id | vehicle_category_id IS NOT NULL',
        'route: route_id | route_id IS NOT NULL',
        'package: package_id | package_id IS NOT NULL',
        `u:active_envelope: service_type_id, COALESCE(service_area_id, ${NIL}), COALESCE(vehicle_category_id, ${NIL}), COALESCE(route_id, ${NIL}), COALESCE(package_id, ${NIL}) | status = 'active' AND deleted_at IS NULL`,
      ],
      sql: [`CREATE TRIGGER trg_tariff_plans_code_immutable BEFORE UPDATE ON tariff_plans FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('code')`],
    },
    {
      name: 'tariff_versions', module: 'tariffs', kind: 'configuration', std: 'cu',
      desc: 'Immutable-once-published tariff parameters. Quotes/bookings keep the version they accepted.',
      cols: [
        'tariff_plan_id uuid fk=tariff_plans',
        'version_number int pos',
        "status text in=draft|published|retired d='draft'",
        'effective_from timestamptz',
        'effective_until timestamptz null',
        "currency ccy",
        'base_fare_minor money d=0',
        'per_km_minor money d=0',
        'per_hour_minor money d=0',
        'minimum_billing_minor money d=0',
        'included_km int null',
        'included_hours int null',
        'min_km_per_day int null',
        'extra_km_minor money d=0',
        'extra_hour_minor money d=0',
        'driver_allowance_per_day_minor money d=0',
        'night_window_start time null',
        'night_window_end time null',
        'night_charge_minor money d=0',
        'waiting_free_minutes int nn d=0',
        'waiting_per_minute_minor money d=0',
        'toll_handling text in=included|estimated|payable_at_actual d=\'payable_at_actual\'',
        'parking_handling text in=included|estimated|payable_at_actual d=\'payable_at_actual\'',
        "distance_basis text in=pickup_to_drop|garage_to_garage d='pickup_to_drop'",
        'platform_fee_minor money d=0',
        'published_at timestamptz null',
        'published_by uuid null fk=users:setnull',
        'content_sha256 sha256 null',
        "validity tstzrange gen=tstzrange(effective_from,effective_until,'[)')",
      ],
      ck: [
        'effective_order: effective_until IS NULL OR effective_until > effective_from',
        `published_has_audit: status <> 'published' OR (published_at IS NOT NULL AND content_sha256 IS NOT NULL)`,
        'night_window_pair: (night_window_start IS NULL) = (night_window_end IS NULL)',
        'included_positive: (included_km IS NULL OR included_km >= 0) AND (included_hours IS NULL OR included_hours >= 0)',
      ],
      ix: ['u:plan_version: tariff_plan_id, version_number', 'plan_status: tariff_plan_id, status, effective_from'],
      ex: [`no_overlap_published: USING gist (tariff_plan_id WITH =, validity WITH &&) WHERE (status = 'published')`],
      sql: [lockPublished('tariff_versions')],
    },
    {
      name: 'tariff_rules', module: 'tariffs', kind: 'configuration', std: 'cu',
      desc: 'Conditional adjustments attached to a tariff version (peak, time-of-day, date-range, slabs).',
      cols: [
        'tariff_version_id uuid fk=tariff_versions:cascade',
        'name varchar(120)',
        'rule_type text in=peak_period|time_of_day|date_range|weekend|distance_slab|duration_slab|minimum_fare|other',
        'pricing_component_id uuid fk=pricing_components',
        "adjustment_type text in=flat|percent",
        'flat_amount_minor money null',
        'rate_bps int null',
        'applies_from_time time null',
        'applies_until_time time null',
        'applies_from_date date null',
        'applies_until_date date null',
        "conditions jsonb d='{}'::jsonb",
        'priority smallint nn d=0',
      ],
      ck: [
        `adjustment_matches_type: (adjustment_type = 'flat' AND flat_amount_minor IS NOT NULL AND rate_bps IS NULL) OR (adjustment_type = 'percent' AND rate_bps IS NOT NULL AND flat_amount_minor IS NULL)`,
        'rate_range: rate_bps IS NULL OR rate_bps BETWEEN 0 AND 100000',
        'date_order: applies_until_date IS NULL OR applies_from_date IS NULL OR applies_until_date >= applies_from_date',
      ],
      ix: ['version_priority: tariff_version_id, priority'],
      sql: [lockChildren('tariff_rules', 'tariff_versions', 'tariff_version_id')],
    },
    {
      name: 'surcharge_rules', module: 'pricing', kind: 'configuration', std: 'cud',
      desc: 'Cross-tariff surcharges (airport fee, peak periods, permits) with scope and effective dating.',
      cols: [
        'code varchar(60) uq',
        'name varchar(150)',
        'pricing_component_id uuid fk=pricing_components',
        'service_area_id uuid null fk=service_areas',
        'service_type_id uuid null fk=service_types',
        'vehicle_category_id uuid null fk=vehicle_categories',
        'adjustment_type text in=flat|percent',
        'flat_amount_minor money null',
        'rate_bps int null',
        "conditions jsonb d='{}'::jsonb",
        'effective_from timestamptz',
        'effective_until timestamptz null',
        'priority smallint nn d=0',
        "status text in=draft|active|inactive d='draft'",
      ],
      ck: [
        `adjustment_matches_type: (adjustment_type = 'flat' AND flat_amount_minor IS NOT NULL AND rate_bps IS NULL) OR (adjustment_type = 'percent' AND rate_bps IS NOT NULL AND flat_amount_minor IS NULL)`,
        'effective_order: effective_until IS NULL OR effective_until > effective_from',
        'rate_range: rate_bps IS NULL OR rate_bps BETWEEN 0 AND 100000',
      ],
      ix: ['scope: service_area_id, service_type_id, vehicle_category_id, status | deleted_at IS NULL'],
    },
    {
      name: 'promotions', module: 'promotions', kind: 'configuration', std: 'cud',
      desc: 'Promo codes with validity and redemption limits.',
      cols: [
        'code varchar(40)',
        'name varchar(150)',
        'description text null',
        'discount_type text in=percent|flat',
        'discount_bps bps null',
        'discount_amount_minor money null',
        'max_discount_minor money null',
        'min_booking_amount_minor money d=0',
        'valid_from timestamptz',
        'valid_until timestamptz',
        'total_redemption_limit int null',
        'per_user_limit int null',
        "status text in=draft|active|paused|expired d='draft'",
      ],
      ck: [
        `code_format: code ~ '^[A-Z0-9_-]{3,40}$'`,
        `discount_matches_type: (discount_type = 'percent' AND discount_bps IS NOT NULL AND discount_amount_minor IS NULL) OR (discount_type = 'flat' AND discount_amount_minor IS NOT NULL AND discount_bps IS NULL)`,
        'validity_order: valid_until > valid_from',
        'limits_positive: (total_redemption_limit IS NULL OR total_redemption_limit > 0) AND (per_user_limit IS NULL OR per_user_limit > 0)',
      ],
      ix: ['u:code_live: code | deleted_at IS NULL', 'active_validity: status, valid_from, valid_until | deleted_at IS NULL'],
    },
    {
      name: 'promotion_rules', module: 'promotions', kind: 'configuration',
      desc: 'Eligibility rules; exactly one explicit target FK per row (no polymorphism).',
      cols: [
        'promotion_id uuid fk=promotions:cascade',
        'service_area_id uuid null fk=service_areas',
        'vehicle_category_id uuid null fk=vehicle_categories',
        'service_type_id uuid null fk=service_types',
        'route_id uuid null fk=routes',
      ],
      ck: ['one_target: num_nonnulls(service_area_id, vehicle_category_id, service_type_id, route_id) = 1'],
      ix: ['promotion: promotion_id'],
    },
    {
      name: 'promotion_redemptions', module: 'promotions', kind: 'transactional', std: 'cu',
      desc: 'Redemption of a promotion by a user for a booking (one per booking).',
      cols: [
        'promotion_id uuid fk=promotions',
        'user_id uuid fk=users',
        'booking_id uuid uq lfk=bookings',
        'discount_minor money',
        "status text in=reserved|redeemed|released d='reserved'",
        'redeemed_at timestamptz null',
      ],
      ix: ['promotion_status: promotion_id, status', 'user_promotion: user_id, promotion_id | status <> \'released\''],
      sql: [
        `CREATE FUNCTION fn_check_promotion_redemption() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  p promotions%ROWTYPE; v_total integer; v_user integer;
BEGIN
  IF NEW.status = 'released' THEN RETURN NEW; END IF;
  SELECT * INTO p FROM promotions WHERE id = NEW.promotion_id FOR UPDATE;
  IF p.status IS DISTINCT FROM 'active' OR p.deleted_at IS NOT NULL OR now() < p.valid_from OR now() >= p.valid_until THEN
    RAISE EXCEPTION 'promotion % is not currently redeemable', NEW.promotion_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT count(*)::int, (count(*) FILTER (WHERE user_id = NEW.user_id))::int INTO v_total, v_user
    FROM promotion_redemptions WHERE promotion_id = NEW.promotion_id AND status IN ('reserved', 'redeemed');
  IF p.total_redemption_limit IS NOT NULL AND v_total >= p.total_redemption_limit THEN
    RAISE EXCEPTION 'promotion % has reached its usage limit', NEW.promotion_id USING ERRCODE = 'SB005';
  END IF;
  IF p.per_user_limit IS NOT NULL AND v_user >= p.per_user_limit THEN
    RAISE EXCEPTION 'promotion % has reached its per-customer limit', NEW.promotion_id USING ERRCODE = 'SB006';
  END IF;
  RETURN NEW;
END
$$`,
        `CREATE TRIGGER trg_promotion_redemptions_limits BEFORE INSERT ON promotion_redemptions FOR EACH ROW EXECUTE FUNCTION fn_check_promotion_redemption()`,
      ],
    },
    {
      name: 'policy_definitions', module: 'policies', kind: 'configuration',
      desc: 'Policy families (cancellation, rescheduling, no-show).',
      cols: [
        'code varchar(60) uq',
        'policy_type text in=cancellation|rescheduling|no_show',
        'name varchar(150)',
        'description text null',
      ],
    },
    {
      name: 'policy_versions', module: 'policies', kind: 'configuration',
      desc: 'Immutable-once-published policy versions. Bookings snapshot the version accepted.',
      cols: [
        'policy_definition_id uuid fk=policy_definitions',
        'version_number int pos',
        "status text in=draft|published|retired d='draft'",
        'effective_from timestamptz',
        'effective_until timestamptz null',
        'acknowledgement_text text null',
        'published_at timestamptz null',
        'published_by uuid null fk=users:setnull',
        'content_sha256 sha256 null',
        "validity tstzrange gen=tstzrange(effective_from,effective_until,'[)')",
      ],
      ck: [
        'effective_order: effective_until IS NULL OR effective_until > effective_from',
        `published_has_audit: status <> 'published' OR (published_at IS NOT NULL AND content_sha256 IS NOT NULL)`,
      ],
      ix: ['u:definition_version: policy_definition_id, version_number'],
      ex: [`no_overlap_published: USING gist (policy_definition_id WITH =, validity WITH &&) WHERE (status = 'published')`],
      sql: [lockPublished('policy_versions')],
    },
    {
      name: 'cancellation_policy_rules', module: 'policies', kind: 'configuration',
      desc: 'Time-before-pickup tiers: fee and refundable share. Non-overlapping tiers per version.',
      cols: [
        'policy_version_id uuid fk=policy_versions:cascade',
        'min_hours_before_pickup int nn',
        'max_hours_before_pickup int null',
        'charge_type text in=none|flat|percent_of_total|percent_of_paid',
        'charge_amount_minor money null',
        'charge_bps bps null',
        'refundable_bps bps d=10000',
        'display_order smallint nn d=0',
        "hours_range int4range gen=int4range(min_hours_before_pickup,max_hours_before_pickup,'[)')",
      ],
      ck: [
        'hours_order: max_hours_before_pickup IS NULL OR max_hours_before_pickup > min_hours_before_pickup',
        `charge_matches_type: (charge_type = 'none' AND charge_amount_minor IS NULL AND charge_bps IS NULL) OR (charge_type = 'flat' AND charge_amount_minor IS NOT NULL AND charge_bps IS NULL) OR (charge_type IN ('percent_of_total','percent_of_paid') AND charge_bps IS NOT NULL AND charge_amount_minor IS NULL)`,
      ],
      ex: ['no_overlapping_tiers: USING gist (policy_version_id WITH =, hours_range WITH &&)'],
      sql: [lockChildren('cancellation_policy_rules', 'policy_versions', 'policy_version_id')],
    },
    {
      name: 'rescheduling_policy_rules', module: 'policies', kind: 'configuration',
      desc: 'Time-before-pickup tiers for rescheduling: allowed flag, fee, max reschedules.',
      cols: [
        'policy_version_id uuid fk=policy_versions:cascade',
        'min_hours_before_pickup int nn',
        'max_hours_before_pickup int null',
        'is_allowed boolean d=true',
        'fee_type text in=none|flat|percent_of_total',
        'fee_amount_minor money null',
        'fee_bps bps null',
        'max_reschedules int null',
        "hours_range int4range gen=int4range(min_hours_before_pickup,max_hours_before_pickup,'[)')",
      ],
      ck: [
        'hours_order: max_hours_before_pickup IS NULL OR max_hours_before_pickup > min_hours_before_pickup',
        `fee_matches_type: (fee_type = 'none' AND fee_amount_minor IS NULL AND fee_bps IS NULL) OR (fee_type = 'flat' AND fee_amount_minor IS NOT NULL AND fee_bps IS NULL) OR (fee_type = 'percent_of_total' AND fee_bps IS NOT NULL AND fee_amount_minor IS NULL)`,
      ],
      ex: ['no_overlapping_tiers: USING gist (policy_version_id WITH =, hours_range WITH &&)'],
      sql: [lockChildren('rescheduling_policy_rules', 'policy_versions', 'policy_version_id')],
    },
  ],
};

const fareLineChecks = (t: string) => [
  `kind_sign: (line_kind = 'discount' AND amount_minor <= 0) OR (line_kind <> 'discount' AND amount_minor >= 0)`,
];
void fareLineChecks;

export const m07: MigrationSpec = {
  frozen: true,
  ts: 1796000700000,
  name: 'SearchQuotes',
  batch: '8.6',
  tables: [
    {
      name: 'search_sessions', module: 'searches', kind: 'transactional', std: 'c',
      desc: 'A customer (or anonymous device) search session.',
      cols: [
        'user_id uuid null fk=users',
        'device_id varchar(200) null',
        'channel text in=android|ios|web|admin',
        'expires_at timestamptz',
      ],
      ck: ['expires_after_created: expires_at > created_at'],
      ix: ['user_time: user_id, created_at DESC | user_id IS NOT NULL', 'expires: expires_at'],
    },
    {
      name: 'search_requests', module: 'searches', kind: 'transactional', std: 'c',
      desc: 'Search parameters submitted by a customer (retention-limited).',
      cols: [
        'search_session_id uuid fk=search_sessions',
        'service_type_id uuid fk=service_types',
        'service_area_id uuid null fk=service_areas',
        'pickup_place_id uuid null fk=places',
        'pickup_address text',
        'pickup_location geo:Point',
        'drop_place_id uuid null fk=places',
        'drop_address text null',
        'drop_location geo:Point null',
        'pickup_at timestamptz',
        'return_at timestamptz null',
        'passenger_count smallint pos',
        'large_luggage_count smallint nn d=0',
        'small_luggage_count smallint nn d=0',
        'vehicle_category_id uuid null fk=vehicle_categories',
        'estimated_distance_km numeric(9,2) null',
        'estimated_duration_minutes int null',
        "result_summary jsonb d='{}'::jsonb",
      ],
      ck: [
        'return_after_pickup: return_at IS NULL OR return_at > pickup_at',
        'passengers_max: passenger_count <= 16',
      ],
      ix: ['session: search_session_id', 'created: created_at'],
    },
    {
      name: 'search_request_stops', module: 'searches', kind: 'transactional', std: 'c',
      desc: 'Intermediate stops of a search request.',
      cols: [
        'search_request_id uuid fk=search_requests:cascade',
        'stop_sequence smallint pos',
        'place_id uuid null fk=places',
        'address text',
        'location geo:Point',
      ],
      ix: ['u:request_sequence: search_request_id, stop_sequence'],
    },
    {
      name: 'quotes', module: 'quotes', kind: 'transactional', std: 'cu',
      desc: 'Immutable priced offer. Reproducible from tariff/policy versions and the pricing snapshot.',
      cols: [
        'user_id uuid fk=users',
        'search_request_id uuid null fk=search_requests',
        'service_type_id uuid fk=service_types',
        'service_area_id uuid fk=service_areas',
        'vehicle_category_id uuid fk=vehicle_categories',
        'package_id uuid null fk=travel_packages',
        'route_id uuid null fk=routes',
        "guarantee_type text in=category|vehicle d='category'",
        'pickup_at timestamptz',
        'estimated_end_at timestamptz',
        'passenger_count smallint pos',
        'large_luggage_count smallint nn d=0',
        'small_luggage_count smallint nn d=0',
        'estimated_distance_km numeric(9,2) null',
        'estimated_duration_minutes int null',
        'tariff_version_id uuid fk=tariff_versions',
        'cancellation_policy_version_id uuid fk=policy_versions',
        'rescheduling_policy_version_id uuid null fk=policy_versions',
        'promotion_id uuid null fk=promotions',
        'currency ccy',
        'subtotal_minor money',
        'discount_minor money',
        'tax_minor money',
        'total_minor money',
        'amount_due_now_minor money',
        "status text in=active|accepted|expired|superseded|cancelled d='active'",
        'expires_at timestamptz',
        'accepted_at timestamptz null',
        'price_hash sha256',
        "pricing_snapshot jsonb d='{}'::jsonb",
      ],
      ck: [
        'total_consistent: total_minor = subtotal_minor - discount_minor + tax_minor',
        'discount_le_subtotal: discount_minor <= subtotal_minor',
        'due_le_total: amount_due_now_minor <= total_minor',
        'expiry_after_created: expires_at > created_at',
        'end_after_pickup: estimated_end_at > pickup_at',
        `accepted_has_timestamp: status <> 'accepted' OR accepted_at IS NOT NULL`,
      ],
      ix: [
        'user_status: user_id, status, created_at DESC',
        "expiring: expires_at | status = 'active'",
        'tariff_version: tariff_version_id',
      ],
      sql: [
        `CREATE TRIGGER trg_quotes_immutable BEFORE UPDATE ON quotes FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('user_id','service_type_id','service_area_id','vehicle_category_id','package_id','route_id','guarantee_type','pickup_at','estimated_end_at','passenger_count','tariff_version_id','cancellation_policy_version_id','rescheduling_policy_version_id','promotion_id','currency','subtotal_minor','discount_minor','tax_minor','total_minor','amount_due_now_minor','expires_at','price_hash','pricing_snapshot')`,
        `CREATE TRIGGER trg_quotes_no_delete BEFORE DELETE ON quotes FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()`,
        `CREATE FUNCTION fn_check_quote_offerable() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_cat_status text; v_cat_elig text; v_area_status text; v_type_status text; v_tariff_status text;
BEGIN
  SELECT status, operating_eligibility INTO v_cat_status, v_cat_elig FROM vehicle_categories WHERE id = NEW.vehicle_category_id AND deleted_at IS NULL;
  IF v_cat_status IS DISTINCT FROM 'active' OR v_cat_elig IS DISTINCT FROM 'eligible' THEN
    RAISE EXCEPTION 'vehicle category % cannot be quoted (status %, operating eligibility %)', NEW.vehicle_category_id, v_cat_status, v_cat_elig USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT status INTO v_area_status FROM service_areas WHERE id = NEW.service_area_id AND deleted_at IS NULL;
  IF v_area_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'service area % cannot be quoted (status %)', NEW.service_area_id, v_area_status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT status INTO v_type_status FROM service_types WHERE id = NEW.service_type_id;
  IF v_type_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'service type % cannot be quoted (status %)', NEW.service_type_id, v_type_status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT status INTO v_tariff_status FROM tariff_versions WHERE id = NEW.tariff_version_id;
  IF v_tariff_status IS DISTINCT FROM 'published' THEN
    RAISE EXCEPTION 'tariff version % cannot be quoted (status %)', NEW.tariff_version_id, v_tariff_status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
        `CREATE TRIGGER trg_quotes_offerable BEFORE INSERT ON quotes FOR EACH ROW EXECUTE FUNCTION fn_check_quote_offerable()`,
      ],
    },
    {
      name: 'quote_items', module: 'quotes', kind: 'transactional', std: 'c', appendOnly: true,
      desc: 'Trip legs / days priced inside a quote.',
      cols: [
        'quote_id uuid fk=quotes',
        'item_sequence smallint pos',
        'item_type text in=leg|day|package|return_leg',
        'description varchar(300)',
        'distance_km numeric(9,2) null',
        'duration_minutes int null',
        'amount_minor money',
      ],
      ix: ['u:quote_sequence: quote_id, item_sequence'],
    },
    {
      name: 'quote_fare_components', module: 'quotes', kind: 'transactional', std: 'c', appendOnly: true,
      desc: 'Itemised fare lines of a quote (discounts negative). Sum is verified against quote totals at commit.',
      cols: [
        'quote_id uuid fk=quotes',
        'quote_item_id uuid null fk=quote_items',
        'pricing_component_id uuid fk=pricing_components',
        'line_kind text in=charge|discount|tax',
        'charge_status text in=included|estimated|payable_at_actual',
        'counts_toward_total boolean d=true',
        'description varchar(300)',
        'quantity numeric(12,3) d=1',
        'unit_amount_minor smoney',
        'amount_minor smoney',
        'tax_rate_id uuid null fk=tax_rates',
        'tax_rate_bps int null',
        'line_order smallint nn d=0',
      ],
      ck: [
        `sign_by_kind: (line_kind = 'discount' AND amount_minor <= 0) OR (line_kind <> 'discount' AND amount_minor >= 0)`,
        'quantity_positive: quantity > 0',
      ],
      ix: ['quote_order: quote_id, line_order'],
    },
    {
      name: 'quote_stops', module: 'quotes', kind: 'transactional', std: 'c', appendOnly: true,
      desc: 'Pick-up, intermediate, drop and return stops frozen with the quote.',
      cols: [
        'quote_id uuid fk=quotes',
        'stop_sequence smallint pos',
        'stop_type text in=pickup|stop|drop|return_pickup',
        'place_id uuid null fk=places',
        'address text',
        'location geo:Point',
        'planned_at timestamptz null',
      ],
      ix: ['u:quote_sequence: quote_id, stop_sequence'],
    },
  ],
};
void NIL;
