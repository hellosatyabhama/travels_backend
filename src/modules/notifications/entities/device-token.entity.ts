// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { DeviceTokenPlatform, DeviceTokenProvider } from '../enums/notifications.enum';
import { User } from '../../users/entities/user.entity';
import { UserSession } from '../../sessions/entities/user-session.entity';

/** Registered push device tokens; revoked rather than deleted. */
@Entity('device_tokens')
export class DeviceToken {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_device_tokens_user_id' })
  user: Relation<User>;

  @Column({ name: 'platform', type: 'text' })
  platform: DeviceTokenPlatform;

  @Column({ name: 'token', type: 'text', nullable: true, select: false })
  token: string | null;

  @Column({ name: 'token_encrypted', type: 'text', nullable: true, select: false })
  tokenEncrypted: string | null;

  @Column({ name: 'token_last4', type: 'varchar', length: 4, nullable: true })
  tokenLast4: string | null;

  @Column({ name: 'token_hash', type: 'char', length: 64, nullable: true })
  tokenHash: string | null;

  @Column({ name: 'provider', type: 'varchar', length: 20 })
  provider: DeviceTokenProvider;

  @Column({ name: 'auth_session_id', type: 'uuid', nullable: true })
  authSessionId: string | null;

  @ManyToOne(() => UserSession, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'auth_session_id', foreignKeyConstraintName: 'fk_device_tokens_auth_session_id' })
  authSession: Relation<UserSession> | null;

  @Column({ name: 'device_id', type: 'varchar', length: 200, nullable: true })
  deviceId: string | null;

  @Column({ name: 'app_version', type: 'varchar', length: 40, nullable: true })
  appVersion: string | null;

  @Column({ name: 'last_seen_at', type: 'timestamptz' })
  lastSeenAt: Date;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @Column({ name: 'revoked_reason', type: 'varchar', length: 100, nullable: true })
  revokedReason: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
