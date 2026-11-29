// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.9)
import { MigrationInterface, QueryRunner } from 'typeorm';

export class PaymentsRefunds1796001000000 implements MigrationInterface {
  name = 'PaymentsRefunds1796001000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE payment_orders (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        change_request_id UUID,
        purpose TEXT NOT NULL,
        amount_minor BIGINT NOT NULL,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        status TEXT NOT NULL DEFAULT 'created',
        provider VARCHAR(40) NOT NULL,
        provider_order_id VARCHAR(100),
        expires_at TIMESTAMPTZ,
        created_by UUID,
        provider_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        version INTEGER NOT NULL DEFAULT 1,
        CONSTRAINT pk_payment_orders PRIMARY KEY (id),
        CONSTRAINT fk_payment_orders_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_payment_orders_change_request_id FOREIGN KEY (change_request_id) REFERENCES booking_change_requests (id) ON DELETE RESTRICT,
        CONSTRAINT fk_payment_orders_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_payment_orders_purpose CHECK (purpose IN ('advance', 'full', 'balance', 'change', 'cancellation_charge')),
        CONSTRAINT ck_payment_orders_amount_minor_pos CHECK (amount_minor > 0),
        CONSTRAINT ck_payment_orders_amount_minor_fmt CHECK (amount_minor >= 0),
        CONSTRAINT ck_payment_orders_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_payment_orders_status CHECK (status IN ('created', 'pending', 'partially_paid', 'paid', 'failed', 'expired', 'cancelled'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payment_orders_provider_order ON payment_orders (provider, provider_order_id) WHERE provider_order_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payment_orders_booking_status ON payment_orders (booking_id, status)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payment_orders_expiring ON payment_orders (expires_at) WHERE status IN ('created','pending') AND expires_at IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payment_orders_change_request_id_fk ON payment_orders (change_request_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payment_orders_created_by_fk ON payment_orders (created_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payment_orders_updated_at BEFORE UPDATE ON payment_orders FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE payment_orders IS 'TRANSACTIONAL: Provider-agnostic payment intent for a booking (or change request).'
    `);
    await queryRunner.query(`
      CREATE TABLE payment_attempts (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        payment_order_id UUID NOT NULL,
        attempt_number INTEGER NOT NULL,
        method TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'initiated',
        provider VARCHAR(40) NOT NULL,
        provider_payment_id VARCHAR(100),
        failure_code VARCHAR(100),
        failure_reason TEXT,
        request_fingerprint CHAR(64),
        initiated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        completed_at TIMESTAMPTZ,
        provider_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_payment_attempts PRIMARY KEY (id),
        CONSTRAINT fk_payment_attempts_payment_order_id FOREIGN KEY (payment_order_id) REFERENCES payment_orders (id) ON DELETE RESTRICT,
        CONSTRAINT ck_payment_attempts_attempt_number_pos CHECK (attempt_number > 0),
        CONSTRAINT ck_payment_attempts_method CHECK (method IN ('upi', 'card', 'netbanking', 'wallet', 'cash', 'bank_transfer', 'other')),
        CONSTRAINT ck_payment_attempts_status CHECK (status IN ('initiated', 'pending', 'succeeded', 'failed', 'expired', 'cancelled')),
        CONSTRAINT ck_payment_attempts_request_fingerprint_fmt CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payment_attempts_order_attempt ON payment_attempts (payment_order_id, attempt_number)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payment_attempts_provider_payment ON payment_attempts (provider, provider_payment_id) WHERE provider_payment_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payment_attempts_updated_at BEFORE UPDATE ON payment_attempts FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE payment_attempts IS 'TRANSACTIONAL: Individual attempts to pay an order (retries, method switches).'
    `);
    await queryRunner.query(`
      CREATE TABLE payment_transactions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        payment_order_id UUID NOT NULL,
        payment_attempt_id UUID,
        direction TEXT NOT NULL,
        transaction_type TEXT NOT NULL,
        amount_minor BIGINT NOT NULL,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        status TEXT NOT NULL DEFAULT 'pending',
        provider VARCHAR(40) NOT NULL,
        provider_transaction_id VARCHAR(100) NOT NULL,
        fee_minor BIGINT NOT NULL DEFAULT 0,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        provider_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_payment_transactions PRIMARY KEY (id),
        CONSTRAINT fk_payment_transactions_payment_order_id FOREIGN KEY (payment_order_id) REFERENCES payment_orders (id) ON DELETE RESTRICT,
        CONSTRAINT fk_payment_transactions_payment_attempt_id FOREIGN KEY (payment_attempt_id) REFERENCES payment_attempts (id) ON DELETE RESTRICT,
        CONSTRAINT ck_payment_transactions_direction CHECK (direction IN ('inbound', 'outbound')),
        CONSTRAINT ck_payment_transactions_transaction_type CHECK (transaction_type IN ('authorization', 'capture', 'void', 'chargeback', 'settlement')),
        CONSTRAINT ck_payment_transactions_amount_minor_pos CHECK (amount_minor > 0),
        CONSTRAINT ck_payment_transactions_amount_minor_fmt CHECK (amount_minor >= 0),
        CONSTRAINT ck_payment_transactions_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_payment_transactions_status CHECK (status IN ('pending', 'succeeded', 'failed', 'reversed')),
        CONSTRAINT ck_payment_transactions_fee_minor_fmt CHECK (fee_minor >= 0),
        CONSTRAINT ck_payment_transactions_capture_is_inbound CHECK (transaction_type NOT IN ('authorization','capture') OR direction = 'inbound')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payment_transactions_provider_transaction ON payment_transactions (provider, provider_transaction_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payment_transactions_order_status ON payment_transactions (payment_order_id, status)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payment_transactions_time ON payment_transactions (occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payment_transactions_payment_attempt_id_fk ON payment_transactions (payment_attempt_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payment_transactions_updated_at BEFORE UPDATE ON payment_transactions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payment_transactions_no_delete BEFORE DELETE ON payment_transactions FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE payment_transactions IS 'TRANSACTIONAL: Money movements with explicit direction. Never deleted.'
    `);
    await queryRunner.query(`
      CREATE TABLE payment_allocations (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        payment_transaction_id UUID NOT NULL,
        booking_id UUID NOT NULL,
        allocation_type TEXT NOT NULL,
        amount_minor BIGINT NOT NULL,
        allocated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_payment_allocations PRIMARY KEY (id),
        CONSTRAINT fk_payment_allocations_payment_transaction_id FOREIGN KEY (payment_transaction_id) REFERENCES payment_transactions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_payment_allocations_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT ck_payment_allocations_allocation_type CHECK (allocation_type IN ('advance', 'balance', 'full', 'change', 'cancellation_charge')),
        CONSTRAINT ck_payment_allocations_amount_minor_pos CHECK (amount_minor > 0),
        CONSTRAINT ck_payment_allocations_amount_minor_fmt CHECK (amount_minor >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payment_allocations_payment_transaction_id ON payment_allocations (payment_transaction_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payment_allocations_booking ON payment_allocations (booking_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payment_allocations_append_only BEFORE UPDATE OR DELETE ON payment_allocations FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE payment_allocations IS 'TRANSACTIONAL: Allocation of a captured payment to a booking. One allocation per transaction makes duplicate callbacks harmless (AC-05).'
    `);
    await queryRunner.query(`
      CREATE TABLE payment_status_history (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        payment_order_id UUID NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        actor_type TEXT NOT NULL,
        actor_user_id UUID,
        reason TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_payment_status_history PRIMARY KEY (id),
        CONSTRAINT fk_payment_status_history_payment_order_id FOREIGN KEY (payment_order_id) REFERENCES payment_orders (id) ON DELETE RESTRICT,
        CONSTRAINT fk_payment_status_history_actor_user_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_payment_status_history_actor_type CHECK (actor_type IN ('customer', 'driver', 'staff', 'system', 'provider'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payment_status_history_parent_time ON payment_status_history (payment_order_id, occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payment_status_history_actor_user_id_fk ON payment_status_history (actor_user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payment_status_history_append_only BEFORE UPDATE OR DELETE ON payment_status_history FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE payment_status_history IS 'HISTORICAL: Append-only payment order status transitions.'
    `);
    await queryRunner.query(`
      CREATE TABLE refunds (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        payment_transaction_id UUID NOT NULL,
        cancellation_id UUID,
        change_request_id UUID,
        amount_minor BIGINT NOT NULL,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        reason TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'requested',
        requested_by UUID,
        approved_by UUID,
        approved_at TIMESTAMPTZ,
        attempts INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        version INTEGER NOT NULL DEFAULT 1,
        CONSTRAINT pk_refunds PRIMARY KEY (id),
        CONSTRAINT fk_refunds_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_refunds_payment_transaction_id FOREIGN KEY (payment_transaction_id) REFERENCES payment_transactions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_refunds_cancellation_id FOREIGN KEY (cancellation_id) REFERENCES booking_cancellations (id) ON DELETE RESTRICT,
        CONSTRAINT fk_refunds_change_request_id FOREIGN KEY (change_request_id) REFERENCES booking_change_requests (id) ON DELETE RESTRICT,
        CONSTRAINT fk_refunds_requested_by FOREIGN KEY (requested_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_refunds_approved_by FOREIGN KEY (approved_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_refunds_amount_minor_pos CHECK (amount_minor > 0),
        CONSTRAINT ck_refunds_amount_minor_fmt CHECK (amount_minor >= 0),
        CONSTRAINT ck_refunds_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_refunds_status CHECK (status IN ('requested', 'approved', 'rejected', 'processing', 'succeeded', 'failed')),
        CONSTRAINT ck_refunds_attempts_nonneg CHECK (attempts >= 0),
        CONSTRAINT ck_refunds_approval_complete CHECK (status NOT IN ('approved','processing','succeeded') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_refunds_one_active_per_cancellation_payment ON refunds (payment_transaction_id, cancellation_id) WHERE cancellation_id IS NOT NULL AND status NOT IN ('rejected','failed')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_refunds_booking ON refunds (booking_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_refunds_pending ON refunds (status, created_at) WHERE status IN ('requested','approved','processing')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_refunds_cancellation_id_fk ON refunds (cancellation_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_refunds_change_request_id_fk ON refunds (change_request_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_refunds_requested_by_fk ON refunds (requested_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_refunds_approved_by_fk ON refunds (approved_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_refunds_updated_at BEFORE UPDATE ON refunds FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_refunds_no_delete BEFORE DELETE ON refunds FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE refunds IS 'TRANSACTIONAL: Refund requests against a captured transaction; over-refund is blocked by a locking trigger.'
    `);
    await queryRunner.query(`
      CREATE TABLE refund_transactions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        refund_id UUID NOT NULL,
        direction TEXT NOT NULL DEFAULT 'outbound',
        amount_minor BIGINT NOT NULL,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        status TEXT NOT NULL DEFAULT 'pending',
        provider VARCHAR(40) NOT NULL,
        provider_refund_id VARCHAR(100),
        attempted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        completed_at TIMESTAMPTZ,
        failure_reason TEXT,
        provider_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_refund_transactions PRIMARY KEY (id),
        CONSTRAINT fk_refund_transactions_refund_id FOREIGN KEY (refund_id) REFERENCES refunds (id) ON DELETE RESTRICT,
        CONSTRAINT ck_refund_transactions_direction CHECK (direction IN ('outbound')),
        CONSTRAINT ck_refund_transactions_amount_minor_pos CHECK (amount_minor > 0),
        CONSTRAINT ck_refund_transactions_amount_minor_fmt CHECK (amount_minor >= 0),
        CONSTRAINT ck_refund_transactions_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_refund_transactions_status CHECK (status IN ('pending', 'succeeded', 'failed')),
        CONSTRAINT ck_refund_transactions_direction_outbound CHECK (direction = 'outbound')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_refund_transactions_provider_refund ON refund_transactions (provider, provider_refund_id) WHERE provider_refund_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_refund_transactions_refund ON refund_transactions (refund_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_refund_transactions_updated_at BEFORE UPDATE ON refund_transactions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_refund_transactions_no_delete BEFORE DELETE ON refund_transactions FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE refund_transactions IS 'TRANSACTIONAL: Provider-side refund executions (outbound).'
    `);
    await queryRunner.query(`
      CREATE TABLE refund_status_history (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        refund_id UUID NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        actor_type TEXT NOT NULL,
        actor_user_id UUID,
        reason TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_refund_status_history PRIMARY KEY (id),
        CONSTRAINT fk_refund_status_history_refund_id FOREIGN KEY (refund_id) REFERENCES refunds (id) ON DELETE RESTRICT,
        CONSTRAINT fk_refund_status_history_actor_user_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_refund_status_history_actor_type CHECK (actor_type IN ('customer', 'driver', 'staff', 'system', 'provider'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_refund_status_history_parent_time ON refund_status_history (refund_id, occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_refund_status_history_actor_user_id_fk ON refund_status_history (actor_user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_refund_status_history_append_only BEFORE UPDATE OR DELETE ON refund_status_history FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE refund_status_history IS 'HISTORICAL: Append-only refund status transitions.'
    `);
    await queryRunner.query(`
      CREATE TABLE payment_reconciliations (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        provider VARCHAR(40) NOT NULL,
        period_start DATE NOT NULL,
        period_end DATE NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        provider_total_minor BIGINT,
        internal_total_minor BIGINT,
        run_by UUID,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_payment_reconciliations PRIMARY KEY (id),
        CONSTRAINT fk_payment_reconciliations_run_by FOREIGN KEY (run_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_payment_reconciliations_status CHECK (status IN ('open', 'in_progress', 'completed', 'has_discrepancies')),
        CONSTRAINT ck_payment_reconciliations_period_order CHECK (period_end >= period_start)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payment_reconciliations_provider_period ON payment_reconciliations (provider, period_start, period_end)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payment_reconciliations_run_by_fk ON payment_reconciliations (run_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payment_reconciliations_updated_at BEFORE UPDATE ON payment_reconciliations FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE payment_reconciliations IS 'TRANSACTIONAL: Reconciliation runs against provider settlement reports.'
    `);
    await queryRunner.query(`
      CREATE TABLE reconciliation_items (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        reconciliation_id UUID NOT NULL,
        payment_transaction_id UUID,
        refund_transaction_id UUID,
        provider_reference VARCHAR(100) NOT NULL,
        provider_amount_minor BIGINT,
        internal_amount_minor BIGINT,
        match_status TEXT NOT NULL,
        resolved_by UUID,
        resolved_at TIMESTAMPTZ,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_reconciliation_items PRIMARY KEY (id),
        CONSTRAINT fk_reconciliation_items_reconciliation_id FOREIGN KEY (reconciliation_id) REFERENCES payment_reconciliations (id) ON DELETE CASCADE,
        CONSTRAINT fk_reconciliation_items_payment_transaction_id FOREIGN KEY (payment_transaction_id) REFERENCES payment_transactions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_reconciliation_items_refund_transaction_id FOREIGN KEY (refund_transaction_id) REFERENCES refund_transactions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_reconciliation_items_resolved_by FOREIGN KEY (resolved_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_reconciliation_items_match_status CHECK (match_status IN ('matched', 'amount_mismatch', 'missing_internal', 'missing_provider', 'resolved')),
        CONSTRAINT ck_reconciliation_items_at_most_one_subject CHECK (num_nonnulls(payment_transaction_id, refund_transaction_id) <= 1)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_reconciliation_items_run_reference ON reconciliation_items (reconciliation_id, provider_reference)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_reconciliation_items_open_items ON reconciliation_items (reconciliation_id) WHERE match_status NOT IN ('matched','resolved')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_reconciliation_items_payment_txn ON reconciliation_items (payment_transaction_id) WHERE payment_transaction_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_reconciliation_items_refund_txn ON reconciliation_items (refund_transaction_id) WHERE refund_transaction_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_reconciliation_items_resolved_by_fk ON reconciliation_items (resolved_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_reconciliation_items_updated_at BEFORE UPDATE ON reconciliation_items FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE reconciliation_items IS 'TRANSACTIONAL: Per-reference reconciliation outcomes.'
    `);
    await queryRunner.query(`
      CREATE TABLE webhook_events (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        provider VARCHAR(40) NOT NULL,
        event_id VARCHAR(150) NOT NULL,
        event_type VARCHAR(120) NOT NULL,
        signature_valid BOOLEAN NOT NULL,
        raw_body_sha256 CHAR(64),
        payload JSONB NOT NULL,
        processing_status TEXT NOT NULL DEFAULT 'received',
        attempts INTEGER NOT NULL DEFAULT 0,
        received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        processed_at TIMESTAMPTZ,
        outcome TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_webhook_events PRIMARY KEY (id),
        CONSTRAINT ck_webhook_events_raw_body_sha256_fmt CHECK (raw_body_sha256 ~ '^[0-9a-f]{64}$'),
        CONSTRAINT ck_webhook_events_processing_status CHECK (processing_status IN ('received', 'processing', 'processed', 'ignored', 'failed', 'parked')),
        CONSTRAINT ck_webhook_events_attempts_nonneg CHECK (attempts >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_webhook_events_provider_event ON webhook_events (provider, event_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_webhook_events_pending ON webhook_events (received_at) WHERE processing_status IN ('received','failed','parked')
    `);
    await queryRunner.query(`
      COMMENT ON TABLE webhook_events IS 'INTEGRATION: Inbound provider webhook events. (provider, event_id) uniqueness blocks duplicate processing.'
    `);
    await queryRunner.query(`
      CREATE TABLE idempotency_records (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        scope VARCHAR(80) NOT NULL,
        actor_id UUID,
        idempotency_key VARCHAR(200) NOT NULL,
        request_fingerprint CHAR(64) NOT NULL,
        status TEXT NOT NULL DEFAULT 'in_progress',
        response_code SMALLINT,
        response_body JSONB,
        resource_type VARCHAR(60),
        resource_id UUID,
        locked_until TIMESTAMPTZ,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_idempotency_records PRIMARY KEY (id),
        CONSTRAINT fk_idempotency_records_actor_id FOREIGN KEY (actor_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_idempotency_records_request_fingerprint_fmt CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
        CONSTRAINT ck_idempotency_records_status CHECK (status IN ('in_progress', 'completed', 'failed')),
        CONSTRAINT ck_idempotency_records_expires_after_created CHECK (expires_at > created_at)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_idempotency_records_scope_actor_key ON idempotency_records (scope, COALESCE(actor_id, '00000000-0000-0000-0000-000000000000'::uuid), idempotency_key)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_idempotency_records_expires ON idempotency_records (expires_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_idempotency_records_actor_id_fk ON idempotency_records (actor_id)
    `);
    await queryRunner.query(`
      COMMENT ON TABLE idempotency_records IS 'INTEGRATION: Scoped idempotency keys with request fingerprints. Same key + different fingerprint = conflict.'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS idempotency_records CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS webhook_events CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS reconciliation_items CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS payment_reconciliations CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS refund_status_history CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS refund_transactions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS refunds CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS payment_status_history CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS payment_allocations CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS payment_transactions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS payment_attempts CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS payment_orders CASCADE
    `);
  }
}
