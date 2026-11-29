// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { SafetyIncidentEventEventType } from '../enums/safety.enum';
import { SafetyIncident } from './safety-incident.entity';
import { User } from '../../users/entities/user.entity';

/** Append-only event timeline of a safety incident. */
@Entity('safety_incident_events')
export class SafetyIncidentEvent {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'safety_incident_id', type: 'uuid' })
  safetyIncidentId: string;

  @ManyToOne(() => SafetyIncident, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'safety_incident_id', foreignKeyConstraintName: 'fk_safety_incident_events_safety_incident_id' })
  safetyIncident: Relation<SafetyIncident>;

  @Column({ name: 'event_type', type: 'text' })
  eventType: SafetyIncidentEventEventType;

  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true })
  actorUserId: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'actor_user_id', foreignKeyConstraintName: 'fk_safety_incident_events_actor_user_id' })
  actorUser: Relation<User> | null;

  @Column({ name: 'notes', type: 'text', nullable: true })
  notes: string | null;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;
}
