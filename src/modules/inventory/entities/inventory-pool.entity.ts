// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { ServiceArea } from '../../service-areas/entities/service-area.entity';
import { VehicleCategory } from '../../vehicle-categories/entities/vehicle-category.entity';

/** Sellable category capacity per service area. The row lock on a pool serialises category-level allocation. */
@Entity('inventory_pools')
export class InventoryPool {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'service_area_id', type: 'uuid' })
  serviceAreaId: string;

  @ManyToOne(() => ServiceArea, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'service_area_id', foreignKeyConstraintName: 'fk_inventory_pools_service_area_id' })
  serviceArea: Relation<ServiceArea>;

  @Column({ name: 'vehicle_category_id', type: 'uuid' })
  vehicleCategoryId: string;

  @ManyToOne(() => VehicleCategory, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'vehicle_category_id', foreignKeyConstraintName: 'fk_inventory_pools_vehicle_category_id' })
  vehicleCategory: Relation<VehicleCategory>;

  @Column({ name: 'sellable_units', type: 'integer' })
  sellableUnits: number;

  @Column({ name: 'is_active', type: 'boolean' })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
