// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn, VersionColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { TripTripStatus } from '../enums/trips.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { BookingAssignment } from '../../assignments/entities/booking-assignment.entity';

/** Trip execution aggregate, independent of booking and payment state. One per booking. */
@Entity('trips')
export class Trip {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_trips_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'current_assignment_id', type: 'uuid', nullable: true })
  currentAssignmentId: string | null;

  @ManyToOne(() => BookingAssignment, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'current_assignment_id', foreignKeyConstraintName: 'fk_trips_current_assignment_id' })
  currentAssignment: Relation<BookingAssignment> | null;

  @Column({ name: 'trip_status', type: 'text' })
  tripStatus: TripTripStatus;

  @Column({ name: 'start_pin_hash', type: 'char', length: 64, nullable: true, select: false })
  startPinHash: string | null;

  @Column({ name: 'pin_attempts', type: 'smallint' })
  pinAttempts: number;

  @Column({ name: 'pin_generation', type: 'integer' })
  pinGeneration: number;

  @Column({ name: 'pin_issued_at', type: 'timestamptz', nullable: true })
  pinIssuedAt: Date | null;

  @Column({ name: 'pin_expires_at', type: 'timestamptz', nullable: true })
  pinExpiresAt: Date | null;

  @Column({ name: 'pin_verified_at', type: 'timestamptz', nullable: true })
  pinVerifiedAt: Date | null;

  @Column({ name: 'scheduled_start_at', type: 'timestamptz' })
  scheduledStartAt: Date;

  @Column({ name: 'scheduled_end_at', type: 'timestamptz' })
  scheduledEndAt: Date;

  @Column({ name: 'arrived_at', type: 'timestamptz', nullable: true })
  arrivedAt: Date | null;

  @Column({ name: 'started_at', type: 'timestamptz', nullable: true })
  startedAt: Date | null;

  @Column({ name: 'ended_at', type: 'timestamptz', nullable: true })
  endedAt: Date | null;

  @Column({ name: 'odometer_start_km', type: 'numeric', precision: 10, scale: 1, nullable: true })
  odometerStartKm: string | null;

  @Column({ name: 'odometer_end_km', type: 'numeric', precision: 10, scale: 1, nullable: true })
  odometerEndKm: string | null;

  @Column({ name: 'gps_distance_km', type: 'numeric', precision: 9, scale: 2, nullable: true })
  gpsDistanceKm: string | null;

  @Column({ name: 'actual_distance_km', type: 'numeric', precision: 9, scale: 2, nullable: true })
  actualDistanceKm: string | null;

  @Column({ name: 'actual_duration_minutes', type: 'integer', nullable: true })
  actualDurationMinutes: number | null;

  @Column({ name: 'waiting_minutes', type: 'integer' })
  waitingMinutes: number;

  @Column({ name: 'cancel_reason', type: 'text', nullable: true })
  cancelReason: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @VersionColumn({ name: 'version' })
  version: number;
}
