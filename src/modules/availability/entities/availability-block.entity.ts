// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { AvailabilityBlockKind, AvailabilityBlockStatus } from '../enums/availability.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { DriverProfile } from '../../drivers/entities/driver-profile.entity';
import { User } from '../../users/entities/user.entity';
import { Vehicle } from '../../vehicles/entities/vehicle.entity';
import { VehicleMaintenanceRecord } from '../../vehicles/entities/vehicle-maintenance-record.entity';

/** Single calendar of concrete resource (vehicle/driver) occupancy: holds, bookings, buffers, maintenance, leave. Exclusion constraint prevents double booking. */
@Entity('availability_blocks')
export class AvailabilityBlock {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'vehicle_id', type: 'uuid', nullable: true })
  vehicleId: string | null;

  @ManyToOne(() => Vehicle, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'vehicle_id', foreignKeyConstraintName: 'fk_availability_blocks_vehicle_id' })
  vehicle: Relation<Vehicle> | null;

  @Column({ name: 'driver_id', type: 'uuid', nullable: true })
  driverId: string | null;

  @ManyToOne(() => DriverProfile, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'driver_id', foreignKeyConstraintName: 'fk_availability_blocks_driver_id' })
  driver: Relation<DriverProfile> | null;

  @Column({ name: 'resource_id', type: 'uuid', insert: false, update: false })
  resourceId: string;

  @Column({ name: 'kind', type: 'text' })
  kind: AvailabilityBlockKind;

  @Column({ name: 'status', type: 'text' })
  status: AvailabilityBlockStatus;

  @Column({ name: 'starts_at', type: 'timestamptz' })
  startsAt: Date;

  @Column({ name: 'ends_at', type: 'timestamptz' })
  endsAt: Date;

  @Column({ name: 'period', type: 'tstzrange', insert: false, update: false })
  period: string;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ name: 'booking_id', type: 'uuid', nullable: true })
  bookingId: string | null;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_availability_blocks_booking_id' })
  booking: Relation<Booking> | null;

  @Column({ name: 'maintenance_record_id', type: 'uuid', nullable: true })
  maintenanceRecordId: string | null;

  @ManyToOne(() => VehicleMaintenanceRecord, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'maintenance_record_id', foreignKeyConstraintName: 'fk_availability_blocks_maintenance_record_id' })
  maintenanceRecord: Relation<VehicleMaintenanceRecord> | null;

  @Column({ name: 'reason', type: 'text', nullable: true })
  reason: string | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by', foreignKeyConstraintName: 'fk_availability_blocks_created_by' })
  createdByRef: Relation<User> | null;

  @Column({ name: 'released_at', type: 'timestamptz', nullable: true })
  releasedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
