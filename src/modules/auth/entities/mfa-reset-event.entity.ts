// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity';

/** Append-only history of MFA resets. */
@Entity('mfa_reset_events')
export class MfaResetEvent {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_mfa_reset_events_user_id' })
  user: Relation<User>;

  @Column({ name: 'reset_by', type: 'uuid', nullable: true })
  resetBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'reset_by', foreignKeyConstraintName: 'fk_mfa_reset_events_reset_by' })
  resetByRef: Relation<User> | null;

  @Column({ name: 'reason', type: 'text' })
  reason: string;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;
}
