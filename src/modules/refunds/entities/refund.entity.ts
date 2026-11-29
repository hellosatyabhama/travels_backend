// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn, VersionColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { RefundStatus } from '../enums/refunds.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { BookingCancellation } from '../../cancellations/entities/booking-cancellation.entity';
import { BookingChangeRequest } from '../../booking-changes/entities/booking-change-request.entity';
import { PaymentTransaction } from '../../payments/entities/payment-transaction.entity';
import { User } from '../../users/entities/user.entity';

/** Refund requests against a captured transaction; over-refund is blocked by a locking trigger. */
@Entity('refunds')
export class Refund {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_refunds_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'payment_transaction_id', type: 'uuid' })
  paymentTransactionId: string;

  @ManyToOne(() => PaymentTransaction, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'payment_transaction_id', foreignKeyConstraintName: 'fk_refunds_payment_transaction_id' })
  paymentTransaction: Relation<PaymentTransaction>;

  @Column({ name: 'cancellation_id', type: 'uuid', nullable: true })
  cancellationId: string | null;

  @ManyToOne(() => BookingCancellation, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'cancellation_id', foreignKeyConstraintName: 'fk_refunds_cancellation_id' })
  cancellation: Relation<BookingCancellation> | null;

  @Column({ name: 'change_request_id', type: 'uuid', nullable: true })
  changeRequestId: string | null;

  @ManyToOne(() => BookingChangeRequest, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'change_request_id', foreignKeyConstraintName: 'fk_refunds_change_request_id' })
  changeRequest: Relation<BookingChangeRequest> | null;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'reason', type: 'text' })
  reason: string;

  @Column({ name: 'status', type: 'text' })
  status: RefundStatus;

  @Column({ name: 'requested_by', type: 'uuid', nullable: true })
  requestedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'requested_by', foreignKeyConstraintName: 'fk_refunds_requested_by' })
  requestedByRef: Relation<User> | null;

  @Column({ name: 'approved_by', type: 'uuid', nullable: true })
  approvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'approved_by', foreignKeyConstraintName: 'fk_refunds_approved_by' })
  approvedByRef: Relation<User> | null;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @Column({ name: 'attempts', type: 'integer' })
  attempts: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @VersionColumn({ name: 'version' })
  version: number;
}
