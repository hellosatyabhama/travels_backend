// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { ReschedulingPolicyRuleFeeType } from '../enums/policies.enum';
import { PolicyVersion } from './policy-version.entity';

/** Time-before-pickup tiers for rescheduling: allowed flag, fee, max reschedules. */
@Entity('rescheduling_policy_rules')
export class ReschedulingPolicyRule {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'policy_version_id', type: 'uuid' })
  policyVersionId: string;

  @ManyToOne(() => PolicyVersion, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'policy_version_id', foreignKeyConstraintName: 'fk_rescheduling_policy_rules_policy_version_id' })
  policyVersion: Relation<PolicyVersion>;

  @Column({ name: 'min_hours_before_pickup', type: 'integer' })
  minHoursBeforePickup: number;

  @Column({ name: 'max_hours_before_pickup', type: 'integer', nullable: true })
  maxHoursBeforePickup: number | null;

  @Column({ name: 'is_allowed', type: 'boolean' })
  isAllowed: boolean;

  @Column({ name: 'fee_type', type: 'text' })
  feeType: ReschedulingPolicyRuleFeeType;

  @Column({ name: 'fee_amount_minor', type: 'bigint', transformer: bigintTransformer, nullable: true })
  feeAmountMinor: bigint | null;

  @Column({ name: 'fee_bps', type: 'integer', nullable: true })
  feeBps: number | null;

  @Column({ name: 'max_reschedules', type: 'integer', nullable: true })
  maxReschedules: number | null;

  @Column({ name: 'hours_range', type: 'int4range', insert: false, update: false })
  hoursRange: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
