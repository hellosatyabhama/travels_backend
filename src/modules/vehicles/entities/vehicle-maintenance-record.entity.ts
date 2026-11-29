// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { VehicleMaintenanceRecordMaintenanceType, VehicleMaintenanceRecordStatus } from '../enums/vehicles.enum';
import { User } from '../../users/entities/user.entity';
import { Vehicle } from './vehicle.entity';

/** Maintenance work; scheduled windows are mirrored as availability_blocks (kind=maintenance). */
@Entity('vehicle_maintenance_records')
export class VehicleMaintenanceRecord {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'vehicle_id', type: 'uuid' })
  vehicleId: string;

  @ManyToOne(() => Vehicle, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'vehicle_id', foreignKeyConstraintName: 'fk_vehicle_maintenance_records_vehicle_id' })
  vehicle: Relation<Vehicle>;

  @Column({ name: 'maintenance_type', type: 'text' })
  maintenanceType: VehicleMaintenanceRecordMaintenanceType;

  @Column({ name: 'status', type: 'text' })
  status: VehicleMaintenanceRecordStatus;

  @Column({ name: 'scheduled_start', type: 'timestamptz' })
  scheduledStart: Date;

  @Column({ name: 'scheduled_end', type: 'timestamptz' })
  scheduledEnd: Date;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  @Column({ name: 'odometer_km', type: 'numeric', precision: 10, scale: 1, nullable: true })
  odometerKm: string | null;

  @Column({ name: 'cost_minor', type: 'bigint', transformer: bigintTransformer, nullable: true })
  costMinor: bigint | null;

  @Column({ name: 'description', type: 'text', nullable: true })
  description: string | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by', foreignKeyConstraintName: 'fk_vehicle_maintenance_records_created_by' })
  createdByRef: Relation<User> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
