// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { PaymentAttemptMethod, PaymentAttemptStatus } from '../enums/payments.enum';
import { PaymentOrder } from './payment-order.entity';

/** Individual attempts to pay an order (retries, method switches). */
@Entity('payment_attempts')
export class PaymentAttempt {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'payment_order_id', type: 'uuid' })
  paymentOrderId: string;

  @ManyToOne(() => PaymentOrder, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'payment_order_id', foreignKeyConstraintName: 'fk_payment_attempts_payment_order_id' })
  paymentOrder: Relation<PaymentOrder>;

  @Column({ name: 'attempt_number', type: 'integer' })
  attemptNumber: number;

  @Column({ name: 'method', type: 'text' })
  method: PaymentAttemptMethod;

  @Column({ name: 'status', type: 'text' })
  status: PaymentAttemptStatus;

  @Column({ name: 'provider', type: 'varchar', length: 40 })
  provider: string;

  @Column({ name: 'provider_payment_id', type: 'varchar', length: 100, nullable: true })
  providerPaymentId: string | null;

  @Column({ name: 'failure_code', type: 'varchar', length: 100, nullable: true })
  failureCode: string | null;

  @Column({ name: 'failure_reason', type: 'text', nullable: true })
  failureReason: string | null;

  @Column({ name: 'request_fingerprint', type: 'char', length: 64, nullable: true })
  requestFingerprint: string | null;

  @Column({ name: 'initiated_at', type: 'timestamptz' })
  initiatedAt: Date;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  @Column({ name: 'provider_metadata', type: 'jsonb' })
  providerMetadata: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
