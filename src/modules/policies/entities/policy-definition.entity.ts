// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { PolicyDefinitionPolicyType } from '../enums/policies.enum';

/** Policy families (cancellation, rescheduling, no-show). */
@Entity('policy_definitions')
export class PolicyDefinition {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'code', type: 'varchar', length: 60 })
  code: string;

  @Column({ name: 'policy_type', type: 'text' })
  policyType: PolicyDefinitionPolicyType;

  @Column({ name: 'name', type: 'varchar', length: 150 })
  name: string;

  @Column({ name: 'description', type: 'text', nullable: true })
  description: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
