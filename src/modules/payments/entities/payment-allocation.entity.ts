// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { PaymentAllocationAllocationType } from '../enums/payments.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { PaymentTransaction } from './payment-transaction.entity';

/** Allocation of a captured payment to a booking. One allocation per transaction makes duplicate callbacks harmless (AC-05). */
@Entity('payment_allocations')
export class PaymentAllocation {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'payment_transaction_id', type: 'uuid' })
  paymentTransactionId: string;

  @ManyToOne(() => PaymentTransaction, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'payment_transaction_id', foreignKeyConstraintName: 'fk_payment_allocations_payment_transaction_id' })
  paymentTransaction: Relation<PaymentTransaction>;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_payment_allocations_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'allocation_type', type: 'text' })
  allocationType: PaymentAllocationAllocationType;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @Column({ name: 'allocated_at', type: 'timestamptz' })
  allocatedAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
