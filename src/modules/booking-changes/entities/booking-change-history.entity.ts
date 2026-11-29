// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { BookingChangeHistoryActorType } from '../enums/booking-changes.enum';
import { BookingChangeRequest } from './booking-change-request.entity';
import { User } from '../../users/entities/user.entity';

/** Append-only lifecycle of change requests. */
@Entity('booking_change_history')
export class BookingChangeHistory {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'change_request_id', type: 'uuid' })
  changeRequestId: string;

  @ManyToOne(() => BookingChangeRequest, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'change_request_id', foreignKeyConstraintName: 'fk_booking_change_history_change_request_id' })
  changeRequest: Relation<BookingChangeRequest>;

  @Column({ name: 'from_status', type: 'text', nullable: true })
  fromStatus: string | null;

  @Column({ name: 'to_status', type: 'text' })
  toStatus: string;

  @Column({ name: 'actor_type', type: 'text' })
  actorType: BookingChangeHistoryActorType;

  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true })
  actorUserId: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'actor_user_id', foreignKeyConstraintName: 'fk_booking_change_history_actor_user_id' })
  actorUser: Relation<User> | null;

  @Column({ name: 'reason', type: 'text', nullable: true })
  reason: string | null;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;
}
