// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { BookingChangeRequest } from './booking-change-request.entity';
import { InventoryHold } from '../../inventory/entities/inventory-hold.entity';
import { InventoryReservation } from '../../inventory/entities/inventory-reservation.entity';

/** Reschedule specifics. The replacement hold is secured before the original reservation is released. */
@Entity('booking_reschedule_requests')
export class BookingRescheduleRequest {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'change_request_id', type: 'uuid' })
  changeRequestId: string;

  @ManyToOne(() => BookingChangeRequest, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'change_request_id', foreignKeyConstraintName: 'fk_booking_reschedule_requests_change_request_id' })
  changeRequest: Relation<BookingChangeRequest>;

  @Column({ name: 'original_reservation_id', type: 'uuid' })
  originalReservationId: string;

  @ManyToOne(() => InventoryReservation, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'original_reservation_id', foreignKeyConstraintName: 'fk_booking_reschedule_requests_original_reservation_id' })
  originalReservation: Relation<InventoryReservation>;

  @Column({ name: 'new_hold_id', type: 'uuid', nullable: true })
  newHoldId: string | null;

  @ManyToOne(() => InventoryHold, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'new_hold_id', foreignKeyConstraintName: 'fk_booking_reschedule_requests_new_hold_id' })
  newHold: Relation<InventoryHold> | null;

  @Column({ name: 'original_start_at', type: 'timestamptz' })
  originalStartAt: Date;

  @Column({ name: 'original_end_at', type: 'timestamptz' })
  originalEndAt: Date;

  @Column({ name: 'new_start_at', type: 'timestamptz' })
  newStartAt: Date;

  @Column({ name: 'new_end_at', type: 'timestamptz' })
  newEndAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
