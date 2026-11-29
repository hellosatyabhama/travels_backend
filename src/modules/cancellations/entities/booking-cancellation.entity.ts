// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { BookingCancellationCancelledByType, BookingCancellationReasonCode, BookingCancellationRefundEligibility, BookingCancellationStatus } from '../enums/cancellations.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { PolicyVersion } from '../../policies/entities/policy-version.entity';
import { User } from '../../users/entities/user.entity';

/** One cancellation per booking with policy version, fee and refund eligibility. */
@Entity('booking_cancellations')
export class BookingCancellation {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_booking_cancellations_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'reason_code', type: 'text' })
  reasonCode: BookingCancellationReasonCode;

  @Column({ name: 'reason_detail', type: 'text', nullable: true })
  reasonDetail: string | null;

  @Column({ name: 'cancelled_by', type: 'uuid', nullable: true })
  cancelledBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'cancelled_by', foreignKeyConstraintName: 'fk_booking_cancellations_cancelled_by' })
  cancelledByRef: Relation<User> | null;

  @Column({ name: 'cancelled_by_type', type: 'text' })
  cancelledByType: BookingCancellationCancelledByType;

  @Column({ name: 'policy_version_id', type: 'uuid' })
  policyVersionId: string;

  @ManyToOne(() => PolicyVersion, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'policy_version_id', foreignKeyConstraintName: 'fk_booking_cancellations_policy_version_id' })
  policyVersion: Relation<PolicyVersion>;

  @Column({ name: 'hours_before_pickup', type: 'numeric', precision: 9, scale: 2 })
  hoursBeforePickup: string;

  @Column({ name: 'charge_minor', type: 'bigint', transformer: bigintTransformer })
  chargeMinor: bigint;

  @Column({ name: 'refundable_minor', type: 'bigint', transformer: bigintTransformer })
  refundableMinor: bigint;

  @Column({ name: 'refund_eligibility', type: 'text' })
  refundEligibility: BookingCancellationRefundEligibility;

  @Column({ name: 'status', type: 'text' })
  status: BookingCancellationStatus;

  @Column({ name: 'requires_approval', type: 'boolean' })
  requiresApproval: boolean;

  @Column({ name: 'approved_by', type: 'uuid', nullable: true })
  approvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'approved_by', foreignKeyConstraintName: 'fk_booking_cancellations_approved_by' })
  approvedByRef: Relation<User> | null;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @Column({ name: 'cancelled_at', type: 'timestamptz' })
  cancelledAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
