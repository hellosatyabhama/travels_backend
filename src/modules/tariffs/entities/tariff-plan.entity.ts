// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { TariffPlanStatus } from '../enums/tariffs.enum';
import { Route } from '../../routes/entities/route.entity';
import { ServiceArea } from '../../service-areas/entities/service-area.entity';
import { ServiceType } from '../../catalogue/entities/service-type.entity';
import { TravelPackage } from '../../packages/entities/travel-package.entity';
import { VehicleCategory } from '../../vehicle-categories/entities/vehicle-category.entity';

/** Applicability envelope of a tariff (service type x area x category x route x package). */
@Entity('tariff_plans')
export class TariffPlan {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'code', type: 'varchar', length: 60 })
  code: string;

  @Column({ name: 'name', type: 'varchar', length: 150 })
  name: string;

  @Column({ name: 'service_type_id', type: 'uuid' })
  serviceTypeId: string;

  @ManyToOne(() => ServiceType, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'service_type_id', foreignKeyConstraintName: 'fk_tariff_plans_service_type_id' })
  serviceType: Relation<ServiceType>;

  @Column({ name: 'service_area_id', type: 'uuid', nullable: true })
  serviceAreaId: string | null;

  @ManyToOne(() => ServiceArea, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'service_area_id', foreignKeyConstraintName: 'fk_tariff_plans_service_area_id' })
  serviceArea: Relation<ServiceArea> | null;

  @Column({ name: 'vehicle_category_id', type: 'uuid', nullable: true })
  vehicleCategoryId: string | null;

  @ManyToOne(() => VehicleCategory, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'vehicle_category_id', foreignKeyConstraintName: 'fk_tariff_plans_vehicle_category_id' })
  vehicleCategory: Relation<VehicleCategory> | null;

  @Column({ name: 'route_id', type: 'uuid', nullable: true })
  routeId: string | null;

  @ManyToOne(() => Route, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'route_id', foreignKeyConstraintName: 'fk_tariff_plans_route_id' })
  route: Relation<Route> | null;

  @Column({ name: 'package_id', type: 'uuid', nullable: true })
  packageId: string | null;

  @ManyToOne(() => TravelPackage, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'package_id', foreignKeyConstraintName: 'fk_tariff_plans_package_id' })
  package: Relation<TravelPackage> | null;

  @Column({ name: 'status', type: 'text' })
  status: TariffPlanStatus;

  @Column({ name: 'priority', type: 'smallint' })
  priority: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
