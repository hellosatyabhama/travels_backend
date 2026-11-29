// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn, VersionColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { BookingChangeRequestChangeType, BookingChangeRequestRequestedByType, BookingChangeRequestStatus } from '../enums/booking-changes.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { Quote } from '../../quotes/entities/quote.entity';
import { User } from '../../users/entities/user.entity';

/** Customer/staff change requests. The original booking and reservation stay valid until the change is applied. */
@Entity('booking_change_requests')
export class BookingChangeRequest {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_booking_change_requests_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'requested_by', type: 'uuid' })
  requestedBy: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'requested_by', foreignKeyConstraintName: 'fk_booking_change_requests_requested_by' })
  requestedByRef: Relation<User>;

  @Column({ name: 'requested_by_type', type: 'text' })
  requestedByType: BookingChangeRequestRequestedByType;

  @Column({ name: 'change_type', type: 'text' })
  changeType: BookingChangeRequestChangeType;

  @Column({ name: 'status', type: 'text' })
  status: BookingChangeRequestStatus;

  @Column({ name: 'new_quote_id', type: 'uuid', nullable: true })
  newQuoteId: string | null;

  @ManyToOne(() => Quote, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'new_quote_id', foreignKeyConstraintName: 'fk_booking_change_requests_new_quote_id' })
  newQuote: Relation<Quote> | null;

  @Column({ name: 'requires_approval', type: 'boolean' })
  requiresApproval: boolean;

  @Column({ name: 'approved_by', type: 'uuid', nullable: true })
  approvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'approved_by', foreignKeyConstraintName: 'fk_booking_change_requests_approved_by' })
  approvedByRef: Relation<User> | null;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason: string | null;

  @Column({ name: 'price_difference_minor', type: 'bigint', transformer: bigintTransformer })
  priceDifferenceMinor: bigint;

  @Column({ name: 'amount_due_minor', type: 'bigint', transformer: bigintTransformer })
  amountDueMinor: bigint;

  @Column({ name: 'refund_due_minor', type: 'bigint', transformer: bigintTransformer })
  refundDueMinor: bigint;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ name: 'applied_at', type: 'timestamptz', nullable: true })
  appliedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @VersionColumn({ name: 'version' })
  version: number;
}
