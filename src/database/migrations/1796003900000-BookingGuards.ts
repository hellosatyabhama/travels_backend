import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 13 (booking and inventory): database-level guards. Spec: scripts/db-gen/spec/m08-m09.ts (bookings) and m06-m07.ts (promotion_redemptions).
 *  - fn_check_booking_commercial: a booking can only be INSERTED, and a pending booking can only become CONFIRMED, for an active, commercially
 *    eligible category, an active service area and service type and a pickup that is still in the future (booking-time D-41; direct writes cannot
 *    bypass the application rule). A booking already confirmed is never re-checked, so existing commitments survive later catalogue changes.
 *  - fn_check_booking_terminal: completed, cancelled, expired and no_show are final; the status can never leave them.
 *  - fn_check_promotion_redemption: a reserved or redeemed use of a promotion needs a promotion that is active and inside its validity window and is
 *    counted (under the promotion row lock) against the total and per-customer limits, so parallel bookings cannot exceed either limit.
 * Nothing is seeded and no existing row is changed.
 */
export class BookingGuards1796003900000 implements MigrationInterface {
  name = 'BookingGuards1796003900000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE FUNCTION fn_check_booking_commercial() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$`);
    await q.query(`CREATE TRIGGER trg_bookings_commercial BEFORE INSERT OR UPDATE OF booking_status ON bookings FOR EACH ROW EXECUTE FUNCTION fn_check_booking_commercial()`);
    await q.query(`CREATE FUNCTION fn_check_booking_terminal() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.booking_status IN ('completed', 'cancelled', 'expired', 'no_show') AND NEW.booking_status <> OLD.booking_status THEN
    RAISE EXCEPTION 'booking % is % and cannot change status', OLD.id, OLD.booking_status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`);
    await q.query(`CREATE TRIGGER trg_bookings_terminal BEFORE UPDATE OF booking_status ON bookings FOR EACH ROW EXECUTE FUNCTION fn_check_booking_terminal()`);
    await q.query(`CREATE FUNCTION fn_check_promotion_redemption() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$`);
    await q.query(`CREATE TRIGGER trg_promotion_redemptions_limits BEFORE INSERT ON promotion_redemptions FOR EACH ROW EXECUTE FUNCTION fn_check_promotion_redemption()`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER IF EXISTS trg_promotion_redemptions_limits ON promotion_redemptions`);
    await q.query(`DROP FUNCTION IF EXISTS fn_check_promotion_redemption()`);
    await q.query(`DROP TRIGGER IF EXISTS trg_bookings_terminal ON bookings`);
    await q.query(`DROP FUNCTION IF EXISTS fn_check_booking_terminal()`);
    await q.query(`DROP TRIGGER IF EXISTS trg_bookings_commercial ON bookings`);
    await q.query(`DROP FUNCTION IF EXISTS fn_check_booking_commercial()`);
  }
}
