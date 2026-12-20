// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn, VersionColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { FinancialExceptionExceptionType, FinancialExceptionSeverity, FinancialExceptionStatus } from '../enums/reconciliation.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { FinancialReconciliationRun } from './financial-reconciliation-run.entity';
import { Trip } from '../../trips/entities/trip.entity';
import { User } from '../../users/entities/user.entity';

/** Financial exceptions: blocked operations (missing policy or configuration) and reconciliation discrepancies. Resolved only through an authorised, audited action; records are never silently corrected. */
@Entity('financial_exceptions')
export class FinancialException {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'exception_type', type: 'text' })
  exceptionType: FinancialExceptionExceptionType;

  @Column({ name: 'severity', type: 'text' })
  severity: FinancialExceptionSeverity;

  @Column({ name: 'status', type: 'text' })
  status: FinancialExceptionStatus;

  @Column({ name: 'dedupe_key', type: 'varchar', length: 200 })
  dedupeKey: string;

  @Column({ name: 'source_type', type: 'varchar', length: 40, nullable: true })
  sourceType: string | null;

  @Column({ name: 'source_id', type: 'uuid', nullable: true })
  sourceId: string | null;

  @Column({ name: 'booking_id', type: 'uuid', nullable: true })
  bookingId: string | null;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_financial_exceptions_booking_id' })
  booking: Relation<Booking> | null;

  @Column({ name: 'trip_id', type: 'uuid', nullable: true })
  tripId: string | null;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_financial_exceptions_trip_id' })
  trip: Relation<Trip> | null;

  @Column({ name: 'reconciliation_run_id', type: 'uuid', nullable: true })
  reconciliationRunId: string | null;

  @ManyToOne(() => FinancialReconciliationRun, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'reconciliation_run_id', foreignKeyConstraintName: 'fk_financial_exceptions_reconciliation_run_id' })
  reconciliationRun: Relation<FinancialReconciliationRun> | null;

  @Column({ name: 'summary', type: 'varchar', length: 300 })
  summary: string;

  @Column({ name: 'details', type: 'jsonb' })
  details: Record<string, unknown>;

  @Column({ name: 'resolved_by', type: 'uuid', nullable: true })
  resolvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'resolved_by', foreignKeyConstraintName: 'fk_financial_exceptions_resolved_by' })
  resolvedByRef: Relation<User> | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @Column({ name: 'resolution_note', type: 'text', nullable: true })
  resolutionNote: string | null;

  @Column({ name: 'adjustment_ref', type: 'varchar', length: 100, nullable: true })
  adjustmentRef: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @VersionColumn({ name: 'version' })
  version: number;
}
