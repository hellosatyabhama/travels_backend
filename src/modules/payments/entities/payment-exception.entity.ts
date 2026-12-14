// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn, VersionColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { PaymentExceptionKind, PaymentExceptionResolution, PaymentExceptionStatus } from '../enums/payments.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { BookingChangeRequest } from '../../booking-changes/entities/booking-change-request.entity';
import { PaymentOrder } from './payment-order.entity';
import { PaymentTransaction } from './payment-transaction.entity';
import { User } from '../../users/entities/user.entity';

/** Phase 14: cases for money that could not be applied normally (late, excess, duplicate, mismatched or unsettled captures). Never deleted; closing needs a reason. */
@Entity('payment_exceptions')
export class PaymentException {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_payment_exceptions_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'payment_order_id', type: 'uuid', nullable: true })
  paymentOrderId: string | null;

  @ManyToOne(() => PaymentOrder, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'payment_order_id', foreignKeyConstraintName: 'fk_payment_exceptions_payment_order_id' })
  paymentOrder: Relation<PaymentOrder> | null;

  @Column({ name: 'payment_transaction_id', type: 'uuid', nullable: true })
  paymentTransactionId: string | null;

  @ManyToOne(() => PaymentTransaction, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'payment_transaction_id', foreignKeyConstraintName: 'fk_payment_exceptions_payment_transaction_id' })
  paymentTransaction: Relation<PaymentTransaction> | null;

  @Column({ name: 'change_request_id', type: 'uuid', nullable: true })
  changeRequestId: string | null;

  @ManyToOne(() => BookingChangeRequest, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'change_request_id', foreignKeyConstraintName: 'fk_payment_exceptions_change_request_id' })
  changeRequest: Relation<BookingChangeRequest> | null;

  @Column({ name: 'kind', type: 'text' })
  kind: PaymentExceptionKind;

  @Column({ name: 'status', type: 'text' })
  status: PaymentExceptionStatus;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'reason_code', type: 'varchar', length: 60 })
  reasonCode: string;

  @Column({ name: 'detail', type: 'jsonb' })
  detail: Record<string, unknown>;

  @Column({ name: 'resolution', type: 'text', nullable: true })
  resolution: PaymentExceptionResolution | null;

  @Column({ name: 'resolution_note', type: 'text', nullable: true })
  resolutionNote: string | null;

  @Column({ name: 'resolved_by', type: 'uuid', nullable: true })
  resolvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'resolved_by', foreignKeyConstraintName: 'fk_payment_exceptions_resolved_by' })
  resolvedByRef: Relation<User> | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @VersionColumn({ name: 'version' })
  version: number;
}
