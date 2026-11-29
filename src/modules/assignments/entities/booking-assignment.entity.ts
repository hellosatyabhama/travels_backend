// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { BookingAssignmentStatus } from '../enums/assignments.enum';
import { AvailabilityBlock } from '../../availability/entities/availability-block.entity';
import { Booking } from '../../bookings/entities/booking.entity';
import { DispatchRequest } from '../../dispatch/entities/dispatch-request.entity';
import { DriverProfile } from '../../drivers/entities/driver-profile.entity';
import { User } from '../../users/entities/user.entity';
import { Vehicle } from '../../vehicles/entities/vehicle.entity';

/** Driver+vehicle assignment history per booking. Overlapping active assignments are impossible per driver and per vehicle. */
@Entity('booking_assignments')
export class BookingAssignment {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_booking_assignments_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'dispatch_request_id', type: 'uuid', nullable: true })
  dispatchRequestId: string | null;

  @ManyToOne(() => DispatchRequest, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'dispatch_request_id', foreignKeyConstraintName: 'fk_booking_assignments_dispatch_request_id' })
  dispatchRequest: Relation<DispatchRequest> | null;

  @Column({ name: 'driver_id', type: 'uuid' })
  driverId: string;

  @ManyToOne(() => DriverProfile, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'driver_id', foreignKeyConstraintName: 'fk_booking_assignments_driver_id' })
  driver: Relation<DriverProfile>;

  @Column({ name: 'vehicle_id', type: 'uuid' })
  vehicleId: string;

  @ManyToOne(() => Vehicle, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'vehicle_id', foreignKeyConstraintName: 'fk_booking_assignments_vehicle_id' })
  vehicle: Relation<Vehicle>;

  @Column({ name: 'assigned_by', type: 'uuid' })
  assignedBy: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'assigned_by', foreignKeyConstraintName: 'fk_booking_assignments_assigned_by' })
  assignedByRef: Relation<User>;

  @Column({ name: 'assigned_at', type: 'timestamptz' })
  assignedAt: Date;

  @Column({ name: 'status', type: 'text' })
  status: BookingAssignmentStatus;

  @Column({ name: 'respond_by', type: 'timestamptz', nullable: true })
  respondBy: Date | null;

  @Column({ name: 'responded_at', type: 'timestamptz', nullable: true })
  respondedAt: Date | null;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason: string | null;

  @Column({ name: 'replaced_by_assignment_id', type: 'uuid', nullable: true })
  replacedByAssignmentId: string | null;

  @ManyToOne(() => BookingAssignment, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'replaced_by_assignment_id', foreignKeyConstraintName: 'fk_booking_assignments_replaced_by_assignment_id' })
  replacedByAssignment: Relation<BookingAssignment> | null;

  @Column({ name: 'reassignment_reason', type: 'text', nullable: true })
  reassignmentReason: string | null;

  @Column({ name: 'starts_at', type: 'timestamptz' })
  startsAt: Date;

  @Column({ name: 'ends_at', type: 'timestamptz' })
  endsAt: Date;

  @Column({ name: 'period', type: 'tstzrange', insert: false, update: false })
  period: string;

  @Column({ name: 'driver_block_id', type: 'uuid', nullable: true })
  driverBlockId: string | null;

  @ManyToOne(() => AvailabilityBlock, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'driver_block_id', foreignKeyConstraintName: 'fk_booking_assignments_driver_block_id' })
  driverBlock: Relation<AvailabilityBlock> | null;

  @Column({ name: 'vehicle_block_id', type: 'uuid', nullable: true })
  vehicleBlockId: string | null;

  @ManyToOne(() => AvailabilityBlock, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'vehicle_block_id', foreignKeyConstraintName: 'fk_booking_assignments_vehicle_block_id' })
  vehicleBlock: Relation<AvailabilityBlock> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
