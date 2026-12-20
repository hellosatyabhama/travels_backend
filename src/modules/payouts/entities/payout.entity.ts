// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn, VersionColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { PayoutStatus } from '../enums/payouts.enum';
import { FinancialJournal } from '../../earnings/entities/financial-journal.entity';
import { PayoutAccount } from './payout-account.entity';
import { Settlement } from './settlement.entity';
import { User } from '../../users/entities/user.entity';

/** Payout requests with maker-checker approval. */
@Entity('payouts')
export class Payout {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'payout_reference', type: 'varchar', length: 30 })
  payoutReference: string;

  @Column({ name: 'payout_account_id', type: 'uuid' })
  payoutAccountId: string;

  @ManyToOne(() => PayoutAccount, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'payout_account_id', foreignKeyConstraintName: 'fk_payouts_payout_account_id' })
  payoutAccount: Relation<PayoutAccount>;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'status', type: 'text' })
  status: PayoutStatus;

  @Column({ name: 'period_start', type: 'date', nullable: true })
  periodStart: string | null;

  @Column({ name: 'period_end', type: 'date', nullable: true })
  periodEnd: string | null;

  @Column({ name: 'requested_by', type: 'uuid' })
  requestedBy: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'requested_by', foreignKeyConstraintName: 'fk_payouts_requested_by' })
  requestedByRef: Relation<User>;

  @Column({ name: 'approved_by', type: 'uuid', nullable: true })
  approvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'approved_by', foreignKeyConstraintName: 'fk_payouts_approved_by' })
  approvedByRef: Relation<User> | null;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @Column({ name: 'provider', type: 'varchar', length: 40, nullable: true })
  provider: string | null;

  @Column({ name: 'provider_reference', type: 'varchar', length: 100, nullable: true })
  providerReference: string | null;

  @Column({ name: 'failure_reason', type: 'text', nullable: true })
  failureReason: string | null;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  @Column({ name: 'settlement_id', type: 'uuid', nullable: true })
  settlementId: string | null;

  @ManyToOne(() => Settlement, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'settlement_id', foreignKeyConstraintName: 'fk_payouts_settlement_id' })
  settlement: Relation<Settlement> | null;

  @Column({ name: 'destination_snapshot', type: 'jsonb' })
  destinationSnapshot: Record<string, unknown>;

  @Column({ name: 'idempotency_key', type: 'varchar', length: 200, nullable: true })
  idempotencyKey: string | null;

  @Column({ name: 'attempt_count', type: 'integer' })
  attemptCount: number;

  @Column({ name: 'locked_until', type: 'timestamptz', nullable: true })
  lockedUntil: Date | null;

  @Column({ name: 'unknown_since', type: 'timestamptz', nullable: true })
  unknownSince: Date | null;

  @Column({ name: 'reviewed_by', type: 'uuid', nullable: true })
  reviewedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'reviewed_by', foreignKeyConstraintName: 'fk_payouts_reviewed_by' })
  reviewedByRef: Relation<User> | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @Column({ name: 'journal_id', type: 'uuid', nullable: true })
  journalId: string | null;

  @ManyToOne(() => FinancialJournal, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'journal_id', foreignKeyConstraintName: 'fk_payouts_journal_id' })
  journal: Relation<FinancialJournal> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @VersionColumn({ name: 'version' })
  version: number;
}
