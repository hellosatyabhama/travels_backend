import type { MigrationSpec } from '../types';

const NIL = `'00000000-0000-0000-0000-000000000000'::uuid`;

const history = (name: string, module: string, parentCol: string, parentTable: string, desc: string, statusCols = true) => ({
  name, module, kind: 'historical' as const, std: '', appendOnly: true, desc,
  cols: [
    `${parentCol} uuid fk=${parentTable}`,
    ...(statusCols ? ['from_status text null', 'to_status text'] : []),
    'actor_type text in=customer|driver|staff|system|provider',
    'actor_user_id uuid null fk=users',
    'reason text null',
    'occurred_at timestamptz d=now()',
  ],
  ix: [`parent_time: ${parentCol}, occurred_at`],
});

export const m10: MigrationSpec = {
  frozen: true,
  ts: 1796001000000,
  name: 'PaymentsRefunds',
  batch: '8.9',
  tables: [
    {
      name: 'payment_orders', module: 'payments', kind: 'transactional', std: 'cuv',
      desc: 'Provider-agnostic payment intent for a booking (or change request).',
      cols: [
        'booking_id uuid fk=bookings',
        'change_request_id uuid null fk=booking_change_requests',
        'purpose text in=advance|full|balance|change|cancellation_charge',
        'amount_minor money pos',
        'currency ccy',
        "status text in=created|pending|partially_paid|paid|failed|expired|cancelled d='created'",
        'provider varchar(40)',
        'provider_order_id varchar(100) null',
        'expires_at timestamptz null',
        'created_by uuid null fk=users',
        "provider_metadata jsonb d='{}'::jsonb",
      ],
      ix: [
        'u:provider_order: provider, provider_order_id | provider_order_id IS NOT NULL',
        'booking_status: booking_id, status',
        "expiring: expires_at | status IN ('created','pending') AND expires_at IS NOT NULL",
        "u:one_open_per_obligation: booking_id, purpose, COALESCE(change_request_id, '00000000-0000-0000-0000-000000000000'::uuid) | status IN ('created','pending')",
      ],
      sql: [
        `CREATE FUNCTION fn_payment_order_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.provider_order_id IS NOT NULL AND NEW.provider_order_id IS DISTINCT FROM OLD.provider_order_id THEN
    RAISE EXCEPTION 'the provider order of a payment order cannot change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'created' AND NEW.status IN ('pending', 'partially_paid', 'paid', 'failed', 'expired', 'cancelled'))
    OR (OLD.status = 'pending' AND NEW.status IN ('partially_paid', 'paid', 'failed', 'expired', 'cancelled'))
    OR (OLD.status = 'partially_paid' AND NEW.status = 'paid')) THEN
    RAISE EXCEPTION 'payment order cannot change from % to %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
        `CREATE TRIGGER trg_payment_orders_immutable BEFORE UPDATE ON payment_orders FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('booking_id','change_request_id','purpose','amount_minor','currency','provider')`,
        `CREATE TRIGGER trg_payment_orders_transition BEFORE UPDATE OF status, provider_order_id ON payment_orders FOR EACH ROW EXECUTE FUNCTION fn_payment_order_transition()`,
      ]
    },
    {
      name: 'payment_attempts', module: 'payments', kind: 'transactional', std: 'cu',
      desc: 'Individual attempts to pay an order (retries, method switches).',
      cols: [
        'payment_order_id uuid fk=payment_orders',
        'attempt_number int pos',
        'method text in=upi|card|netbanking|wallet|cash|bank_transfer|other',
        "status text in=initiated|pending|succeeded|failed|expired|cancelled d='initiated'",
        'provider varchar(40)',
        'provider_payment_id varchar(100) null',
        'failure_code varchar(100) null',
        'failure_reason text null',
        'request_fingerprint sha256 null',
        'initiated_at timestamptz d=now()',
        'completed_at timestamptz null',
        "provider_metadata jsonb d='{}'::jsonb",
      ],
      ix: [
        'u:order_attempt: payment_order_id, attempt_number',
        'u:provider_payment: provider, provider_payment_id | provider_payment_id IS NOT NULL',
      ],
    },
    {
      name: 'payment_transactions', module: 'payments', kind: 'transactional', std: 'cu',
      desc: 'Money movements with explicit direction. Never deleted.',
      noDelete: true,
      cols: [
        'payment_order_id uuid fk=payment_orders',
        'payment_attempt_id uuid null fk=payment_attempts',
        'direction text in=inbound|outbound',
        'transaction_type text in=authorization|capture|void|chargeback|settlement',
        'amount_minor money pos',
        'currency ccy',
        "status text in=pending|succeeded|failed|reversed d='pending'",
        'provider varchar(40)',
        'provider_transaction_id varchar(100)',
        'fee_minor money d=0',
        'occurred_at timestamptz d=now()',
        "provider_metadata jsonb d='{}'::jsonb",
      ],
      ck: [`capture_is_inbound: transaction_type NOT IN ('authorization','capture') OR direction = 'inbound'`],
      ix: [
        'u:provider_transaction: provider, provider_transaction_id',
        'order_status: payment_order_id, status',
        'time: occurred_at',
      ],
      sql: [
        `CREATE FUNCTION fn_payment_transaction_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending' AND NEW.status IN ('succeeded', 'failed'))
    OR (OLD.status = 'succeeded' AND NEW.status = 'reversed')) THEN
    RAISE EXCEPTION 'payment transaction cannot change from % to %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
        `CREATE TRIGGER trg_payment_transactions_immutable BEFORE UPDATE ON payment_transactions FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('payment_order_id','direction','transaction_type','amount_minor','currency','provider','provider_transaction_id')`,
        `CREATE TRIGGER trg_payment_transactions_transition BEFORE UPDATE OF status ON payment_transactions FOR EACH ROW EXECUTE FUNCTION fn_payment_transaction_transition()`,
      ]
    },
    {
      name: 'payment_allocations', module: 'payments', kind: 'transactional', std: 'c', appendOnly: true,
      desc: 'Allocation of a captured payment to a booking. One allocation per transaction makes duplicate callbacks harmless (AC-05).',
      cols: [
        'payment_transaction_id uuid uq fk=payment_transactions',
        'booking_id uuid fk=bookings',
        'allocation_type text in=advance|balance|full|change|cancellation_charge',
        'amount_minor money pos',
        'allocated_at timestamptz d=now()',
      ],
      ix: ['booking: booking_id'],
    },
    history('payment_status_history', 'payments', 'payment_order_id', 'payment_orders', 'Append-only payment order status transitions.'),
    {
      name: 'refunds', module: 'refunds', kind: 'transactional', std: 'cuv', noDelete: true,
      desc: 'Refund requests against a captured transaction; over-refund is blocked by a locking trigger.',
      cols: [
        'booking_id uuid fk=bookings',
        'payment_transaction_id uuid fk=payment_transactions',
        'cancellation_id uuid null fk=booking_cancellations',
        'change_request_id uuid null fk=booking_change_requests',
        'amount_minor money pos',
        'currency ccy',
        'reason text',
        "status text in=requested|approved|rejected|processing|succeeded|failed d='requested'",
        'requested_by uuid null fk=users',
        'approved_by uuid null fk=users',
        'approved_at timestamptz null',
        'attempts int nn d=0',
      ],
      ck: [
        `approval_complete: status NOT IN ('approved','processing','succeeded') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)`,
      ],
      ix: [
        `u:one_active_per_cancellation_payment: payment_transaction_id, cancellation_id | cancellation_id IS NOT NULL AND status NOT IN ('rejected','failed')`,
        'booking: booking_id',
        "pending: status, created_at | status IN ('requested','approved','processing')",
      ],
      sql: [
        `CREATE FUNCTION fn_refund_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'requested' AND NEW.status IN ('approved', 'rejected'))
    OR (OLD.status = 'approved' AND NEW.status IN ('processing', 'rejected'))
    OR (OLD.status = 'processing' AND NEW.status IN ('succeeded', 'failed'))) THEN
    RAISE EXCEPTION 'refund cannot change from % to %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
        `CREATE TRIGGER trg_refunds_immutable BEFORE UPDATE ON refunds FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('booking_id','payment_transaction_id','cancellation_id','change_request_id','amount_minor','currency')`,
        `CREATE TRIGGER trg_refunds_transition BEFORE UPDATE OF status ON refunds FOR EACH ROW EXECUTE FUNCTION fn_refund_transition()`,
      ]
    },
    {
      name: 'refund_transactions', module: 'refunds', kind: 'transactional', std: 'cu', noDelete: true,
      desc: 'Provider-side refund executions (outbound).',
      cols: [
        'refund_id uuid fk=refunds',
        "direction text in=outbound d='outbound'",
        'amount_minor money pos',
        'currency ccy',
        "status text in=pending|succeeded|failed d='pending'",
        'provider varchar(40)',
        'provider_refund_id varchar(100) null',
        'attempted_at timestamptz d=now()',
        'completed_at timestamptz null',
        'failure_reason text null',
        "provider_metadata jsonb d='{}'::jsonb",
      ],
      ck: [`direction_outbound: direction = 'outbound'`],
      ix: [
        'u:provider_refund: provider, provider_refund_id | provider_refund_id IS NOT NULL',
        'refund: refund_id',
      ],
      sql: [
        `CREATE FUNCTION fn_refund_transaction_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.provider_refund_id IS NOT NULL AND NEW.provider_refund_id IS DISTINCT FROM OLD.provider_refund_id THEN
    RAISE EXCEPTION 'the provider refund of a refund execution cannot change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'refund execution cannot change from % to %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
        `CREATE TRIGGER trg_refund_transactions_immutable BEFORE UPDATE ON refund_transactions FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('refund_id','direction','amount_minor','currency','provider')`,
        `CREATE TRIGGER trg_refund_transactions_transition BEFORE UPDATE OF status, provider_refund_id ON refund_transactions FOR EACH ROW EXECUTE FUNCTION fn_refund_transaction_transition()`,
      ]
    },
    history('refund_status_history', 'refunds', 'refund_id', 'refunds', 'Append-only refund status transitions.'),
    {
      name: 'payment_exceptions', module: 'payments', kind: 'transactional', std: 'cuv', noDelete: true,
      desc: 'Phase 14: cases for money that could not be applied normally (late, excess, duplicate, mismatched or unsettled captures). Never deleted; closing needs a reason.',
      cols: [
        'booking_id uuid fk=bookings',
        'payment_order_id uuid null fk=payment_orders',
        'payment_transaction_id uuid null fk=payment_transactions',
        'change_request_id uuid null fk=booking_change_requests',
        'kind text in=late_payment|booking_not_payable|excess_payment|duplicate_payment|amount_mismatch|currency_mismatch|change_not_applicable|settlement_failed|status_conflict|refund_mismatch',
        "status text in=open|refund_requested|resolved d='open'",
        'amount_minor money pos',
        'currency ccy',
        'reason_code varchar(60)',
        "detail jsonb d='{}'::jsonb",
        'resolution text null in=refunded|settled|accepted',
        'resolution_note text null',
        'resolved_by uuid null fk=users',
        'resolved_at timestamptz null',
      ],
      ck: [`resolved_complete: status <> 'resolved' OR (resolution IS NOT NULL AND resolution_note IS NOT NULL AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL)`],
      ix: [
        `u:open_per_payment_kind: payment_transaction_id, kind | payment_transaction_id IS NOT NULL AND status <> 'resolved'`,
        'status: status, created_at',
        'booking: booking_id',
      ],
      sql: [
        `CREATE FUNCTION fn_payment_exception_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status = 'resolved' THEN
    RAISE EXCEPTION 'a resolved payment exception is final' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status = 'resolved' AND NEW.resolution = 'accepted' AND NEW.payment_transaction_id IS NOT NULL AND NEW.kind IN ('late_payment','booking_not_payable','settlement_failed') THEN
    RAISE EXCEPTION 'captured money of this exception cannot be accepted: it must be settled or refunded' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
        `CREATE TRIGGER trg_payment_exceptions_no_delete BEFORE DELETE ON payment_exceptions FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()`,
        `CREATE TRIGGER trg_payment_exceptions_immutable BEFORE UPDATE ON payment_exceptions FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('booking_id','payment_order_id','payment_transaction_id','change_request_id','kind','amount_minor','currency')`,
        `CREATE TRIGGER trg_payment_exceptions_guard BEFORE UPDATE ON payment_exceptions FOR EACH ROW EXECUTE FUNCTION fn_payment_exception_guard()`,
      ],
    },
    {
      name: 'payment_reconciliations', module: 'reconciliation', kind: 'transactional', std: 'cu',
      desc: 'Reconciliation runs against provider settlement reports.',
      cols: [
        'provider varchar(40)',
        'period_start date',
        'period_end date',
        "status text in=open|in_progress|completed|has_discrepancies d='open'",
        'provider_total_minor smoney null',
        'internal_total_minor smoney null',
        'run_by uuid null fk=users',
        'completed_at timestamptz null',
      ],
      ck: ['period_order: period_end >= period_start'],
      ix: ['u:provider_period: provider, period_start, period_end'],
    },
    {
      name: 'reconciliation_items', module: 'reconciliation', kind: 'transactional', std: 'cu',
      desc: 'Per-reference reconciliation outcomes.',
      cols: [
        'reconciliation_id uuid fk=payment_reconciliations:cascade',
        'payment_transaction_id uuid null fk=payment_transactions',
        'refund_transaction_id uuid null fk=refund_transactions',
        'provider_reference varchar(100)',
        'provider_amount_minor smoney null',
        'internal_amount_minor smoney null',
        'match_status text in=matched|amount_mismatch|missing_internal|missing_provider|resolved',
        'resolved_by uuid null fk=users',
        'resolved_at timestamptz null',
        'notes text null',
        'reason_code varchar(60) null',
      ],
      ck: ['at_most_one_subject: num_nonnulls(payment_transaction_id, refund_transaction_id) <= 1'],
      ix: [
        'u:run_reference: reconciliation_id, provider_reference',
        "open_items: reconciliation_id | match_status NOT IN ('matched','resolved')",
        'payment_txn: payment_transaction_id | payment_transaction_id IS NOT NULL',
        'refund_txn: refund_transaction_id | refund_transaction_id IS NOT NULL',
      ],
    },
    {
      name: 'webhook_events', module: 'webhooks', kind: 'integration', std: 'c',
      desc: 'Inbound provider webhook events. (provider, event_id) uniqueness blocks duplicate processing.',
      cols: [
        'provider varchar(40)',
        'event_id varchar(150)',
        'event_type varchar(120)',
        'signature_valid boolean',
        'raw_body_sha256 sha256 null',
        'payload jsonb',
        "processing_status text in=received|processing|processed|ignored|failed|parked d='received'",
        'attempts int nn d=0',
        'received_at timestamptz d=now()',
        'processed_at timestamptz null',
        'outcome text null',
      ],
      ix: [
        'u:provider_event: provider, event_id',
        "pending: received_at | processing_status IN ('received','failed','parked')",
      ],
    },
    {
      name: 'idempotency_records', module: 'infrastructure/idempotency', kind: 'integration', std: 'c',
      desc: 'Scoped idempotency keys with request fingerprints. Same key + different fingerprint = conflict.',
      cols: [
        'scope varchar(80)',
        'actor_id uuid null fk=users',
        'idempotency_key varchar(200)',
        'request_fingerprint sha256',
        "status text in=in_progress|completed|failed d='in_progress'",
        'response_code smallint null',
        'response_body jsonb null',
        'resource_type varchar(60) null',
        'resource_id uuid null',
        'locked_until timestamptz null',
        'expires_at timestamptz',
      ],
      ck: ['expires_after_created: expires_at > created_at'],
      ix: [
        `u:scope_actor_key: scope, COALESCE(actor_id, ${NIL}), idempotency_key`,
        'expires: expires_at',
      ],
    },
  ],
};

export const m11: MigrationSpec = {
  frozen: true,
  ts: 1796001100000,
  name: 'DispatchTripsTracking',
  batch: '8.10',
  downPost: ['DROP FUNCTION IF EXISTS fn_create_driver_location_partition(date)'],
  tables: [
    {
      name: 'dispatch_requests', module: 'dispatch', kind: 'transactional', std: 'cu',
      desc: 'Work item asking operations to assign a driver and vehicle to a confirmed booking.',
      cols: [
        'booking_id uuid fk=bookings',
        "status text in=open|assigned|cancelled|escalated d='open'",
        'priority smallint nn d=0',
        'due_by timestamptz null',
        'requested_at timestamptz d=now()',
        'closed_at timestamptz null',
        'notes text null',
      ],
      ix: [
        "u:one_open_per_booking: booking_id | status IN ('open','escalated')",
        "queue: priority DESC, due_by | status IN ('open','escalated')",
      ],
    },
    {
      name: 'dispatch_attempts', module: 'dispatch', kind: 'historical', std: '', appendOnly: true,
      desc: 'Append-only log of offers/attempts made while dispatching.',
      cols: [
        'dispatch_request_id uuid fk=dispatch_requests',
        'attempted_by uuid null fk=users',
        'candidate_driver_id uuid null fk=driver_profiles',
        'candidate_vehicle_id uuid null fk=vehicles',
        'outcome text in=offered|accepted|rejected|expired|withdrawn|failed',
        'reason text null',
        'occurred_at timestamptz d=now()',
      ],
      ix: ['request_time: dispatch_request_id, occurred_at'],
    },
    {
      name: 'booking_assignments', module: 'assignments', kind: 'transactional', std: 'cu',
      desc: 'Driver+vehicle assignment history per booking. Overlapping active assignments are impossible per driver and per vehicle.',
      cols: [
        'booking_id uuid fk=bookings',
        'dispatch_request_id uuid null fk=dispatch_requests',
        'driver_id uuid fk=driver_profiles',
        'vehicle_id uuid fk=vehicles',
        'assigned_by uuid fk=users',
        'assigned_at timestamptz d=now()',
        "status text in=offered|accepted|rejected|expired|withdrawn|completed|replaced d='offered'",
        'respond_by timestamptz null',
        'responded_at timestamptz null',
        'rejection_reason text null',
        'replaced_by_assignment_id uuid null fk=booking_assignments:setnull',
        'reassignment_reason text null',
        'starts_at timestamptz',
        'ends_at timestamptz',
        "period tstzrange gen=tstzrange(starts_at,ends_at,'[)')",
        'driver_block_id uuid null fk=availability_blocks:setnull',
        'vehicle_block_id uuid null fk=availability_blocks:setnull',
      ],
      ck: [
        'window_order: ends_at > starts_at',
        `response_recorded: status NOT IN ('accepted','rejected') OR responded_at IS NOT NULL`,
        `rejection_has_reason: status <> 'rejected' OR rejection_reason IS NOT NULL`,
      ],
      ex: [
        `driver_no_overlap: USING gist (driver_id WITH =, period WITH &&) WHERE (status IN ('offered','accepted'))`,
        `vehicle_no_overlap: USING gist (vehicle_id WITH =, period WITH &&) WHERE (status IN ('offered','accepted'))`,
      ],
      ix: [
        "u:one_live_per_booking: booking_id | status IN ('offered','accepted')",
        'booking_time: booking_id, assigned_at DESC',
        "driver_live: driver_id, starts_at | status IN ('offered','accepted')",
        "vehicle_live: vehicle_id, starts_at | status IN ('offered','accepted')",
        "offer_expiry: respond_by | status = 'offered' AND respond_by IS NOT NULL",
      ],
      sql: [
        `CREATE FUNCTION fn_check_assignment_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$`,
        `CREATE TRIGGER trg_booking_assignments_transition BEFORE UPDATE OF status ON booking_assignments FOR EACH ROW EXECUTE FUNCTION fn_check_assignment_transition()`,
        `CREATE FUNCTION fn_end_tracking_on_assignment_change() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_trip uuid;
BEGIN
  FOR v_trip IN SELECT DISTINCT s.trip_id FROM tracking_sessions s WHERE s.assignment_id = NEW.id AND s.status IN ('active', 'paused') LOOP
    PERFORM fn_end_tracking_sessions(v_trip, CASE NEW.status WHEN 'replaced' THEN 'assignment_replaced' WHEN 'completed' THEN 'trip_completed' ELSE 'assignment_withdrawn' END, NULL, NULL);
  END LOOP;
  RETURN NULL;
END
$$`,
        `CREATE TRIGGER trg_booking_assignments_end_tracking AFTER UPDATE OF status ON booking_assignments FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status <> 'accepted') EXECUTE FUNCTION fn_end_tracking_on_assignment_change()`,
      ],
    },
    history('assignment_status_history', 'assignments', 'assignment_id', 'booking_assignments', 'Append-only assignment status transitions.'),
    {
      name: 'trips', module: 'trips', kind: 'transactional', std: 'cuv',
      desc: 'Trip execution aggregate, independent of booking and payment state. One per booking.',
      cols: [
        'booking_id uuid uq fk=bookings',
        'current_assignment_id uuid null fk=booking_assignments:setnull',
        "trip_status text in=scheduled|driver_assigned|driver_accepted|driver_en_route|driver_arrived|in_progress|completed|cancelled|interrupted|no_show d='scheduled'",
        'start_pin_hash sha256 null sec',
        'pin_attempts smallint nn d=0',
        'pin_generation int nn d=0',
        'pin_issued_at timestamptz null',
        'pin_expires_at timestamptz null',
        'pin_verified_at timestamptz null',
        'scheduled_start_at timestamptz',
        'scheduled_end_at timestamptz',
        'arrived_at timestamptz null',
        'started_at timestamptz null',
        'ended_at timestamptz null',
        'odometer_start_km numeric(10,1) null',
        'odometer_end_km numeric(10,1) null',
        'gps_distance_km numeric(9,2) null',
        'actual_distance_km numeric(9,2) null',
        'actual_duration_minutes int null',
        'waiting_minutes int nn d=0',
        'cancel_reason text null',
      ],
      ck: [
        'schedule_order: scheduled_end_at > scheduled_start_at',
        'ended_after_started: ended_at IS NULL OR started_at IS NULL OR ended_at >= started_at',
        'odometer_order: odometer_end_km IS NULL OR odometer_start_km IS NULL OR odometer_end_km >= odometer_start_km',
        `completed_has_times: trip_status <> 'completed' OR (started_at IS NOT NULL AND ended_at IS NOT NULL)`,
        `started_has_time: trip_status NOT IN ('in_progress','completed') OR started_at IS NOT NULL`,
        'pin_generation_nonneg: pin_generation >= 0',
        'pin_window: pin_issued_at IS NULL OR pin_expires_at IS NULL OR pin_expires_at > pin_issued_at',
        'pin_issued_complete: start_pin_hash IS NULL OR (pin_issued_at IS NOT NULL AND pin_expires_at IS NOT NULL)',
        `started_verified: trip_status NOT IN ('in_progress','completed') OR pin_verified_at IS NOT NULL`,
        `arrived_has_time: trip_status NOT IN ('driver_arrived','in_progress','completed') OR arrived_at IS NOT NULL`,
      ],
      ix: [
        "status_schedule: trip_status, scheduled_start_at | trip_status NOT IN ('completed','cancelled','no_show')",
        'assignment: current_assignment_id | current_assignment_id IS NOT NULL',
      ],
      sql: [
        `CREATE FUNCTION fn_check_trip_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$`,
        `CREATE TRIGGER trg_trips_transition BEFORE UPDATE ON trips FOR EACH ROW EXECUTE FUNCTION fn_check_trip_transition()`,
        `CREATE FUNCTION fn_end_tracking_on_trip_change() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- Tracking authority exists only while the trip is in the window with the SAME assignment; anything else ends it in the same transaction as the change.
  IF NEW.trip_status NOT IN ('driver_en_route', 'driver_arrived', 'in_progress') OR NEW.current_assignment_id IS DISTINCT FROM OLD.current_assignment_id THEN
    PERFORM fn_end_tracking_sessions(NEW.id, CASE NEW.trip_status WHEN 'completed' THEN 'trip_completed' WHEN 'cancelled' THEN 'trip_cancelled' WHEN 'interrupted' THEN 'trip_interrupted' WHEN 'no_show' THEN 'trip_no_show' ELSE 'assignment_replaced' END, NULL, NULL);
  END IF;
  RETURN NULL;
END
$$`,
        `CREATE TRIGGER trg_trips_end_tracking AFTER UPDATE OF trip_status, current_assignment_id ON trips FOR EACH ROW WHEN (OLD.trip_status IS DISTINCT FROM NEW.trip_status OR OLD.current_assignment_id IS DISTINCT FROM NEW.current_assignment_id) EXECUTE FUNCTION fn_end_tracking_on_trip_change()`,
        `CREATE FUNCTION fn_check_trip_assignment() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$`,
        `CREATE TRIGGER trg_trips_assignment_booking BEFORE INSERT OR UPDATE OF current_assignment_id, booking_id ON trips FOR EACH ROW EXECUTE FUNCTION fn_check_trip_assignment()`,
      ],
    },
    {
      name: 'trip_stops', module: 'trips', kind: 'transactional', std: 'cu',
      desc: 'Actual stop execution (arrival / departure / waiting) per planned booking stop.',
      cols: [
        'trip_id uuid fk=trips',
        'booking_stop_id uuid null fk=booking_stops',
        'stop_sequence smallint pos',
        'stop_type text in=pickup|stop|drop|return_pickup',
        'planned_at timestamptz null',
        'arrived_at timestamptz null',
        'departed_at timestamptz null',
        'waiting_minutes int nn d=0',
      ],
      ck: ['departed_after_arrived: departed_at IS NULL OR arrived_at IS NULL OR departed_at >= arrived_at'],
      ix: ['u:trip_sequence: trip_id, stop_sequence'],
    },
    {
      name: 'trip_events', module: 'trips', kind: 'event', std: '', appendOnly: true,
      desc: 'Append-only trip event log. (driver_id, client_event_id) dedupes offline replays.',
      cols: [
        'trip_id uuid fk=trips',
        'driver_id uuid null fk=driver_profiles',
        'client_event_id varchar(100) null',
        'client_seq int null',
        'event_type text in=assigned|accepted|en_route|arrived|started|stop_arrived|stop_departed|completed|cancelled|interrupted|no_show|pin_failed|waiting_started|waiting_ended',
        'occurred_at timestamptz',
        'received_at timestamptz d=now()',
        "payload jsonb d='{}'::jsonb",
        "outcome text in=applied|duplicate|rejected|parked d='applied'",
      ],
      ix: [
        'u:driver_client_event: driver_id, client_event_id | client_event_id IS NOT NULL',
        'trip_time: trip_id, occurred_at',
      ],
    },
    history('trip_status_history', 'trips', 'trip_id', 'trips', 'Append-only trip status transitions.'),
    {
      name: 'trip_expenses', module: 'trips', kind: 'transactional', std: 'cu',
      desc: 'Additional charges recorded during a trip (tolls, parking, permits, waiting ...).',
      cols: [
        'trip_id uuid fk=trips',
        'expense_type text in=toll|parking|permit|waiting|extra_km|extra_hour|night|other',
        'amount_minor money pos',
        'currency ccy',
        'receipt_file_id uuid null fk=stored_files',
        "status text in=pending|approved|rejected d='pending'",
        'added_by uuid fk=users',
        'approved_by uuid null fk=users',
        'approved_at timestamptz null',
        'notes text null',
      ],
      ck: [`approval_complete: status <> 'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)`],
      ix: ['trip_status: trip_id, status'],
    },
    {
      name: 'trip_completion_records', module: 'trips', kind: 'historical', std: 'c', appendOnly: true,
      desc: 'Final trip outcome. Unique per trip; completion idempotency key prevents duplicate completion.',
      cols: [
        'trip_id uuid uq fk=trips',
        'completed_by uuid fk=users',
        'completed_at timestamptz d=now()',
        'final_distance_km numeric(9,2)',
        'final_duration_minutes int',
        'bill_version int pos d=1',
        'final_fare_minor money',
        'extra_charges_minor money d=0',
        'cash_collected_minor money d=0',
        'cash_receipt_reference varchar(100) null',
        'completion_idempotency_key varchar(200) uq',
      ],
    },
    {
      name: 'tracking_sessions', module: 'tracking', kind: 'transactional', std: 'cu',
      desc: 'Defined period during which a driver shares location for one trip, bound to the driver, trip, accepted assignment, vehicle and the consent evidence (Phase 16).',
      cols: [
        'trip_id uuid fk=trips',
        'driver_id uuid fk=driver_profiles',
        'assignment_id uuid fk=booking_assignments',
        'vehicle_id uuid fk=vehicles',
        'legal_document_id uuid fk=legal_documents',
        'consent_record_id uuid fk=consent_records',
        'resumed_from_session_id uuid null fk=tracking_sessions',
        "status text in=active|paused|ended d='active'",
        'device_id varchar(200) null',
        'consent_given_at timestamptz',
        'started_at timestamptz d=now()',
        'ended_at timestamptz null',
        'ended_reason text null in=privacy_stop|consent_withdrawn|trip_completed|trip_cancelled|trip_interrupted|trip_no_show|assignment_withdrawn|assignment_replaced|booking_cancelled|booking_rescheduled|session_revoked|operator_closed',
        'ended_note varchar(500) null',
        'ended_by uuid null fk=users:setnull',
        'resume_approved_at timestamptz null',
        'resume_approved_by uuid null fk=users:setnull',
      ],
      ck: [
        'ended_after_started: ended_at IS NULL OR ended_at >= started_at',
        "ended_consistent: (status = 'ended') = (ended_at IS NOT NULL AND ended_reason IS NOT NULL)",
        "ended_note_required: ended_reason IS NULL OR ended_reason NOT IN ('privacy_stop','consent_withdrawn','operator_closed') OR ended_note IS NOT NULL",
        'no_self_resume: resumed_from_session_id IS NULL OR resumed_from_session_id <> id',
        "resume_approval: (resume_approved_at IS NULL OR COALESCE(ended_reason, '') = 'privacy_stop') AND (resume_approved_by IS NULL OR resume_approved_at IS NOT NULL)",
      ],
      ix: [
        "u:one_active_per_trip: trip_id | status = 'active'",
        "u:one_active_per_driver: driver_id | status = 'active'",
        'u:binding: id, trip_id, driver_id, assignment_id, vehicle_id',
        'driver_status: driver_id, status',
      ],
      sql: [
        `CREATE FUNCTION fn_check_tracking_session() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$`,
        `CREATE TRIGGER trg_tracking_sessions_guard BEFORE INSERT ON tracking_sessions FOR EACH ROW EXECUTE FUNCTION fn_check_tracking_session()`,
        `CREATE FUNCTION fn_check_tracking_session_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$`,
        `CREATE TRIGGER trg_tracking_sessions_transition BEFORE UPDATE ON tracking_sessions FOR EACH ROW EXECUTE FUNCTION fn_check_tracking_session_transition()`,
        `CREATE FUNCTION fn_end_tracking_sessions(p_trip_id uuid, p_reason text, p_actor uuid, p_note text) RETURNS integer LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$`,
      ],
    },
    {
      name: 'driver_locations', module: 'tracking', kind: 'event', std: '', partitionBy: 'RANGE (recorded_at)',
      desc: 'High-volume location history, range-partitioned monthly by recorded_at. Every point names its tracking session, trip, driver, assignment and vehicle; retention is a separate, not yet approved, operation.',
      cols: [
        'id uuid pk d=gen_random_uuid()',
        'recorded_at timestamptz pk',
        'driver_id uuid fk=driver_profiles',
        'trip_id uuid fk=trips',
        'tracking_session_id uuid fk=tracking_sessions',
        'assignment_id uuid',
        'vehicle_id uuid',
        'client_event_id varchar(64)',
        'client_sequence bigint nn',
        'location geo:Point',
        'accuracy_m numeric(8,2) null',
        'speed_mps numeric(7,2) null',
        'heading_deg numeric(5,2) null',
        'altitude_m numeric(8,2) null',
        "source text in=gps|fused|network|unknown d='unknown'",
        "quality_flags text[] d='{}'::text[]",
        'received_at timestamptz d=now()',
      ],
      noId: true,
      ck: [
        'accuracy_nonneg: accuracy_m IS NULL OR accuracy_m >= 0',
        'speed_nonneg: speed_mps IS NULL OR speed_mps >= 0',
        'heading_range: heading_deg IS NULL OR (heading_deg >= 0 AND heading_deg < 360)',
        'altitude_range: altitude_m IS NULL OR altitude_m BETWEEN -500 AND 20000',
        "event_id_format: client_event_id ~ '^[A-Za-z0-9_-]{8,64}$'",
        'location_not_empty: NOT ST_IsEmpty(location)',
      ],
      ix: [
        'driver_time: driver_id, recorded_at DESC',
        'trip_time: trip_id, recorded_at | trip_id IS NOT NULL',
        'session_event: tracking_session_id, client_event_id',
      ],
      sql: [
        `CREATE TABLE driver_locations_default PARTITION OF driver_locations DEFAULT`,
        `CREATE FUNCTION fn_create_driver_location_partition(p_month date) RETURNS text LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_start date := date_trunc('month', p_month)::date;
  v_end date := (date_trunc('month', p_month) + interval '1 month')::date;
  v_name text := 'driver_locations_' || to_char(v_start, 'YYYYMM');
BEGIN
  EXECUTE format('CREATE TABLE IF NOT EXISTS %I PARTITION OF driver_locations FOR VALUES FROM (%L) TO (%L)',
    v_name, (v_start::timestamp AT TIME ZONE 'UTC'), (v_end::timestamp AT TIME ZONE 'UTC'));
  RETURN v_name;
END
$$`,
        `SELECT fn_create_driver_location_partition((date_trunc('month', now()) + (g || ' month')::interval)::date) FROM generate_series(-1, 3) AS g`,
        `ALTER TABLE driver_locations ADD CONSTRAINT fk_driver_locations_session_binding FOREIGN KEY (tracking_session_id, trip_id, driver_id, assignment_id, vehicle_id) REFERENCES tracking_sessions (id, trip_id, driver_id, assignment_id, vehicle_id)`,
        `CREATE FUNCTION fn_check_driver_location_event() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$`,
        `CREATE TRIGGER trg_driver_locations_event_guard BEFORE INSERT ON driver_locations FOR EACH ROW EXECUTE FUNCTION fn_check_driver_location_event()`,
        `CREATE FUNCTION fn_ensure_driver_location_partitions(p_months_ahead integer) RETURNS integer LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$`,
        `CREATE FUNCTION fn_driver_location_default_rows() RETURNS bigint LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$ SELECT count(*) FROM driver_locations_default $$`,
      ],
    },
    {
      name: 'driver_location_latest', module: 'tracking', kind: 'transactional', noId: true, std: '',
      desc: 'Latest accepted location per driver while a tracking session is active (upserted in event order, deleted when the session ends). Supports nearest-driver spatial queries.',
      cols: [
        'driver_id uuid pk fk=driver_profiles',
        'trip_id uuid fk=trips',
        'tracking_session_id uuid fk=tracking_sessions',
        'assignment_id uuid',
        'vehicle_id uuid',
        'event_id uuid',
        'client_sequence bigint nn',
        'location geo:Point',
        'accuracy_m numeric(8,2) null',
        'speed_mps numeric(7,2) null',
        'heading_deg numeric(5,2) null',
        'recorded_at timestamptz',
        'received_at timestamptz d=now()',
      ],
      ck: [
        'heading_range: heading_deg IS NULL OR (heading_deg >= 0 AND heading_deg < 360)',
        'location_not_empty: NOT ST_IsEmpty(location)',
      ],
      ix: ['gist:location: location', 'gist:location_geog: (location::geography)', 'recorded: recorded_at'],
      sql: [
        `ALTER TABLE driver_location_latest ADD CONSTRAINT fk_driver_location_latest_session_binding FOREIGN KEY (tracking_session_id, trip_id, driver_id, assignment_id, vehicle_id) REFERENCES tracking_sessions (id, trip_id, driver_id, assignment_id, vehicle_id)`,
        `CREATE FUNCTION fn_upsert_driver_location_latest(p_driver uuid, p_trip uuid, p_session uuid, p_assignment uuid, p_vehicle uuid, p_event uuid, p_sequence bigint, p_location geometry, p_accuracy numeric, p_speed numeric, p_heading numeric, p_recorded timestamptz, p_received timestamptz) RETURNS boolean LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$`,
      ],
    },
  ],
};
