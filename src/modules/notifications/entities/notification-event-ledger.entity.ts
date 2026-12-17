// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { NotificationEventLedgerOutcome } from '../enums/notifications.enum';
import { OutboxEvent } from '../../../infrastructure/outbox/entities/outbox-event.entity';

/** One row per outbox event handled by the notification orchestrator (idempotent processing marker, retry state for poison events). */
@Entity('notification_event_ledger')
export class NotificationEventLedger {
  @PrimaryColumn({ name: 'outbox_event_id', type: 'uuid' })
  outboxEventId: string;

  @ManyToOne(() => OutboxEvent, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'outbox_event_id', foreignKeyConstraintName: 'fk_notification_event_ledger_outbox_event_id' })
  outboxEvent: Relation<OutboxEvent>;

  @Column({ name: 'event_type', type: 'varchar', length: 150 })
  eventType: string;

  @Column({ name: 'outcome', type: 'text' })
  outcome: NotificationEventLedgerOutcome;

  @Column({ name: 'notifications_created', type: 'integer' })
  notificationsCreated: number;

  @Column({ name: 'attempts', type: 'integer' })
  attempts: number;

  @Column({ name: 'next_attempt_at', type: 'timestamptz', nullable: true })
  nextAttemptAt: Date | null;

  @Column({ name: 'last_error_code', type: 'varchar', length: 100, nullable: true })
  lastErrorCode: string | null;

  @Column({ name: 'processed_at', type: 'timestamptz', nullable: true })
  processedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
