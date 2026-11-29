// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { CancellationPolicyRuleChargeType } from '../enums/policies.enum';
import { PolicyVersion } from './policy-version.entity';

/** Time-before-pickup tiers: fee and refundable share. Non-overlapping tiers per version. */
@Entity('cancellation_policy_rules')
export class CancellationPolicyRule {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'policy_version_id', type: 'uuid' })
  policyVersionId: string;

  @ManyToOne(() => PolicyVersion, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'policy_version_id', foreignKeyConstraintName: 'fk_cancellation_policy_rules_policy_version_id' })
  policyVersion: Relation<PolicyVersion>;

  @Column({ name: 'min_hours_before_pickup', type: 'integer' })
  minHoursBeforePickup: number;

  @Column({ name: 'max_hours_before_pickup', type: 'integer', nullable: true })
  maxHoursBeforePickup: number | null;

  @Column({ name: 'charge_type', type: 'text' })
  chargeType: CancellationPolicyRuleChargeType;

  @Column({ name: 'charge_amount_minor', type: 'bigint', transformer: bigintTransformer, nullable: true })
  chargeAmountMinor: bigint | null;

  @Column({ name: 'charge_bps', type: 'integer', nullable: true })
  chargeBps: number | null;

  @Column({ name: 'refundable_bps', type: 'integer' })
  refundableBps: number;

  @Column({ name: 'display_order', type: 'smallint' })
  displayOrder: number;

  @Column({ name: 'hours_range', type: 'int4range', insert: false, update: false })
  hoursRange: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
