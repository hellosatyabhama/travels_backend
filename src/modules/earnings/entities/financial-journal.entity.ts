// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { FinancialJournalClassification } from '../enums/earnings.enum';
import { User } from '../../users/entities/user.entity';

/** Journal headers of the financial ledger: one row per atomic posting, with its source, idempotency reference and optional reversal link. Lines are financial_ledger_entries. */
@Entity('financial_journals')
export class FinancialJournal {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'journal_ref', type: 'varchar', length: 30 })
  journalRef: string;

  @Column({ name: 'classification', type: 'text' })
  classification: FinancialJournalClassification;

  @Column({ name: 'source_type', type: 'varchar', length: 40 })
  sourceType: string;

  @Column({ name: 'source_id', type: 'uuid' })
  sourceId: string;

  @Column({ name: 'source_event_ref', type: 'varchar', length: 120, nullable: true })
  sourceEventRef: string | null;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'effective_at', type: 'timestamptz' })
  effectiveAt: Date;

  @Column({ name: 'recorded_at', type: 'timestamptz' })
  recordedAt: Date;

  @Column({ name: 'tx_id', type: 'bigint', transformer: bigintTransformer })
  txId: bigint;

  @Column({ name: 'reversal_of_journal_id', type: 'uuid', nullable: true })
  reversalOfJournalId: string | null;

  @ManyToOne(() => FinancialJournal, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'reversal_of_journal_id', foreignKeyConstraintName: 'fk_financial_journals_reversal_of_journal_id' })
  reversalOfJournal: Relation<FinancialJournal> | null;

  @Column({ name: 'idempotency_key', type: 'varchar', length: 200 })
  idempotencyKey: string;

  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true })
  actorUserId: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'actor_user_id', foreignKeyConstraintName: 'fk_financial_journals_actor_user_id' })
  actorUser: Relation<User> | null;

  @Column({ name: 'metadata', type: 'jsonb' })
  metadata: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
