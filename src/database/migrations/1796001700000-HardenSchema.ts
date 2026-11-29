import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Pre-Phase-9 hardening (hand-written; not produced by db-gen, so db:generate
 * never deletes it). Findings and rationale: docs/database/architecture-review.md
 *
 *  1. Drop 10 redundant `*_amount_minor_fmt` (>= 0) checks: each table already has
 *     a stricter `*_amount_minor_pos` (> 0) on the same column.
 *  2. Ledger balance must hold PER CURRENCY. The previous function summed all
 *     currencies together, so 100 INR debit + 100 USD credit passed.
 *  3. Drop three GiST indexes on columns never searched spatially
 *     (search_requests.pickup_location is written on every search).
 *  4. Pin search_path on every fn_* function (defence against search-path hijack).
 */
const MONEY_TABLES = [
  'payment_orders',
  'payment_transactions',
  'payment_allocations',
  'refunds',
  'refund_transactions',
  'trip_expenses',
  'financial_ledger_entries',
  'payouts',
  'payout_items',
  'payout_transactions',
];

export class HardenSchema1796001700000 implements MigrationInterface {
  name = 'HardenSchema1796001700000';

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const t of MONEY_TABLES) {
      await queryRunner.query(`ALTER TABLE ${t} DROP CONSTRAINT ck_${t}_amount_minor_fmt`);
    }

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION fn_check_journal_balance() RETURNS trigger LANGUAGE plpgsql AS $fn$
      DECLARE
        v_currency char(3);
        v_balance bigint;
      BEGIN
        SELECT currency, SUM(CASE direction WHEN 'debit' THEN amount_minor ELSE -amount_minor END)
          INTO v_currency, v_balance
          FROM financial_ledger_entries
         WHERE journal_id = NEW.journal_id
         GROUP BY currency
        HAVING SUM(CASE direction WHEN 'debit' THEN amount_minor ELSE -amount_minor END) <> 0
         LIMIT 1;
        IF FOUND THEN
          RAISE EXCEPTION 'ledger journal % is unbalanced by % %', NEW.journal_id, v_balance, v_currency
            USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NULL;
      END
      $fn$
    `);

    await queryRunner.query(`DROP INDEX gx_search_requests_pickup`);
    await queryRunner.query(`DROP INDEX gx_booking_stops_location`);
    await queryRunner.query(`DROP INDEX gx_customer_addresses_location`);

    await queryRunner.query(`
      DO $do$
      DECLARE r record;
      BEGIN
        FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                  WHERE n.nspname = 'public' AND p.proname LIKE 'fn\\_%'
        LOOP
          EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', r.sig);
        END LOOP;
      END
      $do$
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $do$
      DECLARE r record;
      BEGIN
        FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                  WHERE n.nspname = 'public' AND p.proname LIKE 'fn\\_%'
        LOOP
          EXECUTE format('ALTER FUNCTION %s RESET search_path', r.sig);
        END LOOP;
      END
      $do$
    `);

    await queryRunner.query(`CREATE INDEX gx_customer_addresses_location ON customer_addresses USING gist (location)`);
    await queryRunner.query(`CREATE INDEX gx_booking_stops_location ON booking_stops USING gist (location)`);
    await queryRunner.query(`CREATE INDEX gx_search_requests_pickup ON search_requests USING gist (pickup_location)`);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION fn_check_journal_balance() RETURNS trigger LANGUAGE plpgsql AS $fn$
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
      $fn$
    `);

    for (const t of MONEY_TABLES) {
      await queryRunner.query(`ALTER TABLE ${t} ADD CONSTRAINT ck_${t}_amount_minor_fmt CHECK (amount_minor >= 0)`);
    }
  }
}
