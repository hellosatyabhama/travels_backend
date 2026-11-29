// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { Promotion } from './promotion.entity';
import { Route } from '../../routes/entities/route.entity';
import { ServiceArea } from '../../service-areas/entities/service-area.entity';
import { ServiceType } from '../../catalogue/entities/service-type.entity';
import { VehicleCategory } from '../../vehicle-categories/entities/vehicle-category.entity';

/** Eligibility rules; exactly one explicit target FK per row (no polymorphism). */
@Entity('promotion_rules')
export class PromotionRule {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'promotion_id', type: 'uuid' })
  promotionId: string;

  @ManyToOne(() => Promotion, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'promotion_id', foreignKeyConstraintName: 'fk_promotion_rules_promotion_id' })
  promotion: Relation<Promotion>;

  @Column({ name: 'service_area_id', type: 'uuid', nullable: true })
  serviceAreaId: string | null;

  @ManyToOne(() => ServiceArea, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'service_area_id', foreignKeyConstraintName: 'fk_promotion_rules_service_area_id' })
  serviceArea: Relation<ServiceArea> | null;

  @Column({ name: 'vehicle_category_id', type: 'uuid', nullable: true })
  vehicleCategoryId: string | null;

  @ManyToOne(() => VehicleCategory, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'vehicle_category_id', foreignKeyConstraintName: 'fk_promotion_rules_vehicle_category_id' })
  vehicleCategory: Relation<VehicleCategory> | null;

  @Column({ name: 'service_type_id', type: 'uuid', nullable: true })
  serviceTypeId: string | null;

  @ManyToOne(() => ServiceType, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'service_type_id', foreignKeyConstraintName: 'fk_promotion_rules_service_type_id' })
  serviceType: Relation<ServiceType> | null;

  @Column({ name: 'route_id', type: 'uuid', nullable: true })
  routeId: string | null;

  @ManyToOne(() => Route, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'route_id', foreignKeyConstraintName: 'fk_promotion_rules_route_id' })
  route: Relation<Route> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
