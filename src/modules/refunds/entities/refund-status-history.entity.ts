// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { RefundStatusHistoryActorType } from '../enums/refunds.enum';
import { Refund } from './refund.entity';
import { User } from '../../users/entities/user.entity';

/** Append-only refund status transitions. */
@Entity('refund_status_history')
export class RefundStatusHistory {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'refund_id', type: 'uuid' })
  refundId: string;

  @ManyToOne(() => Refund, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'refund_id', foreignKeyConstraintName: 'fk_refund_status_history_refund_id' })
  refund: Relation<Refund>;

  @Column({ name: 'from_status', type: 'text', nullable: true })
  fromStatus: string | null;

  @Column({ name: 'to_status', type: 'text' })
  toStatus: string;

  @Column({ name: 'actor_type', type: 'text' })
  actorType: RefundStatusHistoryActorType;

  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true })
  actorUserId: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'actor_user_id', foreignKeyConstraintName: 'fk_refund_status_history_actor_user_id' })
  actorUser: Relation<User> | null;

  @Column({ name: 'reason', type: 'text', nullable: true })
  reason: string | null;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;
}
