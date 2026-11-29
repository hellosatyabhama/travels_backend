// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn, VersionColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { PaymentOrderPurpose, PaymentOrderStatus } from '../enums/payments.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { BookingChangeRequest } from '../../booking-changes/entities/booking-change-request.entity';
import { User } from '../../users/entities/user.entity';

/** Provider-agnostic payment intent for a booking (or change request). */
@Entity('payment_orders')
export class PaymentOrder {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_payment_orders_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'change_request_id', type: 'uuid', nullable: true })
  changeRequestId: string | null;

  @ManyToOne(() => BookingChangeRequest, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'change_request_id', foreignKeyConstraintName: 'fk_payment_orders_change_request_id' })
  changeRequest: Relation<BookingChangeRequest> | null;

  @Column({ name: 'purpose', type: 'text' })
  purpose: PaymentOrderPurpose;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @Column({ name: 'currency', type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'status', type: 'text' })
  status: PaymentOrderStatus;

  @Column({ name: 'provider', type: 'varchar', length: 40 })
  provider: string;

  @Column({ name: 'provider_order_id', type: 'varchar', length: 100, nullable: true })
  providerOrderId: string | null;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'created_by', foreignKeyConstraintName: 'fk_payment_orders_created_by' })
  createdByRef: Relation<User> | null;

  @Column({ name: 'provider_metadata', type: 'jsonb' })
  providerMetadata: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @VersionColumn({ name: 'version' })
  version: number;
}
