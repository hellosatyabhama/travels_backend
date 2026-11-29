// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { TravelPackageStatus } from '../enums/packages.enum';
import { ServiceArea } from '../../service-areas/entities/service-area.entity';
import { ServiceType } from '../../catalogue/entities/service-type.entity';
import { VehicleCategory } from '../../vehicle-categories/entities/vehicle-category.entity';

/** Configurable travel packages (e.g. hourly rental, multi-day). No price: pricing lives in tariffs. */
@Entity('travel_packages')
export class TravelPackage {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'code', type: 'varchar', length: 40 })
  code: string;

  @Column({ name: 'name', type: 'varchar', length: 150 })
  name: string;

  @Column({ name: 'service_type_id', type: 'uuid' })
  serviceTypeId: string;

  @ManyToOne(() => ServiceType, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'service_type_id', foreignKeyConstraintName: 'fk_travel_packages_service_type_id' })
  serviceType: Relation<ServiceType>;

  @Column({ name: 'service_area_id', type: 'uuid', nullable: true })
  serviceAreaId: string | null;

  @ManyToOne(() => ServiceArea, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'service_area_id', foreignKeyConstraintName: 'fk_travel_packages_service_area_id' })
  serviceArea: Relation<ServiceArea> | null;

  @Column({ name: 'vehicle_category_id', type: 'uuid', nullable: true })
  vehicleCategoryId: string | null;

  @ManyToOne(() => VehicleCategory, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'vehicle_category_id', foreignKeyConstraintName: 'fk_travel_packages_vehicle_category_id' })
  vehicleCategory: Relation<VehicleCategory> | null;

  @Column({ name: 'included_hours', type: 'smallint', nullable: true })
  includedHours: number | null;

  @Column({ name: 'included_km', type: 'integer', nullable: true })
  includedKm: number | null;

  @Column({ name: 'included_days', type: 'smallint', nullable: true })
  includedDays: number | null;

  @Column({ name: 'description', type: 'text', nullable: true })
  description: string | null;

  @Column({ name: 'display_order', type: 'smallint' })
  displayOrder: number;

  @Column({ name: 'status', type: 'text' })
  status: TravelPackageStatus;

  @Column({ name: 'effective_from', type: 'timestamptz' })
  effectiveFrom: Date;

  @Column({ name: 'effective_until', type: 'timestamptz', nullable: true })
  effectiveUntil: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
