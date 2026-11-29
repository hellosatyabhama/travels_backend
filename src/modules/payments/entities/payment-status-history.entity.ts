// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { PaymentStatusHistoryActorType } from '../enums/payments.enum';
import { PaymentOrder } from './payment-order.entity';
import { User } from '../../users/entities/user.entity';

/** Append-only payment order status transitions. */
@Entity('payment_status_history')
export class PaymentStatusHistory {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'payment_order_id', type: 'uuid' })
  paymentOrderId: string;

  @ManyToOne(() => PaymentOrder, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'payment_order_id', foreignKeyConstraintName: 'fk_payment_status_history_payment_order_id' })
  paymentOrder: Relation<PaymentOrder>;

  @Column({ name: 'from_status', type: 'text', nullable: true })
  fromStatus: string | null;

  @Column({ name: 'to_status', type: 'text' })
  toStatus: string;

  @Column({ name: 'actor_type', type: 'text' })
  actorType: PaymentStatusHistoryActorType;

  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true })
  actorUserId: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'actor_user_id', foreignKeyConstraintName: 'fk_payment_status_history_actor_user_id' })
  actorUser: Relation<User> | null;

  @Column({ name: 'reason', type: 'text', nullable: true })
  reason: string | null;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;
}
