// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { FinancialReconciliationRunRunType, FinancialReconciliationRunStatus } from '../enums/reconciliation.enum';
import { User } from '../../users/entities/user.entity';

/** Read-only financial reconciliation runs. A run records what was checked and which exceptions it raised; it never changes financial records. */
@Entity('financial_reconciliation_runs')
export class FinancialReconciliationRun {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'run_type', type: 'text' })
  runType: FinancialReconciliationRunRunType;

  @Column({ name: 'status', type: 'text' })
  status: FinancialReconciliationRunStatus;

  @Column({ name: 'started_by', type: 'uuid' })
  startedBy: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'started_by', foreignKeyConstraintName: 'fk_financial_reconciliation_runs_started_by' })
  startedByRef: Relation<User>;

  @Column({ name: 'checks_run', type: 'integer' })
  checksRun: number;

  @Column({ name: 'exceptions_raised', type: 'integer' })
  exceptionsRaised: number;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  @Column({ name: 'summary', type: 'jsonb' })
  summary: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
