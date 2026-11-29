// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { RefundTransactionDirection, RefundTransactionStatus } from '../enums/refunds.enum';
import { Refund } from './refund.entity';

/** Provider-side refund executions (outbound). */
@Entity('refund_transactions')
export class RefundTransaction {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'refund_id', type: 'uuid' })
  refundId: string;

  @ManyToOne(() => Refund, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'refund_id', foreignKeyConstraintName: 'fk_refund_transactions_refund_id' })
  refund: Relation<Refund>;

  @Column({ name: 'direction', type: 'text' })
  direction: RefundTransactionDirection;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'status', type: 'text' })
  status: RefundTransactionStatus;

  @Column({ name: 'provider', type: 'varchar', length: 40 })
  provider: string;

  @Column({ name: 'provider_refund_id', type: 'varchar', length: 100, nullable: true })
  providerRefundId: string | null;

  @Column({ name: 'attempted_at', type: 'timestamptz' })
  attemptedAt: Date;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  @Column({ name: 'failure_reason', type: 'text', nullable: true })
  failureReason: string | null;

  @Column({ name: 'provider_metadata', type: 'jsonb' })
  providerMetadata: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
