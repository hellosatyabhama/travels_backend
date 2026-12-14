// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { ReconciliationItemMatchStatus } from '../enums/reconciliation.enum';
import { PaymentReconciliation } from './payment-reconciliation.entity';
import { PaymentTransaction } from '../../payments/entities/payment-transaction.entity';
import { RefundTransaction } from '../../refunds/entities/refund-transaction.entity';
import { User } from '../../users/entities/user.entity';

/** Per-reference reconciliation outcomes. */
@Entity('reconciliation_items')
export class ReconciliationItem {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'reconciliation_id', type: 'uuid' })
  reconciliationId: string;

  @ManyToOne(() => PaymentReconciliation, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'reconciliation_id', foreignKeyConstraintName: 'fk_reconciliation_items_reconciliation_id' })
  reconciliation: Relation<PaymentReconciliation>;

  @Column({ name: 'payment_transaction_id', type: 'uuid', nullable: true })
  paymentTransactionId: string | null;

  @ManyToOne(() => PaymentTransaction, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'payment_transaction_id', foreignKeyConstraintName: 'fk_reconciliation_items_payment_transaction_id' })
  paymentTransaction: Relation<PaymentTransaction> | null;

  @Column({ name: 'refund_transaction_id', type: 'uuid', nullable: true })
  refundTransactionId: string | null;

  @ManyToOne(() => RefundTransaction, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'refund_transaction_id', foreignKeyConstraintName: 'fk_reconciliation_items_refund_transaction_id' })
  refundTransaction: Relation<RefundTransaction> | null;

  @Column({ name: 'provider_reference', type: 'varchar', length: 100 })
  providerReference: string;

  @Column({ name: 'provider_amount_minor', type: 'bigint', transformer: bigintTransformer, nullable: true })
  providerAmountMinor: bigint | null;

  @Column({ name: 'internal_amount_minor', type: 'bigint', transformer: bigintTransformer, nullable: true })
  internalAmountMinor: bigint | null;

  @Column({ name: 'match_status', type: 'text' })
  matchStatus: ReconciliationItemMatchStatus;

  @Column({ name: 'resolved_by', type: 'uuid', nullable: true })
  resolvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'resolved_by', foreignKeyConstraintName: 'fk_reconciliation_items_resolved_by' })
  resolvedByRef: Relation<User> | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @Column({ name: 'notes', type: 'text', nullable: true })
  notes: string | null;

  @Column({ name: 'reason_code', type: 'varchar', length: 60, nullable: true })
  reasonCode: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
