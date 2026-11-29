// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { PricingComponentComponentKind, PricingComponentDefaultChargeStatus, PricingComponentStatus } from '../enums/pricing.enum';

/** Catalogue of fare component types (base fare, distance, night, toll, tax, discount ...). Seeded reference data. */
@Entity('pricing_components')
export class PricingComponent {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'code', type: 'varchar', length: 60 })
  code: string;

  @Column({ name: 'name', type: 'varchar', length: 120 })
  name: string;

  @Column({ name: 'component_kind', type: 'text' })
  componentKind: PricingComponentComponentKind;

  @Column({ name: 'default_charge_status', type: 'text' })
  defaultChargeStatus: PricingComponentDefaultChargeStatus;

  @Column({ name: 'display_order', type: 'smallint' })
  displayOrder: number;

  @Column({ name: 'status', type: 'text' })
  status: PricingComponentStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
