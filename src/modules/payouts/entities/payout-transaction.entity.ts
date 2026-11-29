// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { PayoutTransactionDirection, PayoutTransactionStatus } from '../enums/payouts.enum';
import { Payout } from './payout.entity';

/** Provider payout executions (outbound money movement). */
@Entity('payout_transactions')
export class PayoutTransaction {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'payout_id', type: 'uuid' })
  payoutId: string;

  @ManyToOne(() => Payout, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'payout_id', foreignKeyConstraintName: 'fk_payout_transactions_payout_id' })
  payout: Relation<Payout>;

  @Column({ name: 'direction', type: 'text' })
  direction: PayoutTransactionDirection;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'status', type: 'text' })
  status: PayoutTransactionStatus;

  @Column({ name: 'provider', type: 'varchar', length: 40 })
  provider: string;

  @Column({ name: 'provider_transaction_id', type: 'varchar', length: 100, nullable: true })
  providerTransactionId: string | null;

  @Column({ name: 'utr', type: 'varchar', length: 50, nullable: true })
  utr: string | null;

  @Column({ name: 'failure_reason', type: 'text', nullable: true })
  failureReason: string | null;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
