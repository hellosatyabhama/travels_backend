import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 14 (payments, refunds, reconciliation): database-level financial integrity. Spec: scripts/db-gen/spec/m10-m11.ts.
 *  - payment_exceptions: a durable, auditable case for money that could not be applied normally (a capture that arrived after the hold lapsed,
 *    an excess or duplicate payment, an amount or currency mismatch, a failed settlement). Never deleted; a case can only be CLOSED with a
 *    reason, and a captured amount cannot be closed while it is neither allocated nor refunded (enforced in the application and by this guard).
 *  - reconciliation_items.reason_code: the stable reason of a discrepancy (the match_status enum is unchanged).
 *  - one OPEN payment order per obligation (booking, purpose, change request): concurrent order creation cannot create two live orders.
 *  - captured payment transactions are immutable except for a legal status step (pending -> succeeded|failed, succeeded -> reversed).
 *  - payment orders and refunds follow an explicit transition table; terminal states are final; amounts and ownership never change.
 *  - an allocation must belong to the same booking as its payment order and can never push the non-change allocations of a booking above the
 *    booking total (excess is impossible, not merely unlikely); a refund must belong to the booking of its payment.
 * Nothing is seeded and no existing row is changed. down(): removes the guards and the table (exception cases are lost) and restores the two
 * replaced functions to their Phase 8 definitions.
 */
export class PaymentsIntegrity1796004000000 implements MigrationInterface {
  name = 'PaymentsIntegrity1796004000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE payment_exceptions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        booking_id UUID NOT NULL,
        payment_order_id UUID,
        payment_transaction_id UUID,
        change_request_id UUID,
        kind TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        amount_minor BIGINT NOT NULL,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        reason_code VARCHAR(60) NOT NULL,
        detail JSONB NOT NULL DEFAULT '{}'::jsonb,
        resolution TEXT,
        resolution_note TEXT,
        resolved_by UUID,
        resolved_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        version INTEGER NOT NULL DEFAULT 1,
        CONSTRAINT pk_payment_exceptions PRIMARY KEY (id),
        CONSTRAINT fk_payment_exceptions_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_payment_exceptions_payment_order_id FOREIGN KEY (payment_order_id) REFERENCES payment_orders (id) ON DELETE RESTRICT,
        CONSTRAINT fk_payment_exceptions_payment_transaction_id FOREIGN KEY (payment_transaction_id) REFERENCES payment_transactions (id) ON DELETE RESTRICT,
        CONSTRAINT fk_payment_exceptions_change_request_id FOREIGN KEY (change_request_id) REFERENCES booking_change_requests (id) ON DELETE RESTRICT,
        CONSTRAINT fk_payment_exceptions_resolved_by FOREIGN KEY (resolved_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_payment_exceptions_kind CHECK (kind IN ('late_payment','booking_not_payable','excess_payment','duplicate_payment','amount_mismatch','currency_mismatch','change_not_applicable','settlement_failed','status_conflict','refund_mismatch')),
        CONSTRAINT ck_payment_exceptions_status CHECK (status IN ('open','refund_requested','resolved')),
        CONSTRAINT ck_payment_exceptions_amount_minor_pos CHECK (amount_minor > 0),
        CONSTRAINT ck_payment_exceptions_resolution CHECK (resolution IS NULL OR resolution IN ('refunded','settled','accepted')),
        CONSTRAINT ck_payment_exceptions_resolved_complete CHECK (status <> 'resolved' OR (resolution IS NOT NULL AND resolution_note IS NOT NULL AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL))
      )
    `);
    await q.query(`CREATE UNIQUE INDEX uq_payment_exceptions_open_per_payment_kind ON payment_exceptions (payment_transaction_id, kind) WHERE payment_transaction_id IS NOT NULL AND status <> 'resolved'`);
    await q.query(`CREATE INDEX ix_payment_exceptions_status ON payment_exceptions (status, created_at)`);
    await q.query(`CREATE INDEX ix_payment_exceptions_booking ON payment_exceptions (booking_id)`);
    await q.query(`CREATE INDEX ix_payment_exceptions_payment_order_id_fk ON payment_exceptions (payment_order_id) WHERE payment_order_id IS NOT NULL`);
    await q.query(`CREATE INDEX ix_payment_exceptions_change_request_id_fk ON payment_exceptions (change_request_id) WHERE change_request_id IS NOT NULL`);
    await q.query(`CREATE INDEX ix_payment_exceptions_resolved_by_fk ON payment_exceptions (resolved_by) WHERE resolved_by IS NOT NULL`);
    await q.query(`CREATE TRIGGER trg_payment_exceptions_updated_at BEFORE UPDATE ON payment_exceptions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()`);
    await q.query(`CREATE TRIGGER trg_payment_exceptions_no_delete BEFORE DELETE ON payment_exceptions FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()`);
    await q.query(`CREATE TRIGGER trg_payment_exceptions_immutable BEFORE UPDATE ON payment_exceptions FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('booking_id','payment_order_id','payment_transaction_id','change_request_id','kind','amount_minor','currency')`);
    await q.query(`CREATE FUNCTION fn_payment_exception_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status = 'resolved' THEN
    RAISE EXCEPTION 'a resolved payment exception is final' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status = 'resolved' AND NEW.resolution = 'accepted' AND NEW.payment_transaction_id IS NOT NULL AND NEW.kind IN ('late_payment','booking_not_payable','settlement_failed') THEN
    RAISE EXCEPTION 'captured money of this exception cannot be accepted: it must be settled or refunded' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`);
    await q.query(`CREATE TRIGGER trg_payment_exceptions_guard BEFORE UPDATE ON payment_exceptions FOR EACH ROW EXECUTE FUNCTION fn_payment_exception_guard()`);

    await q.query(`ALTER TABLE reconciliation_items ADD COLUMN reason_code VARCHAR(60)`);

    await q.query(`CREATE UNIQUE INDEX uq_payment_orders_one_open_per_obligation ON payment_orders (booking_id, purpose, COALESCE(change_request_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE status IN ('created', 'pending')`);

    await q.query(`CREATE TRIGGER trg_payment_transactions_immutable BEFORE UPDATE ON payment_transactions FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('payment_order_id','direction','transaction_type','amount_minor','currency','provider','provider_transaction_id')`);
    await q.query(`CREATE FUNCTION fn_payment_transaction_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending' AND NEW.status IN ('succeeded', 'failed'))
    OR (OLD.status = 'succeeded' AND NEW.status = 'reversed')) THEN
    RAISE EXCEPTION 'payment transaction cannot change from % to %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`);
    await q.query(`CREATE TRIGGER trg_payment_transactions_transition BEFORE UPDATE OF status ON payment_transactions FOR EACH ROW EXECUTE FUNCTION fn_payment_transaction_transition()`);

    await q.query(`CREATE TRIGGER trg_payment_orders_immutable BEFORE UPDATE ON payment_orders FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('booking_id','change_request_id','purpose','amount_minor','currency','provider')`);
    await q.query(`CREATE FUNCTION fn_payment_order_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$`);
    await q.query(`CREATE TRIGGER trg_payment_orders_transition BEFORE UPDATE OF status, provider_order_id ON payment_orders FOR EACH ROW EXECUTE FUNCTION fn_payment_order_transition()`);

    await q.query(`CREATE TRIGGER trg_refunds_immutable BEFORE UPDATE ON refunds FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('booking_id','payment_transaction_id','cancellation_id','change_request_id','amount_minor','currency')`);
    await q.query(`CREATE FUNCTION fn_refund_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'requested' AND NEW.status IN ('approved', 'rejected'))
    OR (OLD.status = 'approved' AND NEW.status IN ('processing', 'rejected'))
    OR (OLD.status = 'processing' AND NEW.status IN ('succeeded', 'failed'))) THEN
    RAISE EXCEPTION 'refund cannot change from % to %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`);
    await q.query(`CREATE TRIGGER trg_refunds_transition BEFORE UPDATE OF status ON refunds FOR EACH ROW EXECUTE FUNCTION fn_refund_transition()`);

    await q.query(`CREATE TRIGGER trg_refund_transactions_immutable BEFORE UPDATE ON refund_transactions FOR EACH ROW EXECUTE FUNCTION fn_forbid_column_change('refund_id','direction','amount_minor','currency','provider')`);
    await q.query(`CREATE FUNCTION fn_refund_transaction_transition() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.provider_refund_id IS NOT NULL AND NEW.provider_refund_id IS DISTINCT FROM OLD.provider_refund_id THEN
    RAISE EXCEPTION 'the provider refund of a refund execution cannot change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'refund execution cannot change from % to %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`);
    await q.query(`CREATE TRIGGER trg_refund_transactions_transition BEFORE UPDATE OF status, provider_refund_id ON refund_transactions FOR EACH ROW EXECUTE FUNCTION fn_refund_transaction_transition()`);

    await q.query(`CREATE OR REPLACE FUNCTION fn_check_payment_allocation() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  t payment_transactions%ROWTYPE;
  v_order_booking uuid;
  v_booking_currency char(3);
  v_booking_total bigint;
  v_other bigint;
BEGIN
  SELECT * INTO t FROM payment_transactions WHERE id = NEW.payment_transaction_id FOR UPDATE;
  IF t.direction <> 'inbound' OR t.transaction_type <> 'capture' OR t.status <> 'succeeded' THEN
    RAISE EXCEPTION 'only succeeded inbound captures can be allocated (transaction %)', t.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.amount_minor > t.amount_minor THEN
    RAISE EXCEPTION 'allocation % exceeds transaction amount %', NEW.amount_minor, t.amount_minor USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT booking_id INTO v_order_booking FROM payment_orders WHERE id = t.payment_order_id;
  IF v_order_booking IS DISTINCT FROM NEW.booking_id THEN
    RAISE EXCEPTION 'allocation booking % differs from the booking of the payment order', NEW.booking_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT currency, total_minor INTO v_booking_currency, v_booking_total FROM bookings WHERE id = NEW.booking_id FOR UPDATE;
  IF v_booking_currency <> t.currency THEN
    RAISE EXCEPTION 'currency mismatch: booking % vs transaction %', v_booking_currency, t.currency USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.allocation_type IN ('advance', 'balance', 'full') THEN
    SELECT COALESCE(SUM(amount_minor), 0) INTO v_other FROM payment_allocations WHERE booking_id = NEW.booking_id AND allocation_type IN ('advance', 'balance', 'full') AND id <> NEW.id;
    IF v_other + NEW.amount_minor > v_booking_total THEN
      RAISE EXCEPTION 'allocations % would exceed the booking total %', v_other + NEW.amount_minor, v_booking_total USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$`);
    await q.query(`CREATE OR REPLACE FUNCTION fn_check_refund_limit() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  t payment_transactions%ROWTYPE;
  v_other bigint;
  v_order_booking uuid;
BEGIN
  IF NEW.status IN ('rejected', 'failed') THEN
    RETURN NEW;
  END IF;
  SELECT * INTO t FROM payment_transactions WHERE id = NEW.payment_transaction_id FOR UPDATE;
  IF t.direction <> 'inbound' OR t.transaction_type <> 'capture' OR t.status <> 'succeeded' THEN
    RAISE EXCEPTION 'refund source % is not a succeeded capture', t.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.currency <> t.currency THEN
    RAISE EXCEPTION 'refund currency % differs from captured currency %', NEW.currency, t.currency USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT booking_id INTO v_order_booking FROM payment_orders WHERE id = t.payment_order_id;
  IF v_order_booking IS DISTINCT FROM NEW.booking_id THEN
    RAISE EXCEPTION 'refund booking % differs from the booking of the payment', NEW.booking_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT COALESCE(SUM(amount_minor), 0) INTO v_other FROM refunds
   WHERE payment_transaction_id = NEW.payment_transaction_id AND status NOT IN ('rejected', 'failed') AND id <> NEW.id;
  IF v_other + NEW.amount_minor > t.amount_minor THEN
    RAISE EXCEPTION 'refund total % would exceed captured amount %', v_other + NEW.amount_minor, t.amount_minor USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`CREATE OR REPLACE FUNCTION fn_check_refund_limit() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  t payment_transactions%ROWTYPE;
  v_other bigint;
BEGIN
  IF NEW.status IN ('rejected', 'failed') THEN
    RETURN NEW;
  END IF;
  SELECT * INTO t FROM payment_transactions WHERE id = NEW.payment_transaction_id FOR UPDATE;
  IF t.direction <> 'inbound' OR t.transaction_type <> 'capture' OR t.status <> 'succeeded' THEN
    RAISE EXCEPTION 'refund source % is not a succeeded capture', t.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.currency <> t.currency THEN
    RAISE EXCEPTION 'refund currency % differs from captured currency %', NEW.currency, t.currency USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT COALESCE(SUM(amount_minor), 0) INTO v_other FROM refunds
   WHERE payment_transaction_id = NEW.payment_transaction_id AND status NOT IN ('rejected', 'failed') AND id <> NEW.id;
  IF v_other + NEW.amount_minor > t.amount_minor THEN
    RAISE EXCEPTION 'refund total % would exceed captured amount %', v_other + NEW.amount_minor, t.amount_minor USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`);
    await q.query(`CREATE OR REPLACE FUNCTION fn_check_payment_allocation() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  t payment_transactions%ROWTYPE;
  v_booking_currency char(3);
BEGIN
  SELECT * INTO t FROM payment_transactions WHERE id = NEW.payment_transaction_id FOR UPDATE;
  IF t.direction <> 'inbound' OR t.transaction_type <> 'capture' OR t.status <> 'succeeded' THEN
    RAISE EXCEPTION 'only succeeded inbound captures can be allocated (transaction %)', t.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.amount_minor > t.amount_minor THEN
    RAISE EXCEPTION 'allocation % exceeds transaction amount %', NEW.amount_minor, t.amount_minor USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT currency INTO v_booking_currency FROM bookings WHERE id = NEW.booking_id;
  IF v_booking_currency <> t.currency THEN
    RAISE EXCEPTION 'currency mismatch: booking % vs transaction %', v_booking_currency, t.currency USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`);
    for (const [trg, tbl] of [['trg_refund_transactions_transition', 'refund_transactions'], ['trg_refund_transactions_immutable', 'refund_transactions'], ['trg_refunds_transition', 'refunds'], ['trg_refunds_immutable', 'refunds'], ['trg_payment_orders_transition', 'payment_orders'], ['trg_payment_orders_immutable', 'payment_orders'], ['trg_payment_transactions_transition', 'payment_transactions'], ['trg_payment_transactions_immutable', 'payment_transactions']])
      await q.query(`DROP TRIGGER IF EXISTS ${trg} ON ${tbl}`);
    for (const f of ['fn_refund_transaction_transition', 'fn_refund_transition', 'fn_payment_order_transition', 'fn_payment_transaction_transition']) await q.query(`DROP FUNCTION IF EXISTS ${f}()`);
    await q.query(`DROP INDEX IF EXISTS uq_payment_orders_one_open_per_obligation`);
    await q.query(`ALTER TABLE reconciliation_items DROP COLUMN IF EXISTS reason_code`);
    await q.query(`DROP TABLE IF EXISTS payment_exceptions`);
    await q.query(`DROP FUNCTION IF EXISTS fn_payment_exception_guard()`);
  }
}
