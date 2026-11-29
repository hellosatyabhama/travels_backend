// @generated-by db-gen - do not edit by hand
import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { Enquiry } from './enquiry.entity';
import { User } from '../../users/entities/user.entity';

/** Append-only follow-up and status history of an enquiry. */
@Entity('enquiry_status_history')
export class EnquiryStatusHistory {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'enquiry_id', type: 'uuid' })
  enquiryId: string;

  @ManyToOne(() => Enquiry, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'enquiry_id', foreignKeyConstraintName: 'fk_enquiry_status_history_enquiry_id' })
  enquiry: Relation<Enquiry>;

  @Column({ name: 'from_status', type: 'text', nullable: true })
  fromStatus: string | null;

  @Column({ name: 'to_status', type: 'text' })
  toStatus: string;

  @Column({ name: 'note', type: 'text', nullable: true })
  note: string | null;

  @Column({ name: 'follow_up_at', type: 'timestamptz', nullable: true })
  followUpAt: Date | null;

  @Column({ name: 'changed_by', type: 'uuid', nullable: true })
  changedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'changed_by', foreignKeyConstraintName: 'fk_enquiry_status_history_changed_by' })
  changedByRef: Relation<User> | null;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;
}
