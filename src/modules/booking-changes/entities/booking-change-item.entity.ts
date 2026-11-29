// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { BookingChangeItemItemType } from '../enums/booking-changes.enum';
import { BookingChangeRequest } from './booking-change-request.entity';

/** Field-level before/after values of a change request. */
@Entity('booking_change_items')
export class BookingChangeItem {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'change_request_id', type: 'uuid' })
  changeRequestId: string;

  @ManyToOne(() => BookingChangeRequest, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'change_request_id', foreignKeyConstraintName: 'fk_booking_change_items_change_request_id' })
  changeRequest: Relation<BookingChangeRequest>;

  @Column({ name: 'item_type', type: 'text' })
  itemType: BookingChangeItemItemType;

  @Column({ name: 'old_value', type: 'jsonb', nullable: true })
  oldValue: Record<string, unknown> | null;

  @Column({ name: 'new_value', type: 'jsonb', nullable: true })
  newValue: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
