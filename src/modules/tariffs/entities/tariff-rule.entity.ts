// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { TariffRuleAdjustmentType, TariffRuleRuleType } from '../enums/tariffs.enum';
import { PricingComponent } from '../../pricing/entities/pricing-component.entity';
import { TariffVersion } from './tariff-version.entity';

/** Conditional adjustments attached to a tariff version (peak, time-of-day, date-range, slabs). */
@Entity('tariff_rules')
export class TariffRule {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'tariff_version_id', type: 'uuid' })
  tariffVersionId: string;

  @ManyToOne(() => TariffVersion, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'tariff_version_id', foreignKeyConstraintName: 'fk_tariff_rules_tariff_version_id' })
  tariffVersion: Relation<TariffVersion>;

  @Column({ name: 'name', type: 'varchar', length: 120 })
  name: string;

  @Column({ name: 'rule_type', type: 'text' })
  ruleType: TariffRuleRuleType;

  @Column({ name: 'pricing_component_id', type: 'uuid' })
  pricingComponentId: string;

  @ManyToOne(() => PricingComponent, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'pricing_component_id', foreignKeyConstraintName: 'fk_tariff_rules_pricing_component_id' })
  pricingComponent: Relation<PricingComponent>;

  @Column({ name: 'adjustment_type', type: 'text' })
  adjustmentType: TariffRuleAdjustmentType;

  @Column({ name: 'flat_amount_minor', type: 'bigint', transformer: bigintTransformer, nullable: true })
  flatAmountMinor: bigint | null;

  @Column({ name: 'rate_bps', type: 'integer', nullable: true })
  rateBps: number | null;

  @Column({ name: 'applies_from_time', type: 'time', nullable: true })
  appliesFromTime: string | null;

  @Column({ name: 'applies_until_time', type: 'time', nullable: true })
  appliesUntilTime: string | null;

  @Column({ name: 'applies_from_date', type: 'date', nullable: true })
  appliesFromDate: string | null;

  @Column({ name: 'applies_until_date', type: 'date', nullable: true })
  appliesUntilDate: string | null;

  @Column({ name: 'conditions', type: 'jsonb' })
  conditions: Record<string, unknown>;

  @Column({ name: 'priority', type: 'smallint' })
  priority: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
