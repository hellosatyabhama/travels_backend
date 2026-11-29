// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { AuthenticationEventAuthMethod, AuthenticationEventEventType } from '../enums/auth.enum';
import { User } from '../../users/entities/user.entity';
import { UserSession } from '../../sessions/entities/user-session.entity';

/** Append-only authentication audit trail (logins, failures, MFA, token reuse). */
@Entity('authentication_events')
export class AuthenticationEvent {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_authentication_events_user_id' })
  user: Relation<User> | null;

  @Column({ name: 'session_id', type: 'uuid', nullable: true })
  sessionId: string | null;

  @ManyToOne(() => UserSession, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'session_id', foreignKeyConstraintName: 'fk_authentication_events_session_id' })
  session: Relation<UserSession> | null;

  @Column({ name: 'event_type', type: 'text' })
  eventType: AuthenticationEventEventType;

  @Column({ name: 'auth_method', type: 'text', nullable: true })
  authMethod: AuthenticationEventAuthMethod | null;

  @Column({ name: 'identifier_hash', type: 'char', length: 64, nullable: true })
  identifierHash: string | null;

  @Column({ name: 'ip_address', type: 'inet', nullable: true })
  ipAddress: string | null;

  @Column({ name: 'user_agent', type: 'text', nullable: true })
  userAgent: string | null;

  @Column({ name: 'correlation_id', type: 'varchar', length: 100, nullable: true })
  correlationId: string | null;

  @Column({ name: 'failure_reason', type: 'varchar', length: 100, nullable: true })
  failureReason: string | null;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;

  @Column({ name: 'metadata', type: 'jsonb' })
  metadata: Record<string, unknown>;
}
