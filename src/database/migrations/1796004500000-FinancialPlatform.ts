// @generated-by db-gen — source: scripts/db-gen/spec (batch 18)
import { MigrationInterface, QueryRunner } from 'typeorm';

export class FinancialPlatform1796004500000 implements MigrationInterface {
  name = 'FinancialPlatform1796004500000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE financial_journals (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        journal_ref VARCHAR(30) NOT NULL DEFAULT fn_generate_reference('JR',12),
        classification TEXT NOT NULL,
        source_type VARCHAR(40) NOT NULL,
        source_id UUID NOT NULL,
        source_event_ref VARCHAR(120),
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        effective_at TIMESTAMPTZ NOT NULL,
        recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        tx_id BIGINT NOT NULL DEFAULT txid_current(),
        reversal_of_journal_id UUID,
        idempotency_key VARCHAR(200) NOT NULL,
        actor_user_id UUID,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_financial_journals PRIMARY KEY (id),
        CONSTRAINT fk_financial_journals_reversal_of_journal_id FOREIGN KEY (reversal_of_journal_id) REFERENCES financial_journals (id) ON DELETE RESTRICT,
        CONSTRAINT fk_financial_journals_actor_user_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_financial_journals_classification CHECK (classification IN ('earning_recognition', 'earning_reversal', 'payout_completion', 'payout_reversal', 'adjustment')),
        CONSTRAINT ck_financial_journals_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_financial_journals_reversal_classification CHECK (reversal_of_journal_id IS NULL OR classification IN ('earning_reversal','payout_reversal','adjustment'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_financial_journals_journal_ref ON financial_journals (journal_ref)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_financial_journals_reversal_of_journal_id ON financial_journals (reversal_of_journal_id)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_financial_journals_idempotency_key ON financial_journals (idempotency_key)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_journals_source ON financial_journals (source_type, source_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_journals_actor_user_id_fk ON financial_journals (actor_user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_financial_journals_append_only BEFORE UPDATE OR DELETE ON financial_journals FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE financial_journals IS 'AUDIT: Journal headers of the financial ledger: one row per atomic posting, with its source, idempotency reference and optional reversal link. Lines are financial_ledger_entries.'
    `);
    await queryRunner.query(`
      CREATE TABLE financial_reconciliation_runs (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        run_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'running',
        started_by UUID NOT NULL,
        checks_run INTEGER NOT NULL DEFAULT 0,
        exceptions_raised INTEGER NOT NULL DEFAULT 0,
        completed_at TIMESTAMPTZ,
        summary JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_financial_reconciliation_runs PRIMARY KEY (id),
        CONSTRAINT fk_financial_reconciliation_runs_started_by FOREIGN KEY (started_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_financial_reconciliation_runs_run_type CHECK (run_type IN ('ledger', 'earnings', 'invoices', 'settlements', 'payouts', 'all')),
        CONSTRAINT ck_financial_reconciliation_runs_status CHECK (status IN ('running', 'completed', 'failed')),
        CONSTRAINT ck_financial_reconciliation_runs_checks_run_nonneg CHECK (checks_run >= 0),
        CONSTRAINT ck_financial_reconciliation_runs_exceptions_raised_nonneg CHECK (exceptions_raised >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_reconciliation_runs_recent ON financial_reconciliation_runs (created_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_reconciliation_runs_started_by_fk ON financial_reconciliation_runs (started_by)
    `);
    await queryRunner.query(`
      COMMENT ON TABLE financial_reconciliation_runs IS 'TRANSACTIONAL: Read-only financial reconciliation runs. A run records what was checked and which exceptions it raised; it never changes financial records.'
    `);
    await queryRunner.query(`
      CREATE TABLE financial_exceptions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        exception_type TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'blocking',
        status TEXT NOT NULL DEFAULT 'open',
        dedupe_key VARCHAR(200) NOT NULL,
        source_type VARCHAR(40),
        source_id UUID,
        booking_id UUID,
        trip_id UUID,
        reconciliation_run_id UUID,
        summary VARCHAR(300) NOT NULL,
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        resolved_by UUID,
        resolved_at TIMESTAMPTZ,
        resolution_note TEXT,
        adjustment_ref VARCHAR(100),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        version INTEGER NOT NULL DEFAULT 1,
        CONSTRAINT pk_financial_exceptions PRIMARY KEY (id),
        CONSTRAINT fk_financial_exceptions_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_financial_exceptions_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_financial_exceptions_reconciliation_run_id FOREIGN KEY (reconciliation_run_id) REFERENCES financial_reconciliation_runs (id) ON DELETE RESTRICT,
        CONSTRAINT fk_financial_exceptions_resolved_by FOREIGN KEY (resolved_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_financial_exceptions_exception_type CHECK (exception_type IN ('missing_commission_policy', 'missing_tax_configuration', 'missing_invoice_sequence', 'compensation_model_unconfigured', 'rounding_policy_unconfigured', 'beneficiary_unresolved', 'amount_mismatch', 'currency_mismatch', 'unbalanced_journal', 'duplicate_record', 'orphaned_reservation', 'unknown_provider_outcome', 'provider_mismatch', 'post_settlement_refund', 'invalid_transition', 'other')),
        CONSTRAINT ck_financial_exceptions_severity CHECK (severity IN ('warning', 'blocking')),
        CONSTRAINT ck_financial_exceptions_status CHECK (status IN ('open', 'under_review', 'resolved', 'dismissed')),
        CONSTRAINT ck_financial_exceptions_resolution_complete CHECK (status NOT IN ('resolved','dismissed') OR (resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND resolution_note IS NOT NULL))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_financial_exceptions_dedupe_key ON financial_exceptions (dedupe_key)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_exceptions_open ON financial_exceptions (status, created_at) WHERE status IN ('open','under_review')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_exceptions_source ON financial_exceptions (source_type, source_id) WHERE source_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_exceptions_booking_id_fk ON financial_exceptions (booking_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_exceptions_trip_id_fk ON financial_exceptions (trip_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_exceptions_reconciliation_run_id_fk ON financial_exceptions (reconciliation_run_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_exceptions_resolved_by_fk ON financial_exceptions (resolved_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_financial_exceptions_updated_at BEFORE UPDATE ON financial_exceptions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE financial_exceptions IS 'TRANSACTIONAL: Financial exceptions: blocked operations (missing policy or configuration) and reconciliation discrepancies. Resolved only through an authorised, audited action; records are never silently corrected.'
    `);
    await queryRunner.query(`
      CREATE TABLE tax_policy_versions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        version_number INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        supplier_billing_profile_id UUID NOT NULL,
        tax_mode TEXT NOT NULL,
        components JSONB NOT NULL DEFAULT '[]'::jsonb,
        rounding_mode TEXT NOT NULL,
        effective_from TIMESTAMPTZ NOT NULL,
        effective_until TIMESTAMPTZ,
        published_at TIMESTAMPTZ,
        published_by UUID,
        created_by UUID,
        validity TSTZRANGE GENERATED ALWAYS AS (tstzrange(effective_from,effective_until,'[)')) STORED,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_tax_policy_versions PRIMARY KEY (id),
        CONSTRAINT fk_tax_policy_versions_supplier_billing_profile_id FOREIGN KEY (supplier_billing_profile_id) REFERENCES billing_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_tax_policy_versions_published_by FOREIGN KEY (published_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT fk_tax_policy_versions_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_tax_policy_versions_version_number_pos CHECK (version_number > 0),
        CONSTRAINT ck_tax_policy_versions_status CHECK (status IN ('draft', 'published', 'retired')),
        CONSTRAINT ck_tax_policy_versions_tax_mode CHECK (tax_mode IN ('split_booking_tax', 'no_tax_approved')),
        CONSTRAINT ck_tax_policy_versions_rounding_mode CHECK (rounding_mode IN ('half_up', 'floor', 'ceil')),
        CONSTRAINT ck_tax_policy_versions_effective_order CHECK (effective_until IS NULL OR effective_until > effective_from),
        CONSTRAINT ck_tax_policy_versions_published_has_timestamp CHECK (status <> 'published' OR published_at IS NOT NULL),
        CONSTRAINT ck_tax_policy_versions_components_array CHECK (jsonb_typeof(components) = 'array'),
        CONSTRAINT ck_tax_policy_versions_no_tax_has_no_components CHECK (tax_mode <> 'no_tax_approved' OR components = '[]'::jsonb),
        CONSTRAINT ex_tax_policy_versions_no_overlap_published EXCLUDE USING gist (validity WITH &&) WHERE (status = 'published')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_tax_policy_versions_version_number ON tax_policy_versions (version_number)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_tax_policy_versions_supplier_billing_profile_id_fk ON tax_policy_versions (supplier_billing_profile_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_tax_policy_versions_published_by_fk ON tax_policy_versions (published_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_tax_policy_versions_created_by_fk ON tax_policy_versions (created_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_tax_policy_versions_updated_at BEFORE UPDATE ON tax_policy_versions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_tax_policy_versions_locked BEFORE UPDATE OR DELETE ON tax_policy_versions FOR EACH ROW EXECUTE FUNCTION fn_forbid_locked_change('published', 'retired', 'effective_until', 'validity', 'updated_at')
    `);
    await queryRunner.query(`
      COMMENT ON TABLE tax_policy_versions IS 'CONFIGURATION: Effective-dated, immutable-once-published tax presentation policy for invoices. No rates live here: tax amounts come from the booking''s frozen quote; the policy only says how they are split into components and rounded. No version is seeded.'
    `);
    await queryRunner.query(`
      CREATE TABLE settlements (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        settlement_reference VARCHAR(30) NOT NULL DEFAULT fn_generate_reference('ST',10),
        driver_id UUID,
        fleet_partner_id UUID,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        status TEXT NOT NULL DEFAULT 'draft',
        total_minor BIGINT NOT NULL,
        item_count INTEGER NOT NULL,
        created_by UUID NOT NULL,
        approved_by UUID,
        approved_at TIMESTAMPTZ,
        closed_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        version INTEGER NOT NULL DEFAULT 1,
        CONSTRAINT pk_settlements PRIMARY KEY (id),
        CONSTRAINT fk_settlements_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_settlements_fleet_partner_id FOREIGN KEY (fleet_partner_id) REFERENCES fleet_partners (id) ON DELETE RESTRICT,
        CONSTRAINT fk_settlements_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_settlements_approved_by FOREIGN KEY (approved_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_settlements_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_settlements_status CHECK (status IN ('draft', 'approved', 'rejected', 'cancelled', 'paid')),
        CONSTRAINT ck_settlements_total_minor_pos CHECK (total_minor > 0),
        CONSTRAINT ck_settlements_item_count_pos CHECK (item_count > 0),
        CONSTRAINT ck_settlements_one_beneficiary CHECK (num_nonnulls(driver_id, fleet_partner_id) = 1),
        CONSTRAINT ck_settlements_maker_checker CHECK (approved_by IS NULL OR approved_by <> created_by),
        CONSTRAINT ck_settlements_approval_complete CHECK (status NOT IN ('approved','paid') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_settlements_settlement_reference ON settlements (settlement_reference)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_settlements_driver ON settlements (driver_id, status) WHERE driver_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_settlements_partner ON settlements (fleet_partner_id, status) WHERE fleet_partner_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_settlements_open ON settlements (status, created_at) WHERE status IN ('draft','approved')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_settlements_created_by_fk ON settlements (created_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_settlements_approved_by_fk ON settlements (approved_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_settlements_updated_at BEFORE UPDATE ON settlements FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_settlements_no_delete BEFORE DELETE ON settlements FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE settlements IS 'TRANSACTIONAL: A settlement groups the available earnings of ONE beneficiary that are proposed for payment. Approval is maker-checker and freezes the amount.'
    `);
    await queryRunner.query(`
      CREATE TABLE settlement_items (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        settlement_id UUID NOT NULL,
        driver_earning_id UUID,
        fleet_partner_earning_id UUID,
        amount_minor BIGINT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_settlement_items PRIMARY KEY (id),
        CONSTRAINT fk_settlement_items_settlement_id FOREIGN KEY (settlement_id) REFERENCES settlements (id) ON DELETE RESTRICT,
        CONSTRAINT fk_settlement_items_driver_earning_id FOREIGN KEY (driver_earning_id) REFERENCES driver_earnings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_settlement_items_fleet_partner_earning_id FOREIGN KEY (fleet_partner_earning_id) REFERENCES fleet_partner_earnings (id) ON DELETE RESTRICT,
        CONSTRAINT ck_settlement_items_amount_minor_pos CHECK (amount_minor > 0),
        CONSTRAINT ck_settlement_items_status CHECK (status IN ('active', 'released')),
        CONSTRAINT ck_settlement_items_one_earning CHECK (num_nonnulls(driver_earning_id, fleet_partner_earning_id) = 1)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_settlement_items_driver_earning_once ON settlement_items (driver_earning_id) WHERE driver_earning_id IS NOT NULL AND status = 'active'
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_settlement_items_partner_earning_once ON settlement_items (fleet_partner_earning_id) WHERE fleet_partner_earning_id IS NOT NULL AND status = 'active'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_settlement_items_settlement ON settlement_items (settlement_id)
    `);
    await queryRunner.query(`
      COMMENT ON TABLE settlement_items IS 'ASSOCIATION: Earnings included in a settlement. An earning can be in at most one ACTIVE settlement (partial unique indexes).'
    `);
    await queryRunner.query(`
      CREATE TABLE payout_provider_events (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        provider VARCHAR(40) NOT NULL,
        provider_event_id VARCHAR(120) NOT NULL,
        payout_id UUID,
        event_type VARCHAR(60) NOT NULL,
        payload_sha256 CHAR(64) NOT NULL,
        outcome VARCHAR(40) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_payout_provider_events PRIMARY KEY (id),
        CONSTRAINT fk_payout_provider_events_payout_id FOREIGN KEY (payout_id) REFERENCES payouts (id) ON DELETE RESTRICT,
        CONSTRAINT ck_payout_provider_events_payload_sha256_fmt CHECK (payload_sha256 ~ '^[0-9a-f]{64}$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payout_provider_events_provider_event ON payout_provider_events (provider, provider_event_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payout_provider_events_payout ON payout_provider_events (payout_id) WHERE payout_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payout_provider_events_append_only BEFORE UPDATE OR DELETE ON payout_provider_events FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE payout_provider_events IS 'INTEGRATION: Replay protection and audit of payout provider callbacks/status polls: one row per provider event id. Only a hash of the payload is kept.'
    `);

    // ── Phase 18: changes to tables created by earlier migrations ──
    await queryRunner.query(`
      ALTER TABLE invoices ALTER COLUMN invoice_number DROP NOT NULL, ALTER COLUMN invoice_sequence_id DROP NOT NULL, ALTER COLUMN sequence_value DROP NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE credit_notes ALTER COLUMN credit_note_number DROP NOT NULL, ALTER COLUMN invoice_sequence_id DROP NOT NULL, ALTER COLUMN sequence_value DROP NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE invoices ADD CONSTRAINT ck_invoices_issued_has_number CHECK (status <> 'issued' OR (invoice_number IS NOT NULL AND invoice_sequence_id IS NOT NULL AND sequence_value IS NOT NULL))
    `);
    await queryRunner.query(`
      ALTER TABLE credit_notes ADD CONSTRAINT ck_credit_notes_issued_has_number CHECK (status <> 'issued' OR (credit_note_number IS NOT NULL AND invoice_sequence_id IS NOT NULL AND sequence_value IS NOT NULL))
    `);
    await queryRunner.query(`
      ALTER TABLE invoices ADD COLUMN tax_policy_version_id UUID, ADD COLUMN created_by UUID, ADD COLUMN issued_by UUID
    `);
    await queryRunner.query(`
      ALTER TABLE invoices
  ADD CONSTRAINT fk_invoices_tax_policy_version_id FOREIGN KEY (tax_policy_version_id) REFERENCES tax_policy_versions (id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_invoices_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_invoices_issued_by FOREIGN KEY (issued_by) REFERENCES users (id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      CREATE INDEX ix_invoices_tax_policy_version_id_fk ON invoices (tax_policy_version_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_invoices_created_by_fk ON invoices (created_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_invoices_issued_by_fk ON invoices (issued_by)
    `);
    // staff invoice listing (filtered by status / unfiltered) is ordered newest first; without these it sorts every matching row (measured 33 ms at 500k invoices, docs/finance/phase-18-query-plans.md)
    await queryRunner.query(`
      CREATE INDEX ix_invoices_status_time ON invoices (status, created_at DESC, id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_invoices_time ON invoices (created_at DESC, id)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_invoices_one_draft_per_booking_version ON invoices (booking_id, invoice_type, final_bill_version) WHERE status = 'draft'
    `);
    await queryRunner.query(`
      ALTER TABLE credit_notes ADD COLUMN refund_id UUID, ADD COLUMN idempotency_key VARCHAR(200), ADD COLUMN created_by UUID, ADD COLUMN issued_by UUID
    `);
    await queryRunner.query(`
      ALTER TABLE credit_notes
  ADD CONSTRAINT fk_credit_notes_refund_id FOREIGN KEY (refund_id) REFERENCES refunds (id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_credit_notes_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_credit_notes_issued_by FOREIGN KEY (issued_by) REFERENCES users (id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_credit_notes_idempotency_key ON credit_notes (idempotency_key)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_credit_notes_one_per_refund ON credit_notes (refund_id) WHERE refund_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_credit_notes_created_by_fk ON credit_notes (created_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_credit_notes_issued_by_fk ON credit_notes (issued_by)
    `);
    await queryRunner.query(`
      ALTER TABLE driver_earnings ADD COLUMN policy_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb, ADD COLUMN beneficiary_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb, ADD COLUMN journal_id UUID, ADD COLUMN reversal_journal_id UUID
    `);
    await queryRunner.query(`
      ALTER TABLE driver_earnings
  ADD CONSTRAINT fk_driver_earnings_journal_id FOREIGN KEY (journal_id) REFERENCES financial_journals (id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_driver_earnings_reversal_journal_id FOREIGN KEY (reversal_journal_id) REFERENCES financial_journals (id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_earnings_journal_id_fk ON driver_earnings (journal_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_earnings_reversal_journal_id_fk ON driver_earnings (reversal_journal_id)
    `);
    await queryRunner.query(`
      ALTER TABLE fleet_partner_earnings ADD COLUMN policy_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb, ADD COLUMN beneficiary_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb, ADD COLUMN journal_id UUID, ADD COLUMN reversal_journal_id UUID
    `);
    await queryRunner.query(`
      ALTER TABLE fleet_partner_earnings
  ADD CONSTRAINT fk_fleet_partner_earnings_journal_id FOREIGN KEY (journal_id) REFERENCES financial_journals (id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_fleet_partner_earnings_reversal_journal_id FOREIGN KEY (reversal_journal_id) REFERENCES financial_journals (id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      CREATE INDEX ix_fleet_partner_earnings_journal_id_fk ON fleet_partner_earnings (journal_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_fleet_partner_earnings_reversal_journal_id_fk ON fleet_partner_earnings (reversal_journal_id)
    `);
    await queryRunner.query(`
      INSERT INTO financial_journals (id, classification, source_type, source_id, currency, effective_at, recorded_at, tx_id, idempotency_key, metadata)
  SELECT journal_id, 'adjustment', 'legacy_ledger', journal_id, min(currency), min(posted_at), min(posted_at), 0, 'legacy:' || journal_id::text, '{"backfilled":true}'::jsonb
    FROM financial_ledger_entries GROUP BY journal_id
    `);
    await queryRunner.query(`
      ALTER TABLE financial_ledger_entries ADD CONSTRAINT fk_financial_ledger_entries_journal_id FOREIGN KEY (journal_id) REFERENCES financial_journals (id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      ALTER TABLE payouts DROP CONSTRAINT ck_payouts_status
    `);
    await queryRunner.query(`
      ALTER TABLE payouts ADD CONSTRAINT ck_payouts_status CHECK (status IN ('draft', 'under_review', 'approved', 'submitted', 'processing', 'processing_unknown', 'reconciliation_required', 'completed', 'failed', 'cancelled', 'rejected'))
    `);
    await queryRunner.query(`
      ALTER TABLE payouts DROP CONSTRAINT ck_payouts_approval_complete
    `);
    await queryRunner.query(`
      ALTER TABLE payouts ADD CONSTRAINT ck_payouts_approval_complete CHECK (status NOT IN ('approved','submitted','processing','processing_unknown','reconciliation_required','completed') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
    `);
    await queryRunner.query(`
      ALTER TABLE payouts ADD COLUMN settlement_id UUID, ADD COLUMN destination_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb, ADD COLUMN idempotency_key VARCHAR(200), ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0, ADD COLUMN locked_until TIMESTAMPTZ, ADD COLUMN unknown_since TIMESTAMPTZ, ADD COLUMN reviewed_by UUID, ADD COLUMN reviewed_at TIMESTAMPTZ, ADD COLUMN journal_id UUID
    `);
    await queryRunner.query(`
      ALTER TABLE payouts
  ADD CONSTRAINT fk_payouts_settlement_id FOREIGN KEY (settlement_id) REFERENCES settlements (id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_payouts_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES users (id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_payouts_journal_id FOREIGN KEY (journal_id) REFERENCES financial_journals (id) ON DELETE RESTRICT,
  ADD CONSTRAINT ck_payouts_attempt_count_nonneg CHECK (attempt_count >= 0),
  ADD CONSTRAINT ck_payouts_review_separation CHECK (reviewed_by IS NULL OR reviewed_by <> requested_by)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payouts_idempotency_key ON payouts (idempotency_key)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payouts_one_live_per_settlement ON payouts (settlement_id) WHERE settlement_id IS NOT NULL AND status NOT IN ('failed', 'cancelled', 'rejected')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payouts_reviewed_by_fk ON payouts (reviewed_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payouts_journal_id_fk ON payouts (journal_id)
    `);
    await queryRunner.query(`
      DROP INDEX ix_payouts_open
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payouts_open ON payouts (status, created_at) WHERE status IN ('draft', 'under_review', 'approved', 'submitted', 'processing', 'processing_unknown', 'reconciliation_required')
    `);
    await queryRunner.query(`
      ALTER TABLE payout_accounts ADD COLUMN identifier_hash VARCHAR(64), ADD COLUMN verified_by UUID
    `);
    await queryRunner.query(`
      ALTER TABLE payout_accounts ADD CONSTRAINT fk_payout_accounts_verified_by FOREIGN KEY (verified_by) REFERENCES users (id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payout_accounts_live_identifier_driver ON payout_accounts (driver_id, identifier_hash) WHERE driver_id IS NOT NULL AND identifier_hash IS NOT NULL AND status <> 'disabled' AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payout_accounts_live_identifier_partner ON payout_accounts (fleet_partner_id, identifier_hash) WHERE fleet_partner_id IS NOT NULL AND identifier_hash IS NOT NULL AND status <> 'disabled' AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payout_accounts_verified_by_fk ON payout_accounts (verified_by)
    `);

    // ── functions and triggers ──
    await queryRunner.query(`
      CREATE FUNCTION fn_check_journal_header() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_guard_ledger_line() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_earning_change() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_payout_change() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_release_payout_items() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE payout_items SET status = 'released' WHERE payout_id = NEW.id AND status = 'included';
  RETURN NULL;
END
$$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_settlement_change() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_release_settlement_items() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE settlement_items SET status = 'released' WHERE settlement_id = NEW.id AND status = 'active';
  RETURN NULL;
END
$$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_guard_settlement_item() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_guard_document_child() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_invoice_change() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'a cancelled invoice is immutable' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'draft' AND NEW.status IN ('issued', 'cancelled')) THEN
    RAISE EXCEPTION 'invoice status transition % -> % is not permitted', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_check_credit_note_limit() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$
    `);
    await queryRunner.query(`
      CREATE FUNCTION fn_guard_payout_account() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
$$
    `);
    await queryRunner.query(`
      CREATE CONSTRAINT TRIGGER trg_financial_journals_shape AFTER INSERT ON financial_journals DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fn_check_journal_header()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_financial_ledger_entries_guard BEFORE INSERT ON financial_ledger_entries FOR EACH ROW EXECUTE FUNCTION fn_guard_ledger_line()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_driver_earnings_guard BEFORE UPDATE ON driver_earnings FOR EACH ROW EXECUTE FUNCTION fn_check_earning_change()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_fleet_partner_earnings_guard BEFORE UPDATE ON fleet_partner_earnings FOR EACH ROW EXECUTE FUNCTION fn_check_earning_change()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payouts_guard BEFORE INSERT OR UPDATE ON payouts FOR EACH ROW EXECUTE FUNCTION fn_check_payout_change()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payouts_release_items AFTER UPDATE OF status ON payouts FOR EACH ROW WHEN (NEW.status IN ('cancelled', 'failed', 'rejected') AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION fn_release_payout_items()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_settlements_guard BEFORE UPDATE ON settlements FOR EACH ROW EXECUTE FUNCTION fn_check_settlement_change()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_settlements_release_items AFTER UPDATE OF status ON settlements FOR EACH ROW WHEN (NEW.status IN ('rejected', 'cancelled') AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION fn_release_settlement_items()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_settlement_items_guard BEFORE INSERT OR UPDATE OR DELETE ON settlement_items FOR EACH ROW EXECUTE FUNCTION fn_guard_settlement_item()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_invoice_items_draft_only BEFORE INSERT ON invoice_items FOR EACH ROW EXECUTE FUNCTION fn_guard_document_child()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_invoice_tax_components_draft_only BEFORE INSERT ON invoice_tax_components FOR EACH ROW EXECUTE FUNCTION fn_guard_document_child()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_credit_note_items_draft_only BEFORE INSERT ON credit_note_items FOR EACH ROW EXECUTE FUNCTION fn_guard_document_child()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_invoices_transition BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION fn_check_invoice_change()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_credit_notes_limit BEFORE INSERT OR UPDATE OF status, total_minor ON credit_notes FOR EACH ROW EXECUTE FUNCTION fn_check_credit_note_limit()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payout_accounts_guard BEFORE UPDATE ON payout_accounts FOR EACH ROW EXECUTE FUNCTION fn_guard_payout_account()
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const n = async (sql: string) => Number((await queryRunner.query(sql))[0].n);
    const guarded = ['financial_journals', 'settlements', 'payout_provider_events', 'financial_exceptions', 'tax_policy_versions', 'financial_reconciliation_runs'];
    for (const t of guarded) {
      if ((await n(`SELECT count(*) AS n FROM ${t}`)) > 0) {
        throw new Error(`Refusing to revert FinancialPlatform: ${t} holds financial records. Issued documents, ledger postings and payouts must never be dropped by a migration; restore from a backup taken before this migration instead.`);
      }
    }
    for (const t of ['invoices', 'credit_notes', 'payouts']) {
      if ((await n(`SELECT count(*) AS n FROM ${t} WHERE status NOT IN ('draft')`)) > 0) {
        throw new Error(`Refusing to revert FinancialPlatform: ${t} holds issued or processed financial records.`);
      }
    }
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_payout_accounts_guard ON payout_accounts
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_credit_notes_limit ON credit_notes
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_invoices_transition ON invoices
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_invoice_items_draft_only ON invoice_items
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_invoice_tax_components_draft_only ON invoice_tax_components
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_credit_note_items_draft_only ON credit_note_items
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_settlement_items_guard ON settlement_items
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_settlements_release_items ON settlements
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_settlements_guard ON settlements
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_payouts_release_items ON payouts
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_payouts_guard ON payouts
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_driver_earnings_guard ON driver_earnings
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_fleet_partner_earnings_guard ON fleet_partner_earnings
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_financial_ledger_entries_guard ON financial_ledger_entries
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS trg_financial_journals_shape ON financial_journals
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_guard_payout_account()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_credit_note_limit()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_invoice_change()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_guard_document_child()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_guard_settlement_item()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_release_settlement_items()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_settlement_change()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_release_payout_items()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_payout_change()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_earning_change()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_guard_ledger_line()
    `);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS fn_check_journal_header()
    `);
    await queryRunner.query(`
      ALTER TABLE payout_accounts DROP CONSTRAINT IF EXISTS fk_payout_accounts_verified_by, DROP COLUMN IF EXISTS verified_by, DROP COLUMN IF EXISTS identifier_hash
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS ix_payouts_open
    `);
    await queryRunner.query(`
      ALTER TABLE payouts DROP COLUMN IF EXISTS journal_id, DROP COLUMN IF EXISTS reviewed_at, DROP COLUMN IF EXISTS reviewed_by, DROP COLUMN IF EXISTS unknown_since, DROP COLUMN IF EXISTS locked_until, DROP COLUMN IF EXISTS attempt_count, DROP COLUMN IF EXISTS idempotency_key, DROP COLUMN IF EXISTS destination_snapshot, DROP COLUMN IF EXISTS settlement_id
    `);
    await queryRunner.query(`
      ALTER TABLE payouts DROP CONSTRAINT IF EXISTS ck_payouts_status, DROP CONSTRAINT IF EXISTS ck_payouts_approval_complete
    `);
    await queryRunner.query(`
      ALTER TABLE payouts ADD CONSTRAINT ck_payouts_status CHECK (status IN ('draft', 'approved', 'submitted', 'processing', 'completed', 'failed', 'cancelled')), ADD CONSTRAINT ck_payouts_approval_complete CHECK (status NOT IN ('approved','submitted','processing','completed') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payouts_open ON payouts (status, created_at) WHERE status IN ('draft', 'approved', 'submitted', 'processing')
    `);
    await queryRunner.query(`
      ALTER TABLE financial_ledger_entries DROP CONSTRAINT IF EXISTS fk_financial_ledger_entries_journal_id
    `);
    await queryRunner.query(`
      ALTER TABLE fleet_partner_earnings DROP COLUMN IF EXISTS reversal_journal_id, DROP COLUMN IF EXISTS journal_id, DROP COLUMN IF EXISTS beneficiary_snapshot, DROP COLUMN IF EXISTS policy_snapshot
    `);
    await queryRunner.query(`
      ALTER TABLE driver_earnings DROP COLUMN IF EXISTS reversal_journal_id, DROP COLUMN IF EXISTS journal_id, DROP COLUMN IF EXISTS beneficiary_snapshot, DROP COLUMN IF EXISTS policy_snapshot
    `);
    await queryRunner.query(`
      ALTER TABLE credit_notes DROP CONSTRAINT IF EXISTS ck_credit_notes_issued_has_number, DROP COLUMN IF EXISTS issued_by, DROP COLUMN IF EXISTS created_by, DROP COLUMN IF EXISTS idempotency_key, DROP COLUMN IF EXISTS refund_id
    `);
    await queryRunner.query(`
      ALTER TABLE invoices DROP CONSTRAINT IF EXISTS ck_invoices_issued_has_number
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS uq_invoices_one_draft_per_booking_version
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS ix_invoices_status_time, ix_invoices_time
    `);
    await queryRunner.query(`
      ALTER TABLE invoices DROP COLUMN IF EXISTS issued_by, DROP COLUMN IF EXISTS created_by, DROP COLUMN IF EXISTS tax_policy_version_id
    `);

    await queryRunner.query(`
      DROP TABLE IF EXISTS payout_provider_events CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS settlement_items CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS settlements CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS tax_policy_versions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS financial_exceptions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS financial_reconciliation_runs CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS financial_journals CASCADE
    `);
  }
}
