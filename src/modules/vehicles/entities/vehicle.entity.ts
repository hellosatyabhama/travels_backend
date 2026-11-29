// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { VehicleStatus } from '../enums/vehicles.enum';
import { FleetPartner } from '../../fleet/entities/fleet-partner.entity';
import { ServiceArea } from '../../service-areas/entities/service-area.entity';
import { StoredFile } from '../../uploads/entities/stored-file.entity';
import { VehicleCategory } from '../../vehicle-categories/entities/vehicle-category.entity';

/** Concrete vehicles. Document validity is derived from approved vehicle_documents. */
@Entity('vehicles')
export class Vehicle {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'registration_number', type: 'varchar', length: 20 })
  registrationNumber: string;

  @Column({ name: 'fleet_partner_id', type: 'uuid', nullable: true })
  fleetPartnerId: string | null;

  @ManyToOne(() => FleetPartner, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'fleet_partner_id', foreignKeyConstraintName: 'fk_vehicles_fleet_partner_id' })
  fleetPartner: Relation<FleetPartner> | null;

  @Column({ name: 'vehicle_category_id', type: 'uuid' })
  vehicleCategoryId: string;

  @ManyToOne(() => VehicleCategory, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'vehicle_category_id', foreignKeyConstraintName: 'fk_vehicles_vehicle_category_id' })
  vehicleCategory: Relation<VehicleCategory>;

  @Column({ name: 'service_area_id', type: 'uuid', nullable: true })
  serviceAreaId: string | null;

  @ManyToOne(() => ServiceArea, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'service_area_id', foreignKeyConstraintName: 'fk_vehicles_service_area_id' })
  serviceArea: Relation<ServiceArea> | null;

  @Column({ name: 'manufacturer', type: 'varchar', length: 80 })
  manufacturer: string;

  @Column({ name: 'model', type: 'varchar', length: 80 })
  model: string;

  @Column({ name: 'manufacturing_year', type: 'smallint' })
  manufacturingYear: number;

  @Column({ name: 'color', type: 'varchar', length: 40, nullable: true })
  color: string | null;

  @Column({ name: 'seating_capacity', type: 'smallint' })
  seatingCapacity: number;

  @Column({ name: 'large_luggage_capacity', type: 'smallint' })
  largeLuggageCapacity: number;

  @Column({ name: 'small_luggage_capacity', type: 'smallint' })
  smallLuggageCapacity: number;

  @Column({ name: 'ac_available', type: 'boolean' })
  acAvailable: boolean;

  @Column({ name: 'status', type: 'text' })
  status: VehicleStatus;

  @Column({ name: 'primary_photo_file_id', type: 'uuid', nullable: true })
  primaryPhotoFileId: string | null;

  @ManyToOne(() => StoredFile, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'primary_photo_file_id', foreignKeyConstraintName: 'fk_vehicles_primary_photo_file_id' })
  primaryPhotoFile: Relation<StoredFile> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
