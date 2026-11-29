// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { NotificationEventEventType } from '../enums/notifications.enum';
import { Notification } from './notification.entity';

/** Append-only lifecycle events of a notification (queued, delivered, opened ...). */
@Entity('notification_events')
export class NotificationEvent {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'notification_id', type: 'uuid' })
  notificationId: string;

  @ManyToOne(() => Notification, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'notification_id', foreignKeyConstraintName: 'fk_notification_events_notification_id' })
  notification: Relation<Notification>;

  @Column({ name: 'event_type', type: 'text' })
  eventType: NotificationEventEventType;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;

  @Column({ name: 'metadata', type: 'jsonb' })
  metadata: Record<string, unknown>;
}
