// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { BookingPolicySnapshotPolicyType } from '../enums/bookings.enum';
import { Booking } from './booking.entity';
import { PolicyVersion } from '../../policies/entities/policy-version.entity';
import { User } from '../../users/entities/user.entity';

/** Policy rules exactly as accepted by the customer at booking time. */
@Entity('booking_policy_snapshots')
export class BookingPolicySnapshot {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_booking_policy_snapshots_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'policy_version_id', type: 'uuid' })
  policyVersionId: string;

  @ManyToOne(() => PolicyVersion, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'policy_version_id', foreignKeyConstraintName: 'fk_booking_policy_snapshots_policy_version_id' })
  policyVersion: Relation<PolicyVersion>;

  @Column({ name: 'policy_type', type: 'text' })
  policyType: BookingPolicySnapshotPolicyType;

  @Column({ name: 'snapshot', type: 'jsonb' })
  snapshot: Record<string, unknown>;

  @Column({ name: 'accepted_at', type: 'timestamptz' })
  acceptedAt: Date;

  @Column({ name: 'accepted_by', type: 'uuid', nullable: true })
  acceptedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'accepted_by', foreignKeyConstraintName: 'fk_booking_policy_snapshots_accepted_by' })
  acceptedByRef: Relation<User> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
