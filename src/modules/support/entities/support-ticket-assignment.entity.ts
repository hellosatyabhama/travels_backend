// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { SupportTicket } from './support-ticket.entity';
import { User } from '../../users/entities/user.entity';

/** Assignment history of tickets; at most one active assignment. */
@Entity('support_ticket_assignments')
export class SupportTicketAssignment {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'ticket_id', type: 'uuid' })
  ticketId: string;

  @ManyToOne(() => SupportTicket, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'ticket_id', foreignKeyConstraintName: 'fk_support_ticket_assignments_ticket_id' })
  ticket: Relation<SupportTicket>;

  @Column({ name: 'assigned_to', type: 'uuid' })
  assignedTo: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'assigned_to', foreignKeyConstraintName: 'fk_support_ticket_assignments_assigned_to' })
  assignedToRef: Relation<User>;

  @Column({ name: 'assigned_by', type: 'uuid', nullable: true })
  assignedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'assigned_by', foreignKeyConstraintName: 'fk_support_ticket_assignments_assigned_by' })
  assignedByRef: Relation<User> | null;

  @Column({ name: 'assigned_at', type: 'timestamptz' })
  assignedAt: Date;

  @Column({ name: 'unassigned_at', type: 'timestamptz', nullable: true })
  unassignedAt: Date | null;
}
