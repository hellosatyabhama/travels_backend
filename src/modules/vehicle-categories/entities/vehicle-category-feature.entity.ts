// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { VehicleCategory } from './vehicle-category.entity';

/** Amenities / features offered by a vehicle category. */
@Entity('vehicle_category_features')
export class VehicleCategoryFeature {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'vehicle_category_id', type: 'uuid' })
  vehicleCategoryId: string;

  @ManyToOne(() => VehicleCategory, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'vehicle_category_id', foreignKeyConstraintName: 'fk_vehicle_category_features_vehicle_category_id' })
  vehicleCategory: Relation<VehicleCategory>;

  @Column({ name: 'feature_code', type: 'varchar', length: 60 })
  featureCode: string;

  @Column({ name: 'label', type: 'varchar', length: 120 })
  label: string;

  @Column({ name: 'display_order', type: 'smallint' })
  displayOrder: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
