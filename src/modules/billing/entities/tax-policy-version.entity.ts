// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { TaxPolicyVersionRoundingMode, TaxPolicyVersionStatus, TaxPolicyVersionTaxMode } from '../enums/billing.enum';
import { BillingProfile } from './billing-profile.entity';
import { User } from '../../users/entities/user.entity';

/** Effective-dated, immutable-once-published tax presentation policy for invoices. No rates live here: tax amounts come from the booking's frozen quote; the policy only says how they are split into components and rounded. No version is seeded. */
@Entity('tax_policy_versions')
export class TaxPolicyVersion {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'version_number', type: 'integer' })
  versionNumber: number;

  @Column({ name: 'status', type: 'text' })
  status: TaxPolicyVersionStatus;

  @Column({ name: 'supplier_billing_profile_id', type: 'uuid' })
  supplierBillingProfileId: string;

  @ManyToOne(() => BillingProfile, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'supplier_billing_profile_id', foreignKeyConstraintName: 'fk_tax_policy_versions_supplier_billing_profile_id' })
  supplierBillingProfile: Relation<BillingProfile>;

  @Column({ name: 'tax_mode', type: 'text' })
  taxMode: TaxPolicyVersionTaxMode;

  @Column({ name: 'components', type: 'jsonb' })
  components: Record<string, unknown>;

  @Column({ name: 'rounding_mode', type: 'text' })
  roundingMode: TaxPolicyVersionRoundingMode;

  @Column({ name: 'effective_from', type: 'timestamptz' })
  effectiveFrom: Date;

  @Column({ name: 'effective_until', type: 'timestamptz', nullable: true })
  effectiveUntil: Date | null;

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt: Date | null;

  @Column({ name: 'published_by', type: 'uuid', nullable: true })
  publishedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'published_by', foreignKeyConstraintName: 'fk_tax_policy_versions_published_by' })
  publishedByRef: Relation<User> | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by', foreignKeyConstraintName: 'fk_tax_policy_versions_created_by' })
  createdByRef: Relation<User> | null;

  @Column({ name: 'validity', type: 'tstzrange', insert: false, update: false })
  validity: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
