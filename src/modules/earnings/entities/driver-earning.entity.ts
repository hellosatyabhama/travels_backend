// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { DriverEarningStatus } from '../enums/earnings.enum';
import { CommissionVersion } from './commission-version.entity';
import { DriverProfile } from '../../drivers/entities/driver-profile.entity';
import { FinancialJournal } from './financial-journal.entity';
import { Trip } from '../../trips/entities/trip.entity';
import { TripCompletionRecord } from '../../trips/entities/trip-completion-record.entity';

/** Per-trip driver earning snapshot; unique per (driver, trip, bill version) so repeated completion cannot duplicate earnings. */
@Entity('driver_earnings')
export class DriverEarning {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'driver_id', type: 'uuid' })
  driverId: string;

  @ManyToOne(() => DriverProfile, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'driver_id', foreignKeyConstraintName: 'fk_driver_earnings_driver_id' })
  driver: Relation<DriverProfile>;

  @Column({ name: 'trip_id', type: 'uuid' })
  tripId: string;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_driver_earnings_trip_id' })
  trip: Relation<Trip>;

  @Column({ name: 'trip_completion_id', type: 'uuid' })
  tripCompletionId: string;

  @ManyToOne(() => TripCompletionRecord, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'trip_completion_id', foreignKeyConstraintName: 'fk_driver_earnings_trip_completion_id' })
  tripCompletion: Relation<TripCompletionRecord>;

  @Column({ name: 'commission_version_id', type: 'uuid', nullable: true })
  commissionVersionId: string | null;

  @ManyToOne(() => CommissionVersion, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'commission_version_id', foreignKeyConstraintName: 'fk_driver_earnings_commission_version_id' })
  commissionVersion: Relation<CommissionVersion> | null;

  @Column({ name: 'bill_version', type: 'integer' })
  billVersion: number;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'gross_fare_minor', type: 'bigint', transformer: bigintTransformer })
  grossFareMinor: bigint;

  @Column({ name: 'commission_minor', type: 'bigint', transformer: bigintTransformer })
  commissionMinor: bigint;

  @Column({ name: 'adjustments_minor', type: 'bigint', transformer: bigintTransformer })
  adjustmentsMinor: bigint;

  @Column({ name: 'net_earning_minor', type: 'bigint', transformer: bigintTransformer })
  netEarningMinor: bigint;

  @Column({ name: 'cash_collected_minor', type: 'bigint', transformer: bigintTransformer })
  cashCollectedMinor: bigint;

  @Column({ name: 'status', type: 'text' })
  status: DriverEarningStatus;

  @Column({ name: 'earned_at', type: 'timestamptz' })
  earnedAt: Date;

  @Column({ name: 'policy_snapshot', type: 'jsonb' })
  policySnapshot: Record<string, unknown>;

  @Column({ name: 'beneficiary_snapshot', type: 'jsonb' })
  beneficiarySnapshot: Record<string, unknown>;

  @Column({ name: 'journal_id', type: 'uuid', nullable: true })
  journalId: string | null;

  @ManyToOne(() => FinancialJournal, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'journal_id', foreignKeyConstraintName: 'fk_driver_earnings_journal_id' })
  journal: Relation<FinancialJournal> | null;

  @Column({ name: 'reversal_journal_id', type: 'uuid', nullable: true })
  reversalJournalId: string | null;

  @ManyToOne(() => FinancialJournal, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'reversal_journal_id', foreignKeyConstraintName: 'fk_driver_earnings_reversal_journal_id' })
  reversalJournal: Relation<FinancialJournal> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
