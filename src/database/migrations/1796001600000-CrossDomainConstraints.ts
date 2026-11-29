// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.15 (cross-domain constraints and final integrity))
import { MigrationInterface, QueryRunner } from 'typeorm';

export class CrossDomainConstraints1796001600000 implements MigrationInterface {
  name = 'CrossDomainConstraints1796001600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE user_roles ADD CONSTRAINT fk_user_roles_partner_id FOREIGN KEY (partner_id) REFERENCES fleet_partners (id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      ALTER TABLE availability_blocks ADD CONSTRAINT fk_availability_blocks_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      ALTER TABLE promotion_redemptions ADD CONSTRAINT fk_promotion_redemptions_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      ALTER TABLE inventory_holds ADD CONSTRAINT fk_inventory_holds_change_request_id FOREIGN KEY (change_request_id) REFERENCES booking_change_requests (id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_fare_totals() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        v_charges bigint; v_discounts bigint; v_tax bigint;
      BEGIN
        EXECUTE format(
          'SELECT COALESCE(SUM(amount_minor) FILTER (WHERE line_kind = ''charge'' AND counts_toward_total), 0),
                  COALESCE(-SUM(amount_minor) FILTER (WHERE line_kind = ''discount'' AND counts_toward_total), 0),
                  COALESCE(SUM(amount_minor) FILTER (WHERE line_kind = ''tax'' AND counts_toward_total), 0)
             FROM %I WHERE %I = $1', TG_ARGV[0], TG_ARGV[1])
          INTO v_charges, v_discounts, v_tax USING NEW.id;
        IF v_charges <> NEW.subtotal_minor OR v_discounts <> NEW.discount_minor OR v_tax <> NEW.tax_minor THEN
          RAISE EXCEPTION '% % fare lines (charges %, discounts %, tax %) do not match header totals (%, %, %)',
            TG_TABLE_NAME, NEW.id, v_charges, v_discounts, v_tax, NEW.subtotal_minor, NEW.discount_minor, NEW.tax_minor
            USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NULL;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE CONSTRAINT TRIGGER trg_quotes_fare_totals AFTER INSERT ON quotes DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fn_check_fare_totals('quote_fare_components', 'quote_id')
    `);
    await queryRunner.query(`
      CREATE CONSTRAINT TRIGGER trg_bookings_fare_totals AFTER INSERT ON bookings DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fn_check_fare_totals('booking_fare_components', 'booking_id')
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_category_capacity() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        v_capacity smallint;
      BEGIN
        SELECT passenger_capacity INTO v_capacity FROM vehicle_categories WHERE id = NEW.vehicle_category_id;
        IF NEW.passenger_count > v_capacity THEN
          RAISE EXCEPTION 'passenger_count % exceeds category capacity %', NEW.passenger_count, v_capacity
            USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_quotes_capacity BEFORE INSERT ON quotes FOR EACH ROW EXECUTE FUNCTION fn_check_category_capacity()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_bookings_capacity BEFORE INSERT ON bookings FOR EACH ROW EXECUTE FUNCTION fn_check_category_capacity()
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_booking_matches_quote() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        q quotes%ROWTYPE;
        v_customer_user uuid;
      BEGIN
        SELECT * INTO q FROM quotes WHERE id = NEW.quote_id FOR UPDATE;
        SELECT user_id INTO v_customer_user FROM customer_profiles WHERE id = NEW.customer_id;
        IF q.user_id <> v_customer_user THEN
          RAISE EXCEPTION 'quote % does not belong to customer %', q.id, NEW.customer_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF q.status NOT IN ('active', 'accepted') OR q.expires_at <= now() THEN
          RAISE EXCEPTION 'quote % is expired or no longer active', q.id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF (q.currency, q.subtotal_minor, q.discount_minor, q.tax_minor, q.total_minor, q.amount_due_now_minor,
            q.tariff_version_id, q.cancellation_policy_version_id, q.vehicle_category_id, q.service_area_id, q.passenger_count)
           IS DISTINCT FROM
           (NEW.currency, NEW.subtotal_minor, NEW.discount_minor, NEW.tax_minor, NEW.total_minor, NEW.amount_due_now_minor,
            NEW.tariff_version_id, NEW.cancellation_policy_version_id, NEW.vehicle_category_id, NEW.service_area_id, NEW.passenger_count) THEN
          RAISE EXCEPTION 'booking snapshot differs from quote %', q.id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_bookings_match_quote BEFORE INSERT ON bookings FOR EACH ROW EXECUTE FUNCTION fn_check_booking_matches_quote()
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_payment_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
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
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payment_allocations_check BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION fn_check_payment_allocation()
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_refund_limit() RETURNS trigger LANGUAGE plpgsql AS $$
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
         WHERE payment_transaction_id = NEW.payment_transaction_id
           AND status NOT IN ('rejected', 'failed')
           AND id <> NEW.id;
        IF v_other + NEW.amount_minor > t.amount_minor THEN
          RAISE EXCEPTION 'refund total % would exceed captured amount %', v_other + NEW.amount_minor, t.amount_minor
            USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_refunds_limit BEFORE INSERT OR UPDATE OF amount_minor, status ON refunds FOR EACH ROW EXECUTE FUNCTION fn_check_refund_limit()
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_refund_transaction_limit() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        r refunds%ROWTYPE;
        v_other bigint;
      BEGIN
        IF NEW.status = 'failed' THEN
          RETURN NEW;
        END IF;
        SELECT * INTO r FROM refunds WHERE id = NEW.refund_id FOR UPDATE;
        SELECT COALESCE(SUM(amount_minor), 0) INTO v_other FROM refund_transactions
         WHERE refund_id = NEW.refund_id AND status <> 'failed' AND id <> NEW.id;
        IF v_other + NEW.amount_minor > r.amount_minor THEN
          RAISE EXCEPTION 'refund executions total % exceed refund amount %', v_other + NEW.amount_minor, r.amount_minor
            USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_refund_transactions_limit BEFORE INSERT OR UPDATE OF amount_minor, status ON refund_transactions FOR EACH ROW EXECUTE FUNCTION fn_check_refund_transaction_limit()
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_journal_balance() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        v_balance bigint;
      BEGIN
        SELECT COALESCE(SUM(CASE direction WHEN 'debit' THEN amount_minor ELSE -amount_minor END), 0)
          INTO v_balance FROM financial_ledger_entries WHERE journal_id = NEW.journal_id;
        IF v_balance <> 0 THEN
          RAISE EXCEPTION 'ledger journal % is unbalanced by %', NEW.journal_id, v_balance
            USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NULL;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE CONSTRAINT TRIGGER trg_ledger_journal_balance AFTER INSERT ON financial_ledger_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fn_check_journal_balance()
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_review_eligibility() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        v_status text;
        v_customer_user uuid;
      BEGIN
        SELECT b.booking_status, cp.user_id INTO v_status, v_customer_user
          FROM bookings b JOIN customer_profiles cp ON cp.id = b.customer_id WHERE b.id = NEW.booking_id;
        IF v_status IS DISTINCT FROM 'completed' THEN
          RAISE EXCEPTION 'reviews require a completed booking (status %)', v_status USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF NEW.reviewer_user_id = v_customer_user THEN
          IF NEW.review_target = 'customer' THEN
            RAISE EXCEPTION 'a customer cannot review themselves' USING ERRCODE = 'integrity_constraint_violation';
          END IF;
          RETURN NEW;
        END IF;
        IF NEW.review_target = 'customer' AND EXISTS (
             SELECT 1 FROM booking_assignments a JOIN driver_profiles d ON d.id = a.driver_id
              WHERE a.booking_id = NEW.booking_id AND a.status IN ('accepted', 'completed') AND d.user_id = NEW.reviewer_user_id) THEN
          RETURN NEW;
        END IF;
        RAISE EXCEPTION 'reviewer % is not eligible to review booking %', NEW.reviewer_user_id, NEW.booking_id
          USING ERRCODE = 'integrity_constraint_violation';
      END
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_reviews_eligibility BEFORE INSERT ON reviews FOR EACH ROW EXECUTE FUNCTION fn_check_review_eligibility()
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_assignment_eligibility() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        v_trip_end date := (NEW.ends_at AT TIME ZONE 'Asia/Kolkata')::date;
        v_driver_eligible text;
        v_vehicle_status text;
        v_missing text;
      BEGIN
        IF NEW.status NOT IN ('offered', 'accepted') THEN
          RETURN NEW;
        END IF;
        SELECT eligibility_status INTO v_driver_eligible FROM driver_profiles WHERE id = NEW.driver_id;
        IF v_driver_eligible IS DISTINCT FROM 'eligible' THEN
          RAISE EXCEPTION 'driver % is not operationally eligible', NEW.driver_id USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        SELECT status INTO v_vehicle_status FROM vehicles WHERE id = NEW.vehicle_id;
        IF v_vehicle_status IS DISTINCT FROM 'active' THEN
          RAISE EXCEPTION 'vehicle % is not active (status %)', NEW.vehicle_id, v_vehicle_status USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        SELECT dt.code INTO v_missing FROM document_types dt
         WHERE dt.status = 'active' AND dt.is_required AND dt.blocks_assignment_when_expired AND dt.owner_type = 'vehicle'
           AND NOT EXISTS (SELECT 1 FROM vehicle_documents vd WHERE vd.vehicle_id = NEW.vehicle_id AND vd.document_type_id = dt.id
                            AND vd.status = 'approved' AND (vd.expires_on IS NULL OR vd.expires_on >= v_trip_end))
         LIMIT 1;
        IF v_missing IS NOT NULL THEN
          RAISE EXCEPTION 'vehicle % lacks a valid approved document: %', NEW.vehicle_id, v_missing USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        SELECT dt.code INTO v_missing FROM document_types dt
         WHERE dt.status = 'active' AND dt.is_required AND dt.blocks_assignment_when_expired AND dt.owner_type = 'driver'
           AND NOT EXISTS (SELECT 1 FROM driver_documents dd WHERE dd.driver_id = NEW.driver_id AND dd.document_type_id = dt.id
                            AND dd.status = 'approved' AND (dd.expires_on IS NULL OR dd.expires_on >= v_trip_end))
         LIMIT 1;
        IF v_missing IS NOT NULL THEN
          RAISE EXCEPTION 'driver % lacks a valid approved document: %', NEW.driver_id, v_missing USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_booking_assignments_eligibility BEFORE INSERT OR UPDATE OF status, driver_id, vehicle_id ON booking_assignments FOR EACH ROW EXECUTE FUNCTION fn_check_assignment_eligibility()
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_user_role_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        r roles%ROWTYPE;
        v_account_type text;
      BEGIN
        SELECT * INTO r FROM roles WHERE id = NEW.role_id;
        SELECT account_type INTO v_account_type FROM users WHERE id = NEW.user_id;
        IF r.account_type IS DISTINCT FROM v_account_type THEN
          RAISE EXCEPTION 'role % cannot be granted to account type %', r.code, v_account_type USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF (r.scope = 'partner') <> (NEW.partner_id IS NOT NULL) THEN
          RAISE EXCEPTION 'role % requires partner_id exactly when its scope is partner', r.code USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_user_roles_check BEFORE INSERT OR UPDATE OF user_id, role_id, partner_id ON user_roles FOR EACH ROW EXECUTE FUNCTION fn_check_user_role_assignment()
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_next_invoice_number(p_series text, p_financial_year text)
      RETURNS TABLE (sequence_id uuid, sequence_value bigint, formatted_number text) LANGUAGE plpgsql AS $$
      BEGIN
        RETURN QUERY
        UPDATE invoice_sequences s SET next_value = s.next_value + 1
         WHERE s.series_code = p_series AND s.financial_year = p_financial_year
        RETURNING s.id, s.next_value - 1, s.prefix || '/' || s.financial_year || '/' || lpad((s.next_value - 1)::text, 6, '0');
        IF NOT FOUND THEN
          RAISE EXCEPTION 'invoice sequence % / % is not configured', p_series, p_financial_year USING ERRCODE = 'SB005';
        END IF;
      END
      $$
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE inventory_holds DROP CONSTRAINT IF EXISTS fk_inventory_holds_change_request_id
    `);
    await queryRunner.query(`
      ALTER TABLE promotion_redemptions DROP CONSTRAINT IF EXISTS fk_promotion_redemptions_booking_id
    `);
    await queryRunner.query(`
      ALTER TABLE availability_blocks DROP CONSTRAINT IF EXISTS fk_availability_blocks_booking_id
    `);
    await queryRunner.query(`
      ALTER TABLE user_roles DROP CONSTRAINT IF EXISTS fk_user_roles_partner_id
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_next_invoice_number(text, text)
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_user_role_assignment() CASCADE
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_assignment_eligibility() CASCADE
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_review_eligibility() CASCADE
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_journal_balance() CASCADE
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_refund_transaction_limit() CASCADE
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_refund_limit() CASCADE
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_payment_allocation() CASCADE
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_booking_matches_quote() CASCADE
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_category_capacity() CASCADE
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_fare_totals() CASCADE
    `);
  }
}
