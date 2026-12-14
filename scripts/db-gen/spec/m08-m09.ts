import type { MigrationSpec } from '../types';

const NIL = `'00000000-0000-0000-0000-000000000000'::uuid`;

export const INVENTORY_FUNCTIONS: string[] = [
  // Atomically reserve a temporary hold against category capacity.
  // Serialises per (service_area, vehicle_category) pool via a row lock and
  // evaluates exact PEAK concurrency over the requested window.
  `CREATE FUNCTION fn_allocate_inventory_hold(
  p_booking_id uuid, p_service_area_id uuid, p_vehicle_category_id uuid, p_units integer,
  p_starts_at timestamptz, p_ends_at timestamptz, p_expires_at timestamptz, p_change_request_id uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$`,

  // Converts an unexpired active hold into a confirmed reservation (same transaction as booking confirmation).
  `CREATE FUNCTION fn_convert_hold_to_reservation(p_hold_id uuid) RETURNS uuid LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$`,

  // Lazy reclamation of expired holds (safe to run repeatedly / concurrently).
  `CREATE FUNCTION fn_reclaim_expired_holds() RETURNS integer LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$`,
];

export const m08: MigrationSpec = {
  frozen: true,
  ts: 1796000800000,
  name: 'BookingsInventory',
  batch: '8.7',
  post: INVENTORY_FUNCTIONS,
  downPost: [
    'DROP FUNCTION IF EXISTS fn_reclaim_expired_holds()',
    'DROP FUNCTION IF EXISTS fn_convert_hold_to_reservation(uuid)',
    'DROP FUNCTION IF EXISTS fn_allocate_inventory_hold(uuid, uuid, uuid, integer, timestamptz, timestamptz, timestamptz, uuid)',
  ],
  tables: [
    {
      name: 'bookings', module: 'bookings', kind: 'transactional', std: 'cuv', noDelete: true,
      desc: 'Booking aggregate root. Booking state only: payment, assignment and trip states live in their own tables.',
      cols: [
        "booking_number varchar(20) uq d=fn_generate_reference('SB',10)",
        'customer_id uuid fk=customer_profiles',
        'created_by_user_id uuid null fk=users',
        'quote_id uuid uq fk=quotes',
        'service_type_id uuid fk=service_types',
        'service_area_id uuid fk=service_areas',
        'vehicle_category_id uuid fk=vehicle_categories',
        "guarantee_type text in=category|vehicle d='category'",
        'booking_source text in=customer_app|customer_web|admin|enquiry_conversion',
        "booking_status text in=draft|pending_payment|awaiting_confirmation|confirmed|completed|cancelled|expired|no_show d='pending_payment'",
        "payment_status text in=unpaid|partially_paid|paid|refund_pending|partially_refunded|refunded d='unpaid'",
        'passenger_count smallint pos',
        'large_luggage_count smallint nn d=0',
        'small_luggage_count smallint nn d=0',
        'scheduled_start_at timestamptz',
        'scheduled_end_at timestamptz',
        "business_timezone varchar(64) d='Asia/Kolkata'",
        "service_period tstzrange gen=tstzrange(scheduled_start_at,scheduled_end_at,'[)')",
        'tariff_version_id uuid fk=tariff_versions',
        'cancellation_policy_version_id uuid fk=policy_versions',
        'rescheduling_policy_version_id uuid null fk=policy_versions',
        'currency ccy',
        'subtotal_minor money',
        'discount_minor money',
        'tax_minor money',
        'total_minor money',
        'amount_due_now_minor money',
        'special_instructions text null',
        'confirmed_at timestamptz null',
        'cancelled_at timestamptz null',
        'completed_at timestamptz null',
      ],
      ck: [
        `number_format: booking_number ~ '^SB[0-9A-Z]{8,18}$'`,
        'schedule_order: scheduled_end_at > scheduled_start_at',
        'total_consistent: total_minor = subtotal_minor - discount_minor + tax_minor',
        'discount_le_subtotal: discount_minor <= subtotal_minor',
        'due_le_total: amount_due_now_minor <= total_minor',
        'passengers_max: passenger_count <= 16',
        `cancelled_has_timestamp: booking_status <> 'cancelled' OR cancelled_at IS NOT NULL`,
        `completed_has_timestamp: booking_status <> 'completed' OR completed_at IS NOT NULL`,
        `confirmed_has_timestamp: booking_status NOT IN ('confirmed','completed') OR confirmed_at IS NOT NULL`,
      ],
      ix: [
        'customer_history: customer_id, scheduled_start_at DESC',
        "upcoming: scheduled_start_at | booking_status IN ('confirmed','awaiting_confirmation')",
        'status_schedule: booking_status, scheduled_start_at',
        'area_schedule: service_area_id, scheduled_start_at',
        'payment_status: payment_status | payment_status <> \'paid\'',
        'tariff_version: tariff_version_id',
        'gist:service_period: service_period',
      ],
      sql: [
        `CREATE TRIGGER trg_bookings_snapshot_immutable BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('booking_number','customer_id','quote_id','service_type_id','service_area_id','currency','subtotal_minor','discount_minor','tax_minor','total_minor','amount_due_now_minor','tariff_version_id','cancellation_policy_version_id','rescheduling_policy_version_id')`,
        `CREATE FUNCTION fn_check_booking_commercial() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_cat_status text; v_cat_elig text; v_area_status text; v_type_status text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.booking_status <> 'confirmed' OR OLD.booking_status = 'confirmed') THEN
    RETURN NEW;
  END IF;
  SELECT status, operating_eligibility INTO v_cat_status, v_cat_elig FROM vehicle_categories WHERE id = NEW.vehicle_category_id AND deleted_at IS NULL;
  IF v_cat_status IS DISTINCT FROM 'active' OR v_cat_elig IS DISTINCT FROM 'eligible' THEN
    RAISE EXCEPTION 'vehicle category % cannot be booked (status %, operating eligibility %)', NEW.vehicle_category_id, v_cat_status, v_cat_elig USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT status INTO v_area_status FROM service_areas WHERE id = NEW.service_area_id AND deleted_at IS NULL;
  IF v_area_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'service area % cannot be booked (status %)', NEW.service_area_id, v_area_status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT status INTO v_type_status FROM service_types WHERE id = NEW.service_type_id;
  IF v_type_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'service type % cannot be booked (status %)', NEW.service_type_id, v_type_status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.scheduled_start_at <= now() THEN
    RAISE EXCEPTION 'booking pickup % is not in the future', NEW.scheduled_start_at USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
        `CREATE TRIGGER trg_bookings_commercial BEFORE INSERT OR UPDATE OF booking_status ON bookings FOR EACH ROW EXECUTE FUNCTION fn_check_booking_commercial()`,
        `CREATE FUNCTION fn_check_booking_terminal() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.booking_status IN ('completed', 'cancelled', 'expired', 'no_show') AND NEW.booking_status <> OLD.booking_status THEN
    RAISE EXCEPTION 'booking % is % and cannot change status', OLD.id, OLD.booking_status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
        `CREATE TRIGGER trg_bookings_terminal BEFORE UPDATE OF booking_status ON bookings FOR EACH ROW EXECUTE FUNCTION fn_check_booking_terminal()`,
      ],
    },
    {
      name: 'booking_passengers', module: 'bookings', kind: 'transactional',
      desc: 'Passengers travelling on a booking (one lead passenger).',
      cols: [
        'booking_id uuid fk=bookings:cascade',
        'full_name varchar(150)',
        'age_group text null in=adult|child|infant',
        'phone phone null',
        'is_lead boolean d=false',
      ],
      ix: ['u:one_lead_per_booking: booking_id | is_lead'],
    },
    {
      name: 'booking_contacts', module: 'bookings', kind: 'transactional',
      desc: 'Operational contacts for pick-up / drop-off / billing.',
      cols: [
        'booking_id uuid fk=bookings:cascade',
        'contact_role text in=lead_passenger|pickup_contact|drop_contact|billing',
        'full_name varchar(150)',
        'phone phone',
        'email citext null',
      ],
      ix: ['u:booking_role: booking_id, contact_role'],
    },
    {
      name: 'booking_stops', module: 'bookings', kind: 'transactional',
      desc: 'Ordered pick-up, intermediate and drop stops of a booking.',
      cols: [
        'booking_id uuid fk=bookings:cascade',
        'stop_sequence smallint pos',
        'stop_type text in=pickup|stop|drop|return_pickup',
        'place_id uuid null fk=places',
        'address text',
        'location geo:Point',
        'planned_at timestamptz null',
      ],
      ix: ['u:booking_sequence: booking_id, stop_sequence'],
    },
    {
      name: 'booking_fare_components', module: 'bookings', kind: 'historical', std: 'c', appendOnly: true,
      desc: 'Immutable fare snapshot lines copied from the accepted quote.',
      cols: [
        'booking_id uuid fk=bookings',
        'pricing_component_id uuid fk=pricing_components',
        'source_quote_component_id uuid null fk=quote_fare_components',
        'line_kind text in=charge|discount|tax',
        'charge_status text in=included|estimated|payable_at_actual',
        'counts_toward_total boolean d=true',
        'description varchar(300)',
        'quantity numeric(12,3) d=1',
        'unit_amount_minor smoney',
        'amount_minor smoney',
        'tax_rate_bps int null',
        'line_order smallint nn d=0',
      ],
      ck: [
        `sign_by_kind: (line_kind = 'discount' AND amount_minor <= 0) OR (line_kind <> 'discount' AND amount_minor >= 0)`,
        'quantity_positive: quantity > 0',
      ],
      ix: ['booking_order: booking_id, line_order'],
    },
    {
      name: 'booking_status_history', module: 'bookings', kind: 'historical', std: '', appendOnly: true,
      desc: 'Append-only booking state transitions with responsible actor (BKG-02).',
      cols: [
        'booking_id uuid fk=bookings',
        'from_status text null',
        'to_status text',
        'actor_type text in=customer|driver|staff|system',
        'actor_user_id uuid null fk=users',
        'reason text null',
        'correlation_id varchar(100) null',
        'occurred_at timestamptz d=now()',
      ],
      ix: ['booking_time: booking_id, occurred_at'],
    },
    {
      name: 'booking_policy_snapshots', module: 'bookings', kind: 'historical', std: 'c', appendOnly: true,
      desc: 'Policy rules exactly as accepted by the customer at booking time.',
      cols: [
        'booking_id uuid fk=bookings',
        'policy_version_id uuid fk=policy_versions',
        'policy_type text in=cancellation|rescheduling|no_show',
        'snapshot jsonb',
        'accepted_at timestamptz d=now()',
        'accepted_by uuid null fk=users',
      ],
      ix: ['u:booking_type: booking_id, policy_type', 'version: policy_version_id'],
    },
    {
      name: 'booking_requirements', module: 'bookings', kind: 'transactional',
      desc: 'Special requirements requested for a booking.',
      cols: [
        'booking_id uuid fk=bookings:cascade',
        'requirement_type text in=child_seat|wheelchair|extra_luggage|pet|language|other',
        'details text null',
      ],
      ix: ['booking: booking_id'],
    },
    {
      name: 'booking_notes', module: 'bookings', kind: 'historical', std: 'c', appendOnly: true,
      desc: 'Append-only notes on a booking (internal or customer-visible).',
      cols: [
        'booking_id uuid fk=bookings',
        'author_user_id uuid fk=users',
        "visibility text in=internal|customer_visible d='internal'",
        'note text',
      ],
      ix: ['booking_time: booking_id, created_at'],
    },
    {
      name: 'inventory_pools', module: 'inventory', kind: 'configuration',
      desc: 'Sellable category capacity per service area. The row lock on a pool serialises category-level allocation.',
      cols: [
        'service_area_id uuid fk=service_areas',
        'vehicle_category_id uuid fk=vehicle_categories',
        'sellable_units int nn',
        'is_active boolean d=true',
      ],
      ix: ['u:area_category: service_area_id, vehicle_category_id', 'category: vehicle_category_id'],
    },
    {
      name: 'inventory_holds', module: 'inventory', kind: 'transactional',
      desc: 'Temporary category-capacity holds placed at checkout; expire automatically.',
      cols: [
        'booking_id uuid fk=bookings',
        'service_area_id uuid fk=service_areas',
        'vehicle_category_id uuid fk=vehicle_categories',
        'units smallint pos d=1',
        'starts_at timestamptz',
        'ends_at timestamptz',
        "period tstzrange gen=tstzrange(starts_at,ends_at,'[)')",
        "status text in=active|converted|released|expired d='active'",
        'expires_at timestamptz',
        'change_request_id uuid null lfk=booking_change_requests',
        'converted_at timestamptz null',
        'released_at timestamptz null',
      ],
      ck: [
        'window_order: ends_at > starts_at',
        'expiry_after_created: expires_at > created_at',
        `converted_has_timestamp: status <> 'converted' OR converted_at IS NOT NULL`,
        `released_has_timestamp: status NOT IN ('released','expired') OR released_at IS NOT NULL`,
      ],
      ix: [
        `u:one_active_per_booking_change: booking_id, COALESCE(change_request_id, ${NIL}) | status = 'active'`,
        "pool_active: service_area_id, vehicle_category_id, starts_at | status = 'active'",
        "expiring: expires_at | status = 'active'",
        'gist:period: period | status = \'active\'',
      ],
    },
    {
      name: 'inventory_reservations', module: 'inventory', kind: 'transactional',
      desc: 'Confirmed category reservations, optionally bound to a concrete vehicle (availability block).',
      cols: [
        'booking_id uuid fk=bookings',
        'hold_id uuid null uq fk=inventory_holds',
        'service_area_id uuid fk=service_areas',
        'vehicle_category_id uuid fk=vehicle_categories',
        'units smallint pos d=1',
        'starts_at timestamptz',
        'ends_at timestamptz',
        "period tstzrange gen=tstzrange(starts_at,ends_at,'[)')",
        "status text in=confirmed|released|cancelled d='confirmed'",
        'allocated_vehicle_id uuid null fk=vehicles',
        'availability_block_id uuid null uq fk=availability_blocks',
        'released_at timestamptz null',
        'release_reason varchar(200) null',
      ],
      ck: [
        'window_order: ends_at > starts_at',
        `released_has_timestamp: status = 'confirmed' OR released_at IS NOT NULL`,
      ],
      ix: [
        "u:one_confirmed_per_booking: booking_id | status = 'confirmed'",
        "pool_confirmed: service_area_id, vehicle_category_id, starts_at | status = 'confirmed'",
        'vehicle: allocated_vehicle_id | allocated_vehicle_id IS NOT NULL',
        'gist:period: period | status = \'confirmed\'',
      ],
    },
  ],
};

export const m09: MigrationSpec = {
  frozen: true,
  ts: 1796000900000,
  name: 'BookingChangesCancellations',
  batch: '8.8',
  tables: [
    {
      name: 'booking_change_requests', module: 'booking-changes', kind: 'transactional', std: 'cuv',
      desc: 'Customer/staff change requests. The original booking and reservation stay valid until the change is applied.',
      cols: [
        'booking_id uuid fk=bookings',
        'requested_by uuid fk=users',
        'requested_by_type text in=customer|staff',
        'change_type text in=reschedule|pickup_change|drop_change|category_change|add_stop|multiple',
        "status text in=quoted|pending_payment|pending_approval|approved|applied|rejected|failed|expired|cancelled d='quoted'",
        'new_quote_id uuid null fk=quotes',
        'requires_approval boolean d=false',
        'approved_by uuid null fk=users:setnull',
        'approved_at timestamptz null',
        'rejection_reason text null',
        'price_difference_minor smoney d=0',
        'amount_due_minor money d=0',
        'refund_due_minor money d=0',
        'expires_at timestamptz null',
        'applied_at timestamptz null',
      ],
      ck: [
        `approval_complete: status NOT IN ('approved','applied') OR NOT requires_approval OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)`,
        `applied_has_timestamp: status <> 'applied' OR applied_at IS NOT NULL`,
        `rejected_has_reason: status <> 'rejected' OR rejection_reason IS NOT NULL`,
        'due_or_refund: NOT (amount_due_minor > 0 AND refund_due_minor > 0)',
      ],
      ix: [
        "u:one_open_per_booking: booking_id | status IN ('quoted','pending_payment','pending_approval','approved')",
        'booking_time: booking_id, created_at DESC',
        "expiring: expires_at | status IN ('quoted','pending_payment') AND expires_at IS NOT NULL",
      ],
    },
    {
      name: 'booking_change_items', module: 'booking-changes', kind: 'transactional', std: 'c', appendOnly: true,
      desc: 'Field-level before/after values of a change request.',
      cols: [
        'change_request_id uuid fk=booking_change_requests',
        'item_type text in=pickup_at|pickup_location|drop_location|vehicle_category|stop_added|stop_removed|passenger_count|other',
        'old_value jsonb null',
        'new_value jsonb null',
      ],
      ix: ['request: change_request_id'],
    },
    {
      name: 'booking_change_history', module: 'booking-changes', kind: 'historical', std: '', appendOnly: true,
      desc: 'Append-only lifecycle of change requests.',
      cols: [
        'change_request_id uuid fk=booking_change_requests',
        'from_status text null',
        'to_status text',
        'actor_type text in=customer|staff|system',
        'actor_user_id uuid null fk=users',
        'reason text null',
        'occurred_at timestamptz d=now()',
      ],
      ix: ['request_time: change_request_id, occurred_at'],
    },
    {
      name: 'booking_reschedule_requests', module: 'booking-changes', kind: 'transactional',
      desc: 'Reschedule specifics. The replacement hold is secured before the original reservation is released.',
      cols: [
        'change_request_id uuid uq fk=booking_change_requests',
        'original_reservation_id uuid fk=inventory_reservations',
        'new_hold_id uuid null uq fk=inventory_holds',
        'original_start_at timestamptz',
        'original_end_at timestamptz',
        'new_start_at timestamptz',
        'new_end_at timestamptz',
      ],
      ck: [
        'new_window_order: new_end_at > new_start_at',
        'actually_changes: new_start_at <> original_start_at OR new_end_at <> original_end_at',
      ],
      ix: ['original_reservation: original_reservation_id'],
    },
    {
      name: 'booking_cancellations', module: 'cancellations', kind: 'transactional', std: 'cu',
      desc: 'One cancellation per booking with policy version, fee and refund eligibility.',
      cols: [
        'booking_id uuid uq fk=bookings',
        'reason_code text in=customer_request|ops_unable_to_fulfil|driver_unavailable|payment_failed|no_show|duplicate|other',
        'reason_detail text null',
        'cancelled_by uuid null fk=users',
        'cancelled_by_type text in=customer|staff|system',
        'policy_version_id uuid fk=policy_versions',
        'hours_before_pickup numeric(9,2)',
        'charge_minor money',
        'refundable_minor money',
        'refund_eligibility text in=full|partial|none',
        "status text in=requested|approved|completed|rejected d='requested'",
        'requires_approval boolean d=false',
        'approved_by uuid null fk=users:setnull',
        'approved_at timestamptz null',
        'cancelled_at timestamptz d=now()',
      ],
      ck: [
        `approval_complete: status NOT IN ('approved','completed') OR NOT requires_approval OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)`,
        `no_refund_when_ineligible: refund_eligibility <> 'none' OR refundable_minor = 0`,
      ],
      ix: ['status_time: status, cancelled_at'],
    },
    {
      name: 'cancellation_charges', module: 'cancellations', kind: 'historical', std: 'c', appendOnly: true,
      desc: 'Itemised cancellation charges (policy fee, retained platform fee, tax).',
      cols: [
        'cancellation_id uuid fk=booking_cancellations',
        'charge_type text in=policy_fee|platform_fee_retained|driver_compensation|tax',
        'amount_minor money',
        'description varchar(300) null',
        'source_rule_id uuid null fk=cancellation_policy_rules',
      ],
      ix: ['cancellation: cancellation_id'],
    },
    {
      name: 'booking_adjustments', module: 'booking-changes', kind: 'historical', std: 'c', appendOnly: true,
      desc: 'Signed monetary adjustments layered on top of the immutable booking snapshot.',
      cols: [
        'booking_id uuid fk=bookings',
        'change_request_id uuid null fk=booking_change_requests',
        'adjustment_type text in=fare_difference|discount|goodwill|penalty|correction',
        'amount_minor smoney',
        'currency ccy',
        'reason text',
        'created_by uuid null fk=users',
        'approved_by uuid null fk=users',
      ],
      ck: ['nonzero: amount_minor <> 0'],
      ix: ['booking: booking_id, created_at'],
    },
  ],
};
