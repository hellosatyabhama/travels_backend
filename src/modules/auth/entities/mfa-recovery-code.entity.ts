// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { UserMfa } from './user-mfa.entity';

/** Hashed single-use MFA recovery codes. */
@Entity('mfa_recovery_codes')
export class MfaRecoveryCode {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'user_mfa_id', type: 'uuid' })
  userMfaId: string;

  @ManyToOne(() => UserMfa, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'user_mfa_id', foreignKeyConstraintName: 'fk_mfa_recovery_codes_user_mfa_id' })
  userMfa: Relation<UserMfa>;

  @Column({ name: 'code_hash', type: 'char', length: 64, select: false })
  codeHash: string;

  @Column({ name: 'consumed_at', type: 'timestamptz', nullable: true })
  consumedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
