// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { PolicyVersionStatus } from '../enums/policies.enum';
import { PolicyDefinition } from './policy-definition.entity';
import { User } from '../../users/entities/user.entity';

/** Immutable-once-published policy versions. Bookings snapshot the version accepted. */
@Entity('policy_versions')
export class PolicyVersion {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'policy_definition_id', type: 'uuid' })
  policyDefinitionId: string;

  @ManyToOne(() => PolicyDefinition, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'policy_definition_id', foreignKeyConstraintName: 'fk_policy_versions_policy_definition_id' })
  policyDefinition: Relation<PolicyDefinition>;

  @Column({ name: 'version_number', type: 'integer' })
  versionNumber: number;

  @Column({ name: 'status', type: 'text' })
  status: PolicyVersionStatus;

  @Column({ name: 'effective_from', type: 'timestamptz' })
  effectiveFrom: Date;

  @Column({ name: 'effective_until', type: 'timestamptz', nullable: true })
  effectiveUntil: Date | null;

  @Column({ name: 'acknowledgement_text', type: 'text', nullable: true })
  acknowledgementText: string | null;

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt: Date | null;

  @Column({ name: 'published_by', type: 'uuid', nullable: true })
  publishedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'published_by', foreignKeyConstraintName: 'fk_policy_versions_published_by' })
  publishedByRef: Relation<User> | null;

  @Column({ name: 'content_sha256', type: 'char', length: 64, nullable: true })
  contentSha256: string | null;

  @Column({ name: 'validity', type: 'tstzrange', insert: false, update: false })
  validity: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
