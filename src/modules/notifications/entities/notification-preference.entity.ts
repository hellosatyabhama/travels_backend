// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { NotificationPreferenceChannel } from '../enums/notifications.enum';
import { User } from '../../users/entities/user.entity';

/** Per-user channel preferences by event category. */
@Entity('notification_preferences')
export class NotificationPreference {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_notification_preferences_user_id' })
  user: Relation<User>;

  @Column({ name: 'event_category', type: 'varchar', length: 60 })
  eventCategory: string;

  @Column({ name: 'channel', type: 'text' })
  channel: NotificationPreferenceChannel;

  @Column({ name: 'is_enabled', type: 'boolean' })
  isEnabled: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
