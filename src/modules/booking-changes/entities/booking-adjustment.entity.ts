// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { BookingAdjustmentAdjustmentType } from '../enums/booking-changes.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { BookingChangeRequest } from './booking-change-request.entity';
import { User } from '../../users/entities/user.entity';

/** Signed monetary adjustments layered on top of the immutable booking snapshot. */
@Entity('booking_adjustments')
export class BookingAdjustment {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_booking_adjustments_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'change_request_id', type: 'uuid', nullable: true })
  changeRequestId: string | null;

  @ManyToOne(() => BookingChangeRequest, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'change_request_id', foreignKeyConstraintName: 'fk_booking_adjustments_change_request_id' })
  changeRequest: Relation<BookingChangeRequest> | null;

  @Column({ name: 'adjustment_type', type: 'text' })
  adjustmentType: BookingAdjustmentAdjustmentType;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'reason', type: 'text' })
  reason: string;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'created_by', foreignKeyConstraintName: 'fk_booking_adjustments_created_by' })
  createdByRef: Relation<User> | null;

  @Column({ name: 'approved_by', type: 'uuid', nullable: true })
  approvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'approved_by', foreignKeyConstraintName: 'fk_booking_adjustments_approved_by' })
  approvedByRef: Relation<User> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
