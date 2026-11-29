// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import { Trip } from './trip.entity';
import { User } from '../../users/entities/user.entity';

/** Final trip outcome. Unique per trip; completion idempotency key prevents duplicate completion. */
@Entity('trip_completion_records')
export class TripCompletionRecord {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'trip_id', type: 'uuid' })
  tripId: string;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_trip_completion_records_trip_id' })
  trip: Relation<Trip>;

  @Column({ name: 'completed_by', type: 'uuid' })
  completedBy: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'completed_by', foreignKeyConstraintName: 'fk_trip_completion_records_completed_by' })
  completedByRef: Relation<User>;

  @Column({ name: 'completed_at', type: 'timestamptz' })
  completedAt: Date;

  @Column({ name: 'final_distance_km', type: 'numeric', precision: 9, scale: 2 })
  finalDistanceKm: string;

  @Column({ name: 'final_duration_minutes', type: 'integer' })
  finalDurationMinutes: number;

  @Column({ name: 'bill_version', type: 'integer' })
  billVersion: number;

  @Column({ name: 'final_fare_minor', type: 'bigint', transformer: bigintTransformer })
  finalFareMinor: bigint;

  @Column({ name: 'extra_charges_minor', type: 'bigint', transformer: bigintTransformer })
  extraChargesMinor: bigint;

  @Column({ name: 'cash_collected_minor', type: 'bigint', transformer: bigintTransformer })
  cashCollectedMinor: bigint;

  @Column({ name: 'cash_receipt_reference', type: 'varchar', length: 100, nullable: true })
  cashReceiptReference: string | null;

  @Column({ name: 'completion_idempotency_key', type: 'varchar', length: 200 })
  completionIdempotencyKey: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
