import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 14 alignment (forward-only; the applied PaymentsIntegrity migration is untouched). The authoritative schema specification gives every
 * currency column the same format guard; payment_exceptions was created without it. Existing rows are checked by the constraint itself.
 */
export class PaymentExceptionCurrencyCheck1796004100000 implements MigrationInterface {
  name = 'PaymentExceptionCurrencyCheck1796004100000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE payment_exceptions ADD CONSTRAINT ck_payment_exceptions_currency_fmt CHECK (currency ~ '^[A-Z]{3}$')`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE payment_exceptions DROP CONSTRAINT IF EXISTS ck_payment_exceptions_currency_fmt`);
  }
}
