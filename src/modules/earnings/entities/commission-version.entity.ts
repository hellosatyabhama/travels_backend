// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { CommissionVersionStatus } from '../enums/earnings.enum';
import { CommissionRule } from './commission-rule.entity';
import { User } from '../../users/entities/user.entity';

/** Effective-dated, immutable-once-published commission parameters. */
@Entity('commission_versions')
export class CommissionVersion {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'commission_rule_id', type: 'uuid' })
  commissionRuleId: string;

  @ManyToOne(() => CommissionRule, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'commission_rule_id', foreignKeyConstraintName: 'fk_commission_versions_commission_rule_id' })
  commissionRule: Relation<CommissionRule>;

  @Column({ name: 'version_number', type: 'integer' })
  versionNumber: number;

  @Column({ name: 'status', type: 'text' })
  status: CommissionVersionStatus;

  @Column({ name: 'commission_bps', type: 'integer' })
  commissionBps: number;

  @Column({ name: 'flat_fee_minor', type: 'bigint', transformer: bigintTransformer })
  flatFeeMinor: bigint;

  @Column({ name: 'effective_from', type: 'timestamptz' })
  effectiveFrom: Date;

  @Column({ name: 'effective_until', type: 'timestamptz', nullable: true })
  effectiveUntil: Date | null;

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt: Date | null;

  @Column({ name: 'published_by', type: 'uuid', nullable: true })
  publishedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'published_by', foreignKeyConstraintName: 'fk_commission_versions_published_by' })
  publishedByRef: Relation<User> | null;

  @Column({ name: 'validity', type: 'tstzrange', insert: false, update: false })
  validity: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
