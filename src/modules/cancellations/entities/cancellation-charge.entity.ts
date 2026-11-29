// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { CancellationChargeChargeType } from '../enums/cancellations.enum';
import { BookingCancellation } from './booking-cancellation.entity';
import { CancellationPolicyRule } from '../../policies/entities/cancellation-policy-rule.entity';

/** Itemised cancellation charges (policy fee, retained platform fee, tax). */
@Entity('cancellation_charges')
export class CancellationCharge {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'cancellation_id', type: 'uuid' })
  cancellationId: string;

  @ManyToOne(() => BookingCancellation, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'cancellation_id', foreignKeyConstraintName: 'fk_cancellation_charges_cancellation_id' })
  cancellation: Relation<BookingCancellation>;

  @Column({ name: 'charge_type', type: 'text' })
  chargeType: CancellationChargeChargeType;

  @Column({ name: 'amount_minor', type: 'bigint', transformer: bigintTransformer })
  amountMinor: bigint;

  @Column({ name: 'description', type: 'varchar', length: 300, nullable: true })
  description: string | null;

  @Column({ name: 'source_rule_id', type: 'uuid', nullable: true })
  sourceRuleId: string | null;

  @ManyToOne(() => CancellationPolicyRule, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'source_rule_id', foreignKeyConstraintName: 'fk_cancellation_charges_source_rule_id' })
  sourceRule: Relation<CancellationPolicyRule> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
