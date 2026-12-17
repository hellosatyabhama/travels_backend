// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { NotificationChannel, NotificationClassification, NotificationStatus } from '../enums/notifications.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { NotificationTemplateVersion } from './notification-template-version.entity';
import { OutboxEvent } from '../../../infrastructure/outbox/entities/outbox-event.entity';
import { Trip } from '../../trips/entities/trip.entity';
import { User } from '../../users/entities/user.entity';

/** Notification instances per recipient and channel. dedupe_key prevents duplicate sends. */
@Entity('notifications')
export class Notification {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_notifications_user_id' })
  user: Relation<User>;

  @Column({ name: 'event_type', type: 'varchar', length: 100 })
  eventType: string;

  @Column({ name: 'channel', type: 'text' })
  channel: NotificationChannel;

  @Column({ name: 'template_version_id', type: 'uuid', nullable: true })
  templateVersionId: string | null;

  @ManyToOne(() => NotificationTemplateVersion, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'template_version_id', foreignKeyConstraintName: 'fk_notifications_template_version_id' })
  templateVersion: Relation<NotificationTemplateVersion> | null;

  @Column({ name: 'title', type: 'varchar', length: 255, nullable: true })
  title: string | null;

  @Column({ name: 'body', type: 'text' })
  body: string;

  @Column({ name: 'data', type: 'jsonb' })
  data: Record<string, unknown>;

  @Column({ name: 'status', type: 'text' })
  status: NotificationStatus;

  @Column({ name: 'scheduled_for', type: 'timestamptz', nullable: true })
  scheduledFor: Date | null;

  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true })
  sentAt: Date | null;

  @Column({ name: 'read_at', type: 'timestamptz', nullable: true })
  readAt: Date | null;

  @Column({ name: 'dedupe_key', type: 'varchar', length: 200, nullable: true })
  dedupeKey: string | null;

  @Column({ name: 'booking_id', type: 'uuid', nullable: true })
  bookingId: string | null;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_notifications_booking_id' })
  booking: Relation<Booking> | null;

  @Column({ name: 'trip_id', type: 'uuid', nullable: true })
  tripId: string | null;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_notifications_trip_id' })
  trip: Relation<Trip> | null;

  @Column({ name: 'outbox_event_id', type: 'uuid', nullable: true })
  outboxEventId: string | null;

  @ManyToOne(() => OutboxEvent, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'outbox_event_id', foreignKeyConstraintName: 'fk_notifications_outbox_event_id' })
  outboxEvent: Relation<OutboxEvent> | null;

  @Column({ name: 'managed', type: 'boolean' })
  managed: boolean;

  @Column({ name: 'classification', type: 'varchar', length: 20, nullable: true })
  classification: NotificationClassification | null;

  @Column({ name: 'category', type: 'varchar', length: 40, nullable: true })
  category: string | null;

  @Column({ name: 'locale', type: 'varchar', length: 10, nullable: true })
  locale: string | null;

  @Column({ name: 'attempt_count', type: 'integer' })
  attemptCount: number;

  @Column({ name: 'manual_retry_count', type: 'integer' })
  manualRetryCount: number;

  @Column({ name: 'next_attempt_at', type: 'timestamptz', nullable: true })
  nextAttemptAt: Date | null;

  @Column({ name: 'locked_until', type: 'timestamptz', nullable: true })
  lockedUntil: Date | null;

  @Column({ name: 'last_error_code', type: 'varchar', length: 100, nullable: true })
  lastErrorCode: string | null;

  @Column({ name: 'suppressed_reason', type: 'varchar', length: 100, nullable: true })
  suppressedReason: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
