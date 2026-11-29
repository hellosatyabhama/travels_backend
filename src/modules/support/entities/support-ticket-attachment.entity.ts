// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { StoredFile } from '../../uploads/entities/stored-file.entity';
import { SupportTicket } from './support-ticket.entity';
import { SupportTicketMessage } from './support-ticket-message.entity';
import { User } from '../../users/entities/user.entity';

/** Files attached to a ticket (explicit FKs, no polymorphism). */
@Entity('support_ticket_attachments')
export class SupportTicketAttachment {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'ticket_id', type: 'uuid' })
  ticketId: string;

  @ManyToOne(() => SupportTicket, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'ticket_id', foreignKeyConstraintName: 'fk_support_ticket_attachments_ticket_id' })
  ticket: Relation<SupportTicket>;

  @Column({ name: 'message_id', type: 'uuid', nullable: true })
  messageId: string | null;

  @ManyToOne(() => SupportTicketMessage, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'message_id', foreignKeyConstraintName: 'fk_support_ticket_attachments_message_id' })
  message: Relation<SupportTicketMessage> | null;

  @Column({ name: 'file_id', type: 'uuid' })
  fileId: string;

  @ManyToOne(() => StoredFile, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'file_id', foreignKeyConstraintName: 'fk_support_ticket_attachments_file_id' })
  file: Relation<StoredFile>;

  @Column({ name: 'uploaded_by', type: 'uuid' })
  uploadedBy: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'uploaded_by', foreignKeyConstraintName: 'fk_support_ticket_attachments_uploaded_by' })
  uploadedByRef: Relation<User>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
