// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers/bigint.transformer';
import type { UserMfaStatus } from '../enums/auth.enum';
import { User } from '../../users/entities/user.entity';

/** TOTP enrolment. Secret is stored encrypted with a versioned key; never plaintext. */
@Entity('user_mfa')
export class UserMfa {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_user_mfa_user_id' })
  user: Relation<User>;

  @Column({ name: 'encrypted_secret', type: 'text', select: false })
  encryptedSecret: string;

  @Column({ name: 'encryption_key_version', type: 'integer' })
  encryptionKeyVersion: number;

  @Column({ name: 'status', type: 'text' })
  status: UserMfaStatus;

  @Column({ name: 'verified_at', type: 'timestamptz', nullable: true })
  verifiedAt: Date | null;

  @Column({ name: 'last_accepted_time_step', type: 'bigint', transformer: bigintTransformer, nullable: true })
  lastAcceptedTimeStep: bigint | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
