// Phase 18 functions and triggers (single source for the spec; the hand-written migration carries the same statements verbatim).
export const M17_POST: string[] = [
  `CREATE FUNCTION fn_check_journal_header() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_lines int;
BEGIN
  SELECT count(*) INTO v_lines FROM financial_ledger_entries WHERE journal_id = NEW.id;
  IF v_lines < 2 THEN
    RAISE EXCEPTION 'journal % must have at least two ledger lines', NEW.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM financial_ledger_entries WHERE journal_id = NEW.id AND currency <> NEW.currency) THEN
    RAISE EXCEPTION 'journal % mixes currencies', NEW.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.reversal_of_journal_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM financial_journals o WHERE o.id = NEW.reversal_of_journal_id AND (o.reversal_of_journal_id IS NOT NULL OR o.currency <> NEW.currency)) THEN
      RAISE EXCEPTION 'journal % cannot reverse a reversal or a journal in another currency', NEW.id USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF EXISTS (
         (SELECT account_type, driver_id, fleet_partner_id, customer_id, CASE direction WHEN 'debit' THEN 'credit' ELSE 'debit' END, amount_minor, count(*)
            FROM financial_ledger_entries WHERE journal_id = NEW.id GROUP BY 1, 2, 3, 4, 5, 6
          EXCEPT
          SELECT account_type, driver_id, fleet_partner_id, customer_id, direction, amount_minor, count(*)
            FROM financial_ledger_entries WHERE journal_id = NEW.reversal_of_journal_id GROUP BY 1, 2, 3, 4, 5, 6)
       ) OR EXISTS (
         (SELECT account_type, driver_id, fleet_partner_id, customer_id, direction, amount_minor, count(*)
            FROM financial_ledger_entries WHERE journal_id = NEW.reversal_of_journal_id GROUP BY 1, 2, 3, 4, 5, 6
          EXCEPT
          SELECT account_type, driver_id, fleet_partner_id, customer_id, CASE direction WHEN 'debit' THEN 'credit' ELSE 'debit' END, amount_minor, count(*)
            FROM financial_ledger_entries WHERE journal_id = NEW.id GROUP BY 1, 2, 3, 4, 5, 6)
       ) THEN
      RAISE EXCEPTION 'reversal journal % does not mirror journal %', NEW.id, NEW.reversal_of_journal_id USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$`,
  `CREATE FUNCTION fn_guard_ledger_line() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  h record;
BEGIN
  SELECT currency, tx_id INTO h FROM financial_journals WHERE id = NEW.journal_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a ledger line needs its journal header first' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF h.tx_id <> txid_current() THEN
    RAISE EXCEPTION 'ledger lines can only be added by the transaction that created the journal' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.currency <> h.currency THEN
    RAISE EXCEPTION 'ledger line currency differs from its journal' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE FUNCTION fn_check_earning_change() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending' AND NEW.status IN ('available', 'on_hold', 'reversed'))
    OR (OLD.status = 'available' AND NEW.status IN ('on_hold', 'settled', 'reversed'))
    OR (OLD.status = 'on_hold' AND NEW.status IN ('available', 'reversed'))) THEN
    RAISE EXCEPTION 'earning status transition % -> % is not permitted', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'updated_at' - 'journal_id' - 'reversal_journal_id') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updated_at' - 'journal_id' - 'reversal_journal_id') THEN
    RAISE EXCEPTION 'a recognised earning (amounts, beneficiary, policy snapshot) is immutable; correct it by reversal' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.journal_id IS NOT NULL AND NEW.journal_id IS DISTINCT FROM OLD.journal_id THEN
    RAISE EXCEPTION 'the recognition journal of an earning is set once' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.reversal_journal_id IS NOT NULL AND NEW.reversal_journal_id IS DISTINCT FROM OLD.reversal_journal_id THEN
    RAISE EXCEPTION 'the reversal journal of an earning is set once' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE FUNCTION fn_check_payout_change() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  s record;
  a record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO a FROM payout_accounts WHERE id = NEW.payout_account_id;
    IF NEW.settlement_id IS NOT NULL THEN
      SELECT * INTO s FROM settlements WHERE id = NEW.settlement_id;
      IF NOT FOUND OR s.status <> 'approved' OR s.total_minor <> NEW.amount_minor OR s.currency <> NEW.currency
         OR s.driver_id IS DISTINCT FROM a.driver_id OR s.fleet_partner_id IS DISTINCT FROM a.fleet_partner_id THEN
        RAISE EXCEPTION 'a payout must match an approved settlement of the same beneficiary, amount and currency' USING ERRCODE = 'integrity_constraint_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.amount_minor <> OLD.amount_minor OR NEW.currency <> OLD.currency OR NEW.payout_account_id <> OLD.payout_account_id
     OR NEW.requested_by <> OLD.requested_by OR NEW.settlement_id IS DISTINCT FROM OLD.settlement_id OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR (OLD.destination_snapshot <> '{}'::jsonb AND NEW.destination_snapshot IS DISTINCT FROM OLD.destination_snapshot) THEN
    RAISE EXCEPTION 'payout amount, destination, requester and settlement are immutable' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'draft' AND NEW.status IN ('under_review', 'approved', 'cancelled', 'rejected'))
    OR (OLD.status = 'under_review' AND NEW.status IN ('approved', 'cancelled', 'rejected'))
    OR (OLD.status = 'approved' AND NEW.status IN ('submitted', 'cancelled'))
    OR (OLD.status = 'submitted' AND NEW.status IN ('processing', 'cancelled'))
    OR (OLD.status = 'processing' AND NEW.status IN ('completed', 'failed', 'processing_unknown', 'submitted'))
    OR (OLD.status = 'processing_unknown' AND NEW.status IN ('completed', 'failed', 'reconciliation_required'))
    OR (OLD.status = 'reconciliation_required' AND NEW.status IN ('completed', 'failed'))) THEN
    RAISE EXCEPTION 'payout status transition % -> % is not permitted', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.status IN ('completed', 'failed', 'cancelled', 'rejected') AND NEW.status = OLD.status AND
     (to_jsonb(NEW) - 'updated_at' - 'version') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at' - 'version') THEN
    RAISE EXCEPTION 'a payout in a terminal status is immutable' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE FUNCTION fn_release_payout_items() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE payout_items SET status = 'released' WHERE payout_id = NEW.id AND status = 'included';
  RETURN NULL;
END
$$`,
  `CREATE FUNCTION fn_check_settlement_change() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_sum bigint;
  v_count int;
BEGIN
  IF NEW.total_minor <> OLD.total_minor OR NEW.item_count <> OLD.item_count OR NEW.currency <> OLD.currency
     OR NEW.driver_id IS DISTINCT FROM OLD.driver_id OR NEW.fleet_partner_id IS DISTINCT FROM OLD.fleet_partner_id OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'settlement amount, beneficiary and maker are immutable; cancel and create a new settlement' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT ((OLD.status = 'draft' AND NEW.status IN ('approved', 'rejected', 'cancelled'))
         OR (OLD.status = 'approved' AND NEW.status IN ('paid', 'cancelled'))) THEN
      RAISE EXCEPTION 'settlement status transition % -> % is not permitted', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF NEW.status = 'approved' THEN
      SELECT COALESCE(sum(amount_minor), 0), count(*) INTO v_sum, v_count FROM settlement_items WHERE settlement_id = NEW.id AND status = 'active';
      IF v_sum <> NEW.total_minor OR v_count <> NEW.item_count THEN
        RAISE EXCEPTION 'settlement % items (% / %) do not match its total (% / %)', NEW.id, v_sum, v_count, NEW.total_minor, NEW.item_count USING ERRCODE = 'integrity_constraint_violation';
      END IF;
    END IF;
    IF NEW.status = 'cancelled' AND OLD.status = 'approved' AND EXISTS (SELECT 1 FROM payouts WHERE settlement_id = NEW.id AND status NOT IN ('failed', 'cancelled', 'rejected')) THEN
      RAISE EXCEPTION 'settlement % has a live payout and cannot be cancelled', NEW.id USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  ELSIF OLD.status <> 'draft' AND (to_jsonb(NEW) - 'updated_at' - 'version') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at' - 'version') THEN
    RAISE EXCEPTION 'a decided settlement is immutable' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE FUNCTION fn_release_settlement_items() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE settlement_items SET status = 'released' WHERE settlement_id = NEW.id AND status = 'active';
  RETURN NULL;
END
$$`,
  `CREATE FUNCTION fn_guard_settlement_item() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  s record;
  e record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'settlement items are never deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NOT (OLD.status = 'active' AND NEW.status = 'released')
       OR (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status') THEN
      RAISE EXCEPTION 'a settlement item can only be released' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO s FROM settlements WHERE id = NEW.settlement_id;
  IF s.status <> 'draft' THEN
    RAISE EXCEPTION 'items can only be added to a draft settlement' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.driver_earning_id IS NOT NULL THEN
    SELECT status, net_earning_minor AS net, currency, driver_id AS d, NULL::uuid AS p INTO e FROM driver_earnings WHERE id = NEW.driver_earning_id;
  ELSE
    SELECT status, net_earning_minor AS net, currency, NULL::uuid AS d, fleet_partner_id AS p INTO e FROM fleet_partner_earnings WHERE id = NEW.fleet_partner_earning_id;
  END IF;
  IF e.status IS DISTINCT FROM 'available' OR e.net IS DISTINCT FROM NEW.amount_minor OR e.currency <> s.currency
     OR e.d IS DISTINCT FROM s.driver_id OR e.p IS DISTINCT FROM s.fleet_partner_id THEN
    RAISE EXCEPTION 'only an available earning of the settlement beneficiary, in full and in the same currency, can be settled' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE FUNCTION fn_guard_document_child() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_status text;
BEGIN
  IF TG_TABLE_NAME = 'credit_note_items' THEN
    SELECT status INTO v_status FROM credit_notes WHERE id = NEW.credit_note_id;
  ELSE
    SELECT status INTO v_status FROM invoices WHERE id = NEW.invoice_id;
  END IF;
  IF v_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'lines can only be added to a draft document (status %)', v_status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE FUNCTION fn_check_invoice_change() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'a cancelled invoice is immutable' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'draft' AND NEW.status IN ('issued', 'cancelled')) THEN
    RAISE EXCEPTION 'invoice status transition % -> % is not permitted', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE FUNCTION fn_check_credit_note_limit() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  i record;
  v_issued bigint;
BEGIN
  SELECT status, total_minor, currency INTO i FROM invoices WHERE id = NEW.invoice_id FOR UPDATE;
  IF i.status IS DISTINCT FROM 'issued' OR i.currency <> NEW.currency THEN
    RAISE EXCEPTION 'a credit note needs an issued invoice in the same currency' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status = 'issued' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'issued') THEN
    SELECT COALESCE(sum(total_minor), 0) INTO v_issued FROM credit_notes WHERE invoice_id = NEW.invoice_id AND status = 'issued' AND id <> NEW.id;
    IF v_issued + NEW.total_minor > i.total_minor THEN
      RAISE EXCEPTION 'credit notes (% + %) would exceed the invoice total %', v_issued, NEW.total_minor, i.total_minor USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE FUNCTION fn_guard_payout_account() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.account_type <> OLD.account_type OR NEW.driver_id IS DISTINCT FROM OLD.driver_id OR NEW.fleet_partner_id IS DISTINCT FROM OLD.fleet_partner_id
     OR NEW.identifier_hash IS DISTINCT FROM OLD.identifier_hash OR NEW.account_last4 IS DISTINCT FROM OLD.account_last4 THEN
    RAISE EXCEPTION 'a payout destination cannot be edited; disable it and register a new one' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF (NEW.account_number_encrypted IS DISTINCT FROM OLD.account_number_encrypted OR NEW.upi_id_encrypted IS DISTINCT FROM OLD.upi_id_encrypted)
     AND NEW.encryption_key_version IS NOT DISTINCT FROM OLD.encryption_key_version THEN
    RAISE EXCEPTION 'a payout destination identifier can only change through key rotation' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending_verification' AND NEW.status IN ('verified', 'disabled'))
    OR (OLD.status = 'verified' AND NEW.status = 'disabled')) THEN
    RAISE EXCEPTION 'payout destination status transition % -> % is not permitted', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status = 'disabled' AND OLD.status <> 'disabled' THEN
    UPDATE payouts SET status = 'cancelled', failure_reason = 'DESTINATION_DISABLED'
     WHERE payout_account_id = NEW.id AND status IN ('draft', 'under_review', 'approved', 'submitted');
  END IF;
  RETURN NEW;
END
$$`,
  `CREATE CONSTRAINT TRIGGER trg_financial_journals_shape AFTER INSERT ON financial_journals DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fn_check_journal_header()`,
  `CREATE TRIGGER trg_financial_ledger_entries_guard BEFORE INSERT ON financial_ledger_entries FOR EACH ROW EXECUTE FUNCTION fn_guard_ledger_line()`,
  `CREATE TRIGGER trg_driver_earnings_guard BEFORE UPDATE ON driver_earnings FOR EACH ROW EXECUTE FUNCTION fn_check_earning_change()`,
  `CREATE TRIGGER trg_fleet_partner_earnings_guard BEFORE UPDATE ON fleet_partner_earnings FOR EACH ROW EXECUTE FUNCTION fn_check_earning_change()`,
  `CREATE TRIGGER trg_payouts_guard BEFORE INSERT OR UPDATE ON payouts FOR EACH ROW EXECUTE FUNCTION fn_check_payout_change()`,
  `CREATE TRIGGER trg_payouts_release_items AFTER UPDATE OF status ON payouts FOR EACH ROW WHEN (NEW.status IN ('cancelled', 'failed', 'rejected') AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION fn_release_payout_items()`,
  `CREATE TRIGGER trg_settlements_guard BEFORE UPDATE ON settlements FOR EACH ROW EXECUTE FUNCTION fn_check_settlement_change()`,
  `CREATE TRIGGER trg_settlements_release_items AFTER UPDATE OF status ON settlements FOR EACH ROW WHEN (NEW.status IN ('rejected', 'cancelled') AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION fn_release_settlement_items()`,
  `CREATE TRIGGER trg_settlement_items_guard BEFORE INSERT OR UPDATE OR DELETE ON settlement_items FOR EACH ROW EXECUTE FUNCTION fn_guard_settlement_item()`,
  `CREATE TRIGGER trg_invoice_items_draft_only BEFORE INSERT ON invoice_items FOR EACH ROW EXECUTE FUNCTION fn_guard_document_child()`,
  `CREATE TRIGGER trg_invoice_tax_components_draft_only BEFORE INSERT ON invoice_tax_components FOR EACH ROW EXECUTE FUNCTION fn_guard_document_child()`,
  `CREATE TRIGGER trg_credit_note_items_draft_only BEFORE INSERT ON credit_note_items FOR EACH ROW EXECUTE FUNCTION fn_guard_document_child()`,
  `CREATE TRIGGER trg_invoices_transition BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION fn_check_invoice_change()`,
  `CREATE TRIGGER trg_credit_notes_limit BEFORE INSERT OR UPDATE OF status, total_minor ON credit_notes FOR EACH ROW EXECUTE FUNCTION fn_check_credit_note_limit()`,
  `CREATE TRIGGER trg_payout_accounts_guard BEFORE UPDATE ON payout_accounts FOR EACH ROW EXECUTE FUNCTION fn_guard_payout_account()`,
];

export const M17_DOWN: string[] = [
  `DROP TRIGGER IF EXISTS trg_payout_accounts_guard ON payout_accounts`,
  `DROP TRIGGER IF EXISTS trg_credit_notes_limit ON credit_notes`,
  `DROP TRIGGER IF EXISTS trg_invoices_transition ON invoices`,
  `DROP TRIGGER IF EXISTS trg_invoice_items_draft_only ON invoice_items`,
  `DROP TRIGGER IF EXISTS trg_invoice_tax_components_draft_only ON invoice_tax_components`,
  `DROP TRIGGER IF EXISTS trg_credit_note_items_draft_only ON credit_note_items`,
  `DROP TRIGGER IF EXISTS trg_settlement_items_guard ON settlement_items`,
  `DROP TRIGGER IF EXISTS trg_settlements_release_items ON settlements`,
  `DROP TRIGGER IF EXISTS trg_settlements_guard ON settlements`,
  `DROP TRIGGER IF EXISTS trg_payouts_release_items ON payouts`,
  `DROP TRIGGER IF EXISTS trg_payouts_guard ON payouts`,
  `DROP TRIGGER IF EXISTS trg_driver_earnings_guard ON driver_earnings`,
  `DROP TRIGGER IF EXISTS trg_fleet_partner_earnings_guard ON fleet_partner_earnings`,
  `DROP TRIGGER IF EXISTS trg_financial_ledger_entries_guard ON financial_ledger_entries`,
  `DROP TRIGGER IF EXISTS trg_financial_journals_shape ON financial_journals`,
  `DROP FUNCTION IF EXISTS fn_guard_payout_account()`,
  `DROP FUNCTION IF EXISTS fn_check_credit_note_limit()`,
  `DROP FUNCTION IF EXISTS fn_check_invoice_change()`,
  `DROP FUNCTION IF EXISTS fn_guard_document_child()`,
  `DROP FUNCTION IF EXISTS fn_guard_settlement_item()`,
  `DROP FUNCTION IF EXISTS fn_release_settlement_items()`,
  `DROP FUNCTION IF EXISTS fn_check_settlement_change()`,
  `DROP FUNCTION IF EXISTS fn_release_payout_items()`,
  `DROP FUNCTION IF EXISTS fn_check_payout_change()`,
  `DROP FUNCTION IF EXISTS fn_check_earning_change()`,
  `DROP FUNCTION IF EXISTS fn_guard_ledger_line()`,
  `DROP FUNCTION IF EXISTS fn_check_journal_header()`,
];
