// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.8)
import { MigrationInterface, QueryRunner } from 'typeorm';

export class BookingChangesCancellations1796000900000 implements MigrationInterface {
  name = 'BookingChangesCancellations1796000900000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE booking_change_requests (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        requested_by UUID NOT NULL,
        requested_by_type TEXT NOT NULL,
        change_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'quoted',
        new_quote_id UUID,
        requires_approval BOOLEAN NOT NULL DEFAULT false,
        approved_by UUID,
        approved_at TIMESTAMPTZ,
        rejection_reason TEXT,
        price_difference_minor BIGINT NOT NULL DEFAULT 0,
        amount_due_minor BIGINT NOT NULL DEFAULT 0,
        refund_due_minor BIGINT NOT NULL DEFAULT 0,
        expires_at TIMESTAMPTZ,
        applied_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        version INTEGER NOT NULL DEFAULT 1,
        CONSTRAINT pk_booking_change_requests PRIMARY KEY (id),
        CONSTRAINT fk_booking_change_requests_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_change_requests_requested_by FOREIGN KEY (requested_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_change_requests_new_quote_id FOREIGN KEY (new_quote_id) REFERENCES quotes (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_change_requests_approved_by FOREIGN KEY (approved_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_booking_change_requests_requested_by_type CHECK (requested_by_type IN ('customer', 'staff')),
        CONSTRAINT ck_booking_change_requests_change_type CHECK (change_type IN ('reschedule', 'pickup_change', 'drop_change', 'category_change', 'add_stop', 'multiple')),
        CONSTRAINT ck_booking_change_requests_status CHECK (status IN ('quoted', 'pending_payment', 'pending_approval', 'approved', 'applied', 'rejected', 'failed', 'expired', 'cancelled')),
        CONSTRAINT ck_booking_change_requests_amount_due_minor_fmt CHECK (amount_due_minor >= 0),
        CONSTRAINT ck_booking_change_requests_refund_due_minor_fmt CHECK (refund_due_minor >= 0),
        CONSTRAINT ck_booking_change_requests_approval_complete CHECK (status NOT IN ('approved','applied') OR NOT requires_approval OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
        CONSTRAINT ck_booking_change_requests_applied_has_timestamp CHECK (status <> 'applied' OR applied_at IS NOT NULL),
        CONSTRAINT ck_booking_change_requests_rejected_has_reason CHECK (status <> 'rejected' OR rejection_reason IS NOT NULL),
        CONSTRAINT ck_booking_change_requests_due_or_refund CHECK (NOT (amount_due_minor > 0 AND refund_due_minor > 0))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_booking_change_requests_one_open_per_booking ON booking_change_requests (booking_id) WHERE status IN ('quoted','pending_payment','pending_approval','approved')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_change_requests_booking_time ON booking_change_requests (booking_id, created_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_change_requests_expiring ON booking_change_requests (expires_at) WHERE status IN ('quoted','pending_payment') AND expires_at IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_change_requests_requested_by_fk ON booking_change_requests (requested_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_change_requests_new_quote_id_fk ON booking_change_requests (new_quote_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_change_requests_approved_by_fk ON booking_change_requests (approved_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_change_requests_updated_at BEFORE UPDATE ON booking_change_requests FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE booking_change_requests IS 'TRANSACTIONAL: Customer/staff change requests. The original booking and reservation stay valid until the change is applied.'
    `);
    await queryRunner.query(`
      CREATE TABLE booking_change_items (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        change_request_id UUID NOT NULL,
        item_type TEXT NOT NULL,
        old_value JSONB,
        new_value JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_booking_change_items PRIMARY KEY (id),
        CONSTRAINT fk_booking_change_items_change_request_id FOREIGN KEY (change_request_id) REFERENCES booking_change_requests (id) ON DELETE RESTRICT,
        CONSTRAINT ck_booking_change_items_item_type CHECK (item_type IN ('pickup_at', 'pickup_location', 'drop_location', 'vehicle_category', 'stop_added', 'stop_removed', 'passenger_count', 'other'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_change_items_request ON booking_change_items (change_request_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_change_items_append_only BEFORE UPDATE OR DELETE ON booking_change_items FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE booking_change_items IS 'TRANSACTIONAL: Field-level before/after values of a change request.'
    `);
    await queryRunner.query(`
      CREATE TABLE booking_change_history (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        change_request_id UUID NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        actor_type TEXT NOT NULL,
        actor_user_id UUID,
        reason TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_booking_change_history PRIMARY KEY (id),
        CONSTRAINT fk_booking_change_history_change_request_id FOREIGN KEY (change_request_id) REFERENCES booking_change_requests (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_change_history_actor_user_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_booking_change_history_actor_type CHECK (actor_type IN ('customer', 'staff', 'system'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_change_history_request_time ON booking_change_history (change_request_id, occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_change_history_actor_user_id_fk ON booking_change_history (actor_user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_change_history_append_only BEFORE UPDATE OR DELETE ON booking_change_history FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE booking_change_history IS 'HISTORICAL: Append-only lifecycle of change requests.'
    `);
    await queryRunner.query(`
      CREATE TABLE booking_reschedule_requests (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        change_request_id UUID NOT NULL,
        original_reservation_id UUID NOT NULL,
        new_hold_id UUID,
        original_start_at TIMESTAMPTZ NOT NULL,
        original_end_at TIMESTAMPTZ NOT NULL,
        new_start_at TIMESTAMPTZ NOT NULL,
        new_end_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_booking_reschedule_requests PRIMARY KEY (id),
        CONSTRAINT fk_booking_reschedule_requests_change_request_id FOREIGN KEY (change_request_id) REFERENCES booking_change_requests (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_reschedule_requests_original_reservation_id FOREIGN KEY (original_reservation_id) REFERENCES inventory_reservations (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_reschedule_requests_new_hold_id FOREIGN KEY (new_hold_id) REFERENCES inventory_holds (id) ON DELETE RESTRICT,
        CONSTRAINT ck_booking_reschedule_requests_new_window_order CHECK (new_end_at > new_start_at),
        CONSTRAINT ck_booking_reschedule_requests_actually_changes CHECK (new_start_at <> original_start_at OR new_end_at <> original_end_at)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_booking_reschedule_requests_change_request_id ON booking_reschedule_requests (change_request_id)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_booking_reschedule_requests_new_hold_id ON booking_reschedule_requests (new_hold_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_reschedule_requests_original_reservation ON booking_reschedule_requests (original_reservation_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_reschedule_requests_updated_at BEFORE UPDATE ON booking_reschedule_requests FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE booking_reschedule_requests IS 'TRANSACTIONAL: Reschedule specifics. The replacement hold is secured before the original reservation is released.'
    `);
    await queryRunner.query(`
      CREATE TABLE booking_cancellations (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        reason_code TEXT NOT NULL,
        reason_detail TEXT,
        cancelled_by UUID,
        cancelled_by_type TEXT NOT NULL,
        policy_version_id UUID NOT NULL,
        hours_before_pickup NUMERIC(9,2) NOT NULL,
        charge_minor BIGINT NOT NULL,
        refundable_minor BIGINT NOT NULL,
        refund_eligibility TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'requested',
        requires_approval BOOLEAN NOT NULL DEFAULT false,
        approved_by UUID,
        approved_at TIMESTAMPTZ,
        cancelled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_booking_cancellations PRIMARY KEY (id),
        CONSTRAINT fk_booking_cancellations_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_cancellations_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_cancellations_policy_version_id FOREIGN KEY (policy_version_id) REFERENCES policy_versions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_cancellations_approved_by FOREIGN KEY (approved_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_booking_cancellations_reason_code CHECK (reason_code IN ('customer_request', 'ops_unable_to_fulfil', 'driver_unavailable', 'payment_failed', 'no_show', 'duplicate', 'other')),
        CONSTRAINT ck_booking_cancellations_cancelled_by_type CHECK (cancelled_by_type IN ('customer', 'staff', 'system')),
        CONSTRAINT ck_booking_cancellations_charge_minor_fmt CHECK (charge_minor >= 0),
        CONSTRAINT ck_booking_cancellations_refundable_minor_fmt CHECK (refundable_minor >= 0),
        CONSTRAINT ck_booking_cancellations_refund_eligibility CHECK (refund_eligibility IN ('full', 'partial', 'none')),
        CONSTRAINT ck_booking_cancellations_status CHECK (status IN ('requested', 'approved', 'completed', 'rejected')),
        CONSTRAINT ck_booking_cancellations_approval_complete CHECK (status NOT IN ('approved','completed') OR NOT requires_approval OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
        CONSTRAINT ck_booking_cancellations_no_refund_when_ineligible CHECK (refund_eligibility <> 'none' OR refundable_minor = 0)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_booking_cancellations_booking_id ON booking_cancellations (booking_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_cancellations_status_time ON booking_cancellations (status, cancelled_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_cancellations_cancelled_by_fk ON booking_cancellations (cancelled_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_cancellations_policy_version_id_fk ON booking_cancellations (policy_version_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_cancellations_approved_by_fk ON booking_cancellations (approved_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_cancellations_updated_at BEFORE UPDATE ON booking_cancellations FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE booking_cancellations IS 'TRANSACTIONAL: One cancellation per booking with policy version, fee and refund eligibility.'
    `);
    await queryRunner.query(`
      CREATE TABLE cancellation_charges (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        cancellation_id UUID NOT NULL,
        charge_type TEXT NOT NULL,
        amount_minor BIGINT NOT NULL,
        description VARCHAR(300),
        source_rule_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_cancellation_charges PRIMARY KEY (id),
        CONSTRAINT fk_cancellation_charges_cancellation_id FOREIGN KEY (cancellation_id) REFERENCES booking_cancellations (id) ON DELETE RESTRICT,
        CONSTRAINT fk_cancellation_charges_source_rule_id FOREIGN KEY (source_rule_id) REFERENCES cancellation_policy_rules (id) ON DELETE RESTRICT,
        CONSTRAINT ck_cancellation_charges_charge_type CHECK (charge_type IN ('policy_fee', 'platform_fee_retained', 'driver_compensation', 'tax')),
        CONSTRAINT ck_cancellation_charges_amount_minor_fmt CHECK (amount_minor >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_cancellation_charges_cancellation ON cancellation_charges (cancellation_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_cancellation_charges_source_rule_id_fk ON cancellation_charges (source_rule_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_cancellation_charges_append_only BEFORE UPDATE OR DELETE ON cancellation_charges FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE cancellation_charges IS 'HISTORICAL: Itemised cancellation charges (policy fee, retained platform fee, tax).'
    `);
    await queryRunner.query(`
      CREATE TABLE booking_adjustments (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        change_request_id UUID,
        adjustment_type TEXT NOT NULL,
        amount_minor BIGINT NOT NULL,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        reason TEXT NOT NULL,
        created_by UUID,
        approved_by UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_booking_adjustments PRIMARY KEY (id),
        CONSTRAINT fk_booking_adjustments_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_adjustments_change_request_id FOREIGN KEY (change_request_id) REFERENCES booking_change_requests (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_adjustments_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_booking_adjustments_approved_by FOREIGN KEY (approved_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_booking_adjustments_adjustment_type CHECK (adjustment_type IN ('fare_difference', 'discount', 'goodwill', 'penalty', 'correction')),
        CONSTRAINT ck_booking_adjustments_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_booking_adjustments_nonzero CHECK (amount_minor <> 0)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_adjustments_booking ON booking_adjustments (booking_id, created_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_adjustments_change_request_id_fk ON booking_adjustments (change_request_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_adjustments_created_by_fk ON booking_adjustments (created_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_booking_adjustments_approved_by_fk ON booking_adjustments (approved_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_adjustments_append_only BEFORE UPDATE OR DELETE ON booking_adjustments FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE booking_adjustments IS 'HISTORICAL: Signed monetary adjustments layered on top of the immutable booking snapshot.'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS booking_adjustments CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS cancellation_charges CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS booking_cancellations CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS booking_reschedule_requests CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS booking_change_history CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS booking_change_items CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS booking_change_requests CASCADE
    `);
  }
}
