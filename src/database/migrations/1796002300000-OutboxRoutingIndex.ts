import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 10.19: the dispatcher now publishes only event types that a registered consumer declares
 * (WHERE event_type = ANY(routed) ORDER BY created_at). Events without a consumer stay `pending` by design, so the
 * existing idx_outbox_pending (available_at, created_at) would make every poll walk that whole backlog. This partial
 * index lets the planner jump straight to the routed types. Not part of the generated spec (outbox_events is
 * infrastructure created by CreateOutboxEvents).
 */
export class OutboxRoutingIndex1796002300000 implements MigrationInterface {
  name = 'OutboxRoutingIndex1796002300000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE INDEX idx_outbox_pending_type ON outbox_events (event_type, created_at) WHERE status = 'pending'`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX idx_outbox_pending_type`);
  }
}
