// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { UserAccountType, UserMobileVerificationMethod, UserProvisioningSource, UserStatus } from '../enums/users.enum';

/** Centralised identity root for customers, drivers, staff and partner users. Holds claimed contact data only; credentials live elsewhere. */
@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'account_type', type: 'text' })
  accountType: UserAccountType;

  @Column({ name: 'status', type: 'text' })
  status: UserStatus;

  @Column({ name: 'display_name', type: 'varchar', length: 150, nullable: true })
  displayName: string | null;

  @Column({ name: 'email', type: 'citext', nullable: true })
  email: string | null;

  @Column({ name: 'email_verified_at', type: 'timestamptz', nullable: true })
  emailVerifiedAt: Date | null;

  @Column({ name: 'mobile_e164', type: 'varchar', length: 16, nullable: true })
  mobileE164: string | null;

  @Column({ name: 'mobile_verified_at', type: 'timestamptz', nullable: true })
  mobileVerifiedAt: Date | null;

  @Column({ name: 'mobile_verification_method', type: 'text', nullable: true })
  mobileVerificationMethod: UserMobileVerificationMethod | null;

  @Column({ name: 'preferred_language', type: 'varchar', length: 10 })
  preferredLanguage: string;

  @Column({ name: 'timezone', type: 'varchar', length: 64 })
  timezone: string;

  @Column({ name: 'provisioning_source', type: 'text' })
  provisioningSource: UserProvisioningSource;

  @Column({ name: 'provisioned_by', type: 'uuid', nullable: true })
  provisionedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'provisioned_by', foreignKeyConstraintName: 'fk_users_provisioned_by' })
  provisionedByRef: Relation<User> | null;

  @Column({ name: 'last_login_at', type: 'timestamptz', nullable: true })
  lastLoginAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
