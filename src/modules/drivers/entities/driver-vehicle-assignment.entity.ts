// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { DriverVehicleAssignmentStatus } from '../enums/drivers.enum';
import { DriverProfile } from './driver-profile.entity';
import { User } from '../../users/entities/user.entity';
import { Vehicle } from '../../vehicles/entities/vehicle.entity';

/** Standing driver-to-vehicle assignments. No overlapping active assignment per driver or vehicle. */
@Entity('driver_vehicle_assignments')
export class DriverVehicleAssignment {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'driver_id', type: 'uuid' })
  driverId: string;

  @ManyToOne(() => DriverProfile, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'driver_id', foreignKeyConstraintName: 'fk_driver_vehicle_assignments_driver_id' })
  driver: Relation<DriverProfile>;

  @Column({ name: 'vehicle_id', type: 'uuid' })
  vehicleId: string;

  @ManyToOne(() => Vehicle, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'vehicle_id', foreignKeyConstraintName: 'fk_driver_vehicle_assignments_vehicle_id' })
  vehicle: Relation<Vehicle>;

  @Column({ name: 'starts_at', type: 'timestamptz' })
  startsAt: Date;

  @Column({ name: 'ends_at', type: 'timestamptz', nullable: true })
  endsAt: Date | null;

  @Column({ name: 'valid_during', type: 'tstzrange', insert: false, update: false })
  validDuring: string;

  @Column({ name: 'status', type: 'text' })
  status: DriverVehicleAssignmentStatus;

  @Column({ name: 'assigned_by', type: 'uuid', nullable: true })
  assignedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'assigned_by', foreignKeyConstraintName: 'fk_driver_vehicle_assignments_assigned_by' })
  assignedByRef: Relation<User> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
