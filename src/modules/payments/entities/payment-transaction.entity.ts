// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { PaymentTransactionDirection, PaymentTransactionStatus, PaymentTransactionTransactionType } from '../enums/payments.enum';
import { PaymentAttempt } from './payment-attempt.entity';
import { PaymentOrder } from './payment-order.entity';

/** Money movements with explicit direction. Never deleted. */
@Entity('payment_transactions')
export class PaymentTransaction {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'payment_order_id', type: 'uuid' })
  paymentOrderId: string;

  @ManyToOne(() => PaymentOrder, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'payment_order_id', foreignKeyConstraintName: 'fk_payment_transactions_payment_order_id' })
  paymentOrder: Relation<PaymentOrder>;

  @Column({ name: 'payment_attempt_id', type: 'uuid', nullable: true })
  paymentAttemptId: string | null;

  @ManyToOne(() => PaymentAttempt, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'payment_attempt_id', foreignKeyConstraintName: 'fk_payment_transactions_payment_attempt_id' })
  paymentAttempt: Relation<PaymentAttempt> | null;

  @Column({ name: 'direction', type: 'text' })
  direction: PaymentTransactionDirection;

  @Column({ name: 'transaction_type', type: 'text' })
  transactionType: PaymentTransactionTransactionType;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'status', type: 'text' })
  status: PaymentTransactionStatus;

  @Column({ name: 'provider', type: 'varchar', length: 40 })
  provider: string;

  @Column({ name: 'provider_transaction_id', type: 'varchar', length: 100 })
  providerTransactionId: string;

  @Column({ name: 'fee_minor', type: 'bigint', transformer: bigintTransformer })
  feeMinor: bigint;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;

  @Column({ name: 'provider_metadata', type: 'jsonb' })
  providerMetadata: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
