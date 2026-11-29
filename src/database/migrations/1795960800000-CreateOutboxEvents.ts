import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateOutboxEvents1795960800000
  implements MigrationInterface
{
  name = 'CreateOutboxEvents1795960800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE outbox_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        event_type VARCHAR(150) NOT NULL,
        aggregate_type VARCHAR(100) NOT NULL,
        aggregate_id VARCHAR(150) NOT NULL,
        payload JSONB NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        published_at TIMESTAMPTZ,
        last_error TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

        CONSTRAINT chk_outbox_status
          CHECK (status IN ('pending', 'published', 'failed')),

        CONSTRAINT chk_outbox_attempts
          CHECK (attempts >= 0)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX idx_outbox_pending
      ON outbox_events (available_at, created_at)
      WHERE status = 'pending'
    `);

    await queryRunner.query(`
      CREATE INDEX idx_outbox_aggregate
      ON outbox_events (aggregate_type, aggregate_id)
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE outbox_events');
  }
}