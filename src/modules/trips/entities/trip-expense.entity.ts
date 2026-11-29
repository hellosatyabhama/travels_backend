// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { TripExpenseExpenseType, TripExpenseStatus } from '../enums/trips.enum';
import { StoredFile } from '../../uploads/entities/stored-file.entity';
import { Trip } from './trip.entity';
import { User } from '../../users/entities/user.entity';

/** Additional charges recorded during a trip (tolls, parking, permits, waiting ...). */
@Entity('trip_expenses')
export class TripExpense {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'trip_id', type: 'uuid' })
  tripId: string;

  @ManyToOne(() => Trip, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'trip_id', foreignKeyConstraintName: 'fk_trip_expenses_trip_id' })
  trip: Relation<Trip>;

  @Column({ name: 'expense_type', type: 'text' })
  expenseType: TripExpenseExpenseType;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'receipt_file_id', type: 'uuid', nullable: true })
  receiptFileId: string | null;

  @ManyToOne(() => StoredFile, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'receipt_file_id', foreignKeyConstraintName: 'fk_trip_expenses_receipt_file_id' })
  receiptFile: Relation<StoredFile> | null;

  @Column({ name: 'status', type: 'text' })
  status: TripExpenseStatus;

  @Column({ name: 'added_by', type: 'uuid' })
  addedBy: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'added_by', foreignKeyConstraintName: 'fk_trip_expenses_added_by' })
  addedByRef: Relation<User>;

  @Column({ name: 'approved_by', type: 'uuid', nullable: true })
  approvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'approved_by', foreignKeyConstraintName: 'fk_trip_expenses_approved_by' })
  approvedByRef: Relation<User> | null;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @Column({ name: 'notes', type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
