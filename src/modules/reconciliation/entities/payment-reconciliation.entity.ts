// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { PaymentReconciliationStatus } from '../enums/reconciliation.enum';
import { User } from '../../users/entities/user.entity';

/** Reconciliation runs against provider settlement reports. */
@Entity('payment_reconciliations')
export class PaymentReconciliation {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'provider', type: 'varchar', length: 40 })
  provider: string;

  @Column({ name: 'period_start', type: 'date' })
  periodStart: string;

  @Column({ name: 'period_end', type: 'date' })
  periodEnd: string;

  @Column({ name: 'status', type: 'text' })
  status: PaymentReconciliationStatus;

  @Column({ name: 'provider_total_minor', type: 'bigint', transformer: bigintTransformer, nullable: true })
  providerTotalMinor: bigint | null;

  @Column({ name: 'internal_total_minor', type: 'bigint', transformer: bigintTransformer, nullable: true })
  internalTotalMinor: bigint | null;

  @Column({ name: 'run_by', type: 'uuid', nullable: true })
  runBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'run_by', foreignKeyConstraintName: 'fk_payment_reconciliations_run_by' })
  runByRef: Relation<User> | null;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
