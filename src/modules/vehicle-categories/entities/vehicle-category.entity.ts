// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { VehicleCategoryOperatingEligibility, VehicleCategoryStatus, VehicleCategoryVehicleClass } from '../enums/vehicle-categories.enum';
import { StoredFile } from '../../uploads/entities/stored-file.entity';

/** Configurable vehicle categories (1-16 passengers, driver or rider excluded). Carries no pricing. */
@Entity('vehicle_categories')
export class VehicleCategory {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'code', type: 'varchar', length: 40 })
  code: string;

  @Column({ name: 'name', type: 'varchar', length: 100 })
  name: string;

  @Column({ name: 'vehicle_class', type: 'text' })
  vehicleClass: VehicleCategoryVehicleClass;

  @Column({ name: 'passenger_capacity', type: 'smallint' })
  passengerCapacity: number;

  @Column({ name: 'min_passenger_capacity', type: 'smallint', nullable: true })
  minPassengerCapacity: number | null;

  @Column({ name: 'large_luggage_capacity', type: 'smallint' })
  largeLuggageCapacity: number;

  @Column({ name: 'small_luggage_capacity', type: 'smallint' })
  smallLuggageCapacity: number;

  @Column({ name: 'ac_available', type: 'boolean' })
  acAvailable: boolean;

  @Column({ name: 'rank_order', type: 'smallint' })
  rankOrder: number;

  @Column({ name: 'display_order', type: 'smallint' })
  displayOrder: number;

  @Column({ name: 'status', type: 'text' })
  status: VehicleCategoryStatus;

  @Column({ name: 'operating_eligibility', type: 'text' })
  operatingEligibility: VehicleCategoryOperatingEligibility;

  @Column({ name: 'description', type: 'text', nullable: true })
  description: string | null;

  @Column({ name: 'image_file_id', type: 'uuid', nullable: true })
  imageFileId: string | null;

  @ManyToOne(() => StoredFile, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'image_file_id', foreignKeyConstraintName: 'fk_vehicle_categories_image_file_id' })
  imageFile: Relation<StoredFile> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
