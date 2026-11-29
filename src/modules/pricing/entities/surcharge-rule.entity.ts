// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { SurchargeRuleAdjustmentType, SurchargeRuleStatus } from '../enums/pricing.enum';
import { PricingComponent } from './pricing-component.entity';
import { ServiceArea } from '../../service-areas/entities/service-area.entity';
import { ServiceType } from '../../catalogue/entities/service-type.entity';
import { VehicleCategory } from '../../vehicle-categories/entities/vehicle-category.entity';

/** Cross-tariff surcharges (airport fee, peak periods, permits) with scope and effective dating. */
@Entity('surcharge_rules')
export class SurchargeRule {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'code', type: 'varchar', length: 60 })
  code: string;

  @Column({ name: 'name', type: 'varchar', length: 150 })
  name: string;

  @Column({ name: 'pricing_component_id', type: 'uuid' })
  pricingComponentId: string;

  @ManyToOne(() => PricingComponent, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'pricing_component_id', foreignKeyConstraintName: 'fk_surcharge_rules_pricing_component_id' })
  pricingComponent: Relation<PricingComponent>;

  @Column({ name: 'service_area_id', type: 'uuid', nullable: true })
  serviceAreaId: string | null;

  @ManyToOne(() => ServiceArea, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'service_area_id', foreignKeyConstraintName: 'fk_surcharge_rules_service_area_id' })
  serviceArea: Relation<ServiceArea> | null;

  @Column({ name: 'service_type_id', type: 'uuid', nullable: true })
  serviceTypeId: string | null;

  @ManyToOne(() => ServiceType, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'service_type_id', foreignKeyConstraintName: 'fk_surcharge_rules_service_type_id' })
  serviceType: Relation<ServiceType> | null;

  @Column({ name: 'vehicle_category_id', type: 'uuid', nullable: true })
  vehicleCategoryId: string | null;

  @ManyToOne(() => VehicleCategory, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'vehicle_category_id', foreignKeyConstraintName: 'fk_surcharge_rules_vehicle_category_id' })
  vehicleCategory: Relation<VehicleCategory> | null;

  @Column({ name: 'adjustment_type', type: 'text' })
  adjustmentType: SurchargeRuleAdjustmentType;

  @Column({ name: 'flat_amount_minor', type: 'bigint', transformer: bigintTransformer, nullable: true })
  flatAmountMinor: bigint | null;

  @Column({ name: 'rate_bps', type: 'integer', nullable: true })
  rateBps: number | null;

  @Column({ name: 'conditions', type: 'jsonb' })
  conditions: Record<string, unknown>;

  @Column({ name: 'effective_from', type: 'timestamptz' })
  effectiveFrom: Date;

  @Column({ name: 'effective_until', type: 'timestamptz', nullable: true })
  effectiveUntil: Date | null;

  @Column({ name: 'priority', type: 'smallint' })
  priority: number;

  @Column({ name: 'status', type: 'text' })
  status: SurchargeRuleStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
