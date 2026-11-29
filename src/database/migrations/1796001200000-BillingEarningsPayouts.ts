// @generated-by db-gen — source: scripts/db-gen/spec (batch 8.11)
import { MigrationInterface, QueryRunner } from 'typeorm';

export class BillingEarningsPayouts1796001200000 implements MigrationInterface {
  name = 'BillingEarningsPayouts1796001200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE billing_profiles (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        profile_type TEXT NOT NULL,
        customer_id UUID,
        fleet_partner_id UUID,
        legal_name VARCHAR(200) NOT NULL,
        gstin VARCHAR(15),
        pan VARCHAR(10),
        email CITEXT,
        address_line1 VARCHAR(200) NOT NULL,
        address_line2 VARCHAR(200),
        city VARCHAR(100) NOT NULL,
        state_code CHAR(2),
        postal_code VARCHAR(12),
        country_code CHAR(2) NOT NULL DEFAULT 'IN',
        is_default BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_billing_profiles PRIMARY KEY (id),
        CONSTRAINT fk_billing_profiles_customer_id FOREIGN KEY (customer_id) REFERENCES customer_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_billing_profiles_fleet_partner_id FOREIGN KEY (fleet_partner_id) REFERENCES fleet_partners (id) ON DELETE RESTRICT,
        CONSTRAINT ck_billing_profiles_profile_type CHECK (profile_type IN ('platform', 'customer', 'fleet_partner')),
        CONSTRAINT ck_billing_profiles_owner_matches_type CHECK ((profile_type = 'platform' AND customer_id IS NULL AND fleet_partner_id IS NULL) OR (profile_type = 'customer' AND customer_id IS NOT NULL AND fleet_partner_id IS NULL) OR (profile_type = 'fleet_partner' AND fleet_partner_id IS NOT NULL AND customer_id IS NULL)),
        CONSTRAINT ck_billing_profiles_gstin_format CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
        CONSTRAINT ck_billing_profiles_state_code_numeric CHECK (state_code IS NULL OR state_code ~ '^[0-9]{2}$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_billing_profiles_one_default_per_customer ON billing_profiles (customer_id) WHERE is_default AND customer_id IS NOT NULL AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_billing_profiles_one_default_per_partner ON billing_profiles (fleet_partner_id) WHERE is_default AND fleet_partner_id IS NOT NULL AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_billing_profiles_one_default_platform ON billing_profiles (profile_type) WHERE profile_type = 'platform' AND is_default AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_billing_profiles_updated_at BEFORE UPDATE ON billing_profiles FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE billing_profiles IS 'MASTER: Legal/tax identity used on invoices: the platform issuer, a customer, or a fleet partner.'
    `);
    await queryRunner.query(`
      CREATE TABLE invoice_sequences (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        series_code VARCHAR(20) NOT NULL,
        financial_year CHAR(7) NOT NULL,
        prefix VARCHAR(20) NOT NULL,
        next_value BIGINT NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_invoice_sequences PRIMARY KEY (id),
        CONSTRAINT ck_invoice_sequences_next_value_pos CHECK (next_value > 0),
        CONSTRAINT ck_invoice_sequences_financial_year_format CHECK (financial_year ~ '^[0-9]{4}-[0-9]{2}$')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_invoice_sequences_series_year ON invoice_sequences (series_code, financial_year)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_invoice_sequences_updated_at BEFORE UPDATE ON invoice_sequences FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE invoice_sequences IS 'CONFIGURATION: Gap-free per-series, per-financial-year counters. Allocate with fn_next_invoice_number (row lock).'
    `);
    await queryRunner.query(`
      CREATE TABLE invoices (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        invoice_number VARCHAR(40) NOT NULL,
        invoice_sequence_id UUID NOT NULL,
        sequence_value BIGINT NOT NULL,
        booking_id UUID NOT NULL,
        customer_id UUID NOT NULL,
        buyer_billing_profile_id UUID,
        issuer_billing_profile_id UUID NOT NULL,
        invoice_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        final_bill_version INTEGER NOT NULL DEFAULT 1,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        subtotal_minor BIGINT NOT NULL,
        discount_minor BIGINT NOT NULL,
        tax_minor BIGINT NOT NULL,
        total_minor BIGINT NOT NULL,
        place_of_supply_state_code CHAR(2),
        buyer_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        issuer_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        pdf_file_id UUID,
        issued_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_invoices PRIMARY KEY (id),
        CONSTRAINT fk_invoices_invoice_sequence_id FOREIGN KEY (invoice_sequence_id) REFERENCES invoice_sequences (id) ON DELETE RESTRICT,
        CONSTRAINT fk_invoices_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_invoices_customer_id FOREIGN KEY (customer_id) REFERENCES customer_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_invoices_buyer_billing_profile_id FOREIGN KEY (buyer_billing_profile_id) REFERENCES billing_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_invoices_issuer_billing_profile_id FOREIGN KEY (issuer_billing_profile_id) REFERENCES billing_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_invoices_pdf_file_id FOREIGN KEY (pdf_file_id) REFERENCES stored_files (id) ON DELETE SET NULL,
        CONSTRAINT ck_invoices_sequence_value_pos CHECK (sequence_value > 0),
        CONSTRAINT ck_invoices_invoice_type CHECK (invoice_type IN ('invoice', 'receipt', 'proforma')),
        CONSTRAINT ck_invoices_status CHECK (status IN ('draft', 'issued', 'cancelled')),
        CONSTRAINT ck_invoices_final_bill_version_pos CHECK (final_bill_version > 0),
        CONSTRAINT ck_invoices_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_invoices_subtotal_minor_fmt CHECK (subtotal_minor >= 0),
        CONSTRAINT ck_invoices_discount_minor_fmt CHECK (discount_minor >= 0),
        CONSTRAINT ck_invoices_tax_minor_fmt CHECK (tax_minor >= 0),
        CONSTRAINT ck_invoices_total_minor_fmt CHECK (total_minor >= 0),
        CONSTRAINT ck_invoices_total_consistent CHECK (total_minor = subtotal_minor - discount_minor + tax_minor),
        CONSTRAINT ck_invoices_issued_has_timestamp CHECK (status <> 'issued' OR issued_at IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_invoices_invoice_number ON invoices (invoice_number)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_invoices_sequence_value ON invoices (invoice_sequence_id, sequence_value)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_invoices_one_issued_per_booking_version ON invoices (booking_id, invoice_type, final_bill_version) WHERE status = 'issued'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_invoices_customer_time ON invoices (customer_id, issued_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_invoices_booking ON invoices (booking_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_invoices_buyer_billing_profile_id_fk ON invoices (buyer_billing_profile_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_invoices_issuer_billing_profile_id_fk ON invoices (issuer_billing_profile_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_invoices_pdf_file_id_fk ON invoices (pdf_file_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_invoices_updated_at BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_invoices_no_delete BEFORE DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_invoices_locked BEFORE UPDATE OR DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION fn_forbid_locked_change('issued', '', 'pdf_file_id', 'updated_at')
    `);
    await queryRunner.query(`
      COMMENT ON TABLE invoices IS 'TRANSACTIONAL: Issued tax documents. Immutable once issued; corrections go through credit notes.'
    `);
    await queryRunner.query(`
      CREATE TABLE invoice_items (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        invoice_id UUID NOT NULL,
        line_number SMALLINT NOT NULL,
        description VARCHAR(300) NOT NULL,
        hsn_sac_code VARCHAR(8),
        quantity NUMERIC(12,3) NOT NULL DEFAULT 1,
        unit_amount_minor BIGINT NOT NULL,
        taxable_amount_minor BIGINT NOT NULL,
        tax_minor BIGINT NOT NULL,
        total_minor BIGINT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_invoice_items PRIMARY KEY (id),
        CONSTRAINT fk_invoice_items_invoice_id FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE RESTRICT,
        CONSTRAINT ck_invoice_items_line_number_pos CHECK (line_number > 0),
        CONSTRAINT ck_invoice_items_tax_minor_fmt CHECK (tax_minor >= 0),
        CONSTRAINT ck_invoice_items_quantity_positive CHECK (quantity > 0),
        CONSTRAINT ck_invoice_items_total_consistent CHECK (total_minor = taxable_amount_minor + tax_minor)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_invoice_items_invoice_line ON invoice_items (invoice_id, line_number)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_invoice_items_append_only BEFORE UPDATE OR DELETE ON invoice_items FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE invoice_items IS 'HISTORICAL: Invoice line items (immutable).'
    `);
    await queryRunner.query(`
      CREATE TABLE invoice_tax_components (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        invoice_id UUID NOT NULL,
        invoice_item_id UUID,
        tax_type TEXT NOT NULL,
        rate_bps INTEGER NOT NULL,
        taxable_minor BIGINT NOT NULL,
        tax_minor BIGINT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_invoice_tax_components PRIMARY KEY (id),
        CONSTRAINT fk_invoice_tax_components_invoice_id FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE RESTRICT,
        CONSTRAINT fk_invoice_tax_components_invoice_item_id FOREIGN KEY (invoice_item_id) REFERENCES invoice_items (id) ON DELETE RESTRICT,
        CONSTRAINT ck_invoice_tax_components_tax_type CHECK (tax_type IN ('cgst', 'sgst', 'igst', 'cess', 'tcs', 'other')),
        CONSTRAINT ck_invoice_tax_components_rate_bps_fmt CHECK (rate_bps BETWEEN 0 AND 10000),
        CONSTRAINT ck_invoice_tax_components_tax_minor_fmt CHECK (tax_minor >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_invoice_tax_components_invoice ON invoice_tax_components (invoice_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_invoice_tax_components_item ON invoice_tax_components (invoice_item_id) WHERE invoice_item_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_invoice_tax_components_append_only BEFORE UPDATE OR DELETE ON invoice_tax_components FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE invoice_tax_components IS 'HISTORICAL: Tax breakdown (CGST/SGST/IGST/cess) per invoice or item.'
    `);
    await queryRunner.query(`
      CREATE TABLE credit_notes (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        credit_note_number VARCHAR(40) NOT NULL,
        invoice_sequence_id UUID NOT NULL,
        sequence_value BIGINT NOT NULL,
        invoice_id UUID NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        subtotal_minor BIGINT NOT NULL,
        tax_minor BIGINT NOT NULL,
        total_minor BIGINT NOT NULL,
        pdf_file_id UUID,
        issued_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_credit_notes PRIMARY KEY (id),
        CONSTRAINT fk_credit_notes_invoice_sequence_id FOREIGN KEY (invoice_sequence_id) REFERENCES invoice_sequences (id) ON DELETE RESTRICT,
        CONSTRAINT fk_credit_notes_invoice_id FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE RESTRICT,
        CONSTRAINT fk_credit_notes_pdf_file_id FOREIGN KEY (pdf_file_id) REFERENCES stored_files (id) ON DELETE SET NULL,
        CONSTRAINT ck_credit_notes_sequence_value_pos CHECK (sequence_value > 0),
        CONSTRAINT ck_credit_notes_status CHECK (status IN ('draft', 'issued')),
        CONSTRAINT ck_credit_notes_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_credit_notes_subtotal_minor_fmt CHECK (subtotal_minor >= 0),
        CONSTRAINT ck_credit_notes_tax_minor_fmt CHECK (tax_minor >= 0),
        CONSTRAINT ck_credit_notes_total_minor_fmt CHECK (total_minor >= 0),
        CONSTRAINT ck_credit_notes_total_consistent CHECK (total_minor = subtotal_minor + tax_minor),
        CONSTRAINT ck_credit_notes_issued_has_timestamp CHECK (status <> 'issued' OR issued_at IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_credit_notes_credit_note_number ON credit_notes (credit_note_number)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_credit_notes_sequence_value ON credit_notes (invoice_sequence_id, sequence_value)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_credit_notes_invoice ON credit_notes (invoice_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_credit_notes_pdf_file_id_fk ON credit_notes (pdf_file_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_credit_notes_updated_at BEFORE UPDATE ON credit_notes FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_credit_notes_no_delete BEFORE DELETE ON credit_notes FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_credit_notes_locked BEFORE UPDATE OR DELETE ON credit_notes FOR EACH ROW EXECUTE FUNCTION fn_forbid_locked_change('issued', '', 'pdf_file_id', 'updated_at')
    `);
    await queryRunner.query(`
      COMMENT ON TABLE credit_notes IS 'TRANSACTIONAL: Credit notes against an issued invoice. Immutable once issued.'
    `);
    await queryRunner.query(`
      CREATE TABLE credit_note_items (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        credit_note_id UUID NOT NULL,
        invoice_item_id UUID,
        line_number SMALLINT NOT NULL,
        description VARCHAR(300) NOT NULL,
        taxable_amount_minor BIGINT NOT NULL,
        tax_minor BIGINT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_credit_note_items PRIMARY KEY (id),
        CONSTRAINT fk_credit_note_items_credit_note_id FOREIGN KEY (credit_note_id) REFERENCES credit_notes (id) ON DELETE RESTRICT,
        CONSTRAINT fk_credit_note_items_invoice_item_id FOREIGN KEY (invoice_item_id) REFERENCES invoice_items (id) ON DELETE RESTRICT,
        CONSTRAINT ck_credit_note_items_line_number_pos CHECK (line_number > 0),
        CONSTRAINT ck_credit_note_items_taxable_amount_minor_fmt CHECK (taxable_amount_minor >= 0),
        CONSTRAINT ck_credit_note_items_tax_minor_fmt CHECK (tax_minor >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_credit_note_items_credit_note_line ON credit_note_items (credit_note_id, line_number)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_credit_note_items_invoice_item_id_fk ON credit_note_items (invoice_item_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_credit_note_items_append_only BEFORE UPDATE OR DELETE ON credit_note_items FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE credit_note_items IS 'HISTORICAL: Credit note lines.'
    `);
    await queryRunner.query(`
      CREATE TABLE commission_rules (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        code VARCHAR(60) NOT NULL,
        name VARCHAR(150) NOT NULL,
        scope TEXT NOT NULL,
        fleet_partner_id UUID,
        driver_id UUID,
        service_type_id UUID,
        status TEXT NOT NULL DEFAULT 'draft',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_commission_rules PRIMARY KEY (id),
        CONSTRAINT fk_commission_rules_fleet_partner_id FOREIGN KEY (fleet_partner_id) REFERENCES fleet_partners (id) ON DELETE RESTRICT,
        CONSTRAINT fk_commission_rules_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_commission_rules_service_type_id FOREIGN KEY (service_type_id) REFERENCES service_types (id) ON DELETE RESTRICT,
        CONSTRAINT ck_commission_rules_scope CHECK (scope IN ('default', 'fleet_partner', 'driver')),
        CONSTRAINT ck_commission_rules_status CHECK (status IN ('draft', 'active', 'archived')),
        CONSTRAINT ck_commission_rules_scope_matches_target CHECK ((scope = 'default' AND fleet_partner_id IS NULL AND driver_id IS NULL) OR (scope = 'fleet_partner' AND fleet_partner_id IS NOT NULL AND driver_id IS NULL) OR (scope = 'driver' AND driver_id IS NOT NULL AND fleet_partner_id IS NULL))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_commission_rules_code ON commission_rules (code)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_commission_rules_scope ON commission_rules (scope, status) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_commission_rules_fleet_partner_id_fk ON commission_rules (fleet_partner_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_commission_rules_driver_id_fk ON commission_rules (driver_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_commission_rules_service_type_id_fk ON commission_rules (service_type_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_commission_rules_updated_at BEFORE UPDATE ON commission_rules FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE commission_rules IS 'CONFIGURATION: Commission rule envelopes (default, per partner, per driver). No rates are seeded.'
    `);
    await queryRunner.query(`
      CREATE TABLE commission_versions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        commission_rule_id UUID NOT NULL,
        version_number INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        commission_bps INTEGER NOT NULL,
        flat_fee_minor BIGINT NOT NULL DEFAULT 0,
        effective_from TIMESTAMPTZ NOT NULL,
        effective_until TIMESTAMPTZ,
        published_at TIMESTAMPTZ,
        published_by UUID,
        validity TSTZRANGE GENERATED ALWAYS AS (tstzrange(effective_from,effective_until,'[)')) STORED,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_commission_versions PRIMARY KEY (id),
        CONSTRAINT fk_commission_versions_commission_rule_id FOREIGN KEY (commission_rule_id) REFERENCES commission_rules (id) ON DELETE RESTRICT,
        CONSTRAINT fk_commission_versions_published_by FOREIGN KEY (published_by) REFERENCES users (id) ON DELETE SET NULL,
        CONSTRAINT ck_commission_versions_version_number_pos CHECK (version_number > 0),
        CONSTRAINT ck_commission_versions_status CHECK (status IN ('draft', 'published', 'retired')),
        CONSTRAINT ck_commission_versions_commission_bps_fmt CHECK (commission_bps BETWEEN 0 AND 10000),
        CONSTRAINT ck_commission_versions_flat_fee_minor_fmt CHECK (flat_fee_minor >= 0),
        CONSTRAINT ck_commission_versions_effective_order CHECK (effective_until IS NULL OR effective_until > effective_from),
        CONSTRAINT ck_commission_versions_published_has_timestamp CHECK (status <> 'published' OR published_at IS NOT NULL),
        CONSTRAINT ex_commission_versions_no_overlap_published EXCLUDE USING gist (commission_rule_id WITH =, validity WITH &&) WHERE (status = 'published')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_commission_versions_rule_version ON commission_versions (commission_rule_id, version_number)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_commission_versions_published_by_fk ON commission_versions (published_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_commission_versions_updated_at BEFORE UPDATE ON commission_versions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_commission_versions_locked BEFORE UPDATE OR DELETE ON commission_versions FOR EACH ROW EXECUTE FUNCTION fn_forbid_locked_change('published', 'retired', 'effective_until', 'validity', 'updated_at')
    `);
    await queryRunner.query(`
      COMMENT ON TABLE commission_versions IS 'CONFIGURATION: Effective-dated, immutable-once-published commission parameters.'
    `);
    await queryRunner.query(`
      CREATE TABLE driver_earnings (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        driver_id UUID NOT NULL,
        trip_id UUID NOT NULL,
        trip_completion_id UUID NOT NULL,
        commission_version_id UUID,
        bill_version INTEGER NOT NULL DEFAULT 1,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        gross_fare_minor BIGINT NOT NULL,
        commission_minor BIGINT NOT NULL,
        adjustments_minor BIGINT NOT NULL DEFAULT 0,
        net_earning_minor BIGINT NOT NULL,
        cash_collected_minor BIGINT NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        earned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_driver_earnings PRIMARY KEY (id),
        CONSTRAINT fk_driver_earnings_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_driver_earnings_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_driver_earnings_trip_completion_id FOREIGN KEY (trip_completion_id) REFERENCES trip_completion_records (id) ON DELETE RESTRICT,
        CONSTRAINT fk_driver_earnings_commission_version_id FOREIGN KEY (commission_version_id) REFERENCES commission_versions (id) ON DELETE RESTRICT,
        CONSTRAINT ck_driver_earnings_bill_version_pos CHECK (bill_version > 0),
        CONSTRAINT ck_driver_earnings_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_driver_earnings_gross_fare_minor_fmt CHECK (gross_fare_minor >= 0),
        CONSTRAINT ck_driver_earnings_commission_minor_fmt CHECK (commission_minor >= 0),
        CONSTRAINT ck_driver_earnings_cash_collected_minor_fmt CHECK (cash_collected_minor >= 0),
        CONSTRAINT ck_driver_earnings_status CHECK (status IN ('pending', 'available', 'on_hold', 'settled', 'reversed')),
        CONSTRAINT ck_driver_earnings_net_consistent CHECK (net_earning_minor = gross_fare_minor - commission_minor + adjustments_minor),
        CONSTRAINT ck_driver_earnings_commission_le_gross CHECK (commission_minor <= gross_fare_minor)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_driver_earnings_driver_trip_version ON driver_earnings (driver_id, trip_id, bill_version)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_earnings_driver_status ON driver_earnings (driver_id, status, earned_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_earnings_trip ON driver_earnings (trip_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_earnings_trip_completion_id_fk ON driver_earnings (trip_completion_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_driver_earnings_commission_version_id_fk ON driver_earnings (commission_version_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_driver_earnings_updated_at BEFORE UPDATE ON driver_earnings FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_driver_earnings_no_delete BEFORE DELETE ON driver_earnings FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE driver_earnings IS 'TRANSACTIONAL: Per-trip driver earning snapshot; unique per (driver, trip, bill version) so repeated completion cannot duplicate earnings.'
    `);
    await queryRunner.query(`
      CREATE TABLE fleet_partner_earnings (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        fleet_partner_id UUID NOT NULL,
        trip_id UUID NOT NULL,
        driver_earning_id UUID,
        commission_version_id UUID,
        bill_version INTEGER NOT NULL DEFAULT 1,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        gross_fare_minor BIGINT NOT NULL,
        commission_minor BIGINT NOT NULL,
        adjustments_minor BIGINT NOT NULL DEFAULT 0,
        net_earning_minor BIGINT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        earned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_fleet_partner_earnings PRIMARY KEY (id),
        CONSTRAINT fk_fleet_partner_earnings_fleet_partner_id FOREIGN KEY (fleet_partner_id) REFERENCES fleet_partners (id) ON DELETE RESTRICT,
        CONSTRAINT fk_fleet_partner_earnings_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_fleet_partner_earnings_driver_earning_id FOREIGN KEY (driver_earning_id) REFERENCES driver_earnings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_fleet_partner_earnings_commission_version_id FOREIGN KEY (commission_version_id) REFERENCES commission_versions (id) ON DELETE RESTRICT,
        CONSTRAINT ck_fleet_partner_earnings_bill_version_pos CHECK (bill_version > 0),
        CONSTRAINT ck_fleet_partner_earnings_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_fleet_partner_earnings_gross_fare_minor_fmt CHECK (gross_fare_minor >= 0),
        CONSTRAINT ck_fleet_partner_earnings_commission_minor_fmt CHECK (commission_minor >= 0),
        CONSTRAINT ck_fleet_partner_earnings_status CHECK (status IN ('pending', 'available', 'on_hold', 'settled', 'reversed')),
        CONSTRAINT ck_fleet_partner_earnings_net_consistent CHECK (net_earning_minor = gross_fare_minor - commission_minor + adjustments_minor),
        CONSTRAINT ck_fleet_partner_earnings_commission_le_gross CHECK (commission_minor <= gross_fare_minor)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_fleet_partner_earnings_partner_trip_version ON fleet_partner_earnings (fleet_partner_id, trip_id, bill_version)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_fleet_partner_earnings_partner_status ON fleet_partner_earnings (fleet_partner_id, status, earned_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_fleet_partner_earnings_trip_id_fk ON fleet_partner_earnings (trip_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_fleet_partner_earnings_driver_earning_id_fk ON fleet_partner_earnings (driver_earning_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_fleet_partner_earnings_commission_version_id_fk ON fleet_partner_earnings (commission_version_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_fleet_partner_earnings_updated_at BEFORE UPDATE ON fleet_partner_earnings FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_fleet_partner_earnings_no_delete BEFORE DELETE ON fleet_partner_earnings FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE fleet_partner_earnings IS 'TRANSACTIONAL: Per-trip fleet partner earning snapshot.'
    `);
    await queryRunner.query(`
      CREATE TABLE financial_ledger_entries (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        journal_id UUID NOT NULL,
        account_type TEXT NOT NULL,
        driver_id UUID,
        fleet_partner_id UUID,
        customer_id UUID,
        entry_type TEXT NOT NULL,
        direction TEXT NOT NULL,
        amount_minor BIGINT NOT NULL,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        trip_id UUID,
        booking_id UUID,
        bill_version INTEGER,
        dedupe_key VARCHAR(200) NOT NULL,
        description VARCHAR(300),
        posted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_financial_ledger_entries PRIMARY KEY (id),
        CONSTRAINT fk_financial_ledger_entries_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_financial_ledger_entries_fleet_partner_id FOREIGN KEY (fleet_partner_id) REFERENCES fleet_partners (id) ON DELETE RESTRICT,
        CONSTRAINT fk_financial_ledger_entries_customer_id FOREIGN KEY (customer_id) REFERENCES customer_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_financial_ledger_entries_trip_id FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
        CONSTRAINT fk_financial_ledger_entries_booking_id FOREIGN KEY (booking_id) REFERENCES bookings (id) ON DELETE RESTRICT,
        CONSTRAINT ck_financial_ledger_entries_account_type CHECK (account_type IN ('platform', 'driver', 'fleet_partner', 'customer')),
        CONSTRAINT ck_financial_ledger_entries_entry_type CHECK (entry_type IN ('trip_earning', 'commission', 'cash_collected', 'incentive', 'adjustment', 'payout', 'refund', 'reversal', 'payment_received')),
        CONSTRAINT ck_financial_ledger_entries_direction CHECK (direction IN ('debit', 'credit')),
        CONSTRAINT ck_financial_ledger_entries_amount_minor_pos CHECK (amount_minor > 0),
        CONSTRAINT ck_financial_ledger_entries_amount_minor_fmt CHECK (amount_minor >= 0),
        CONSTRAINT ck_financial_ledger_entries_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_financial_ledger_entries_account_matches_owner CHECK ((account_type = 'platform' AND driver_id IS NULL AND fleet_partner_id IS NULL AND customer_id IS NULL) OR (account_type = 'driver' AND driver_id IS NOT NULL AND fleet_partner_id IS NULL AND customer_id IS NULL) OR (account_type = 'fleet_partner' AND fleet_partner_id IS NOT NULL AND driver_id IS NULL AND customer_id IS NULL) OR (account_type = 'customer' AND customer_id IS NOT NULL AND driver_id IS NULL AND fleet_partner_id IS NULL))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_financial_ledger_entries_dedupe_key ON financial_ledger_entries (dedupe_key)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_ledger_entries_journal ON financial_ledger_entries (journal_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_ledger_entries_driver_time ON financial_ledger_entries (driver_id, posted_at DESC) WHERE driver_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_ledger_entries_partner_time ON financial_ledger_entries (fleet_partner_id, posted_at DESC) WHERE fleet_partner_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_ledger_entries_trip ON financial_ledger_entries (trip_id) WHERE trip_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_ledger_entries_customer_id_fk ON financial_ledger_entries (customer_id)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_financial_ledger_entries_booking_id_fk ON financial_ledger_entries (booking_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_financial_ledger_entries_append_only BEFORE UPDATE OR DELETE ON financial_ledger_entries FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE financial_ledger_entries IS 'AUDIT: Append-only single-entry sub-ledger with explicit debit/credit and journal grouping. Each journal must balance at commit (deferred trigger).'
    `);
    await queryRunner.query(`
      CREATE TABLE payout_accounts (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        driver_id UUID,
        fleet_partner_id UUID,
        account_type TEXT NOT NULL,
        account_holder_name VARCHAR(150) NOT NULL,
        bank_name VARCHAR(150),
        ifsc VARCHAR(11),
        account_number_encrypted TEXT,
        upi_id_encrypted TEXT,
        account_last4 VARCHAR(4) NOT NULL,
        encryption_key_version INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending_verification',
        verified_at TIMESTAMPTZ,
        is_default BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT pk_payout_accounts PRIMARY KEY (id),
        CONSTRAINT fk_payout_accounts_driver_id FOREIGN KEY (driver_id) REFERENCES driver_profiles (id) ON DELETE RESTRICT,
        CONSTRAINT fk_payout_accounts_fleet_partner_id FOREIGN KEY (fleet_partner_id) REFERENCES fleet_partners (id) ON DELETE RESTRICT,
        CONSTRAINT ck_payout_accounts_account_type CHECK (account_type IN ('bank', 'upi')),
        CONSTRAINT ck_payout_accounts_encryption_key_version_pos CHECK (encryption_key_version > 0),
        CONSTRAINT ck_payout_accounts_status CHECK (status IN ('pending_verification', 'verified', 'disabled')),
        CONSTRAINT ck_payout_accounts_one_owner CHECK (num_nonnulls(driver_id, fleet_partner_id) = 1),
        CONSTRAINT ck_payout_accounts_ifsc_format CHECK (ifsc IS NULL OR ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
        CONSTRAINT ck_payout_accounts_instrument_present CHECK ((account_type = 'bank' AND account_number_encrypted IS NOT NULL) OR (account_type = 'upi' AND upi_id_encrypted IS NOT NULL)),
        CONSTRAINT ck_payout_accounts_verified_has_timestamp CHECK (status <> 'verified' OR verified_at IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payout_accounts_one_default_per_driver ON payout_accounts (driver_id) WHERE is_default AND driver_id IS NOT NULL AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payout_accounts_one_default_per_partner ON payout_accounts (fleet_partner_id) WHERE is_default AND fleet_partner_id IS NOT NULL AND deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payout_accounts_updated_at BEFORE UPDATE ON payout_accounts FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE payout_accounts IS 'MASTER: Beneficiary accounts. Account numbers / UPI IDs are encrypted and excluded from default selection.'
    `);
    await queryRunner.query(`
      CREATE TABLE payouts (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        payout_reference VARCHAR(30) NOT NULL DEFAULT fn_generate_reference('PO',10),
        payout_account_id UUID NOT NULL,
        amount_minor BIGINT NOT NULL,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        status TEXT NOT NULL DEFAULT 'draft',
        period_start DATE,
        period_end DATE,
        requested_by UUID NOT NULL,
        approved_by UUID,
        approved_at TIMESTAMPTZ,
        provider VARCHAR(40),
        provider_reference VARCHAR(100),
        failure_reason TEXT,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        version INTEGER NOT NULL DEFAULT 1,
        CONSTRAINT pk_payouts PRIMARY KEY (id),
        CONSTRAINT fk_payouts_payout_account_id FOREIGN KEY (payout_account_id) REFERENCES payout_accounts (id) ON DELETE RESTRICT,
        CONSTRAINT fk_payouts_requested_by FOREIGN KEY (requested_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT fk_payouts_approved_by FOREIGN KEY (approved_by) REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT ck_payouts_amount_minor_pos CHECK (amount_minor > 0),
        CONSTRAINT ck_payouts_amount_minor_fmt CHECK (amount_minor >= 0),
        CONSTRAINT ck_payouts_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_payouts_status CHECK (status IN ('draft', 'approved', 'submitted', 'processing', 'completed', 'failed', 'cancelled')),
        CONSTRAINT ck_payouts_maker_checker CHECK (approved_by IS NULL OR approved_by <> requested_by),
        CONSTRAINT ck_payouts_approval_complete CHECK (status NOT IN ('approved','submitted','processing','completed') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
        CONSTRAINT ck_payouts_period_order CHECK (period_end IS NULL OR period_start IS NULL OR period_end >= period_start)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payouts_payout_reference ON payouts (payout_reference)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payouts_provider_reference ON payouts (provider, provider_reference) WHERE provider_reference IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payouts_account_status ON payouts (payout_account_id, status)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payouts_open ON payouts (status, created_at) WHERE status IN ('draft','approved','submitted','processing')
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payouts_requested_by_fk ON payouts (requested_by)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payouts_approved_by_fk ON payouts (approved_by)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payouts_updated_at BEFORE UPDATE ON payouts FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payouts_no_delete BEFORE DELETE ON payouts FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE payouts IS 'TRANSACTIONAL: Payout requests with maker-checker approval.'
    `);
    await queryRunner.query(`
      CREATE TABLE payout_items (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        payout_id UUID NOT NULL,
        driver_earning_id UUID,
        fleet_partner_earning_id UUID,
        amount_minor BIGINT NOT NULL,
        status TEXT NOT NULL DEFAULT 'included',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_payout_items PRIMARY KEY (id),
        CONSTRAINT fk_payout_items_payout_id FOREIGN KEY (payout_id) REFERENCES payouts (id) ON DELETE RESTRICT,
        CONSTRAINT fk_payout_items_driver_earning_id FOREIGN KEY (driver_earning_id) REFERENCES driver_earnings (id) ON DELETE RESTRICT,
        CONSTRAINT fk_payout_items_fleet_partner_earning_id FOREIGN KEY (fleet_partner_earning_id) REFERENCES fleet_partner_earnings (id) ON DELETE RESTRICT,
        CONSTRAINT ck_payout_items_amount_minor_pos CHECK (amount_minor > 0),
        CONSTRAINT ck_payout_items_amount_minor_fmt CHECK (amount_minor >= 0),
        CONSTRAINT ck_payout_items_status CHECK (status IN ('included', 'released')),
        CONSTRAINT ck_payout_items_one_earning CHECK (num_nonnulls(driver_earning_id, fleet_partner_earning_id) = 1)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payout_items_driver_earning_once ON payout_items (driver_earning_id) WHERE driver_earning_id IS NOT NULL AND status = 'included'
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payout_items_partner_earning_once ON payout_items (fleet_partner_earning_id) WHERE fleet_partner_earning_id IS NOT NULL AND status = 'included'
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payout_items_payout ON payout_items (payout_id)
    `);
    await queryRunner.query(`
      COMMENT ON TABLE payout_items IS 'ASSOCIATION: Earnings included in a payout. An earning can be in at most one included payout.'
    `);
    await queryRunner.query(`
      CREATE TABLE payout_transactions (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        payout_id UUID NOT NULL,
        direction TEXT NOT NULL DEFAULT 'outbound',
        amount_minor BIGINT NOT NULL,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        status TEXT NOT NULL DEFAULT 'pending',
        provider VARCHAR(40) NOT NULL,
        provider_transaction_id VARCHAR(100),
        utr VARCHAR(50),
        failure_reason TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_payout_transactions PRIMARY KEY (id),
        CONSTRAINT fk_payout_transactions_payout_id FOREIGN KEY (payout_id) REFERENCES payouts (id) ON DELETE RESTRICT,
        CONSTRAINT ck_payout_transactions_direction CHECK (direction IN ('outbound')),
        CONSTRAINT ck_payout_transactions_amount_minor_pos CHECK (amount_minor > 0),
        CONSTRAINT ck_payout_transactions_amount_minor_fmt CHECK (amount_minor >= 0),
        CONSTRAINT ck_payout_transactions_currency_fmt CHECK (currency ~ '^[A-Z]{3}$'),
        CONSTRAINT ck_payout_transactions_status CHECK (status IN ('pending', 'succeeded', 'failed', 'reversed')),
        CONSTRAINT ck_payout_transactions_direction_outbound CHECK (direction = 'outbound')
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payout_transactions_provider_transaction ON payout_transactions (provider, provider_transaction_id) WHERE provider_transaction_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payout_transactions_payout ON payout_transactions (payout_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payout_transactions_updated_at BEFORE UPDATE ON payout_transactions FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payout_transactions_no_delete BEFORE DELETE ON payout_transactions FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE payout_transactions IS 'TRANSACTIONAL: Provider payout executions (outbound money movement).'
    `);
    await queryRunner.query(`
      CREATE TABLE payout_status_history (
        id UUID NOT NULL DEFAULT gen_random_uuid(),
        payout_id UUID NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        actor_user_id UUID,
        reason TEXT,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_payout_status_history PRIMARY KEY (id),
        CONSTRAINT fk_payout_status_history_payout_id FOREIGN KEY (payout_id) REFERENCES payouts (id) ON DELETE RESTRICT,
        CONSTRAINT fk_payout_status_history_actor_user_id FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payout_status_history_parent_time ON payout_status_history (payout_id, occurred_at)
    `);
    await queryRunner.query(`
      CREATE INDEX ix_payout_status_history_actor_user_id_fk ON payout_status_history (actor_user_id)
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_payout_status_history_append_only BEFORE UPDATE OR DELETE ON payout_status_history FOR EACH ROW EXECUTE FUNCTION fn_forbid_mutation()
    `);
    await queryRunner.query(`
      COMMENT ON TABLE payout_status_history IS 'HISTORICAL: Append-only payout status transitions.'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS payout_status_history CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS payout_transactions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS payout_items CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS payouts CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS payout_accounts CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS financial_ledger_entries CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS fleet_partner_earnings CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS driver_earnings CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS commission_versions CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS commission_rules CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS credit_note_items CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS credit_notes CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS invoice_tax_components CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS invoice_items CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS invoices CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS invoice_sequences CASCADE
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS billing_profiles CASCADE
    `);
  }
}
