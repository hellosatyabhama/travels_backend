// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { RoleAccountType, RoleScope } from '../enums/roles.enum';

/** RBAC roles. System roles are seeded and immutable by convention. */
@Entity('roles')
export class Role {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'code', type: 'varchar', length: 40 })
  code: string;

  @Column({ name: 'name', type: 'varchar', length: 100 })
  name: string;

  @Column({ name: 'description', type: 'text', nullable: true })
  description: string | null;

  @Column({ name: 'scope', type: 'text' })
  scope: RoleScope;

  @Column({ name: 'account_type', type: 'text' })
  accountType: RoleAccountType;

  @Column({ name: 'is_system', type: 'boolean' })
  isSystem: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
